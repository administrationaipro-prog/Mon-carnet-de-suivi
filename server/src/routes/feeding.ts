import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { h, parse, farmAccess, zDate, zOptText, today, type Ctx } from '../http.js';
import { bad, conflict, notFound } from '../lib/errors.js';
import { recordHistory } from '../lib/audit.js';
import { addDays, daysBetween, round } from '../lib/indicators.js';
import { checkStockAlert, itemEstimate } from '../lib/stockAlerts.js';
import { animalRation, composition, itemTotalKg, lotShares, type Beast } from '../lib/ration.js';
import { loadRefSettings } from '../lib/breedRefs.js';

/**
 * Alimentation au quotidien : une ration habituelle par lot, « Donné » en un toucher.
 * « Donné » enregistre la distribution et retire du stock ce qui en vient (facultatif, aliment par aliment).
 * Au pâturage, la ration est en pause : rien n'est retiré du stock.
 * Chiffres descriptifs : aucune ration n'est conseillée par l'application.
 */
export const feedingRouter = Router({ mergeParams: true });
const fid = (c: Ctx) => c.req.params.farmId as string;
const isUuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);

export const FOODS = ['hay', 'pellets', 'lick', 'banana', 'glyricidia', 'bagasse', 'other'] as const;
const TIMES = ['morning', 'evening'] as const;

const zItem = z.object({
  food: z.enum(FOODS),
  label: z.string().trim().min(1).max(80),
  stock_item_id: z.string().uuid().nullable().optional(),
  qty: z.number().min(0).max(100).nullable().optional(), // kg par bête et par jour ; vide = à volonté
  from_stock: z.boolean().default(true),
  unit_kg: z.number().positive().max(10000).nullable().optional(), // poids d'une unité du stock (botte, sac)
  split: z.enum(['lot', 'age']).optional(), // « pour tout le lot » (partagé selon l'appétit) ou « adultes / jeunes »
  qty_young: z.number().min(0).max(100).nullable().optional(), // kg par jeune et par jour (mode adultes / jeunes)
  nutri: z.object({ // valeur nutritive (facultative) : repère des tables ou analyse de l'éleveur
    ref: z.string().trim().max(20).nullable(),
    ms: z.number().min(5).max(100), ufl: z.number().min(0).max(2), mat: z.number().min(0).max(700),
  }).nullable().optional(),
});
type Item = z.infer<typeof zItem>;

const zPlan = z.object({
  items: z.array(zItem).max(10),
  times: z.array(z.enum(TIMES)).min(1).max(2).default(['morning']),
  water: z.boolean().default(false),
  end_date: zDate.nullable().optional(),
});

async function getLot(c: Ctx, id: string) {
  if (!isUuid(id)) throw notFound('lot_not_found');
  const r = await c.db.query('select id, name from lots where id = $1 and farm_id = $2', [id, fid(c)]);
  if (!r.rows[0]) throw notFound('lot_not_found');
  return r.rows[0];
}
async function headsByLot(c: Ctx): Promise<Map<string, number>> {
  const r = await c.db.query(`select lot_id, count(*)::int n from animals where farm_id = $1 and status = 'active' and lot_id is not null group by lot_id`, [fid(c)]);
  return new Map(r.rows.map((x) => [x.lot_id, x.n]));
}
/** Animaux présents, avec leur dernière pesée (pour la part de chacun). */
export async function herdBeasts(c: Ctx): Promise<Beast[]> {
  return (await c.db.query(
    `select a.id, a.internal_id, a.name, a.sex, a.species, a.birth_date, a.dam_id, a.lot_id, a.breed_code, a.breed_mix, b.birth_weight_kg::float as birth_weight,
            (select w.weight_kg::float from weighings w where w.animal_id = a.id order by w.date desc, w.created_at desc limit 1) as weight
       from animals a left join births b on b.animal_id = a.id
      where a.farm_id = $1 and a.status = 'active'`, [fid(c)])).rows;
}
function compoByLot(herd: Beast[], d: string) {
  const by = new Map<string, Beast[]>();
  for (const b of herd) if (b.lot_id) by.set(b.lot_id, [...(by.get(b.lot_id) ?? []), b]);
  return { by, compo: (lot: string) => composition(by.get(lot) ?? [], d) };
}
/** Articles de stock avec le poids d'une unité (saisi, sinon celui du produit, sinon 1 si l'unité est le kg). */
async function stockItems(c: Ctx) {
  const r = await c.db.query(
    `select si.*, coalesce(si.unit_kg, p.unit_weight_kg, case when lower(si.unit) in ('kg','kilo','kilos') then 1 end) as kg_per_unit,
            coalesce(si.unit_price, p.price_eur) as price_per_unit
       from stock_items si left join products p on p.id = si.product_id where si.farm_id = $1 and si.active order by si.name`, [fid(c)]);
  return r.rows;
}
/** Requêtes l'une après l'autre (un seul client par transaction). */
const seq = async <T extends unknown[]>(...fs: { [K in keyof T]: () => Promise<T[K]> }): Promise<T> => { const r: unknown[] = []; for (const f of fs) r.push(await f()); return r as T; };
const planActive = (p: any, d: string) => !p.pasture && (!p.end_date || p.end_date >= d);

