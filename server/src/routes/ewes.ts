import { Router } from 'express';
import { z } from 'zod';
import { h, parse, farmAccess, zOptText, today, type Ctx } from '../http.js';
import { bad, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { getSetting } from '../db.js';
import { addDays, type Weighing } from '../lib/indicators.js';
import {
  activeReasons, buildLambings, campaignKpis, campaignYears, careerOf, CRITERIA_CODES, healthOf, herdMedians, mergeCriteria, reasonsFor,
  type Criteria, type EweData, type HealthRow, type Kid, type ReproEv,
} from '../lib/ewes.js';

/** Productivité des mères : carrière, brebis à examiner selon les critères de l'éleveur, indicateurs de reproduction. */
export const ewesRouter = Router({ mergeParams: true });
const fid = (c: Ctx) => c.req.params.farmId as string;

const group = <T extends Record<string, any>>(rows: T[], key: keyof T) => {
  const m = new Map<string, T[]>();
  for (const r of rows) { const k = r[key] as string; if (!m.has(k)) m.set(k, []); m.get(k)!.push(r); }
  return m;
};

/** Charge en une fois tout ce qu'il faut pour les brebis de l'élevage (y compris sorties, pour les campagnes passées). */
export async function loadFlock(c: Ctx) {
  const f = fid(c), t = today();
  const maxGap = await getSetting<number>(c.db, 'interpolation_max_gap_days', 30);
  const ewes = (await c.db.query(
    `select a.id, a.internal_id, a.name, a.breed_code, a.birth_date::text as birth_date, a.status, a.species, l.name as lot_name
       from animals a left join lots l on l.id = a.lot_id where a.farm_id = $1 and a.sex = 'F'`, [f])).rows;
  const ev: ReproEv[] = (await c.db.query(
    `select ewe_id, type, date::text as date, born_alive, born_dead, weaned from repro_events where farm_id = $1 order by date`, [f])).rows;
  const kids: Kid[] = (await c.db.query(
    `select a.id, a.dam_id, a.internal_id, a.name, a.sex, a.birth_date::text as birth_date, a.status, a.exit_date::text as exit_date, b.birth_weight_kg::float as birth_weight_kg
       from animals a left join births b on b.animal_id = a.id where a.farm_id = $1 and a.dam_id is not null`, [f])).rows;
  const ws = (await c.db.query(
    `select w.animal_id, w.date::text as date, w.weight_kg::float as weight_kg from weighings w join animals a on a.id = w.animal_id
      where w.farm_id = $1 and a.dam_id is not null order by w.date`, [f])).rows;
  const since = addDays(t, -730);
  const hr: HealthRow[] = [
    ...(await c.db.query(`select animal_id, date::text as date, famacha, bcs::float as bcs, 'exam' as kind from parasite_exams where farm_id = $1 and date >= $2`, [f, since])).rows,
    ...(await c.db.query(
      `select animal_id, date::text as date, famacha, body_condition::float as bcs, 'event' as kind, treatment_kind, body_zone from health_events where farm_id = $1 and date >= $2`, [f, since])).rows,
  ];
  const evBy = group(ev, 'ewe_id'), kidsBy = group(kids, 'dam_id'), hBy = group(hr, 'animal_id');
  const wsBy = new Map<string, Weighing[]>();
  for (const w of ws) { if (!wsBy.has(w.animal_id)) wsBy.set(w.animal_id, []); wsBy.get(w.animal_id)!.push(w); }
  const list = ewes.map((e) => {
    const events = evBy.get(e.id) ?? [];
    const lambings = buildLambings(events, kidsBy.get(e.id) ?? [], wsBy, t, maxGap);
    return { ewe: e, events, lambings, career: careerOf(e, events, lambings, t), health: healthOf(hBy.get(e.id) ?? [], t) };
  });
  // médianes de l'élevage : brebis présentes ayant déjà mis bas
  const medians = herdMedians(list.filter((x) => x.ewe.status === 'active'));
  return { list, medians, t };
}

async function loadCriteria(c: Ctx): Promise<Criteria> {
  const r = (await c.db.query('select criteria from ewe_criteria where farm_id = $1', [fid(c)])).rows[0];
  return mergeCriteria(r?.criteria);
}
/** Une brebis devient « à examiner » à partir de 8 mois, ou dès un événement de reproduction. */
const isAdult = (x: { ewe: any; events: ReproEv[]; lambings: unknown[] }, t: string) =>
  x.ewe.status === 'active' && (x.lambings.length > 0 || x.events.some((e) => e.type === 'mating') || (x.ewe.birth_date && x.ewe.birth_date <= addDays(t, -240)));

function evaluate(flock: Awaited<ReturnType<typeof loadFlock>>, cr: Criteria) {
  const adults = flock.list.filter((x) => isAdult(x, flock.t));
  const rows = adults.map((x) => ({ x, all: reasonsFor(x.ewe, x.career, x.health, x.lambings, cr, flock.medians, flock.t) }));
  const counts = Object.fromEntries(CRITERIA_CODES.map((k) => [k, rows.filter((r) => r.all.some((a) => a.code === k)).length]));
  const flagged = rows.map((r) => ({ ...r, reasons: activeReasons(r.all, cr) })).filter((r) => r.reasons.length);
  return { adults: adults.length, counts, flagged };
}

const summary = (x: any) => ({
  id: x.ewe.id, internal_id: x.ewe.internal_id, name: x.ewe.name, breed_code: x.ewe.breed_code, birth_date: x.ewe.birth_date, lot_name: x.ewe.lot_name, species: x.ewe.species,
  n_lambings: x.career.n_lambings, weaned: x.career.weaned, nursing: x.career.nursing, weaned_per_year: x.career.weaned_per_year, matings: x.career.matings,
});

ewesRouter.get('/repro/ewes/:id/career', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const flock = await loadFlock(c);
  const x = flock.list.find((e) => e.ewe.id === c.req.params.id);
  if (!x) throw notFound('animal_not_found');
  const cr = await loadCriteria(c);
  const reasons = isAdult(x, flock.t) ? activeReasons(reasonsFor(x.ewe, x.career, x.health, x.lambings, cr, flock.medians, flock.t), cr) : [];
  const keep = (await c.db.query('select until::text as until, reason from ewe_keeps where farm_id = $1 and ewe_id = $2 and until >= $3', [fid(c), x.ewe.id, flock.t])).rows[0] ?? null;
  return { career: x.career, lambings: [...x.lambings].reverse(), health: x.health, medians: flock.medians, reasons, keep, notice: 'descriptive_only' };
}));

