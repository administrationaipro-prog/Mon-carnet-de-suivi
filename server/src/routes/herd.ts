import { Router } from 'express';
import { z } from 'zod';
import { h, parse, farmAccess, zDate, zOptText, today, type Ctx } from '../http.js';
import { bad, conflict, notFound } from '../lib/errors.js';
import { audit, recordHistory } from '../lib/audit.js';
import { gmqSeries } from '../lib/indicators.js';
import { alerts } from './farms.js';
import { normalizeBreed } from './animals.js';
import { mixLabel } from '../lib/breeds.js';
import { itemEstimate } from '../lib/stockAlerts.js';
import { litterOf, pastureLoad } from '../lib/litter.js';

/**
 * « Mon cheptel » : liste enrichie (catégorie, lot / parcelle, pastilles « à faire »),
 * ajout de plusieurs animaux à la fois, changement de lot groupé, sortie précise.
 * Monté avant le routeur des animaux : ses chemins fixes passent avant /animals/:id.
 */
export const herdRouter = Router({ mergeParams: true });
const fid = (c: Ctx) => c.req.params.farmId as string;
const iso = (d: unknown) => (d === null || d === undefined ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const ageDays = (birth: string | null, t: string) => (birth ? Math.round((Date.parse(t) - Date.parse(birth)) / 86400000) : null);

/** Ordre d'urgence des pastilles : la carte n'en montre que deux, les plus urgentes d'abord. */
const RANK: Record<string, number> = { withdrawal: 1, urgent: 2, lambing: 3, weigh_late: 4, watch: 5, followup: 6, tag: 7, weigh: 8 };

export function categoryOf(a: { species?: string | null; sex: string; birth_date: string | null }, t: string) {
  const age = ageDays(a.birth_date, t);
  if (age !== null && age < 365) return 'young';
  if (a.species === 'caprine') return 'goat';
  return a.sex === 'F' ? 'ewe' : 'ram';
}

herdRouter.get('/animals/herd', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const t = today();
  const exited = c.req.query.exited === '1';
  const { rows } = await c.db.query(
    `select a.id, a.internal_id, a.official_id, a.name, a.sex, a.species, a.breed_code, a.breed_mix, a.birth_date, a.birth_date_approx, a.status, a.lot_id, a.dam_id,
            a.photo_file_id, a.exit_date, a.exit_kind, a.exit_reason, a.death_cause, a.origin,
            b.label_fr as breed_fr, b.label_en as breed_en, l.name as lot_name, dam.name as dam_name, dam.internal_id as dam_internal_id,
            (select string_agg(p.name, ', ' order by p.name) from parcels p where p.lot_id = a.lot_id and p.farm_id = a.farm_id) as parcel_name,
            coalesce(json_agg(json_build_object('date', w.date, 'weight_kg', w.weight_kg) order by w.date) filter (where w.id is not null), '[]') as ws
       from animals a left join breeds b on b.code = a.breed_code left join lots l on l.id = a.lot_id
       left join animals dam on dam.id = a.dam_id left join weighings w on w.animal_id = a.id
      where a.farm_id = $1 and ${exited ? `a.status <> 'active'` : `a.status = 'active'`}
      group by a.id, b.code, l.id, dam.id order by a.internal_id`, [fid(c)]);

  const badges = new Map<string, { kind: string; date?: string | null; day?: number; product?: string }[]>();
  const push = (id: string, b: { kind: string; date?: string | null; day?: number; product?: string }) => {
    const xs = badges.get(id) ?? [];
    if (!xs.some((x) => x.kind === b.kind)) xs.push(b);
    badges.set(id, xs);
  };
  if (!exited) {
    for (const al of await alerts(c, fid(c))) {
      if (!al.animal_id) continue;
      const date = iso(al.due_date);
      if (al.type === 'withdrawal_period') push(al.animal_id, { kind: 'withdrawal', date, product: al.product ?? undefined });
      else if (al.type === 'lambing_expected') push(al.animal_id, { kind: 'lambing', date });
      else if (al.type === 'weighing_overdue') push(al.animal_id, { kind: 'weigh_late', date, day: al.day });
      else if (al.type === 'weighing_due') push(al.animal_id, { kind: 'weigh', date, day: al.day });
      else if (al.type === 'lamb_untagged') push(al.animal_id, { kind: 'tag', date });
      else if (al.type === 'health_followup') push(al.animal_id, { kind: 'followup', date });
    }
    const obs = await c.db.query(
      `select animal_id, bool_or(severity = 'urgent') urgent, max(date) as date from health_events
        where farm_id = $1 and type = 'observation' and resolved_at is null and severity in ('watch','urgent') group by animal_id`, [fid(c)]);
    for (const o of obs.rows) push(o.animal_id, { kind: o.urgent ? 'urgent' : 'watch', date: iso(o.date) });
  }

  const br = (await c.db.query('select code, label_fr, label_en from breeds')).rows;
  const fr = new Map(br.map((r) => [r.code, r.label_fr as string])), en = new Map(br.map((r) => [r.code, r.label_en as string]));
  const animals = rows.map(({ ws, ...a }) => {
    if (a.breed_mix?.length > 1) { a.breed_fr = mixLabel(a.breed_mix, fr); a.breed_en = mixLabel(a.breed_mix, en); }
    const s = gmqSeries(ws);
    const birth = iso(a.birth_date);
    const bs = (badges.get(a.id) ?? []).sort((x, y) => RANK[x.kind] - RANK[y.kind]);
    // « à peser » en retard remplace « à peser » à venir
    const list = bs.some((b) => b.kind === 'weigh_late') ? bs.filter((b) => b.kind !== 'weigh') : bs;
    return {
      ...a, birth_date: birth, exit_date: iso(a.exit_date), age_days: ageDays(birth, t), category: categoryOf({ ...a, birth_date: birth }, t),
      last_weight: s.last?.weight_kg ?? null, last_weighing: s.last?.date ?? null, gmq_overall: s.overall, gmq_last: s.periods.length ? s.periods[s.periods.length - 1].gmq : null,
      badges: list,
    };
  });
  const count = (k: string) => animals.filter((a) => a.category === k).length;
  const has = (kinds: string[]) => animals.filter((a) => a.badges.some((b: { kind: string }) => kinds.includes(b.kind))).length;
  return {
    animals,
    counts: { total: animals.length, ewe: count('ewe'), ram: count('ram'), young: count('young'), goat: count('goat') },
    todo: { weigh: has(['weigh', 'weigh_late']), tag: has(['tag']), watch: has(['watch', 'urgent', 'followup']), lambing: has(['lambing']), withdrawal: has(['withdrawal']) },
  };
}));

