import { Router } from 'express';
import { z } from 'zod';
import { h, parse, farmAccess, requireVet, activeVetGrant, zDate, zOptText, today, type Ctx } from '../http.js';
import { bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/mail.js';
import { daysBetween } from '../lib/indicators.js';
import { DEFAULT_REFS, GENERIC, loadRefSettings, refOf } from '../lib/breedRefs.js';
import { animalRation, profile } from '../lib/ration.js';
import { trend } from '../lib/weightTrend.js';
import { itemsFor, progress, stepIndex, weekOf, type Proto } from '../lib/protocol.js';
import { FOODS, herdBeasts, refreshPlanRates } from './feeding.js';

/**
 * Poids, race et protocole du vétérinaire.
 *  - Repères de race : publiés par défaut, remplaçables par le vétérinaire pour l'élevage ; coefficient d'activité au pâturage.
 *  - Tendance de poids d'un animal : ce que dit la ration, ce que disent les pesées, comparés au repère de la race.
 *  - Protocole d'alimentation : demandé par l'éleveur, rédigé et signé par le vétérinaire, suivi par l'éleveur.
 * L'application constate et calcule ; elle ne conseille ni ne prescrit.
 */
export const nutritionRouter = Router({ mergeParams: true });
const fid = (c: Ctx) => c.req.params.farmId as string;
const isUuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);
const OBJECTIVES = ['fattening', 'production', 'maintenance'] as const;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);

async function isVet(c: Ctx) {
  const g = await activeVetGrant(c.db, fid(c), c.user.id);
  return !!g && g.scopes.includes('feeding');
}
async function vetsOf(c: Ctx) {
  return (await c.db.query(
    `select distinct va.vet_id from vet_access va join vet_profiles vp on vp.user_id = va.vet_id
      where va.farm_id = $1 and va.revoked_at is null and va.expires_at > now() and vp.status = 'verified' and 'feeding' = any(va.scopes)`, [fid(c)])).rows.map((r) => r.vet_id as string);
}
async function farmersOf(c: Ctx) {
  return (await c.db.query(`select user_id from memberships where farm_id = $1 and role in ('owner','collaborator') and status = 'active'`, [fid(c)])).rows.map((r) => r.user_id as string);
}

// ---------- Repères de race ----------
nutritionRouter.get('/feeding/breed-refs', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const { overrides, grazing_pct } = await loadRefSettings(c.db, fid(c));
  const present = (await c.db.query(
    `select a.breed_code, a.breed_mix, count(*)::int n from animals a where a.farm_id = $1 and a.status = 'active' and a.species = 'ovine' group by 1, 2`, [fid(c)])).rows;
  const codes = new Set<string>(Object.keys(DEFAULT_REFS));
  for (const p of present) {
    for (const x of (p.breed_mix as string[] | null) ?? []) codes.add(x);
    if (p.breed_code && !['UNKNOWN', 'CROSS_OTHER', 'BB_X_IDF', 'SM_X_IDF'].includes(p.breed_code)) codes.add(p.breed_code);
  }
  for (const o of overrides.keys()) codes.add(o);
  const labels = new Map((await c.db.query('select code, label_fr, label_en from breeds where code = any($1)', [[...codes]])).rows.map((b) => [b.code, b]));
  const heads = new Map<string, number>();
  for (const p of present) for (const x of p.breed_mix?.length ? p.breed_mix : p.breed_code ? (p.breed_code === 'BB_X_IDF' ? ['BLACKBELLY', 'ILE_DE_FRANCE'] : p.breed_code === 'SM_X_IDF' ? ['SAINT_MARTIN', 'ILE_DE_FRANCE'] : [p.breed_code]) : []) heads.set(x, (heads.get(x) ?? 0) + p.n);
  const rows = [...codes].filter((c2) => labels.has(c2)).map((code) => {
    const d = DEFAULT_REFS[code] ?? null;
    const eff = refOf(code, overrides);
    return {
      code, label_fr: labels.get(code).label_fr, label_en: labels.get(code).label_en, heads: heads.get(code) ?? 0,
      published: d, override: overrides.get(code) ?? null,
      adult_f: eff.adult_f, adult_m: eff.adult_m ?? (eff.adult_f !== null ? Math.round(eff.adult_f * GENERIC.male_factor) : null),
      gain_pre: eff.gain_pre, gain_post: eff.gain_post, custom: eff.custom,
      maint_ufl: eff.adult_f !== null ? Math.round(0.0345 * eff.adult_f ** 0.75 * 100) / 100 : null,
    };
  }).sort((a, b) => (b.heads - a.heads) || a.label_fr.localeCompare(b.label_fr));
  return { breeds: rows, grazing_pct, generic: GENERIC, can_edit: await isVet(c) };
}));