ewesRouter.get('/repro/review', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const [flock, cr] = [await loadFlock(c), await loadCriteria(c)];
  const ev = evaluate(flock, cr);
  const keeps = new Map((await c.db.query('select ewe_id, until::text as until, reason, codes from ewe_keeps where farm_id = $1 and until >= $2', [fid(c), flock.t])).rows.map((k) => [k.ewe_id, k]));
  const items: any[] = [], kept: any[] = [];
  for (const r of ev.flagged) {
    const k = keeps.get(r.x.ewe.id);
    const row = { ...summary(r.x), reasons: r.reasons, keep: k ? { until: k.until, reason: k.reason } : null };
    // gardée : ne revient que si un critère nouveau apparaît
    if (k && r.reasons.every((x) => (k.codes as string[]).includes(x.code))) kept.push(row); else items.push(row);
  }
  items.sort((a, b) => b.reasons.length - a.reasons.length || a.internal_id.localeCompare(b.internal_id));
  return { criteria: cr, counts: ev.counts, adults: ev.adults, medians: flock.medians, items, kept, notice: 'descriptive_only' };
}));

const zCriteria = z.object({
  no_weaned: z.object({ on: z.boolean(), months: z.number().int().min(3).max(36) }),
  light_lambs: z.object({ on: z.boolean(), pct: z.number().int().min(50).max(100) }),
  long_interval: z.object({ on: z.boolean(), months: z.number().int().min(6).max(24) }),
  famacha: z.object({ on: z.boolean(), count: z.number().int().min(1).max(6) }),
  mastitis: z.object({ on: z.boolean() }),
  lameness: z.object({ on: z.boolean(), count: z.number().int().min(1).max(6) }),
  age: z.object({ on: z.boolean(), years: z.number().int().min(3).max(15) }),
});

