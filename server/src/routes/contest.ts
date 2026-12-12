import { Router } from 'express';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { h, parse, farmAccess, requirePlatform, today, zDate, zOptText, type Ctx } from '../http.js';
import { bad, forbidden, notFound, conflict } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/mail.js';
import type { Db } from '../db.js';
import { evaluateEntry, rankCategory, publishBlockers, categoryKey, ageAt, type ContestRules, type EntryResult } from '../lib/contest.js';

const isUuid = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);
const fid = (c: Ctx) => c.req.params.farmId as string;
const SVC = { ctx: 'contest_service' } as const;

// ---------- Photos ----------
const zPhoto = z.object({ name: z.string().trim().min(1).max(150).default('photo.jpg'), mime: z.enum(['image/jpeg', 'image/png', 'image/webp']), data_base64: z.string().min(10).max(4_000_000) });
type Photo = z.infer<typeof zPhoto>;
function decodePhoto(p: Photo) {
  const data = Buffer.from(p.data_base64, 'base64');
  if (data.length > 3 * 1024 * 1024) throw bad('file_too_large');
  const magic = data.subarray(0, 4).toString('hex');
  const ok = p.mime === 'image/png' ? magic === '89504e47' : p.mime === 'image/jpeg' ? magic.startsWith('ffd8ff') : data.subarray(8, 12).toString() === 'WEBP';
  if (!ok) throw bad('file_type_mismatch');
  return { data, hash: createHash('sha256').update(data).digest('hex') };
}
async function storeFarmPhoto(c: Ctx, kind: 'weighing_photo' | 'birth_photo' | 'treatment_photo', p: Photo) {
  const { data, hash } = decodePhoto(p);
  return (await c.db.query(
    `insert into files (farm_id, kind, name, mime, size, sha256, data, uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [fid(c), kind, p.name, p.mime, data.length, hash, data, c.user.id])).rows[0].id as string;
}
function sendImage(c: Ctx, f: { mime: string; data: Buffer } | undefined) {
  if (!f) throw notFound();
  c.res.setHeader('Content-Type', f.mime);
  c.res.setHeader('Cache-Control', 'private, max-age=86400');
  c.res.setHeader('X-Content-Type-Options', 'nosniff');
  c.res.end(f.data);
}

// ---------- Chargement et calcul ----------
type ContestRow = ContestRules & { id: string; name: string; species: string; birth_from: string; birth_to: string; register_max_days: number; status: string; results: any; published_at: string | null };

async function loadContest(db: Db, id: string) {
  if (!isUuid(id)) throw notFound('contest_not_found');
  const r = (await db.query('select * from contests where id = $1', [id])).rows[0] as ContestRow | undefined;
  if (!r) throw notFound('contest_not_found');
  return r;
}

const ANIMAL_COLS = `a.id, a.farm_id, a.internal_id, a.official_id, a.name, a.sex, a.species, a.birth_date, a.status as animal_status, a.lot_id, a.dam_id, a.created_at as animal_created_at,
  b.birth_weight_kg, b.litter_size, b.photo_file_id as birth_photo_id`;

/** Données de calcul pour une liste d'animaux (pesées avec photo, vermifuges). Requêtes successives : un seul client par transaction. */
async function loadInputs(db: Db, animalIds: string[]) {
  const ws = animalIds.length ? (await db.query(
    `select id, animal_id, date, weight_kg, photo_file_id, diet from weighings where animal_id = any($1) order by date`, [animalIds])).rows : [];
  const dw = animalIds.length ? (await db.query(
    `select id, animal_id, date, product, molecule, dose, dose_ml, product_lot, product_photo_id, batch_id, weight_kg, decided_by
       from health_events where animal_id = any($1) and type = 'treatment' and treatment_kind = 'dewormer' order by date`, [animalIds])).rows : [];
  return { ws, dw };
}

type EntryRow = Record<string, any>;
function compute(e: EntryRow, inputs: { ws: any[]; dw: any[] }, rules: ContestRules, now: string): EntryResult {
  const birth = e.entry_birth_date ?? e.birth_date, bw = e.entry_birth_weight_kg ?? e.birth_weight_kg;
  const r = evaluateEntry({
    birth_date: birth, birth_weight_kg: bw, birth_photo: !!e.birth_photo_id,
    weighings: inputs.ws.filter((w) => w.animal_id === e.animal_id).map((w) => ({ id: w.id, date: w.date, weight_kg: w.weight_kg, photo: !!w.photo_file_id })),
    dewormers: inputs.dw.filter((d) => d.animal_id === e.animal_id).map((d) => ({ date: d.date, product: d.product, dose_ml: d.dose_ml ?? (d.dose ? 1 : null), product_lot: d.product_lot, photo: !!d.product_photo_id })),
    control: e.control_weight_kg ? { weight_kg: e.control_weight_kg, date: e.control_date } : null,
    gap_accepted: !!e.gap_accepted_at, health_status: e.health_status, status: e.status,
  }, rules, now);
  if (e.entry_birth_date && (e.birth_date !== e.entry_birth_date || (e.birth_weight_kg ?? null) !== (e.entry_birth_weight_kg ?? null))) r.flags.push('birth_data_changed');
  return r;
}

async function loadEntries(db: Db, where: string, params: unknown[]) {
  return (await db.query(
    `select ${ANIMAL_COLS}, e.*, f.name as farm_name, f.locality as farm_locality
       from contest_entries e join animals a on a.id = e.animal_id left join births b on b.animal_id = a.id join farms f on f.id = e.farm_id
      where ${where} order by e.created_at`, params)).rows as EntryRow[];
}

/** Classement complet d'un concours (organisateur, validateurs, publication). */
async function buildRanking(db: Db, contest: ContestRow, now = today()) {
  const entries = await loadEntries(db, `e.contest_id = $1 and e.status <> 'withdrawn'`, [contest.id]);
  const inputs = await loadInputs(db, entries.map((e) => e.animal_id));
  const keys = new Map<string, any[]>();
  for (const e of entries) {
    const k = categoryKey(e.species, e.sex, e.litter);
    if (!keys.has(k)) keys.set(k, []);
    keys.get(k)!.push({ ...e, control_done: !!e.control_weight_kg, r: compute(e, inputs, contest, now) });
  }
  const order = ['ovine', 'caprine'].flatMap((s) => ['M', 'F'].flatMap((x) => [1, 2, 3].map((l) => categoryKey(s, x, l))));
  const cats = order.filter((k) => keys.has(k)).map((k) => ({ key: k, rows: rankCategory(keys.get(k)!, contest) }));
  return { cats, blockers: publishBlockers(cats, contest, now), inputs };
}

const label = (e: EntryRow) => e.name ?? e.internal_id;
const rowOut = (x: any) => ({
  entry_id: x.id, animal_id: x.animal_id, label: label(x), internal_id: x.internal_id, official_id: x.official_id, farm_name: x.farm_name, farm_locality: x.farm_locality,
  birth_date: x.birth_date, status: x.status, excluded_reason: x.excluded_reason, rank: x.rank, podium: x.podium, needs_control: x.needs_control, needs_health: x.needs_health,
  control_done: !!x.control_weight_kg, control_weight_kg: x.control_weight_kg, control_date: x.control_date, health_status: x.health_status, gap_accepted: !!x.gap_accepted_at,
  photos: (x.birth_photo_id ? 1 : 0) + x.r.milestones.filter((m: any) => m.photo).length, r: x.r,
});

/** Résultat d'une inscription vu par l'éleveur : ses chiffres, jamais de rang avant publication. */
function farmerView(e: EntryRow, r: EntryResult, inputs: { dw: any[] }) {
  const dw = r.deworm.date ? inputs.dw.find((d) => d.animal_id === e.animal_id && d.date === r.deworm.date) : null;
  return { deworm_batch: dw?.batch_id ?? null, deworm_product: dw?.product ?? null, deworm_lot: dw?.product_lot ?? null, entry_id: e.id, contest_id: e.contest_id, animal_id: e.animal_id, label: label(e), category: categoryKey(e.species, e.sex, e.litter), status: e.status,
    excluded_reason: e.status === 'excluded' ? e.excluded_reason : null, birth_photo: !!e.birth_photo_id, control_done: !!e.control_weight_kg, health_status: e.health_status,
    age: r.age, milestones: r.milestones, gmq: r.gmq, birth_date: e.entry_birth_date ?? e.birth_date, birth_weight_kg: e.entry_birth_weight_kg ?? e.birth_weight_kg, final: r.final, source: r.source, deworm: r.deworm, points: r.points, penalty_g: r.penalty_g, flags: r.flags, eliminated: r.eliminated };
}

async function litterOf(db: Db, a: any) {
  if (a.litter_size) return Math.min(3, Number(a.litter_size));
  if (a.dam_id && a.birth_date) {
    const n = Number((await db.query('select count(*) from animals where dam_id = $1 and birth_date = $2', [a.dam_id, a.birth_date])).rows[0].count);
    if (n > 0) return Math.min(3, n);
  }
  return null;
}

function eligibility(contest: ContestRow, a: any, litter: number | null, now: string) {
  const age = a.birth_date ? ageAt(a.birth_date, now) : null;
  const checks = [
    { code: 'species', ok: contest.species === 'both' || contest.species === a.species },
    { code: 'born_in_period', ok: !!a.birth_date && a.birth_date >= contest.birth_from && a.birth_date <= contest.birth_to },
    { code: 'birth_weight', ok: a.birth_weight_kg != null },
    { code: 'litter', ok: litter != null },
    { code: 'age_limit', ok: age != null && age <= contest.register_max_days, days_left: age != null ? contest.register_max_days - age : null },
    { code: 'active', ok: a.animal_status === 'active' },
    { code: 'open', ok: contest.status === 'open' && now <= contest.close_date },
  ];
  return { checks, ok: checks.every((c) => c.ok), age };
}
const publicContest = (k: ContestRow) => ({ id: k.id, name: k.name, species: k.species, birth_from: k.birth_from, birth_to: k.birth_to, close_date: k.close_date,
  register_max_days: k.register_max_days, deworm_from_day: k.deworm_from_day, deworm_to_day: k.deworm_to_day, penalty_g_per_day: k.penalty_g_per_day,
  tolerance_pct: k.tolerance_pct, podium_size: k.podium_size, status: k.status, published_at: k.published_at });

// =====================================================================
// Éleveur (dans son exploitation)
// =====================================================================
export const farmContestRouter = Router({ mergeParams: true });

farmContestRouter.get('/contest/animal/:id', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  if (!isUuid(c.req.params.id)) throw notFound();
  const a = (await c.db.query(`select ${ANIMAL_COLS} from animals a left join births b on b.animal_id = a.id where a.id = $1 and a.farm_id = $2`, [c.req.params.id, fid(c)])).rows[0];
  if (!a) throw notFound('animal_not_found');
  const now = today();
  const entries = (await c.db.query(`select e.*, k.name as contest_name from contest_entries e join contests k on k.id = e.contest_id where e.animal_id = $1 and e.status <> 'withdrawn'`, [a.id])).rows;
  const out: any[] = [];
  if (entries.length) {
    const inputs = await loadInputs(c.db, [a.id]);
    for (const e of entries) {
      const k = await loadContest(c.db, e.contest_id);
      out.push({ contest: publicContest(k), entry: farmerView({ ...e, ...a, id: e.id, animal_id: a.id, status: e.status }, compute({ ...e, ...a, animal_id: a.id, status: e.status }, inputs, k, now), inputs) });
    }
  }
  const taken = new Set(entries.map((e) => e.contest_id));
  const open = (await c.db.query(`select * from contests where status = 'open' and close_date >= $1 and birth_to >= $2 and birth_from <= $2 order by birth_from`,
    [now, a.birth_date ?? '1900-01-01'])).rows as ContestRow[];
  const litter = await litterOf(c.db, a);
  for (const k of open.filter((x) => !taken.has(x.id) && (x.species === 'both' || x.species === a.species))) {
    const el = eligibility(k, a, litter, now);
    // Trop âgé, né hors période ou sorti : le concours n'est plus proposé sur la fiche
    if (el.checks.some((x) => !x.ok && ['born_in_period', 'age_limit', 'active'].includes(x.code))) continue;
    out.push({ contest: publicContest(k), entry: null, category: litter ? categoryKey(a.species, a.sex, litter) : null, eligibility: el });
  }
  return { animal: { id: a.id, birth_photo: !!a.birth_photo_id, birth_photo_id: a.birth_photo_id }, contests: out };
}));

farmContestRouter.post('/contest/entries', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(z.object({ contest_id: z.string().uuid(), animal_id: z.string().uuid(), consent: z.literal(true) }), c.req.body);
  const k = await loadContest(c.db, b.contest_id);
  const a = (await c.db.query(`select ${ANIMAL_COLS} from animals a left join births b on b.animal_id = a.id where a.id = $1 and a.farm_id = $2`, [b.animal_id, fid(c)])).rows[0];
  if (!a) throw notFound('animal_not_found');
  const litter = await litterOf(c.db, a);
  const el = eligibility(k, a, litter, today());
  const fail = el.checks.find((x) => !x.ok);
  if (fail) throw bad(`contest_${fail.code}`);
  const r = (await c.db.query(
    `insert into contest_entries (contest_id, farm_id, animal_id, species, sex, litter, registered_by, entry_birth_date, entry_birth_weight_kg) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict (contest_id, animal_id) do update set status = 'active', consent_at = now(), registered_by = excluded.registered_by, litter = excluded.litter,
       entry_birth_date = excluded.entry_birth_date, entry_birth_weight_kg = excluded.entry_birth_weight_kg
       where contest_entries.status = 'withdrawn'
     returning id`, [k.id, fid(c), a.id, a.species, a.sex, litter, c.user.id, a.birth_date, a.birth_weight_kg])).rows[0];
  if (!r) throw conflict('already_registered');
  // Poids de naissance saisi tardivement : signalé, pas bloquant
  const late = a.animal_created_at && ageAt(a.birth_date, new Date(a.animal_created_at).toISOString().slice(0, 10)) > 2;
  await audit(c.db, { actor: c.user.id, action: 'contest.registered', resource: 'contest_entry', resourceId: r.id, farmId: fid(c), ip: c.ip, details: { contest: k.id, animal: a.id, late_entry: !!late } });
  return { id: r.id, category: categoryKey(a.species, a.sex, litter!) };
}));

async function ownEntry(c: Ctx, id: string) {
  if (!isUuid(id)) throw notFound();
  const e = (await c.db.query(`select e.*, k.status as contest_status from contest_entries e join contests k on k.id = e.contest_id where e.id = $1 and e.farm_id = $2`, [id, fid(c)])).rows[0];
  if (!e) throw notFound('entry_not_found');
  return e;
}

farmContestRouter.delete('/contest/entries/:eid', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const e = await ownEntry(c, c.req.params.eid as string);
  if (e.contest_status !== 'open') throw conflict('contest_published');
  if (e.status !== 'active') throw conflict('entry_not_active');
  await c.db.query(`update contest_entries set status = 'withdrawn' where id = $1`, [e.id]);
  await audit(c.db, { actor: c.user.id, action: 'contest.withdrawn', resource: 'contest_entry', resourceId: e.id, farmId: fid(c), ip: c.ip });
}));

// Photo de naissance (une seule, remplaçable)
farmContestRouter.post('/animals/:id/birth-photo', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!isUuid(c.req.params.id)) throw notFound();
  const a = (await c.db.query(`select a.id, b.animal_id as has_birth, b.photo_file_id from animals a left join births b on b.animal_id = a.id where a.id = $1 and a.farm_id = $2`, [c.req.params.id, fid(c)])).rows[0];
  if (!a) throw notFound('animal_not_found');
  const fileId = await storeFarmPhoto(c, 'birth_photo', parse(zPhoto, c.req.body));
  if (a.has_birth) await c.db.query('update births set photo_file_id = $2 where animal_id = $1', [a.id, fileId]);
  else await c.db.query('insert into births (animal_id, farm_id, photo_file_id) values ($1,$2,$3)', [a.id, fid(c), fileId]);
  if (a.photo_file_id) await c.db.query(`delete from files where id = $1 and kind = 'birth_photo'`, [a.photo_file_id]);
  await audit(c.db, { actor: c.user.id, action: 'animal.birth_photo', resource: 'animal', resourceId: a.id, farmId: fid(c), ip: c.ip });
  return { file_id: fileId };
}));

// Photo d'une pesée (une seule, remplaçable)
farmContestRouter.post('/weighings/:wid/photo', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!isUuid(c.req.params.wid)) throw notFound();
  const w = (await c.db.query('select id, photo_file_id from weighings where id = $1 and farm_id = $2', [c.req.params.wid, fid(c)])).rows[0];
  if (!w) throw notFound();
  const fileId = await storeFarmPhoto(c, 'weighing_photo', parse(zPhoto, c.req.body));
  await c.db.query('update weighings set photo_file_id = $2 where id = $1', [w.id, fileId]);
  if (w.photo_file_id) await c.db.query(`delete from files where id = $1 and kind = 'weighing_photo'`, [w.photo_file_id]);
  await audit(c.db, { actor: c.user.id, action: 'weighing.photo', resource: 'weighing', resourceId: w.id, farmId: fid(c), ip: c.ip });
  return { file_id: fileId };
}));

// Vermifuge : photo du produit et n° de lot, pour tout le traitement (même lot de produit pour tous les animaux traités)
farmContestRouter.post('/health/batches/:batchId/product', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!isUuid(c.req.params.batchId)) throw notFound();
  const b = parse(z.object({ product_lot: zOptText(60), photo: zPhoto.optional().nullable() }), c.req.body);
  const evs = (await c.db.query(`select id, product_photo_id from health_events where farm_id = $1 and batch_id = $2 and type = 'treatment'`, [fid(c), c.req.params.batchId])).rows;
  if (!evs.length) throw notFound();
  if (b.product_lot) await c.db.query('update health_events set product_lot = $3 where farm_id = $1 and batch_id = $2', [fid(c), c.req.params.batchId, b.product_lot]);
  let fileId: string | null = null;
  if (b.photo) {
    fileId = await storeFarmPhoto(c, 'treatment_photo', b.photo);
    await c.db.query('update health_events set product_photo_id = $3 where farm_id = $1 and batch_id = $2', [fid(c), c.req.params.batchId, fileId]);
    const old = [...new Set(evs.map((e) => e.product_photo_id).filter(Boolean))];
    if (old.length) await c.db.query(`delete from files where id = any($1) and kind = 'treatment_photo'`, [old]);
  }
  await audit(c.db, { actor: c.user.id, action: 'health.treatment_product', resource: 'health_batch', resourceId: c.req.params.batchId as string, farmId: fid(c), ip: c.ip, details: { lot: b.product_lot, photo: !!fileId } });
  return { product_lot: b.product_lot, file_id: fileId };
}));

// Photo (pesée, naissance, produit) d'un animal de l'exploitation
farmContestRouter.get('/contest/photo/:fileId', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  if (!isUuid(c.req.params.fileId)) throw notFound();
  sendImage(c, (await c.db.query(`select mime, data from files where id = $1 and farm_id = $2 and kind in ('weighing_photo','birth_photo','treatment_photo')`, [c.req.params.fileId, fid(c)])).rows[0]);
}));

// =====================================================================
// Tous les utilisateurs : mes inscriptions et résultats publiés
// =====================================================================
export const contestRouter = Router();

contestRouter.get('/mine', h(async (c) => {
  const now = today();
  const farms = (await c.db.query(`select farm_id from memberships where user_id = $1 and status = 'active'`, [c.user.id])).rows.map((r) => r.farm_id);
  const contests = (await c.db.query(`select * from contests order by created_at desc`)).rows as ContestRow[];
  const entries = farms.length ? await loadEntries(c.db, `e.farm_id = any($1) and e.status <> 'withdrawn'`, [farms]) : [];
  const inputs = await loadInputs(c.db, entries.map((e) => e.animal_id));
  const mine = new Set(entries.map((e) => e.id));
  return {
    contests: contests.map((k) => ({
      ...publicContest(k),
      entries: entries.filter((e) => e.contest_id === k.id).map((e) => ({ ...farmerView(e, compute(e, inputs, k, now), inputs), farm_id: e.farm_id })),
      results: k.status === 'published' && k.results ? {
        ...k.results,
        categories: (k.results.categories ?? []).map((cat: any) => ({ ...cat, rows: cat.rows.map(({ entry_id, ...r }: any) => ({ ...r, mine: mine.has(entry_id) })) })),
      } : null,
    })).filter((k) => k.status === 'published' || k.entries.length || (k.status === 'open' && k.close_date >= now)),
  };
}));

// =====================================================================
// Validateurs (vétérinaire ou référent désigné par l'organisateur)
// =====================================================================
export const validatorRouter = Router();

async function validatorOf(c: Ctx, contestId: string) {
  const v = (await c.db.query('select kind from contest_validators where contest_id = $1 and user_id = $2', [contestId, c.user.id])).rows[0];
  if (!v) throw forbidden('not_contest_validator');
  if (v.kind === 'vet') {
    const p = (await c.db.query(`select status from vet_profiles where user_id = $1`, [c.user.id])).rows[0];
    if (p?.status !== 'verified') throw forbidden('vet_not_verified');
  }
  return v.kind as 'vet' | 'referent';
}
async function entryForValidator(c: Ctx, eid: string) {
  if (!isUuid(eid)) throw notFound();
  const e = (await loadEntries(c.db, 'e.id = $1', [eid]))[0];
  if (!e) throw notFound('entry_not_found');
  const kind = await validatorOf(c, e.contest_id);
  const k = await loadContest(c.db, e.contest_id);
  if (k.status !== 'open') throw conflict('contest_published');
  return { e, k, kind };
}

validatorRouter.get('/', h(async (c) => {
  const mine = (await c.db.query('select contest_id, kind from contest_validators where user_id = $1', [c.user.id])).rows;
  const out = [];
  for (const v of mine) {
    const k = await loadContest(c.db, v.contest_id);
    if (k.status !== 'open') { out.push({ contest: publicContest(k), kind: v.kind, todo: [] }); continue; }
    const { cats, inputs } = await buildRanking(c.db, k);
    const todo = cats.flatMap((cat) => cat.rows.filter((x) => x.podium || x.control_done || x.health_status).map((x: any) => {
      const j90 = x.r.milestones[2];
      return { entry_id: x.id, category: cat.key, label: label(x), internal_id: x.internal_id, official_id: x.official_id, farm_name: x.farm_name, farm_locality: x.farm_locality,
        birth_date: x.birth_date, age: x.r.age, declared_weight_kg: j90.weight_kg, declared_date: j90.date, declared_photo_id: inputs.ws.find((w) => w.animal_id === x.animal_id && w.date === j90.date)?.photo_file_id ?? null,
        needs_control: x.needs_control, needs_health: v.kind === 'vet' && x.needs_health, control_weight_kg: x.control_weight_kg, control_date: x.control_date, health_status: x.health_status };
    }));
    out.push({ contest: publicContest(k), kind: v.kind, todo });
  }
  return out;
}, SVC));

const zSignature = z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/).max(600_000);

validatorRouter.post('/:eid/weighing', h(async (c) => {
  const { e } = await entryForValidator(c, c.req.params.eid as string);
  const b = parse(z.object({ weight_kg: z.number().positive().max(200), date: zDate, tag_checked: z.literal(true), signature: zSignature, note: zOptText(500), photo: zPhoto }), c.req.body);
  if (b.date > today()) throw bad('date_in_future');
  if (b.date < e.birth_date) throw bad('date_before_birth');
  const { data, hash } = decodePhoto(b.photo);
  const f = (await c.db.query(`insert into contest_files (entry_id, mime, size, sha256, data, uploaded_by) values ($1,$2,$3,$4,$5,$6) returning id`,
    [e.id, b.photo.mime, data.length, hash, data, c.user.id])).rows[0];
  await c.db.query(
    `update contest_entries set control_weight_kg = $2, control_date = $3, control_photo_id = $4, control_tag_checked = true, control_signature = $5, control_note = $6,
       control_by = $7, control_at = now(), gap_accepted_by = null, gap_accepted_at = null where id = $1`,
    [e.id, b.weight_kg, b.date, f.id, b.signature, b.note, c.user.id]);
  await audit(c.db, { actor: c.user.id, action: 'contest.control_weighing', resource: 'contest_entry', resourceId: e.id, farmId: e.farm_id, ip: c.ip, details: { weight_kg: b.weight_kg, photo_sha256: hash } });
  return { ok: true };
}, SVC));

const zLevel = z.enum(['normal', 'watch', 'abnormal']).nullable().optional();
validatorRouter.post('/:eid/health', h(async (c) => {
  const { e, kind } = await entryForValidator(c, c.req.params.eid as string);
  if (kind !== 'vet') throw forbidden('vet_only');
  const b = parse(z.object({
    status: z.enum(['good', 'not_good']), date: zDate, signature: zSignature, note: zOptText(1000),
    checks: z.object({
      famacha: z.number().int().min(1).max(5).nullable().optional(), body_condition: z.number().min(1).max(5).nullable().optional(),
      temperature_c: z.number().min(35).max(43).nullable().optional(),
      parasites: zLevel, eyes: zLevel, coat: zLevel, limbs: zLevel, breathing: zLevel, digestive: zLevel, general: zLevel,
    }),
  }), c.req.body);
  if (b.date > today()) throw bad('date_in_future');
  if (b.status === 'not_good' && !b.note) throw bad('note_required');
  await c.db.query(`update contest_entries set health_status = $2, health_checks = $3, health_note = $4, health_signature = $5, health_date = $6, health_by = $7, health_at = now() where id = $1`,
    [e.id, b.status, JSON.stringify(b.checks), b.note, b.signature, b.date, c.user.id]);
  await audit(c.db, { actor: c.user.id, action: 'contest.health_check', resource: 'contest_entry', resourceId: e.id, farmId: e.farm_id, ip: c.ip, details: { status: b.status } });
  return { ok: true };
}, SVC));

/** Photos d'un animal inscrit : pour l'organisateur et les validateurs du concours. */
async function entryPhoto(c: Ctx, e: EntryRow, fileId: string) {
  if (!isUuid(fileId)) throw notFound();
  const own = (await c.db.query(
    `select f.mime, f.data from files f where f.id = $1 and f.farm_id = $2 and (
        f.id = (select photo_file_id from births where animal_id = $3)
        or exists (select 1 from weighings w where w.animal_id = $3 and w.photo_file_id = f.id)
        or exists (select 1 from health_events h where h.animal_id = $3 and h.product_photo_id = f.id)
        or exists (select 1 from files hf where hf.id = f.id and hf.kind = 'health_photo' and hf.health_event_id in (select id from health_events where animal_id = $3)))`,
    [fileId, e.farm_id, e.animal_id])).rows[0];
  sendImage(c, own ?? (await c.db.query('select mime, data from contest_files where id = $1 and entry_id = $2', [fileId, e.id])).rows[0]);
}
validatorRouter.get('/:eid/photo/:fileId', h(async (c) => {
  if (!isUuid(c.req.params.eid)) throw notFound();
  const e = (await loadEntries(c.db, 'e.id = $1', [c.req.params.eid]))[0];
  if (!e) throw notFound();
  await validatorOf(c, e.contest_id);
  await entryPhoto(c, e, c.req.params.fileId as string);
}, SVC));

// =====================================================================
// Organisateur (administrateur de l'application)
// =====================================================================
export const adminContestRouter = Router();

const zContest = z.object({
  name: z.string().trim().min(3).max(120), species: z.enum(['ovine', 'caprine', 'both']), birth_from: zDate, birth_to: zDate, close_date: zDate,
  register_max_days: z.number().int().min(1).max(90).default(30), deworm_from_day: z.number().int().min(0).max(100).default(30),
  deworm_to_day: z.number().int().min(0).max(100).default(60), penalty_g_per_day: z.number().min(0).max(100).default(5),
  tolerance_pct: z.number().min(0).max(50).default(3), podium_size: z.number().int().min(1).max(10).default(3),
}).refine((v) => v.birth_to >= v.birth_from, { message: 'birth_to_before_from', path: ['birth_to'] })
  .refine((v) => v.deworm_to_day >= v.deworm_from_day, { message: 'deworm_window', path: ['deworm_to_day'] })
  .refine((v) => v.close_date >= v.birth_to, { message: 'close_before_births', path: ['close_date'] });

adminContestRouter.get('/', h(async (c) => {
  requirePlatform(c, 'admin');
  return (await c.db.query(`select k.*, (select count(*)::int from contest_entries e where e.contest_id = k.id and e.status <> 'withdrawn') as entries,
    (select count(distinct farm_id)::int from contest_entries e where e.contest_id = k.id and e.status <> 'withdrawn') as farms from contests k order by k.created_at desc`)).rows
    .map(({ results, ...k }) => k);
}, SVC));

adminContestRouter.post('/', h(async (c) => {
  requirePlatform(c, 'admin');
  const b = parse(zContest, c.req.body);
  const r = (await c.db.query(
    `insert into contests (name, species, birth_from, birth_to, close_date, register_max_days, deworm_from_day, deworm_to_day, penalty_g_per_day, tolerance_pct, podium_size, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
    [b.name, b.species, b.birth_from, b.birth_to, b.close_date, b.register_max_days, b.deworm_from_day, b.deworm_to_day, b.penalty_g_per_day, b.tolerance_pct, b.podium_size, c.user.id])).rows[0];
  await audit(c.db, { actor: c.user.id, action: 'contest.created', resource: 'contest', resourceId: r.id, ip: c.ip });
  return r;
}, SVC));