const zRef = z.object({
  adult_kg_f: z.number().min(10).max(250).nullable(), adult_kg_m: z.number().min(10).max(250).nullable(),
  gain_min: z.number().int().min(0).max(800).nullable(), gain_max: z.number().int().min(0).max(800).nullable(),
}).refine((v) => (v.gain_min === null) === (v.gain_max === null) && (v.gain_min === null || v.gain_min <= v.gain_max!), 'gain_range');

nutritionRouter.put('/feeding/breed-refs/:code', h(async (c) => {
  await requireVet(c, fid(c), 'feeding');
  const code = String(c.req.params.code);
  const b = parse(zRef, c.req.body);
  if (!(await c.db.query(`select 1 from breeds where code = $1 and species in ('ovine','both')`, [code])).rowCount) throw notFound('breed_not_found');
  await c.db.query(
    `insert into breed_refs (farm_id, breed_code, adult_kg_f, adult_kg_m, gain_min, gain_max, updated_by) values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (farm_id, breed_code) do update set adult_kg_f = excluded.adult_kg_f, adult_kg_m = excluded.adult_kg_m, gain_min = excluded.gain_min,
       gain_max = excluded.gain_max, updated_by = excluded.updated_by, updated_at = now()`,
    [fid(c), code, b.adult_kg_f, b.adult_kg_m, b.gain_min, b.gain_max, c.user.id]);
  await audit(c.db, { actor: c.user.id, action: 'feeding.breed_ref_set', resource: 'farm', resourceId: fid(c), farmId: fid(c), ip: c.ip, details: { code, ...b } });
  return { ok: true };
}));

nutritionRouter.delete('/feeding/breed-refs/:code', h(async (c) => {
  await requireVet(c, fid(c), 'feeding');
  await c.db.query('delete from breed_refs where farm_id = $1 and breed_code = $2', [fid(c), String(c.req.params.code)]);
  await audit(c.db, { actor: c.user.id, action: 'feeding.breed_ref_reset', resource: 'farm', resourceId: fid(c), farmId: fid(c), ip: c.ip, details: { code: c.req.params.code } });
  return { ok: true };
}));

nutritionRouter.put('/feeding/settings', h(async (c) => {
  await requireVet(c, fid(c), 'feeding');
  const b = parse(z.object({ grazing_pct: z.number().int().min(0).max(100).nullable() }), c.req.body);
  await c.db.query(
    `insert into feeding_settings (farm_id, grazing_pct, updated_by) values ($1,$2,$3)
     on conflict (farm_id) do update set grazing_pct = excluded.grazing_pct, updated_by = excluded.updated_by, updated_at = now()`, [fid(c), b.grazing_pct, c.user.id]);
  await audit(c.db, { actor: c.user.id, action: 'feeding.settings_set', resource: 'farm', resourceId: fid(c), farmId: fid(c), ip: c.ip, details: b });
  return { ok: true };
}));