/** Aperçu pendant le réglage : combien de brebis chaque critère ferait apparaître. */
ewesRouter.post('/repro/review/preview', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const cr = parse(zCriteria, c.req.body) as Criteria;
  const ev = evaluate(await loadFlock(c), cr);
  return { counts: ev.counts, flagged: ev.flagged.length, adults: ev.adults };
}));

ewesRouter.put('/repro/criteria', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const cr = parse(zCriteria, c.req.body);
  await c.db.query(
    `insert into ewe_criteria (farm_id, criteria, updated_by) values ($1,$2,$3)
     on conflict (farm_id) do update set criteria = excluded.criteria, updated_by = excluded.updated_by, updated_at = now()`, [fid(c), cr, c.user.id]);
  await audit(c.db, { actor: c.user.id, action: 'ewe_criteria.updated', resource: 'ewe_criteria', farmId: fid(c), details: cr, ip: c.ip });
  return { criteria: mergeCriteria(cr) };
}));

const zKeep = z.object({ ewe_id: z.string().uuid(), months: z.union([z.literal(3), z.literal(6), z.literal(12)]), reason: zOptText(300) });
ewesRouter.post('/repro/keeps', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(zKeep, c.req.body);
  const flock = await loadFlock(c);
  const x = flock.list.find((e) => e.ewe.id === b.ewe_id);
  if (!x || x.ewe.status !== 'active') throw bad('ewe_not_found');
  const cr = await loadCriteria(c);
  const codes = activeReasons(reasonsFor(x.ewe, x.career, x.health, x.lambings, cr, flock.medians, flock.t), cr).map((r) => r.code);
  const d = new Date(flock.t + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + b.months);
  const until = d.toISOString().slice(0, 10);
  await c.db.query(
    `insert into ewe_keeps (farm_id, ewe_id, until, reason, codes, created_by) values ($1,$2,$3,$4,$5,$6)
     on conflict (farm_id, ewe_id) do update set until = excluded.until, reason = excluded.reason, codes = excluded.codes, created_by = excluded.created_by, created_at = now()`,
    [fid(c), b.ewe_id, until, b.reason, codes, c.user.id]);
  await audit(c.db, { actor: c.user.id, action: 'ewe.kept', resource: 'animal', resourceId: b.ewe_id, farmId: fid(c), details: { until, codes }, ip: c.ip });
  return { until };
}));

ewesRouter.delete('/repro/keeps/:eweId', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  await c.db.query('delete from ewe_keeps where farm_id = $1 and ewe_id = $2', [fid(c), c.req.params.eweId]);
  await audit(c.db, { actor: c.user.id, action: 'ewe.keep_removed', resource: 'animal', resourceId: c.req.params.eweId as string, farmId: fid(c), ip: c.ip });
  return { ok: true };
}));

/** Indicateurs de reproduction d'une campagne (luttes de septembre à août) et de la précédente. */
ewesRouter.get('/repro/kpis', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const flock = await loadFlock(c);
  const data: EweData[] = flock.list.map((x) => ({ ewe: x.ewe, events: x.events, lambings: x.lambings }));
  const years = campaignYears(data);
  const q = Number(c.req.query.campaign);
  const cutoff = +addDays(flock.t, -150).slice(0, 4) - (+addDays(flock.t, -150).slice(5, 7) >= 9 ? 0 : 1);
  const year = Number.isInteger(q) && years.includes(q) ? q : years.find((y) => y <= cutoff) ?? years[0] ?? null;
  if (year === null) return { campaigns: [], campaign: null, current: null, previous: null };
  const prev = years.includes(year - 1) ? campaignKpis(year - 1, data) : null;
  return { campaigns: years, campaign: year, current: campaignKpis(year, data), previous: prev, notice: 'descriptive_only' };
}));