adminContestRouter.put('/:id', h(async (c) => {
  requirePlatform(c, 'admin');
  const k = await loadContest(c.db, c.req.params.id as string);
  if (k.status !== 'open') throw conflict('contest_published');
  const b = parse(zContest, c.req.body);
  const r = (await c.db.query(
    `update contests set name=$2, species=$3, birth_from=$4, birth_to=$5, close_date=$6, register_max_days=$7, deworm_from_day=$8, deworm_to_day=$9, penalty_g_per_day=$10,
       tolerance_pct=$11, podium_size=$12, updated_at = now() where id = $1 returning *`,
    [k.id, b.name, b.species, b.birth_from, b.birth_to, b.close_date, b.register_max_days, b.deworm_from_day, b.deworm_to_day, b.penalty_g_per_day, b.tolerance_pct, b.podium_size])).rows[0];
  await audit(c.db, { actor: c.user.id, action: 'contest.updated', resource: 'contest', resourceId: k.id, ip: c.ip, details: b });
  return r;
}, SVC));

adminContestRouter.get('/:id/ranking', h(async (c) => {
  requirePlatform(c, 'admin');
  const k = await loadContest(c.db, c.req.params.id as string);
  const { cats, blockers } = await buildRanking(c.db, k);
  const validators = (await c.db.query(`select v.user_id, v.kind, u.first_name, u.last_name, u.email, vp.status as vet_status from contest_validators v join users u on u.id = v.user_id
     left join vet_profiles vp on vp.user_id = v.user_id where v.contest_id = $1 order by v.created_at`, [k.id])).rows;
  return { contest: publicContest(k), categories: cats.map((cat) => ({ key: cat.key, rows: cat.rows.map(rowOut) })), blockers, can_publish: k.status === 'open' && !blockers.length, validators, results: k.results };
}, SVC));