// ---------- Scène animée de l'accueil : où est chaque animal (pré ou box) et ce que disent ses fiches ----------
/**
 * Au pré : animaux d'un lot mis au pâturage (plan d'alimentation) ou affecté à une parcelle occupée.
 * Tous les autres sont en box. « À surveiller » = observation de santé en cours (aucun diagnostic) ;
 * mise bas = date prévue d'après la saillie enregistrée. Purement descriptif.
 */
herdRouter.get('/animals/scene', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const t = today();
  const { rows } = await c.db.query(
    `select a.id, coalesce(a.name, a.internal_id) as label, a.sex, a.species, a.breed_code, a.breed_mix, a.birth_date, a.lot_id, a.dam_id, l.name as lot_name,
            (a.lot_id is not null and (exists (select 1 from feeding_plans f where f.farm_id = a.farm_id and f.lot_id = a.lot_id and f.pasture)
              or exists (select 1 from parcels p where p.farm_id = a.farm_id and p.lot_id = a.lot_id and p.occupation = 'occupied'))) as pasture,
            exists (select 1 from health_events e where e.farm_id = a.farm_id and e.animal_id = a.id and e.type = 'observation'
              and e.resolved_at is null and e.severity in ('watch','urgent')) as watch
       from animals a left join lots l on l.id = a.lot_id
      where a.farm_id = $1 and a.status = 'active' order by a.birth_date nulls last, a.internal_id`, [fid(c)]);
  const lambing = new Map<string, string>();
  for (const al of await alerts(c, fid(c))) if (al.type === 'lambing_expected' && al.animal_id) lambing.set(al.animal_id, iso(al.due_date)!);
  // Perte de poids entre les deux dernières pesées (bulle « perte d'énergie »)
  const loss = new Map<string, { kg: number; days: number }>();
  const ws = await c.db.query(
    `select animal_id, weight_kg, date from (select animal_id, weight_kg, date, row_number() over (partition by animal_id order by date desc, created_at desc) rn
       from weighings where farm_id = $1) x where rn <= 2 order by animal_id, date desc`, [fid(c)]);
  for (let i = 0; i + 1 < ws.rows.length; i++) {
    const [a, b] = [ws.rows[i], ws.rows[i + 1]];
    if (a.animal_id !== b.animal_id) continue;
    const kg = Math.round((Number(b.weight_kg) - Number(a.weight_kg)) * 10) / 10;
    if (kg > 0) loss.set(a.animal_id, { kg, days: Math.round((Date.parse(iso(a.date)!) - Date.parse(iso(b.date)!)) / 86400000) });
    i++;
  }
  const animals = rows.map((a) => {
    const birth = iso(a.birth_date);
    const due = lambing.get(a.id) ?? null;
    return { id: a.id, label: a.label, sex: a.sex, species: a.species, breed_code: a.breed_code, breed_mix: a.breed_mix, birth_date: birth, age_days: ageDays(birth, t),
      lot_id: a.lot_id, lot_name: a.lot_name, dam_id: a.dam_id, place: a.pasture ? 'pasture' : 'box', watch: a.watch, lambing_due: due,
      lambing_in: due ? Math.round((Date.parse(due) - Date.parse(t)) / 86400000) : null, loss: loss.get(a.id) ?? null };
  });
  // Stock (quantité estimée, même calcul que la page Stocks) et commandes en cours
  const items = (await c.db.query(`select * from stock_items where farm_id = $1 and active and category in ('hay','grain','feed','mineral','bedding') order by name`, [fid(c)])).rows;
  const stock = [];
  for (const it of items) {
    const e = await itemEstimate(c.db, it, t);
    stock.push({ id: it.id, name: it.name, category: it.category, unit: it.unit, estimated: e.estimated, status: e.status, days_left: e.days_left });
  }
  const orders = (await c.db.query(
    `select o.id, o.status, o.quantity, o.delivery_date, p.name, p.category, p.unit from orders o join products p on p.id = o.product_id
      where o.farm_id = $1 and o.status in ('requested','confirmed') order by o.delivery_date nulls last`, [fid(c)])).rows
    .map((o) => ({ ...o, delivery_date: iso(o.delivery_date) }));
  // Pâturage : par lot au pré, jours sur la parcelle et charge (déjections par animal, par hectare si la surface est connue)
  const plans = (await c.db.query(
    `select f.lot_id, l.name as lot_name, f.pasture_since, p.id as parcel_id, p.name as parcel_name, p.area_ha from feeding_plans f join lots l on l.id = f.lot_id
       left join parcels p on p.id = f.parcel_id where f.farm_id = $1 and f.pasture`, [fid(c)])).rows;
  // parcelle marquée occupée sans mise au pré enregistrée (ancienne saisie) : on la montre, sans nombre de jours
  const occ = (await c.db.query(
    `select p.lot_id, l.name as lot_name, p.id as parcel_id, p.name as parcel_name, p.area_ha from parcels p join lots l on l.id = p.lot_id
      where p.farm_id = $1 and p.occupation = 'occupied' and p.lot_id is not null`, [fid(c)])).rows;
  for (const o of occ) if (!plans.some((x) => x.lot_id === o.lot_id)) plans.push({ ...o, pasture_since: null });
  const pasture = plans.map((r) => {
    const since = iso(r.pasture_since);
    const elapsed = since ? Math.max(0, Math.round((Date.parse(t) - Date.parse(since)) / 86400000)) : null;
    const herd = animals.filter((a) => a.lot_id === r.lot_id && a.place === 'pasture');
    return { lot_id: r.lot_id, lot_name: r.lot_name, parcel_id: r.parcel_id, parcel_name: r.parcel_name, area_ha: r.area_ha === null ? null : Number(r.area_ha),
      since, days: elapsed === null ? null : elapsed + 1, ...pastureLoad(herd.map((a) => ({ id: a.id, label: a.label, age_days: a.age_days })), elapsed, r.area_ha === null ? null : Number(r.area_ha)) };
  });
  const parcels = (await c.db.query(
    `select p.id, p.name, p.area_ha, p.occupation, p.rest_since, p.lot_id, p.herb, l.name as lot_name from parcels p left join lots l on l.id = p.lot_id where p.farm_id = $1 order by p.name`, [fid(c)])).rows
    .map((p) => ({ ...p, area_ha: p.area_ha === null ? null : Number(p.area_ha), rest_since: iso(p.rest_since),
      rest_days: p.occupation !== 'occupied' && p.rest_since ? Math.max(0, Math.round((Date.parse(t) - Date.parse(iso(p.rest_since)!)) / 86400000)) : null }));
  const fed = (await c.db.query(
    `select distinct lot_id from feeding_events where farm_id = $1 and start_date <= $2 and coalesce(end_date, start_date) >= $2 and lot_id is not null and coalesce(source,'manual') <> 'pasture'`, [fid(c), t])).rows.map((r) => r.lot_id);
  // Litière : déjections estimées des animaux en bergerie (box et infirmerie) depuis le dernier nettoyage
  const cl = (await c.db.query(`select date, kind from barn_cleanings where farm_id = $1 and date <= $2 order by date desc, created_at desc limit 1`, [fid(c), t])).rows[0];
  const mu = (await c.db.query(`select max(date) as d from barn_cleanings where farm_id = $1 and kind = 'mucking' and date <= $2`, [fid(c), t])).rows[0]?.d;
  // retour du pré : lendemain de la dernière journée au pré du lot (la litière compte à partir de là si c'est plus récent)
  const back = new Map((await c.db.query(
    `select lot_id, max(end_date) as d from feeding_events where farm_id = $1 and source = 'pasture' and end_date is not null and lot_id is not null group by lot_id`, [fid(c)])).rows
    .map((r) => { const next = new Date(Date.parse(iso(r.d)!) + 86400000).toISOString().slice(0, 10); return [r.lot_id as string, next > t ? t : next]; }));
  const litter = litterOf(animals.filter((a) => a.place === 'box' || a.watch).map((a) => ({ id: a.id, label: a.label, age_days: a.age_days, since: a.lot_id && a.place === 'box' ? back.get(a.lot_id) ?? null : null })),
    cl ? { date: iso(cl.date)!, kind: cl.kind } : null, iso(mu), t);
  return { animals, stock, orders, pasture, parcels, fed_today: fed, litter, barn: await barnOf(c), today: t };
}));

