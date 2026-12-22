import { Router } from 'express';
import { z } from 'zod';
import { h, parse, farmAccess, today, zDate, type Ctx } from '../http.js';
import { bad, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { getSetting } from '../db.js';
import { addDays, sortWeighings, weightAtAge, type Weighing } from '../lib/indicators.js';
import { campaignKpis, campaignOf, campaignYears, type EweData } from '../lib/ewes.js';
import {
  buildLedger, isSale, lotLines, salesIn, soldAnimal, soldSummary, startOf,
  type Cost, type Income, type MAnimal, type Move,
} from '../lib/margins.js';
import { GOAL_CODES, GOAL_SPEC, MONEY_GOALS, WEIGHT_AGES, mergeGoals, progress, type GoalCode, type Goals } from '../lib/goals.js';
import { financeAccess } from './finance.js';
import { loadFlock } from './ewes.js';

/** L'argent par lot (marges, rapport d'un animal vendu) et objectifs de l'élevage. */
export const marginsRouter = Router({ mergeParams: true });
const fid = (c: Ctx) => c.req.params.farmId as string;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d === null || d === undefined ? null : String(d).slice(0, 10));
const zPeriod = z.object({ from: zDate, to: zDate, share: z.enum(['0', '1']).optional() })
  .refine((v) => v.to >= v.from, { message: 'end_before_start', path: ['to'] })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86400000 <= 3 * 366, { message: 'period_too_long', path: ['to'] });
const r2 = (x: number) => Math.round(x * 100) / 100;

const FEED_CATS: Record<string, Cost['kind']> = { feed: 'feed', health: 'health', animals: 'purchase' };

/** Tout ce qu'il faut pour compter l'argent de l'élevage sur une période. */
async function loadMoney(c: Ctx, from: string, to: string) {
  const f = fid(c);
  const animals: MAnimal[] = (await c.db.query(
    `select id, internal_id, name, sex, birth_date::text as birth_date, entry_date::text as entry_date, created_at::date::text as created, lot_id, status,
            exit_date::text as exit_date, exit_kind, exit_price::float as exit_price, exit_buyer, purchase_price::float as purchase_price
       from animals where farm_id = $1`, [f])).rows;
  const moves: Move[] = (await c.db.query(
    'select animal_id, from_lot, to_lot, date::text as date from animal_lot_moves where farm_id = $1 order by date, id', [f])).rows;
  const lots: { id: string; name: string }[] = (await c.db.query('select id, name from lots where farm_id = $1 order by name', [f])).rows;
  const costs: Cost[] = [];
  const feed = (await c.db.query(
    `select lot_id, animal_id, cost_eur::float as cost, start_date::text as s, coalesce(end_date, start_date)::text as e from feeding_events
      where farm_id = $1 and cost_eur > 0`, [f])).rows;
  for (const r of feed) costs.push({ lot_id: r.lot_id, animal_id: r.animal_id, kind: 'feed', amount: r.cost, from: r.s, to: r.e });
  const fin = (await c.db.query(
    `select kind, category, amount::float as amount, date::text as date, lot_id from finance_entries where farm_id = $1`, [f])).rows;
  const incomes: Income[] = [];
  let common = 0;
  for (const r of fin) {
    if (r.kind === 'expense' && r.lot_id) costs.push({ lot_id: r.lot_id, animal_id: null, kind: FEED_CATS[r.category] ?? 'other', amount: r.amount, from: r.date, to: r.date });
    else if (r.kind === 'income' && r.lot_id) incomes.push({ lot_id: r.lot_id, amount: r.amount, date: r.date });
    else if (r.kind === 'expense' && r.category !== 'animals' && r.date >= from && r.date <= to) common += r.amount;
  }
  for (const a of animals) if (a.purchase_price && a.purchase_price > 0) costs.push({ lot_id: null, animal_id: a.id, kind: 'purchase', amount: a.purchase_price, from: startOf(a), to: startOf(a) });
  const L = buildLedger(animals, moves, costs, from, to);
  const missing = {
    sales_no_price: animals.filter((a) => isSale(a.exit_kind) && a.exit_date && a.exit_date >= from && a.exit_date <= to && a.exit_price === null).length,
    feed_no_cost: (await c.db.query(
      `select count(*)::int n from feeding_events where farm_id = $1 and cost_eur is null and coalesce(source,'manual') <> 'pasture' and start_date between $2 and $3`,
      [f, from, to])).rows[0].n as number,
  };
  return { animals, lots, L, incomes, common: r2(common), missing };
}