async function adminEntry(c: Ctx) {
  requirePlatform(c, 'admin');
  const k = await loadContest(c.db, c.req.params.id as string);
  if (!isUuid(c.req.params.eid)) throw notFound();
  const e = (await loadEntries(c.db, 'e.id = $1 and e.contest_id = $2', [c.req.params.eid, k.id]))[0];
  if (!e) throw notFound('entry_not_found');
  return { k, e };
}

// Fiche complète d'un animal inscrit : photos, poids, alimentation, soins, contrôles
adminContestRouter.get('/:id/entries/:eid', h(async (c) => {
  const { k, e } = await adminEntry(c);
  const inputs = await loadInputs(c.db, [e.animal_id]);
  const r = compute(e, inputs, k, today());
  const health = (await c.db.query(
    `select h.id, h.date, h.type, h.treatment_kind, h.product, h.molecule, h.dose, h.dose_ml, h.product_lot, h.product_photo_id, h.decided_by, h.symptoms, h.signs, h.body_zone, h.severity,
            h.diagnosis, h.analysis_type, h.analysis_result, h.famacha, h.body_condition, h.note, h.route, h.weight_kg,
            coalesce((select array_agg(f.id) from files f where f.health_event_id = h.id and f.kind = 'health_photo'), '{}') as photos
       from health_events h where h.animal_id = $1 order by h.date, h.created_at`, [e.animal_id])).rows;
  const plan = e.lot_id ? (await c.db.query(`select p.items, p.times, p.water, p.pasture, p.pasture_since, p.updated_at, l.name as lot_name from feeding_plans p join lots l on l.id = p.lot_id where p.lot_id = $1`, [e.lot_id])).rows[0] ?? null : null;
  const weaning = e.dam_id ? (await c.db.query(`select date from repro_events where ewe_id = $1 and type = 'weaning' and date >= $2 order by date limit 1`, [e.dam_id, e.birth_date])).rows[0]?.date ?? null : null;
  const validators = (await c.db.query(`select u.id, u.first_name, u.last_name from users u where u.id = any($1)`, [[e.control_by, e.health_by].filter(Boolean)])).rows;
  const who = (id: string | null) => { const u = validators.find((x) => x.id === id); return u ? `${u.first_name} ${u.last_name}`.trim() : null; };
  return {
    contest: publicContest(k),
    entry: { ...rowOut({ ...e, r, rank: null, podium: false, needs_control: false, needs_health: false }), category: categoryKey(e.species, e.sex, e.litter), litter: e.litter, sex: e.sex, species: e.species,
      birth_weight_kg: e.birth_weight_kg, birth_photo_id: e.birth_photo_id, consent_at: e.consent_at, registered_at: e.created_at,
      control: e.control_weight_kg ? { weight_kg: e.control_weight_kg, date: e.control_date, photo_id: e.control_photo_id, tag_checked: e.control_tag_checked, note: e.control_note, by: who(e.control_by), signature: e.control_signature, gap_accepted_at: e.gap_accepted_at } : null,
      health: e.health_status ? { status: e.health_status, checks: e.health_checks, note: e.health_note, date: e.health_date, by: who(e.health_by), signature: e.health_signature } : null },
    weighings: inputs.ws.map((w) => ({ id: w.id, date: w.date, age: ageAt(e.entry_birth_date ?? e.birth_date, w.date), weight_kg: w.weight_kg, photo_id: w.photo_file_id, diet: w.diet ?? [] })),
    dewormers: inputs.dw.map((d) => ({ ...d, age: ageAt(e.entry_birth_date ?? e.birth_date, d.date) })),
    health, feeding_plan: plan, weaning_date: weaning,
  };
}, SVC));