// ---------- Bergerie par lots : chaque lot dans sa case, placée par l'éleveur ----------
const zWidth = z.enum(['narrow', 'normal', 'wide']);
const zSlot = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('lot'), lot_id: z.string().uuid(), width: zWidth.default('normal') }),
  z.object({ kind: z.literal('empty'), label: z.string().trim().max(30).nullable().optional(), width: zWidth.default('narrow') }),
]);
/** Disposition enregistrée (null = jamais placée) et, pour chaque lot, les aliments de sa ration habituelle. */
async function barnOf(c: Ctx) {
  const lay = (await c.db.query('select slots from barn_layouts where farm_id = $1', [fid(c)])).rows[0];
  const lots = (await c.db.query(
    `select l.id, l.name, f.items, f.times, coalesce(f.pasture, false) as pasture
       from lots l left join feeding_plans f on f.lot_id = l.id and f.farm_id = l.farm_id where l.farm_id = $1 order by l.name`, [fid(c)])).rows;
  return {
    slots: lay ? lay.slots : null,
    lots: lots.map((l) => {
      const items = Array.isArray(l.items) ? l.items : [];
      return {
        id: l.id, name: l.name, pasture: l.pasture, times: l.times ?? [],
        foods: [...new Set(items.map((i: any) => String(i.food)))],
        items: items.map((i: any) => ({ food: i.food, label: i.label, qty: i.qty ?? null, qty_young: i.qty_young ?? null, split: i.split ?? 'lot' })),
      };
    }),
  };
}
herdRouter.get('/barn-layout', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  return barnOf(c);
}));
herdRouter.put('/barn-layout', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(z.object({ slots: z.array(zSlot).max(24) }), c.req.body);
  const ids = new Set((await c.db.query('select id from lots where farm_id = $1', [fid(c)])).rows.map((r) => r.id as string));
  const seen = new Set<string>();
  // lots d'une autre ferme ou en double : ignorés
  const slots = b.slots.filter((s) => s.kind === 'empty' || (ids.has(s.lot_id) && !seen.has(s.lot_id) && !!seen.add(s.lot_id)))
    .map((s) => (s.kind === 'empty' ? { kind: 'empty', label: s.label || null, width: s.width } : s));
  await c.db.query(
    `insert into barn_layouts (farm_id, slots, updated_by, updated_at) values ($1, $2, $3, now())
     on conflict (farm_id) do update set slots = excluded.slots, updated_by = excluded.updated_by, updated_at = now()`,
    [fid(c), JSON.stringify(slots), c.user.id]);
  await audit(c.db, { actor: c.user.id, action: 'barn.layout_saved', resource: 'farm', resourceId: fid(c), farmId: fid(c), ip: c.ip });
  return barnOf(c);
}));