/** Recalcule la consommation prévue de chaque article d'après les rations (utilisée pour estimer les jours restants). */
export async function refreshPlanRates(c: Ctx) {
  const [plans, herd, items] = await seq(
    () => c.db.query('select * from feeding_plans where farm_id = $1', [fid(c)]), () => herdBeasts(c), () => stockItems(c));
  const { compo } = compoByLot(herd, today());
  const kg = new Map(items.map((i) => [i.id, i.kg_per_unit as number | null]));
  const rate = new Map<string, number>();
  for (const p of plans.rows) for (const it of p.items as Item[]) {
    if (!it.stock_item_id || !it.from_stock || !kg.has(it.stock_item_id)) continue;
    const per = kg.get(it.stock_item_id);
    const add = planActive(p, today()) && per ? itemTotalKg(it, compo(p.lot_id)) / per : 0;
    rate.set(it.stock_item_id, (rate.get(it.stock_item_id) ?? 0) + add);
  }
  for (const i of items) {
    const v = rate.has(i.id) ? round(rate.get(i.id)!, 4) : null;
    if ((i.plan_rate_per_day ?? null) !== v) await c.db.query('update stock_items set plan_rate_per_day = $2 where id = $1', [i.id, v]);
  }
}

async function stockSummary(c: Ctx) {
  const items = await stockItems(c);
  const out = [];
  for (const i of items) {
    if (i.category === 'health' || i.category === 'bedding') continue;
    const e = await itemEstimate(c.db, i, today());
    out.push({ id: i.id, name: i.name, category: i.category, catalog_code: i.catalog_code, unit: i.unit, kg_per_unit: i.kg_per_unit, price_per_unit: i.price_per_unit,
      estimated: e.estimated, days_left: e.days_left, status: e.status, rate_per_day: e.rate_per_day });
  }
  return out;
}


// ---------- Aujourd'hui ----------
feedingRouter.get('/feeding/today', h(async (c) => {
  const role = await farmAccess(c, fid(c), 'read');
  const date = c.req.query.date ? parse(zDate, c.req.query.date) : today();
  if (role === 'owner' || role === 'collaborator') await refreshPlanRates(c);
  const [lots, heads, plans, given, stock] = await seq(
    () => c.db.query('select id, name from lots where farm_id = $1 order by name', [fid(c)]),
    () => headsByLot(c),
    () => c.db.query(`select fp.*, pa.name as parcel_name from feeding_plans fp left join parcels pa on pa.id = fp.parcel_id where fp.farm_id = $1`, [fid(c)]),
    () => c.db.query(`select batch_id, lot_id, source, feed, quantity_kg, cost_eur, stock_item_id, stock_movement_id, created_at
                  from feeding_events where farm_id = $1 and start_date = $2 and lot_id is not null and coalesce(source,'manual') <> 'pasture'
                  order by created_at`, [fid(c), date]),
    () => stockSummary(c),
  );
  const herd = await herdBeasts(c);
  const refs = await loadRefSettings(c.db, fid(c));
  const { by } = compoByLot(herd, date);
  const planBy = new Map(plans.rows.map((p) => [p.lot_id, p]));
  const noLot = (await c.db.query(`select count(*)::int n from animals where farm_id = $1 and status = 'active' and lot_id is null`, [fid(c)])).rows[0].n;
  const out = lots.rows.filter((l) => heads.get(l.id) || planBy.has(l.id)).map((l) => {
    const p = planBy.get(l.id);
    const ev = given.rows.filter((g) => g.lot_id === l.id);
    const batch = ev.find((g) => g.batch_id)?.batch_id ?? null;
    return {
      id: l.id, name: l.name, heads: heads.get(l.id) ?? 0, shares: lotShares(by.get(l.id) ?? [], herd, date, refs),
      plan: p ? { items: p.items, times: p.times, water: p.water, end_date: p.end_date, ended: !!p.end_date && p.end_date < date } : null,
      pasture: p?.pasture ? { since: p.pasture_since, day: p.pasture_since ? daysBetween(p.pasture_since, date) + 1 : null, parcel_id: p.parcel_id, parcel_name: p.parcel_name } : null,
      given: ev.length ? { batch_id: batch, source: ev[0].source ?? 'manual', at: ev[0].created_at, items: ev.map((g) => ({ feed: g.feed, quantity_kg: g.quantity_kg, cost_eur: g.cost_eur, from_stock: !!g.stock_movement_id })) } : null,
    };
  });
  return { date, lots: out, no_lot: noLot, stock };
}));