// ---------- Tendance de poids d'un animal ----------
nutritionRouter.get('/animals/:animalId/weight-trend', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const id = c.req.params.animalId as string;
  if (!isUuid(id)) throw notFound('animal_not_found');
  const a = (await c.db.query('select id, status, species from animals where id = $1 and farm_id = $2', [id, fid(c)])).rows[0];
  if (!a) throw notFound('animal_not_found');
  const d = today();
  const ws = (await c.db.query(`select date::text as date, weight_kg::float as kg from weighings where animal_id = $1 and farm_id = $2 and date <= $3 order by date`, [id, fid(c), d])).rows;
  if (a.status !== 'active') return { status: 'inactive' };
  const herd = await herdBeasts(c);
  const me = herd.find((b) => b.id === id)!;
  const refs = await loadRefSettings(c.db, fid(c));
  const plan = me.lot_id ? (await c.db.query('select * from feeding_plans where farm_id = $1 and lot_id = $2', [fid(c), me.lot_id])).rows[0] : null;
  const pasture = !!plan?.pasture;
  const activity = pasture && refs.grazing_pct ? 1 + refs.grazing_pct / 100 : 1;
  const opts = { overrides: refs.overrides, activity, gest: refs.gest };
  const prof = profile(me, herd, d, opts);
  let ration: null | { coverage_pct: number | null; ufl: number | null; items: { label: string; kg: number | null; free: boolean; free_est_kg: number | null }[] } = null;
  if (plan && !pasture && (plan.items as unknown[]).length && !(plan.end_date && iso(plan.end_date)! < d)) {
    const out = animalRation(me, herd.filter((b) => b.lot_id === me.lot_id), herd, plan.items, d, opts);
    ration = { coverage_pct: out.nutrition?.coverage_pct ?? null, ufl: out.nutrition?.ufl ?? null,
      items: out.items.map((x) => ({ label: x.label, kg: x.kg, free: x.free, free_est_kg: x.free_est_kg })) };
  }
  const growing = prof.age_days !== null && prof.age_days < 365;
  const t = trend({ weighings: ws, today: d, growing, ref_gain: prof.ref.gain, coverage_pct: ration?.coverage_pct ?? null });
  const breedLabels = (await c.db.query('select code, label_fr, label_en from breeds where code = any($1)', [prof.ref.parts])).rows;
  const proto = (await c.db.query(
    `select id, objective, start_date::text, weeks from feeding_protocols where farm_id = $1 and status = 'active' and $2 = any(animal_ids) order by created_at desc limit 1`, [fid(c), id])).rows[0] ?? null;
  return {
    status: 'ok', today: d, weighings: ws.filter((w) => daysBetween(w.date, d) <= 180),
    profile: { stage: prof.stage, gestation: prof.gestation, age_days: prof.age_days, weight: prof.weight, weight_estimated: prof.weight_estimated, need_ufl: prof.need_ufl, maint_ufl: prof.maint_ufl },
    ref: { ...prof.ref, breeds: breedLabels }, growing, pasture, activity_pct: activity > 1 ? refs.grazing_pct : null,
    ration, trend: t,
    protocol: proto ? { ...proto, week: weekOf({ start_date: proto.start_date, weeks: proto.weeks, steps: [], target_kg: null, weigh_days: [] }, d) } : null,
  };
}));

// ---------- Demandes de protocole ----------
const zIds = z.array(z.string().uuid()).max(500);
async function checkAnimals(c: Ctx, ids: string[]) {
  if (!ids.length) return;
  const n = Number((await c.db.query(`select count(*) from animals where farm_id = $1 and id = any($2) and status = 'active'`, [fid(c), ids])).rows[0].count);
  if (n !== new Set(ids).size) throw notFound('animal_not_found');
}
async function checkLot(c: Ctx, lotId: string | null | undefined) {
  if (!lotId) return null;
  const l = (await c.db.query('select id, name from lots where id = $1 and farm_id = $2', [lotId, fid(c)])).rows[0];
  if (!l) throw notFound('lot_not_found');
  return l;
}