// ---------- Nettoyage de la bergerie (paillage / curage) ----------
const zCleaning = z.object({
  date: zDate,
  kind: z.enum(['bedding', 'mucking']),
  note: zOptText(300),
  // Paille utilisée : sortie de stock facultative
  straw_item_id: z.string().uuid().nullable().optional(),
  straw_qty: z.number().positive().max(10000).nullable().optional(),
});
herdRouter.get('/barn/cleanings', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const { rows } = await c.db.query(
    `select b.id, b.date, b.kind, b.note, b.stock_movement_id, m.quantity as straw_qty, i.name as straw_name, i.unit as straw_unit
       from barn_cleanings b left join stock_movements m on m.id = b.stock_movement_id left join stock_items i on i.id = m.item_id
      where b.farm_id = $1 order by b.date desc, b.created_at desc limit 20`, [fid(c)]);
  return rows.map((r) => ({ ...r, date: iso(r.date), straw_qty: r.straw_qty === null ? null : Number(r.straw_qty) }));
}));
herdRouter.post('/barn/cleanings', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(zCleaning, c.req.body);
  if (b.date > today()) throw bad('date_in_future');
  let movement: string | null = null;
  if (b.straw_item_id && b.straw_qty) {
    const it = (await c.db.query(`select id from stock_items where id = $1 and farm_id = $2 and active`, [b.straw_item_id, fid(c)])).rows[0];
    if (!it) throw bad('stock_item_not_found');
    movement = (await c.db.query(`insert into stock_movements (farm_id, item_id, type, quantity, date, note, author_id) values ($1,$2,'out',$3,$4,$5,$6) returning id`,
      [fid(c), it.id, b.straw_qty, b.date, b.kind === 'mucking' ? 'Curage de la bergerie' : 'Paillage de la bergerie', c.user.id])).rows[0].id;
  }
  const { rows } = await c.db.query(
    `insert into barn_cleanings (farm_id, date, kind, note, stock_movement_id, author_id) values ($1,$2,$3,$4,$5,$6) returning id, date, kind, note, stock_movement_id`,
    [fid(c), b.date, b.kind, b.note, movement, c.user.id]);
  return { ...rows[0], date: iso(rows[0].date) };
}));
herdRouter.delete('/barn/cleanings/:id', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!/^[0-9a-f-]{36}$/i.test(c.req.params.id as string)) throw notFound();
  const cur = (await c.db.query('select * from barn_cleanings where id = $1 and farm_id = $2', [c.req.params.id, fid(c)])).rows[0];
  if (!cur) throw notFound();
  await recordHistory(c.db, { farmId: fid(c), table: 'barn_cleanings', recordId: cur.id, actor: c.user.id, action: 'delete', before: cur });
  if (cur.stock_movement_id) await c.db.query('delete from stock_movements where id = $1 and farm_id = $2', [cur.stock_movement_id, fid(c)]);
  await c.db.query('delete from barn_cleanings where id = $1', [cur.id]);
}));