adminContestRouter.get('/:id/entries/:eid/photo/:fileId', h(async (c) => {
  const { e } = await adminEntry(c);
  await entryPhoto(c, e, c.req.params.fileId as string);
}, SVC));

adminContestRouter.post('/:id/entries/:eid/decision', h(async (c) => {
  const { k, e } = await adminEntry(c);
  if (k.status !== 'open') throw conflict('contest_published');
  const b = parse(z.object({ action: z.enum(['exclude', 'reinstate', 'accept_gap']), reason: zOptText(500) }), c.req.body);
  if (b.action === 'exclude') {
    if (!b.reason) throw bad('reason_required');
    await c.db.query(`update contest_entries set status = 'excluded', excluded_reason = $2, excluded_by = $3 where id = $1`, [e.id, b.reason, c.user.id]);
  } else if (b.action === 'reinstate') {
    if (e.status !== 'excluded') throw conflict('entry_not_excluded');
    await c.db.query(`update contest_entries set status = 'active', excluded_reason = null, excluded_by = null where id = $1`, [e.id]);
  } else {
    if (!e.control_weight_kg) throw conflict('no_control');
    await c.db.query(`update contest_entries set gap_accepted_by = $2, gap_accepted_at = now() where id = $1`, [e.id, c.user.id]);
  }
  await audit(c.db, { actor: c.user.id, action: `contest.${b.action}`, resource: 'contest_entry', resourceId: e.id, farmId: e.farm_id, ip: c.ip, details: { reason: b.reason } });
  return { ok: true };
}, SVC));