// ---------- Ration habituelle ----------
feedingRouter.put('/feeding/plans/:lotId', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const lot = await getLot(c, c.req.params.lotId as string);
  const b = parse(zPlan, c.req.body);
  const items = await stockItems(c);
  for (const it of b.items) {
    if (it.stock_item_id && !items.some((i) => i.id === it.stock_item_id)) throw bad('unknown_stock_item');
    if (it.stock_item_id && it.unit_kg) await c.db.query('update stock_items set unit_kg = $2 where id = $1', [it.stock_item_id, it.unit_kg]);
  }
  const clean = b.items.map(({ unit_kg: _u, split, qty_young, nutri, ...it }) => ({
    ...it, stock_item_id: it.stock_item_id ?? null, qty: it.qty ?? null, from_stock: !!it.stock_item_id && it.from_stock,
    split: split ?? 'lot', ...(split === 'age' ? { qty_young: qty_young ?? null } : {}), nutri: nutri ?? null }));
  await c.db.query(
    `insert into feeding_plans (farm_id, lot_id, items, times, water, end_date, author_id) values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (farm_id, lot_id) do update set items = excluded.items, times = excluded.times, water = excluded.water, end_date = excluded.end_date,
       author_id = excluded.author_id, updated_at = now()`,
    [fid(c), lot.id, JSON.stringify(clean), b.times, b.water, b.end_date ?? null, c.user.id]);
  await refreshPlanRates(c);
  return (await c.db.query('select * from feeding_plans where farm_id = $1 and lot_id = $2', [fid(c), lot.id])).rows[0];
}));

feedingRouter.delete('/feeding/plans/:lotId', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const lot = await getLot(c, c.req.params.lotId as string);
  await c.db.query('delete from feeding_plans where farm_id = $1 and lot_id = $2', [fid(c), lot.id]);
  await refreshPlanRates(c);
}));