// ---------- Ajout de plusieurs animaux à la fois (achat d'un lot, série de boucles) ----------
const zBatch = z.object({
  species: z.enum(['ovine', 'caprine']).default('ovine'),
  sex: z.enum(['M', 'F']),
  breed_code: z.string().max(40).nullable().optional(),
  breed_mix: z.array(z.string().max(40)).max(4).nullable().optional(),
  birth_date: zDate.nullable().optional(),
  birth_date_approx: z.boolean().optional(),
  lot_id: z.string().uuid().nullable().optional(),
  origin: z.enum(['born', 'bought']).nullable().optional(),
  entry_date: zDate.nullable().optional(),
  entry_from: zOptText(150),
  purchase_price: z.number().min(0).max(1_000_000).nullable().optional(), // prix par animal
  items: z.array(z.object({ internal_id: z.string().trim().min(1).max(50), official_id: zOptText(50), name: zOptText(100) })).min(1).max(200),
});

herdRouter.post('/animals/batch', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(zBatch, c.req.body);
  const t = today();
  if (b.birth_date && b.birth_date > t) throw bad('birth_in_future');
  if (b.entry_date && b.entry_date > t) throw bad('date_in_future');
  if (b.entry_date && b.birth_date && b.entry_date < b.birth_date) throw bad('entry_before_birth');
  const br = await normalizeBreed(c, b.species, b.breed_code, b.breed_mix);
  if (b.lot_id && !(await c.db.query('select 1 from lots where id = $1 and farm_id = $2', [b.lot_id, fid(c)])).rowCount) throw bad('lot_not_found');
  const ids = b.items.map((i) => i.internal_id), offs = b.items.map((i) => i.official_id).filter((x): x is string => !!x);
  const dupIn = (xs: string[]) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];
  if (dupIn(ids).length) throw bad('internal_id_duplicate', { ids: dupIn(ids) });
  if (dupIn(offs).length) throw bad('official_id_duplicate', { ids: dupIn(offs) });
  const taken = await c.db.query('select internal_id from animals where farm_id = $1 and internal_id = any($2::text[])', [fid(c), ids]);
  if (taken.rowCount) throw conflict('internal_id_taken', { ids: taken.rows.map((r) => r.internal_id) });
  if (offs.length) {
    const tk = await c.db.query('select official_id from animals where farm_id = $1 and official_id = any($2::text[])', [fid(c), offs]);
    if (tk.rowCount) throw conflict('official_id_taken', { ids: tk.rows.map((r) => r.official_id) });
  }
  const created: string[] = [];
  for (const it of b.items) {
    const { rows } = await c.db.query(
      `insert into animals (farm_id, internal_id, official_id, name, sex, species, birth_date, birth_date_approx, breed_code, lot_id, origin, entry_date, entry_from, status, breed_mix, purchase_price)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'active',$14,$15) returning id`,
      [fid(c), it.internal_id, it.official_id, it.name, b.sex, b.species, b.birth_date ?? null, !!(b.birth_date && b.birth_date_approx), br.breed_code,
       b.lot_id ?? null, b.origin ?? null, b.entry_date ?? null, b.entry_from, br.breed_mix, b.origin === 'bought' ? b.purchase_price ?? null : null]);
    created.push(rows[0].id);
  }
  await audit(c.db, { actor: c.user.id, action: 'animal.batch_created', resource: 'animal', resourceId: created[0], farmId: fid(c), details: { n: created.length }, ip: c.ip });
  return { created: created.length, ids: created };
}));