adminContestRouter.post('/:id/validators', h(async (c) => {
  requirePlatform(c, 'admin');
  const k = await loadContest(c.db, c.req.params.id as string);
  const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), kind: z.enum(['vet', 'referent']) }), c.req.body);
  const u = (await c.db.query(`select id from users where lower(email) = $1 and status = 'active'`, [b.email])).rows[0];
  if (!u) throw notFound('user_not_found');
  if (b.kind === 'vet') {
    const p = (await c.db.query('select status from vet_profiles where user_id = $1', [u.id])).rows[0];
    if (p?.status !== 'verified') throw bad('vet_not_verified');
  }
  await c.db.query(`insert into contest_validators (contest_id, user_id, kind, added_by) values ($1,$2,$3,$4) on conflict (contest_id, user_id) do update set kind = excluded.kind`, [k.id, u.id, b.kind, c.user.id]);
  await notify(c.db, u.id, 'contest_validator', { contest_id: k.id, name: k.name, kind: b.kind });
  await audit(c.db, { actor: c.user.id, action: 'contest.validator_added', resource: 'contest', resourceId: k.id, ip: c.ip, details: { user: u.id, kind: b.kind } });
  return { ok: true };
}, SVC));

adminContestRouter.delete('/:id/validators/:uid', h(async (c) => {
  requirePlatform(c, 'admin');
  const k = await loadContest(c.db, c.req.params.id as string);
  if (!isUuid(c.req.params.uid)) throw notFound();
  await c.db.query('delete from contest_validators where contest_id = $1 and user_id = $2', [k.id, c.req.params.uid]);
  await audit(c.db, { actor: c.user.id, action: 'contest.validator_removed', resource: 'contest', resourceId: k.id, ip: c.ip, details: { user: c.req.params.uid } });
}, SVC));