nutritionRouter.post('/feeding/protocol-requests', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(z.object({ lot_id: z.string().uuid().nullable().optional(), animal_ids: zIds.default([]), objective: z.enum(OBJECTIVES), note: zOptText(1000) }), c.req.body);
  const lot = await checkLot(c, b.lot_id);
  let ids = b.animal_ids;
  if (!ids.length && lot) ids = (await c.db.query(`select id from animals where farm_id = $1 and lot_id = $2 and status = 'active'`, [fid(c), lot.id])).rows.map((r) => r.id);
  if (!ids.length) throw bad('no_animals');
  await checkAnimals(c, ids);
  const vets = await vetsOf(c);
  if (!vets.length) throw conflict('no_vet_access');
  const r = (await c.db.query(
    `insert into feeding_protocol_requests (farm_id, lot_id, animal_ids, objective, note, created_by) values ($1,$2,$3,$4,$5,$6) returning *`,
    [fid(c), lot?.id ?? null, ids, b.objective, b.note, c.user.id])).rows[0];
  const farm = (await c.db.query('select name from farms where id = $1', [fid(c)])).rows[0];
  for (const v of vets) await notify(c.db, v, 'feeding_protocol_request', { farm: farm.name, farm_id: fid(c), objective: b.objective, heads: ids.length, lot: lot?.name ?? null });
  await audit(c.db, { actor: c.user.id, action: 'feeding.protocol_requested', resource: 'feeding_protocol_request', resourceId: r.id, farmId: fid(c), ip: c.ip, details: { objective: b.objective, heads: ids.length } });
  return r;
}));

nutritionRouter.get('/feeding/protocol-requests', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const { rows } = await c.db.query(
    `select r.*, l.name as lot_name, u.first_name || ' ' || u.last_name as by_name,
            coalesce((select json_agg(json_build_object('id', a.id, 'internal_id', a.internal_id, 'weight', (select w.weight_kg::float from weighings w where w.animal_id = a.id order by w.date desc limit 1),
                     'birth_date', a.birth_date, 'breed_code', a.breed_code) order by a.internal_id) from animals a where a.id = any(r.animal_ids)), '[]') as animals
       from feeding_protocol_requests r left join lots l on l.id = r.lot_id left join users u on u.id = r.created_by
      where r.farm_id = $1 and r.status = 'open' order by r.created_at desc`, [fid(c)]);
  return rows;
}));

nutritionRouter.post('/feeding/protocol-requests/:id/cancel', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!isUuid(c.req.params.id)) throw notFound();
  const r = await c.db.query(`update feeding_protocol_requests set status = 'cancelled' where id = $1 and farm_id = $2 and status = 'open' returning id`, [c.req.params.id, fid(c)]);
  if (!r.rowCount) throw notFound();
  return { ok: true };
}));

// ---------- Protocoles ----------
const zStep = z.object({
  week_from: z.number().int().min(1).max(52), week_to: z.number().int().min(1).max(52), title: z.string().trim().min(1).max(80),
  items: z.array(z.object({
    food: z.enum(FOODS), label: z.string().trim().min(1).max(80),
    qty: z.number().min(0).max(20).nullable(), qty_to: z.number().min(0).max(20).nullable().optional(),
  })).min(1).max(10),
}).refine((s) => s.week_from <= s.week_to, 'week_range');
const zProto = z.object({
  request_id: z.string().uuid().nullable().optional(), lot_id: z.string().uuid().nullable().optional(), animal_ids: zIds.min(1),
  objective: z.enum(OBJECTIVES), start_date: zDate, weeks: z.number().int().min(1).max(52),
  steps: z.array(zStep).min(1).max(12), target_kg: z.number().positive().max(250).nullable().optional(),
  weigh_days: z.array(z.number().int().min(0).max(366)).max(20).default([]).transform((a) => [...new Set(a)].sort((x, y) => x - y)),
  note: zOptText(1500),
});