// ---------- Changer de lot (plusieurs animaux) ----------
const zIds = z.array(z.string().uuid()).min(1).max(500);
async function activeAnimals(c: Ctx, ids: string[]) {
  const { rows } = await c.db.query('select * from animals where farm_id = $1 and id = any($2::uuid[])', [fid(c), ids]);
  if (rows.length !== new Set(ids).size) throw bad('animal_not_found');
  return rows;
}

herdRouter.patch('/animals/lot', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(z.object({ ids: zIds, lot_id: z.string().uuid().nullable() }), c.req.body);
  if (b.lot_id && !(await c.db.query('select 1 from lots where id = $1 and farm_id = $2', [b.lot_id, fid(c)])).rowCount) throw bad('lot_not_found');
  const before = await activeAnimals(c, b.ids);
  for (const a of before) {
    if (a.lot_id === b.lot_id) continue;
    const { rows } = await c.db.query('update animals set lot_id = $2, updated_at = now() where id = $1 returning *', [a.id, b.lot_id]);
    await recordHistory(c.db, { farmId: fid(c), table: 'animals', recordId: a.id, actor: c.user.id, action: 'update', before: a, after: rows[0] });
  }
  return { updated: before.filter((a) => a.lot_id !== b.lot_id).length };
}));

// ---------- Sortie du cheptel : vente (élevage / boucherie), mort, réforme ----------
const KIND_STATUS = { sale_breeding: 'sold', sale_slaughter: 'sold', dead: 'dead', culled: 'culled' } as const;
const TXT = {
  fr: { sale_breeding: 'Vendu(e) pour l’élevage', sale_slaughter: 'Vendu(e) pour la boucherie', dead: 'Mort(e)', culled: 'Réformé(e)', cause: 'cause',
    disease: 'maladie', accident: 'accident', lambing: 'mise bas', predator: 'prédateur / chien', unknown: 'inconnue', death: 'Mort de l’animal' },
  en: { sale_breeding: 'Sold for breeding', sale_slaughter: 'Sold for slaughter', dead: 'Dead', culled: 'Culled', cause: 'cause',
    disease: 'disease', accident: 'accident', lambing: 'lambing', predator: 'predator / dog', unknown: 'unknown', death: 'Death of the animal' },
};
const zExit = z.object({
  ids: zIds,
  kind: z.enum(['sale_breeding', 'sale_slaughter', 'dead', 'culled']),
  date: zDate,
  buyer: zOptText(150),
  price: z.number().min(0).max(1_000_000).nullable().optional(),
  death_cause: z.enum(['disease', 'accident', 'lambing', 'predator', 'unknown']).nullable().optional(),
  note: zOptText(500),
});