async function weighingsOf(c: Ctx, ids: string[]) {
  const by = new Map<string, Weighing[]>();
  if (!ids.length) return { by, birth: new Map<string, number>() };
  const ws = (await c.db.query(
    `select animal_id, date::text as date, weight_kg::float as weight_kg from weighings where farm_id = $1 and animal_id = any($2::uuid[]) order by date`, [fid(c), ids])).rows;
  for (const w of ws) { if (!by.has(w.animal_id)) by.set(w.animal_id, []); by.get(w.animal_id)!.push(w); }
  const b = (await c.db.query(`select animal_id, birth_weight_kg::float as kg from births where farm_id = $1 and animal_id = any($2::uuid[]) and birth_weight_kg > 0`, [fid(c), ids])).rows;
  return { by, birth: new Map<string, number>(b.map((r) => [r.animal_id, r.kg])) };
}

marginsRouter.get('/finance/lots', h(async (c) => {
  await financeAccess(c);
  const p = parse(zPeriod, c.req.query);
  const share = p.share === '1';
  const m = await loadMoney(c, p.from, p.to);
  const lines = lotLines(m.animals, m.lots, m.L, m.incomes, m.common, share, p.from, p.to);
  const sales = lines.reduce((s, l) => s + l.sales, 0), costs = lines.reduce((s, l) => s + l.cost_total, 0);
  const margin = sales - costs;
  return {
    period: { from: p.from, to: p.to }, share,
    totals: { sales: r2(sales), costs: r2(costs), margin: r2(margin), common: m.common, after_common: r2(margin - m.common) },
    lots: lines, missing: m.missing, notice: 'descriptive_only',
  };
}));

marginsRouter.get('/finance/lots/:lotId', h(async (c) => {
  await financeAccess(c);
  const p = parse(zPeriod, c.req.query);
  const share = p.share === '1';
  const lotId = c.req.params.lotId === 'none' ? null : (c.req.params.lotId as string);
  if (lotId !== null && !/^[0-9a-f-]{36}$/i.test(lotId)) throw notFound();
  const m = await loadMoney(c, p.from, p.to);
  const lot = lotId === null ? null : m.lots.find((l) => l.id === lotId);
  if (lotId !== null && !lot) throw notFound();
  const line = lotLines(m.animals, m.lots, m.L, m.incomes, m.common, share, p.from, p.to).find((l) => l.id === lotId) ?? null;
  const sold = salesIn(m.animals, m.L, p.from, p.to).filter((s) => s.lot === lotId).map((s) => s.a);
  const t = today();
  const present = m.animals.filter((a) => a.status === 'active' && (m.L.segs.get(a.id) ?? []).some((s) => s.lot === lotId && s.start <= t && s.end === null));
  const w = await weighingsOf(c, sold.map((a) => a.id));
  const list = sold.map((a) => soldAnimal(a, m.L, w.by.get(a.id) ?? [], w.birth.get(a.id) ?? null, m.common, share));
  const presentCost = present.reduce((s, a) => { const x = m.L.life.get(a.id); return s + (x ? x.feed + x.health + x.other + x.purchase : 0); }, 0);
  return {
    lot: { id: lotId, name: lot?.name ?? null }, period: { from: p.from, to: p.to }, share,
    all: line, sold: soldSummary(list),
    present: { n: present.length, costs: r2(presentCost), per_head: present.length ? r2(presentCost / present.length) : null },
    missing: m.missing, notice: 'descriptive_only',
  };
}));