// ---------- Pâturage : la ration est en pause, rien n'est retiré du stock ----------
/** Met un lot au pré (parcelle facultative). Refuse une parcelle déjà occupée par un autre lot. */
export async function startPasture(c: Ctx, lot: { id: string }, parcelId: string | null, date: string) {
  await c.db.query(`insert into feeding_plans (farm_id, lot_id, author_id) values ($1,$2,$3) on conflict (farm_id, lot_id) do nothing`, [fid(c), lot.id, c.user.id]);
  const plan = (await c.db.query('select * from feeding_plans where farm_id = $1 and lot_id = $2 for update', [fid(c), lot.id])).rows[0];
  if (plan.pasture) throw conflict('already_on_pasture');
  let parcel: any = null;
  if (parcelId) {
    parcel = (await c.db.query('select p.id, p.name, p.occupation, p.lot_id, l.name as lot_name from parcels p left join lots l on l.id = p.lot_id where p.id = $1 and p.farm_id = $2 for update of p', [parcelId, fid(c)])).rows[0];
    if (!parcel) throw bad('unknown_parcel');
    if (parcel.occupation === 'occupied' && parcel.lot_id && parcel.lot_id !== lot.id) throw conflict('parcel_occupied', { lot: parcel.lot_name });
    await c.db.query(`update parcels set occupation = 'occupied', lot_id = $2, rest_since = null where id = $1`, [parcel.id, lot.id]);
  }
  await c.db.query(`update feeding_plans set pasture = true, pasture_since = $3, parcel_id = $4, updated_at = now() where farm_id = $1 and lot_id = $2`,
    [fid(c), lot.id, date, parcel?.id ?? null]);
  await c.db.query(`insert into feeding_events (farm_id, lot_id, feed, quantity_kg, kind, start_date, source, note, author_id)
                    values ($1,$2,'Pâturage',0,'consumed',$3,'pasture',$4,$5)`, [fid(c), lot.id, date, parcel?.name ?? null, c.user.id]);
}
/** Fin du pâturage d'un lot : la parcelle passe au repos à cette date. */
export async function endPasture(c: Ctx, lot: { id: string }, date: string) {
  const plan = (await c.db.query('select * from feeding_plans where farm_id = $1 and lot_id = $2 for update', [fid(c), lot.id])).rows[0];
  if (!plan?.pasture) throw conflict('not_on_pasture');
  const since = plan.pasture_since ? (plan.pasture_since instanceof Date ? plan.pasture_since.toISOString().slice(0, 10) : String(plan.pasture_since).slice(0, 10)) : null;
  if (since && date < since) throw bad('date_before_pasture');
  // le dernier jour au pré est la veille du retour (le jour même, la ration reprend)
  const end = since && addDays(date, -1) >= since ? addDays(date, -1) : since ?? date;
  await c.db.query(`update feeding_events set end_date = $3 where farm_id = $1 and lot_id = $2 and source = 'pasture' and end_date is null`, [fid(c), lot.id, end]);
  if (plan.parcel_id) await c.db.query(`update parcels set occupation = 'rest', rest_since = $2, lot_id = null where id = $1 and lot_id = $3`, [plan.parcel_id, date, lot.id]);
  await c.db.query(`update feeding_plans set pasture = false, pasture_since = null, parcel_id = null, updated_at = now() where farm_id = $1 and lot_id = $2`, [fid(c), lot.id]);
  return plan.parcel_id as string | null;
}

feedingRouter.post('/feeding/plans/:lotId/pasture', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const lot = await getLot(c, c.req.params.lotId as string);
  const b = parse(z.object({ pasture: z.boolean(), parcel_id: z.string().uuid().nullable().optional(), date: zDate.optional() }), c.req.body);
  const date = b.date ?? today();
  if (date > today()) throw bad('date_in_future');
  if (b.pasture) await startPasture(c, lot, b.parcel_id ?? null, date);
  else await endPasture(c, lot, date);
  await refreshPlanRates(c);
  return { ok: true };
}));

/** Changer de parcelle en une fois : l'ancienne passe au repos, la nouvelle est occupée à la même date. */
feedingRouter.post('/feeding/plans/:lotId/move', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const lot = await getLot(c, c.req.params.lotId as string);
  const b = parse(z.object({ parcel_id: z.string().uuid(), date: zDate.optional() }), c.req.body);
  const date = b.date ?? today();
  if (date > today()) throw bad('date_in_future');
  const plan = (await c.db.query('select parcel_id from feeding_plans where farm_id = $1 and lot_id = $2', [fid(c), lot.id])).rows[0];
  if (plan?.parcel_id === b.parcel_id) throw conflict('same_parcel');
  await endPasture(c, lot, date);
  await startPasture(c, lot, b.parcel_id, date);
  await refreshPlanRates(c);
  return { ok: true };
}));