herdRouter.post('/animals/exit', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(zExit, c.req.body);
  if (b.date > today()) throw bad('date_in_future');
  const animals = await activeAnimals(c, b.ids);
  if (animals.some((a) => a.status !== 'active')) throw conflict('animal_not_active', { ids: animals.filter((a) => a.status !== 'active').map((a) => a.internal_id) });
  const early = animals.filter((a) => a.birth_date && iso(a.birth_date)! > b.date);
  if (early.length) throw bad('exit_before_birth', { ids: early.map((a) => a.internal_id) });
  if (b.kind === 'sale_slaughter') {
    // Délai d'attente viande en cours à la date de sortie : vente pour la boucherie impossible
    const w = await c.db.query(
      `select a.id, coalesce(a.name, a.internal_id) as animal, max(h.date + coalesce(h.duration_days, 1) - 1 + h.withdrawal_days) as until
         from health_events h join animals a on a.id = h.animal_id
        where h.farm_id = $1 and h.animal_id = any($2::uuid[]) and h.withdrawal_days > 0
          and h.date + coalesce(h.duration_days, 1) - 1 + h.withdrawal_days >= $3::date group by a.id`, [fid(c), b.ids, b.date]);
    if (w.rowCount) throw conflict('withdrawal_active', { animals: w.rows.map((r) => ({ id: r.id, animal: r.animal, until: iso(r.until) })) });
  }
  const L = TXT[c.user.lang === 'en' ? 'en' : 'fr'];
  const cause = b.kind === 'dead' ? b.death_cause ?? null : null;
  const reason = [L[b.kind], cause ? `${L.cause} : ${L[cause]}` : null, b.buyer, b.note].filter(Boolean).join(' — ').slice(0, 300);
  const healthIds: string[] = [];
  for (const a of animals) {
    const { rows } = await c.db.query(
      `update animals set status = $2, exit_date = $3, exit_reason = $4, exit_kind = $5, exit_buyer = $6, exit_price = $7, death_cause = $8, updated_at = now()
        where id = $1 returning *`,
      [a.id, KIND_STATUS[b.kind], b.date, reason, b.kind, b.kind.startsWith('sale') ? b.buyer : null, b.kind.startsWith('sale') ? b.price ?? null : null, cause]);
    await recordHistory(c.db, { farmId: fid(c), table: 'animals', recordId: a.id, actor: c.user.id, action: 'update', before: a, after: rows[0], reason });
    // Cause de la mort versée à l'historique santé (simple constat, sans diagnostic)
    if (cause) {
      const ev = await c.db.query(
        `insert into health_events (farm_id, animal_id, date, type, symptoms, diagnosis_status, note, author_id, resolved_at)
         values ($1,$2,$3,'observation',$4,'none',$5,$6,$3) returning id`,
        [fid(c), a.id, b.date, `${L.death} — ${L.cause} : ${L[cause]}`, b.note, c.user.id]);
      healthIds.push(ev.rows[0].id);
    }
  }
  await audit(c.db, { actor: c.user.id, action: 'animal.exited', resource: 'animal', resourceId: animals[0].id, farmId: fid(c), details: { n: animals.length, kind: b.kind }, ip: c.ip });
  return { exited: animals.length, health_ids: healthIds };
}));