/** Ce qu'un animal vendu a rapporté, comparé aux animaux vendus du même lot la même année. */
marginsRouter.get('/finance/animals/:id/report', h(async (c) => {
  await financeAccess(c);
  const id = c.req.params.id as string;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const a0 = (await c.db.query('select exit_kind, exit_date::text as d from animals where id = $1 and farm_id = $2', [id, fid(c)])).rows[0];
  if (!a0) throw notFound();
  if (!isSale(a0.exit_kind) || !a0.d) return { sold: false };
  const from = `${a0.d.slice(0, 4)}-01-01`, to = `${a0.d.slice(0, 4)}-12-31`;
  const m = await loadMoney(c, from, to);
  const a = m.animals.find((x) => x.id === id)!;
  const lotOf = salesIn(m.animals, m.L, from, to);
  const myLot = lotOf.find((s) => s.a.id === id)?.lot ?? null;
  const peers = lotOf.filter((s) => s.lot === myLot).map((s) => s.a);
  const w = await weighingsOf(c, peers.map((x) => x.id));
  const all = peers.map((x) => soldAnimal(x, m.L, w.by.get(x.id) ?? [], w.birth.get(x.id) ?? null, m.common, false));
  const me = all.find((x) => x.id === id)!;
  const sum = soldSummary(all);
  const names = new Map(m.lots.map((l) => [l.id, l.name]));
  return {
    sold: true, me: { ...me, stays: me.stays.map((s) => ({ ...s, lot_name: s.lot ? names.get(s.lot) ?? null : null })) },
    lot: { id: myLot, name: myLot ? names.get(myLot) ?? null : null },
    peers: { n: sum.priced, mean: sum.per_sold, min: sum.margins.min, max: sum.margins.max, gmq: sum.gmq, feed_per_kg: sum.feed_per_kg, price_per_kg: sum.price_per_kg },
    missing_price: a.exit_price === null, notice: 'descriptive_only',
  };
}));

// ---------- Objectifs ----------
async function loadGoals(c: Ctx): Promise<Goals> {
  const r = (await c.db.query('select goals from farm_goals where farm_id = $1', [fid(c)])).rows[0];
  return mergeGoals(r?.goals);
}
async function canFinance(c: Ctx) {
  try { await financeAccess(c); return true; } catch { return false; }
}

/** Valeurs des indicateurs suivis : reproduction pour une campagne, croissance et argent sur 12 mois. */
async function measure(c: Ctx, goals: Goals, money: boolean, flock: Awaited<ReturnType<typeof loadFlock>>, year: number | null, from: string, to: string) {
  const data: EweData[] = flock.list.map((x) => ({ ewe: x.ewe, events: x.events, lambings: x.lambings }));
  const k = year === null ? null : campaignKpis(year, data);
  const out: Partial<Record<GoalCode, { value: number | null; num?: number; den?: number; n?: number; above?: number }>> = {};
  out.weaned_per_ewe = { value: k?.productivity.value ?? null, num: k?.productivity.num, den: k?.productivity.den };
  out.fertility = { value: k?.fertility.value === null || !k ? null : r2(k.fertility.value * 100), num: k?.fertility.num, den: k?.fertility.den };
  out.lamb_mortality = { value: k?.mortality.value === null || !k ? null : r2(k.mortality.value * 100), num: k?.mortality.num, den: k?.mortality.den };
  // poids à un âge : agneaux nés dans la campagne
  const age = goals.weight_at.age ?? 120;
  const maxGap = await getSetting<number>(c.db, 'interpolation_max_gap_days', 30);
  const lambs = flock.list.flatMap((x) => x.lambings.filter((l) => year !== null && campaignOf(l.date) === year).flatMap((l) => l.lambs.map((b) => ({ id: b.id, birth: l.date }))));
  const w = await weighingsOf(c, lambs.map((l) => l.id));
  const ws = lambs.map((l) => weightAtAge(l.birth, w.by.get(l.id) ?? [], age, maxGap)).filter((v): v is number => v !== null);
  out.weight_at = { value: ws.length ? Math.round((ws.reduce((s, v) => s + v, 0) / ws.length) * 10) / 10 : null, n: ws.length, above: ws.filter((v) => v >= goals.weight_at.target).length };
  if (money) {
    const m = await loadMoney(c, from, to);
    const sold = salesIn(m.animals, m.L, from, to).map((s) => s.a);
    const sw = await weighingsOf(c, m.animals.map((a) => a.id));
    const sum = soldSummary(sold.map((a) => soldAnimal(a, m.L, sw.by.get(a.id) ?? [], sw.birth.get(a.id) ?? null, m.common, false)));
    out.margin_per_sold = { value: sum.per_sold, n: sum.priced };
    // aliment de la période / poids gagné dans la période (première → dernière pesée de la période)
    let gain = 0;
    for (const a of m.animals) {
      const s = sortWeighings((sw.by.get(a.id) ?? []).filter((x) => x.date >= from && x.date <= to));
      if (s.length >= 2 && s[s.length - 1].weight_kg > s[0].weight_kg) gain += s[s.length - 1].weight_kg - s[0].weight_kg;
    }
    let feedCost = 0;
    for (const v of m.L.lotPeriod.values()) feedCost += v.feed;
    out.feed_per_kg = { value: gain > 0 && feedCost > 0 ? r2(feedCost / gain) : null };
    const lines = lotLines(m.animals, m.lots, m.L, m.incomes, m.common, false, from, to);
    out.farm_margin = { value: r2(lines.reduce((s, l) => s + l.margin, 0) - m.common) };
  }
  return out;
}