// ---------- « Donné » ----------
feedingRouter.post('/feeding/give', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(z.object({
    lot_id: z.string().uuid(), date: zDate.optional(),
    items: z.array(zItem.extend({ given: z.boolean().default(true) })).max(10).optional(),
    note: zOptText(300),
  }), c.req.body);
  const date = b.date ?? today();
  if (date > today()) throw bad('date_in_future');
  const lot = await getLot(c, b.lot_id);
  const plan = (await c.db.query('select * from feeding_plans where farm_id = $1 and lot_id = $2', [fid(c), lot.id])).rows[0];
  const source = b.items ? 'change' : 'plan';
  const items = (b.items ?? plan?.items ?? []).filter((i: any) => i.given !== false) as Item[];
  if (!items.length) throw bad('nothing_given');
  const dup = await c.db.query(`select 1 from feeding_events where farm_id = $1 and lot_id = $2 and start_date = $3 and source in ('plan','change') limit 1`, [fid(c), lot.id, date]);
  if (dup.rowCount) throw conflict('already_given');
  const cp = compoByLot(await herdBeasts(c), date).compo(lot.id);
  const heads = cp.heads;
  if (!heads) throw bad('lot_empty');
  const stock = new Map((await stockItems(c)).map((i) => [i.id, i]));
  const batch = randomUUID();
  const times = (plan?.times ?? ['morning']).map((t: string) => (t === 'evening' ? 'soir' : 'matin')).join(' + ');
  const withdrawn: { item_id: string; name: string; unit: string; units: number }[] = [];
  for (const it of items) {
    const kg = round(itemTotalKg(it, cp), 3);
    const si = it.stock_item_id ? stock.get(it.stock_item_id) : null;
    if (it.stock_item_id && !si) throw bad('unknown_stock_item');
    let movement: string | null = null, cost: number | null = null;
    if (si && it.from_stock && kg > 0) {
      if (!si.kg_per_unit) throw bad('unit_weight_missing', { item: si.name });
      const units = round(kg / si.kg_per_unit, 3);
      movement = (await c.db.query(`insert into stock_movements (farm_id, item_id, type, quantity, date, note, author_id) values ($1,$2,'out',$3,$4,$5,$6) returning id`,
        [fid(c), si.id, units, date, `Distribution — ${lot.name}`, c.user.id])).rows[0].id;
      cost = si.price_per_unit ? round(units * si.price_per_unit, 2) : null;
      withdrawn.push({ item_id: si.id, name: si.name, unit: si.unit, units });
    }
    await c.db.query(
      `insert into feeding_events (farm_id, lot_id, feed, quantity_kg, kind, frequency, water, start_date, cost_eur, note, author_id, batch_id, source, stock_item_id, stock_movement_id, heads)
       values ($1,$2,$3,$4,'distributed',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [fid(c), lot.id, it.label, kg, times, plan?.water ? 'à volonté' : null, date, cost, kg ? b.note : (b.note ?? 'à volonté'), c.user.id, batch, source, si?.id ?? null, movement, heads]);
  }
  for (const w of withdrawn) await checkStockAlert(c.db, (await c.db.query('select * from stock_items where id = $1', [w.item_id])).rows[0]);
  await refreshPlanRates(c);
  return { batch_id: batch, heads, withdrawn };
}));

/** Annule un « Donné » : distributions supprimées et stock remis. */
feedingRouter.delete('/feeding/give/:batchId', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!isUuid(c.req.params.batchId)) throw notFound();
  const ev = (await c.db.query('select * from feeding_events where farm_id = $1 and batch_id = $2', [fid(c), c.req.params.batchId])).rows;
  if (!ev.length) throw notFound();
  for (const e of ev) {
    await recordHistory(c.db, { farmId: fid(c), table: 'feeding_events', recordId: e.id, actor: c.user.id, action: 'delete', before: e });
    await c.db.query('delete from feeding_events where id = $1', [e.id]);
    if (e.stock_movement_id) await c.db.query('delete from stock_movements where id = $1 and farm_id = $2', [e.stock_movement_id, fid(c)]);
  }
  await refreshPlanRates(c);
  return { ok: true };
}));

// ---------- Semaine et mois ----------
feedingRouter.get('/feeding/week', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const end = c.req.query.end ? parse(zDate, c.req.query.end) : today();
  const start = addDays(end, -6);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const month = end.slice(0, 7);
  const mStart = `${month}-01`;
  const [lots, heads, plans, ev, mon, units] = await seq(
    () => c.db.query('select id, name from lots where farm_id = $1 order by name', [fid(c)]),
    () => headsByLot(c),
    () => c.db.query(`select lot_id, (created_at at time zone 'UTC')::date::text as since from feeding_plans where farm_id = $1`, [fid(c)]),
    () => c.db.query(`select lot_id, start_date, end_date, coalesce(source,'manual') source from feeding_events
                 where farm_id = $1 and lot_id is not null and start_date <= $3 and coalesce(end_date, case when source = 'pasture' then $3::date else start_date end) >= $2`, [fid(c), start, end]),
    () => c.db.query(`select sum(cost_eur) cost, sum(quantity_kg) kg from feeding_events where farm_id = $1 and to_char(start_date,'YYYY-MM') = $2 and coalesce(source,'manual') <> 'pasture'`, [fid(c), month]),
    () => c.db.query(`select si.id, si.name, si.unit, sum(m.quantity) units, sum(f.cost_eur) cost
                  from feeding_events f join stock_movements m on m.id = f.stock_movement_id join stock_items si on si.id = f.stock_item_id
                 where f.farm_id = $1 and to_char(f.start_date,'YYYY-MM') = $2 group by si.id, si.name, si.unit order by si.name`, [fid(c), month]),
  );
  const headDays = (await c.db.query(
    `select coalesce(sum(h),0)::int n from (select distinct batch_id, heads h from feeding_events where farm_id = $1 and to_char(start_date,'YYYY-MM') = $2 and batch_id is not null) x`,
    [fid(c), month])).rows[0].n;
  const planned = new Map<string, string>(plans.rows.map((p) => [p.lot_id, p.since]));
  // « rien de noté » seulement à partir du premier enregistrement ou de la ration : avant, la case reste neutre
  const first = new Map<string, string>();
  for (const e of (await c.db.query(`select lot_id, min(start_date) d from feeding_events where farm_id = $1 and lot_id is not null group by lot_id`, [fid(c)])).rows) first.set(e.lot_id, e.d);
  const rows = lots.rows.filter((l) => heads.get(l.id) || planned.has(l.id)).map((l) => ({
    id: l.id, name: l.name, heads: heads.get(l.id) ?? 0,
    days: days.map((d) => {
      const mine = ev.rows.filter((e) => e.lot_id === l.id);
      if (mine.some((e) => e.source !== 'pasture' && e.start_date === d)) return 'given';
      if (mine.some((e) => e.source === 'pasture' && e.start_date <= d && (!e.end_date || e.end_date >= d))) return 'pasture';
      const from = [first.get(l.id), planned.get(l.id)].filter(Boolean).sort()[0] as string | undefined;
      return d > today() ? 'future' : !from || d < from ? 'before' : 'none';
    }),
  }));
  const cost = mon.rows[0].cost === null ? null : round(mon.rows[0].cost, 2);
  return {
    start, end, days, lots: rows,
    month: { month, from: mStart, kg: round(mon.rows[0].kg ?? 0, 1), cost, head_days: headDays,
      cost_per_head_day: cost !== null && headDays ? round(cost / headDays, 2) : null,
      stock: units.rows.map((u) => ({ ...u, units: round(u.units, 2), cost: u.cost === null ? null : round(u.cost, 2) })) },
  };
}));

// ---------- Ration estimée d'un animal (fiche de l'animal) ----------
feedingRouter.get('/animals/:animalId/ration', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const id = c.req.params.animalId as string;
  if (!isUuid(id)) throw notFound('animal_not_found');
  const d = today();
  const herd = await herdBeasts(c);
  const me = herd.find((b) => b.id === id);
  if (!me) {
    if ((await c.db.query('select 1 from animals where id = $1 and farm_id = $2', [id, fid(c)])).rowCount) return { status: 'inactive' };
    throw notFound('animal_not_found');
  }
  if (!me.lot_id) return { status: 'no_lot' };
  const lot = (await c.db.query('select id, name from lots where id = $1', [me.lot_id])).rows[0];
  const plan = (await c.db.query('select * from feeding_plans where farm_id = $1 and lot_id = $2', [fid(c), me.lot_id])).rows[0];
  const base = { lot: { id: lot.id, name: lot.name } };
  if (plan?.pasture) return { status: 'pasture', ...base };
  if (!plan || !(plan.items as any[]).length) return { status: 'no_plan', ...base };
  if (plan.end_date && plan.end_date < d) return { status: 'ended', ...base };
  const mates = herd.filter((b) => b.lot_id === me.lot_id);
  const refs = await loadRefSettings(c.db, fid(c));
  const out = animalRation(me, mates, herd, plan.items, d, refs);
  const damId = out.profile.dam_id;
  const dam = damId ? herd.find((b) => b.id === damId)! : null;
  return {
    status: 'ok', ...base, ...out,
    dam: dam ? { id: dam.id, internal_id: dam.internal_id, items: animalRation(dam, mates, herd, plan.items, d, refs).items.map((x) => ({ label: x.label, kg: x.kg, free: x.free })) } : null,
  };
}));