/** « Annuler » juste après une sortie : les animaux reviennent au cheptel, la cause de mort versée à la santé est retirée. */
const zExitUndo = z.object({ ids: zIds, health_ids: z.array(z.string().uuid()).max(500).optional().default([]) });
herdRouter.post('/animals/exit/undo', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(zExitUndo, c.req.body);
  const animals = await activeAnimals(c, b.ids);
  if (animals.some((a) => a.status === 'active')) throw conflict('animal_active', { ids: animals.filter((a) => a.status === 'active').map((a) => a.internal_id) });
  // Un animal déjà repris par l'acheteur ne revient pas ; un transfert en attente est annulé
  const tr = await c.db.query(
    `select a.internal_id, t.status from animal_transfer_items i join animal_transfers t on t.id = i.transfer_id join animals a on a.id = i.animal_id
      where i.animal_id = any($1::uuid[]) and t.status in ('pending','accepted')`, [b.ids]);
  if (tr.rows.some((r) => r.status === 'accepted')) throw conflict('animal_transferred', { ids: tr.rows.filter((r) => r.status === 'accepted').map((r) => r.internal_id) });
  if (tr.rowCount) await c.db.query(
    `update animal_transfers set status = 'cancelled', decided_at = now(), decided_by = $2
      where status = 'pending' and id in (select transfer_id from animal_transfer_items where animal_id = any($1::uuid[]))`, [b.ids, c.user.id]);
  for (const a of animals) {
    const { rows } = await c.db.query(
      `update animals set status = 'active', exit_date = null, exit_reason = null, exit_kind = null, exit_buyer = null, exit_price = null, death_cause = null, updated_at = now()
        where id = $1 returning *`, [a.id]);
    await recordHistory(c.db, { farmId: fid(c), table: 'animals', recordId: a.id, actor: c.user.id, action: 'update', before: a, after: rows[0], reason: 'undo' });
  }
  if (b.health_ids.length) {
    const del = await c.db.query(
      `delete from health_events where farm_id = $1 and id = any($2::uuid[]) and animal_id = any($3::uuid[]) and type = 'observation' returning *`, [fid(c), b.health_ids, b.ids]);
    for (const r of del.rows) await recordHistory(c.db, { farmId: fid(c), table: 'health_events', recordId: r.id, actor: c.user.id, action: 'delete', before: r, reason: 'undo' });
  }
  await audit(c.db, { actor: c.user.id, action: 'animal.exit_undone', resource: 'animal', resourceId: animals[0].id, farmId: fid(c), details: { n: animals.length }, ip: c.ip });
  return { restored: animals.length };
}));