marginsRouter.get('/goals', h(async (c) => {
  const role = await farmAccess(c, fid(c), 'read');
  const money = await canFinance(c);
  const goals = await loadGoals(c);
  const flock = await loadFlock(c);
  const t = flock.t;
  const years = campaignYears(flock.list.map((x) => ({ ewe: x.ewe, events: x.events, lambings: x.lambings })));
  const cutoff = +addDays(t, -150).slice(0, 4) - (+addDays(t, -150).slice(5, 7) >= 9 ? 0 : 1);
  const q = Number(c.req.query.campaign);
  const year = Number.isInteger(q) && years.includes(q) ? q : years.find((y) => y <= cutoff) ?? years[0] ?? null;
  const from = addDays(t, -364), pFrom = addDays(t, -729), pTo = addDays(t, -365);
  const now = await measure(c, goals, money, flock, year, from, t);
  const before = await measure(c, goals, money, flock, year === null ? null : years.includes(year - 1) ? year - 1 : null, pFrom, pTo);
  const items = GOAL_CODES.filter((k) => money || !MONEY_GOALS.includes(k)).map((k) => {
    const g = goals[k], v = now[k] ?? { value: null };
    return { code: k, ...g, ...GOAL_SPEC[k], current: v, ...progress(k, v.value, g.target), previous: (before[k] ?? { value: null }).value };
  });
  const on = items.filter((i) => i.on);
  const prevReached = on.filter((i) => progress(i.code, i.previous, i.target).reached).length;
  return {
    campaign: year, campaigns: years, period: { from, to: t }, can_edit: role === 'owner' || role === 'collaborator', money, ages: WEIGHT_AGES,
    goals: items, reached: on.filter((i) => i.reached).length, total: on.length, previous_reached: prevReached,
    notice: 'descriptive_only',
  };
}));

const zGoal = z.object({ on: z.boolean(), target: z.number().finite(), age: z.number().int().optional() });
marginsRouter.put('/goals', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(z.object(Object.fromEntries(GOAL_CODES.map((k) => [k, zGoal.optional()]))), c.req.body) as Partial<Record<GoalCode, { on: boolean; target: number; age?: number }>>;
  for (const k of GOAL_CODES) {
    const g = b[k];
    if (!g) continue;
    const sp = GOAL_SPEC[k];
    if (g.target < sp.min || g.target > sp.max) throw bad('goal_out_of_range', { code: k });
    if (g.age !== undefined && (k !== 'weight_at' || !WEIGHT_AGES.includes(g.age))) throw bad('goal_age');
  }
  // un membre sans accès aux comptes garde les objectifs d'argent tels quels
  const cur = await loadGoals(c);
  const money = await canFinance(c);
  const next = mergeGoals({ ...cur, ...Object.fromEntries(Object.entries(b).filter(([k]) => money || !MONEY_GOALS.includes(k as GoalCode))) });
  await c.db.query(
    `insert into farm_goals (farm_id, goals, updated_by) values ($1,$2,$3)
     on conflict (farm_id) do update set goals = excluded.goals, updated_by = excluded.updated_by, updated_at = now()`, [fid(c), JSON.stringify(next), c.user.id]);
  await audit(c.db, { actor: c.user.id, action: 'goals.updated', resource: 'farm', resourceId: fid(c), farmId: fid(c), ip: c.ip });
  return { goals: next };
}));