adminContestRouter.post('/:id/publish', h(async (c) => {
  requirePlatform(c, 'admin');
  const k = await loadContest(c.db, c.req.params.id as string);
  if (k.status !== 'open') throw conflict('contest_published');
  const { cats, blockers } = await buildRanking(c.db, k);
  if (blockers.length) throw conflict('publish_blocked', { blockers });
  // Résultats figés : seuls les animaux classés, avec le nom de l'élevage
  const results = {
    categories: cats.map((cat) => ({
      key: cat.key,
      rows: cat.rows.filter((x) => x.rank).map((x: any) => ({ entry_id: x.id, rank: x.rank, label: label(x), farm_name: x.farm_name, gmq: x.r.gmq, points: x.r.points, penalty_g: x.r.penalty_g, score: x.r.score, w90: x.r.w90, controlled: !!x.control_weight_kg })),
    })),
    total: cats.reduce((n, cat) => n + cat.rows.filter((x) => x.rank).length, 0),
  };
  await c.db.query(`update contests set status = 'published', results = $2, published_at = now(), published_by = $3, updated_at = now() where id = $1`, [k.id, JSON.stringify(results), c.user.id]);
  const users = (await c.db.query(`select distinct m.user_id from memberships m join farms f on f.id = m.farm_id where m.status = 'active' and f.status = 'active'`)).rows;
  for (const u of users) await notify(c.db, u.user_id, 'contest_results', { contest_id: k.id, name: k.name });
  await audit(c.db, { actor: c.user.id, action: 'contest.published', resource: 'contest', resourceId: k.id, ip: c.ip, details: { ranked: results.total, notified: users.length } });
  return { ok: true, ranked: results.total, notified: users.length };
}, SVC));