nutritionRouter.post('/feeding/protocols', h(async (c) => {
  const { profile: vp } = await requireVet(c, fid(c), 'feeding');
  const b = parse(zProto, c.req.body);
  if (b.steps.some((s) => s.week_to > b.weeks)) throw bad('step_after_end');
  const sorted = [...b.steps].sort((x, y) => x.week_from - y.week_from);
  for (let i = 1; i < sorted.length; i++) if (sorted[i].week_from <= sorted[i - 1].week_to) throw bad('steps_overlap');
  if (b.weigh_days.some((d) => d > b.weeks * 7)) throw bad('weighing_after_end');
  const lot = await checkLot(c, b.lot_id);
  await checkAnimals(c, b.animal_ids);
  let req = null;
  if (b.request_id) {
    req = (await c.db.query(`select * from feeding_protocol_requests where id = $1 and farm_id = $2 and status = 'open'`, [b.request_id, fid(c)])).rows[0];
    if (!req) throw notFound('request_not_found');
  }
  const name = `Dr ${c.user.first_name} ${c.user.last_name}`;
  const r = (await c.db.query(
    `insert into feeding_protocols (farm_id, request_id, lot_id, animal_ids, objective, start_date, weeks, steps, target_kg, weigh_days, note, vet_id, vet_name, vet_ordinal)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
    [fid(c), req?.id ?? null, lot?.id ?? null, b.animal_ids, b.objective, b.start_date, b.weeks, JSON.stringify(sorted), b.target_kg ?? null, b.weigh_days, b.note,
     c.user.id, name, vp?.ordinal_number ?? null])).rows[0];
  if (req) await c.db.query(`update feeding_protocol_requests set status = 'answered', protocol_id = $2 where id = $1`, [req.id, r.id]);
  for (const u of await farmersOf(c)) await notify(c.db, u, 'feeding_protocol', { vet: name, objective: b.objective, lot: lot?.name ?? null, heads: b.animal_ids.length, farm_id: fid(c), protocol_id: r.id });
  await audit(c.db, { actor: c.user.id, action: 'feeding.protocol_signed', resource: 'feeding_protocol', resourceId: r.id, farmId: fid(c), ip: c.ip, details: { objective: b.objective, weeks: b.weeks, heads: b.animal_ids.length } });
  return { id: r.id };
}));

async function protoView(c: Ctx, p: any, d: string, full: boolean) {
  const P: Proto = { start_date: iso(p.start_date)!, weeks: p.weeks, steps: p.steps, target_kg: p.target_kg === null ? null : Number(p.target_kg), weigh_days: p.weigh_days };
  const animals = (await c.db.query('select id, internal_id, name from animals where id = any($1) and farm_id = $2 order by internal_id', [p.animal_ids, fid(c)])).rows;
  const ws = (await c.db.query(`select animal_id, date::text as date, weight_kg::float as kg from weighings where farm_id = $1 and animal_id = any($2) and date >= $3::date - 14 order by date`,
    [fid(c), p.animal_ids, P.start_date])).rows;
  const prog = progress(P, animals, ws, d);
  const lot = p.lot_id ? (await c.db.query('select id, name from lots where id = $1', [p.lot_id])).rows[0] ?? null : null;
  const si = stepIndex(P, d);
  return {
    id: p.id, objective: p.objective, status: p.status, start_date: P.start_date, weeks: p.weeks, target_kg: P.target_kg, weigh_days: p.weigh_days,
    note: p.note, vet_name: p.vet_name, vet_ordinal: p.vet_ordinal, created_at: p.created_at, lot, heads: animals.length,
    steps: P.steps, step_index: si, today_items: itemsFor(P, d), applied_step: p.applied_step,
    needs_apply: !!lot && p.status === 'active' && si >= 0 && p.applied_step !== si,
    progress: prog, ...(full ? { animals } : {}),
  };
}

nutritionRouter.get('/feeding/protocols', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const d = today();
  const { rows } = await c.db.query(
    `select * from feeding_protocols where farm_id = $1 and (status = 'active' or closed_at > now() - interval '90 days') order by status = 'active' desc, created_at desc limit 50`, [fid(c)]);
  const out = [];
  for (const p of rows) out.push(await protoView(c, p, d, false));
  return { protocols: out, is_vet: await isVet(c), has_vet: (await vetsOf(c)).length > 0 };
}));

nutritionRouter.get('/feeding/protocols/:id', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  if (!isUuid(c.req.params.id)) throw notFound();
  const p = (await c.db.query('select * from feeding_protocols where id = $1 and farm_id = $2', [c.req.params.id, fid(c)])).rows[0];
  if (!p) throw notFound();
  return { ...(await protoView(c, p, today(), true)), is_vet: await isVet(c) };
}));

/** L'éleveur applique la ration de l'étape en cours au lot : elle remplace la ration habituelle (liens au stock conservés). */
nutritionRouter.post('/feeding/protocols/:id/apply', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!isUuid(c.req.params.id)) throw notFound();
  const p = (await c.db.query(`select * from feeding_protocols where id = $1 and farm_id = $2 and status = 'active'`, [c.req.params.id, fid(c)])).rows[0];
  if (!p) throw notFound();
  if (!p.lot_id) throw bad('protocol_without_lot');
  const P: Proto = { start_date: iso(p.start_date)!, weeks: p.weeks, steps: p.steps, target_kg: null, weigh_days: [] };
  const items = itemsFor(P, today());
  if (!items) throw conflict('no_current_step');
  const plan = (await c.db.query('select * from feeding_plans where farm_id = $1 and lot_id = $2', [fid(c), p.lot_id])).rows[0];
  if (plan?.pasture) throw conflict('lot_on_pasture');
  const old = (plan?.items ?? []) as any[];
  const next = items.map((it) => {
    const prev = old.find((o) => o.food === it.food && o.label === it.label) ?? old.find((o) => o.food === it.food);
    return { food: it.food, label: it.label, stock_item_id: prev?.stock_item_id ?? null, qty: it.qty, from_stock: !!prev?.stock_item_id && prev.from_stock !== false,
      split: 'lot', nutri: prev?.nutri ?? null };
  });
  await c.db.query(
    `insert into feeding_plans (farm_id, lot_id, items, author_id) values ($1,$2,$3,$4)
     on conflict (farm_id, lot_id) do update set items = excluded.items, author_id = excluded.author_id, updated_at = now()`,
    [fid(c), p.lot_id, JSON.stringify(next), c.user.id]);
  const si = stepIndex(P, today());
  await c.db.query('update feeding_protocols set applied_step = $2 where id = $1', [p.id, si]);
  await refreshPlanRates(c);
  await audit(c.db, { actor: c.user.id, action: 'feeding.protocol_applied', resource: 'feeding_protocol', resourceId: p.id, farmId: fid(c), ip: c.ip, details: { step: si } });
  return { ok: true, items: next };
}));

nutritionRouter.post('/feeding/protocols/:id/status', h(async (c) => {
  if (!isUuid(c.req.params.id)) throw notFound();
  const b = parse(z.object({ status: z.enum(['done', 'cancelled']) }), c.req.body);
  if (await isVet(c)) { /* le vétérinaire peut clore ou annuler */ }
  else {
    await farmAccess(c, fid(c), 'write');
    if (b.status === 'cancelled') throw forbidden('vet_only');
  }
  const r = await c.db.query(`update feeding_protocols set status = $3, closed_at = now() where id = $1 and farm_id = $2 and status = 'active' returning id`, [c.req.params.id, fid(c), b.status]);
  if (!r.rowCount) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'feeding.protocol_closed', resource: 'feeding_protocol', resourceId: c.req.params.id as string, farmId: fid(c), ip: c.ip, details: b });
  return { ok: true };
}));
