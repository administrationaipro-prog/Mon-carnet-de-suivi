import { Router } from 'express';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { h, parse, farmAccess, requireVet, activeVetGrant, zDate, zOptText, type Ctx } from '../http.js';
import { bad, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/mail.js';
import { ANALYSES, ANALYSIS_CODES, DEFAULT_ANALYSES, DEWORMERS, DEWORMER_FAMILIES, SUPPLEMENTS, TREATMENT_KINDS, NOTICES, SELF_MED_DECLARATION, doseMl } from '../lib/healthCatalog.js';
import { buildTreatmentRegisterPdf } from '../lib/registerPdf.js';

export const healthPlusRouter = Router({ mergeParams: true });
const fid = (c: Ctx) => c.req.params.farmId as string;
const isUuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);

// ---------- Référentiels ----------
healthPlusRouter.get('/health/catalog', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  return { analyses: ANALYSES, dewormers: DEWORMERS, families: DEWORMER_FAMILIES, supplements: SUPPLEMENTS, treatment_kinds: TREATMENT_KINDS, default_analyses: DEFAULT_ANALYSES,
    notices: NOTICES, declaration: SELF_MED_DECLARATION };
}));

// ---------- Analyses retenues par l'exploitation ----------
healthPlusRouter.get('/health/prefs', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const r = (await c.db.query('select analyses, custom_analyses, updated_at from health_prefs where farm_id = $1', [fid(c)])).rows[0];
  return r ? { ...r, configured: true } : { analyses: DEFAULT_ANALYSES, custom_analyses: [], updated_at: null, configured: false };
}));
healthPlusRouter.put('/health/prefs', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(z.object({
    analyses: z.array(z.string()).max(100).transform((a) => [...new Set(a)]),
    custom_analyses: z.array(z.string().trim().min(2).max(100)).max(30).transform((a) => [...new Set(a)]),
  }), c.req.body);
  if (b.analyses.some((x) => !ANALYSIS_CODES.has(x))) throw bad('unknown_analysis');
  const r = (await c.db.query(
    `insert into health_prefs (farm_id, analyses, custom_analyses, updated_by) values ($1,$2,$3,$4)
     on conflict (farm_id) do update set analyses = excluded.analyses, custom_analyses = excluded.custom_analyses, updated_by = excluded.updated_by, updated_at = now()
     returning analyses, custom_analyses, updated_at`, [fid(c), b.analyses, b.custom_analyses, c.user.id])).rows[0];
  await audit(c.db, { actor: c.user.id, action: 'health.prefs_updated', resource: 'farm', resourceId: fid(c), farmId: fid(c), ip: c.ip, details: { n: b.analyses.length + b.custom_analyses.length } });
  return { ...r, configured: true };
}));

// ---------- Photos d'une observation ----------
const PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const MAX_PHOTOS = 4;
healthPlusRouter.post('/health/:id/photos', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!isUuid(c.req.params.id)) throw notFound();
  const ev = (await c.db.query('select id from health_events where id = $1 and farm_id = $2', [c.req.params.id, fid(c)])).rows[0];
  if (!ev) throw notFound();
  const b = parse(z.object({ name: z.string().trim().min(1).max(150), mime: z.enum(PHOTO_MIMES), data_base64: z.string().min(10).max(4_000_000) }), c.req.body);
  const n = Number((await c.db.query('select count(*) from files where health_event_id = $1', [ev.id])).rows[0].count);
  if (n >= MAX_PHOTOS) throw bad('too_many_photos');
  const data = Buffer.from(b.data_base64, 'base64');
  if (data.length > 3 * 1024 * 1024) throw bad('file_too_large');
  const magic = data.subarray(0, 4).toString('hex');
  const ok = b.mime === 'image/png' ? magic === '89504e47' : b.mime === 'image/jpeg' ? magic.startsWith('ffd8ff') : data.subarray(8, 12).toString() === 'WEBP';
  if (!ok) throw bad('file_type_mismatch');
  const hash = createHash('sha256').update(data).digest('hex');
  const f = (await c.db.query(
    `insert into files (farm_id, kind, name, mime, size, sha256, data, uploaded_by, health_event_id) values ($1,'health_photo',$2,$3,$4,$5,$6,$7,$8) returning id, name`,
    [fid(c), b.name, b.mime, data.length, hash, data, c.user.id, ev.id])).rows[0];
  await audit(c.db, { actor: c.user.id, action: 'health.photo_added', resource: 'health_event', resourceId: ev.id, farmId: fid(c), ip: c.ip, details: { sha256: hash, size: data.length } });
  return f;
}));
healthPlusRouter.get('/health/:id/photos/:fileId', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  if (!isUuid(c.req.params.id) || !isUuid(c.req.params.fileId)) throw notFound();
  const f = (await c.db.query(`select name, mime, data from files where id = $1 and health_event_id = $2 and farm_id = $3 and kind = 'health_photo'`,
    [c.req.params.fileId, c.req.params.id, fid(c)])).rows[0];
  if (!f) throw notFound();
  c.res.setHeader('Content-Type', f.mime);
  c.res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.name)}"`);
  c.res.setHeader('Cache-Control', 'private, max-age=3600');
  c.res.send(f.data);
}));
healthPlusRouter.delete('/health/:id/photos/:fileId', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!isUuid(c.req.params.id) || !isUuid(c.req.params.fileId)) throw notFound();
  const r = await c.db.query(`delete from files where id = $1 and health_event_id = $2 and farm_id = $3 and kind = 'health_photo'`, [c.req.params.fileId, c.req.params.id, fid(c)]);
  if (!r.rowCount) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'health.photo_deleted', resource: 'health_event', resourceId: c.req.params.id as string, farmId: fid(c), ip: c.ip });
}));

// ---------- Préconisations du vétérinaire ----------
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function withDates(r: any) {
  const start = typeof r.start_date === 'string' ? r.start_date : new Date(r.start_date).toISOString().slice(0, 10);
  return { ...r, start_date: start, end_date: r.duration_days ? addDays(start, r.duration_days - 1) : null,
    recalls: (r.recall_days ?? []).map((d: number) => addDays(start, d)) };
}

healthPlusRouter.get('/health/recommendations', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const all = c.req.query.all === '1';
  const { rows } = await c.db.query(
    `select r.*, coalesce((select json_agg(json_build_object('id', a.id, 'internal_id', a.internal_id, 'name', a.name) order by a.internal_id)
                          from animals a where a.id = any(r.animal_ids)), '[]') as animals,
            (select count(*)::int from health_events h where h.recommendation_id = r.id) as records
       from vet_recommendations r where r.farm_id = $1 ${all ? '' : `and r.status = 'active'`}
      order by r.status = 'active' desc, r.start_date desc, r.created_at desc limit 200`, [fid(c)]);
  return rows.map(withDates);
}));

const zRec = z.object({
  kind: z.enum(['analysis', 'dewormer', 'supplement']), species: z.enum(['ovine', 'caprine']).nullable().optional(),
  animal_ids: z.array(z.string().uuid()).max(500).default([]), code: zOptText(60), label: z.string().trim().min(2).max(150),
  product: zOptText(150), dose: zOptText(150), start_date: zDate, duration_days: z.number().int().min(1).max(365).nullable().optional(),
  recall_days: z.array(z.number().int().min(1).max(365)).max(6).default([]).transform((a) => [...new Set(a)].sort((x, y) => x - y)),
  withdrawal_days: z.number().int().min(0).max(365).nullable().optional(), note: zOptText(1000),
  kg_per_ml: z.number().positive().max(1000).nullable().optional(), route: zOptText(100),
});

healthPlusRouter.post('/health/recommendations', h(async (c) => {
  const { profile } = await requireVet(c, fid(c), 'health');
  const b = parse(zRec, c.req.body);
  if (b.animal_ids.length) {
    const n = Number((await c.db.query('select count(*) from animals where farm_id = $1 and id = any($2)', [fid(c), b.animal_ids])).rows[0].count);
    if (n !== new Set(b.animal_ids).size) throw notFound('animal_not_found');
  }
  const name = `Dr ${c.user.first_name} ${c.user.last_name}`;
  const r = (await c.db.query(
    `insert into vet_recommendations (farm_id, kind, species, animal_ids, code, label, product, dose, start_date, duration_days, recall_days, withdrawal_days, note, vet_id, vet_name, vet_ordinal, kg_per_ml, route)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning *`,
    [fid(c), b.kind, b.species ?? null, b.animal_ids, b.code, b.label, b.product, b.dose, b.start_date, b.duration_days ?? null, b.recall_days,
     b.withdrawal_days ?? null, b.note, c.user.id, name, profile?.ordinal_number ?? null, b.kind === 'analysis' ? null : b.kg_per_ml ?? null, b.route])).rows[0];
  await audit(c.db, { actor: c.user.id, action: 'vet.recommendation_created', resource: 'vet_recommendation', resourceId: r.id, farmId: fid(c), ip: c.ip, details: { kind: b.kind, label: b.label } });
  const owners = await c.db.query(`select m.user_id from memberships m where m.farm_id = $1 and m.role in ('owner','collaborator') and m.status = 'active'`, [fid(c)]);
  for (const o of owners.rows) await notify(c.db, o.user_id, 'vet_recommendation', { vet: name, label: b.label, kind: b.kind });
  return withDates(r);
}));

/** L'éleveur marque une préconisation comme réalisée ; le vétérinaire peut aussi l'annuler. */
healthPlusRouter.patch('/health/recommendations/:id', h(async (c) => {
  if (!isUuid(c.req.params.id)) throw notFound();
  const b = parse(z.object({ status: z.enum(['active', 'done', 'cancelled']) }), c.req.body);
  const v = await activeVetGrant(c.db, fid(c), c.user.id);
  if (v) { if (!v.scopes.includes('health')) throw forbidden('vet_scope_denied'); }
  else await farmAccess(c, fid(c), 'write');
  const r = (await c.db.query(
    `update vet_recommendations set status = $3, done_at = case when $3 = 'done' then now() else null end, done_by = case when $3 = 'done' then $4::uuid else null end
      where id = $1 and farm_id = $2 returning *`, [c.req.params.id, fid(c), b.status, c.user.id])).rows[0];
  if (!r) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'vet.recommendation_status', resource: 'vet_recommendation', resourceId: r.id, farmId: fid(c), ip: c.ip, details: { status: b.status } });
  return withDates(r);
}));

// ---------- Vermifuge : traitement de plusieurs animaux, dose selon le poids ----------
// Deux chemins : préconisation du vétérinaire (rattachée) ou automédication (déclaration de responsabilité obligatoire).
const zTreat = z.object({
  decided_by: z.enum(['vet', 'farmer']), recommendation_id: z.string().uuid().nullable().optional(), date: zDate,
  treatment_kind: z.enum(['dewormer', 'anticoccidial']).default('dewormer'), product: z.string().trim().min(2).max(150), molecule: zOptText(100),
  kg_per_ml: z.number().positive().max(1000).nullable().optional(), max_ml: z.number().positive().max(1000).nullable().optional(), route: zOptText(100),
  withdrawal_days: z.number().int().min(0).max(365).nullable().optional(), withdrawal_milk_days: z.number().int().min(0).max(365).nullable().optional(),
  milk_excluded: z.boolean().default(false), recall_date: zDate.nullable().optional(),
  delivery: z.enum(['prescription', 'care_protocol', 'none']).nullable().optional(), prescription_ref: zOptText(80),
  declaration_accepted: z.boolean().optional(), declaration_version: z.string().max(40).optional(), declaration_lang: z.enum(['fr', 'en']).default('fr'), note: zOptText(1000),
  animals: z.array(z.object({ animal_id: z.string().uuid(), weight_kg: z.number().positive().max(300).nullable().optional(), dose_ml: z.number().positive().max(1000).nullable().optional() })).min(1).max(500),
}).refine((v) => !v.recall_date || v.recall_date > v.date, { message: 'recall_before_date', path: ['recall_date'] });

healthPlusRouter.post('/health/treatments', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(zTreat, c.req.body);
  if (b.date > new Date().toISOString().slice(0, 10)) throw bad('date_in_future');
  let rec: any = null;
  if (b.decided_by === 'vet') {
    if (!b.recommendation_id) throw bad('prescription_required');
    rec = (await c.db.query(`select * from vet_recommendations where id = $1 and farm_id = $2 and kind = 'dewormer' and status = 'active'`, [b.recommendation_id, fid(c)])).rows[0];
    if (!rec) throw notFound('recommendation_not_found');
  } else {
    if (b.declaration_accepted !== true || b.declaration_version !== SELF_MED_DECLARATION.version) throw bad('declaration_required');
    if (!b.delivery) throw bad('delivery_required');
  }
  const ids = [...new Set(b.animals.map((a) => a.animal_id))];
  const animals = (await c.db.query(`select id, internal_id, official_id, name, species, birth_date from animals where farm_id = $1 and id = any($2)`, [fid(c), ids])).rows;
  if (animals.length !== ids.length) throw notFound('animal_not_found');
  const kgPerMl = rec?.kg_per_ml ? Number(rec.kg_per_ml) : b.kg_per_ml ?? null;
  const lines = b.animals.map((x) => {
    const a = animals.find((y) => y.id === x.animal_id)!;
    if (a.birth_date && b.date < (typeof a.birth_date === 'string' ? a.birth_date : new Date(a.birth_date).toISOString().slice(0, 10))) throw bad('date_before_birth');
    // dose calculée côté serveur quand la posologie (mL/kg) est connue et l'animal pesé ; sinon dose saisie
    const dose = kgPerMl && x.weight_kg ? doseMl(x.weight_kg, kgPerMl, b.max_ml) : x.dose_ml ?? null;
    if (dose == null) throw bad('dose_required');
    return { a, weight: x.weight_kg ?? null, dose };
  });
  const at = new Date().toISOString();
  const batch = (await c.db.query('select gen_random_uuid() id')).rows[0].id as string;
  const who = `${c.user.first_name} ${c.user.last_name}`.trim();
  let declaration: any = null;
  if (b.decided_by === 'farmer') {
    const payload = { version: SELF_MED_DECLARATION.version, lang: b.declaration_lang, text: SELF_MED_DECLARATION[b.declaration_lang], user_id: c.user.id, name: who, at, ip: c.ip ?? null, batch,
      product: b.product, molecule: b.molecule, delivery: b.delivery, prescription_ref: b.prescription_ref,
      animals: lines.map((l) => ({ id: l.a.id, internal_id: l.a.internal_id, weight_kg: l.weight, dose_ml: l.dose })) };
    declaration = { ...payload, hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
  }
  const meat = rec ? rec.withdrawal_days : b.withdrawal_days ?? null;
  for (const l of lines) {
    await c.db.query(
      `insert into health_events (farm_id, animal_id, date, type, treatment_kind, molecule, product, dose, treatment, withdrawal_days, withdrawal_milk_days, milk_excluded,
         recall_date, note, author_id, recommendation_id, decided_by, delivery, prescription_ref, weight_kg, dose_ml, route, batch_id, declaration)
       values ($1,$2,$3,'treatment',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
      [fid(c), l.a.id, b.date, b.treatment_kind, rec ? rec.label : b.molecule, b.product, `${String(l.dose).replace('.', ',')} mL`, b.route,
       meat, b.withdrawal_milk_days ?? null, b.milk_excluded, b.recall_date ?? null, b.note, c.user.id, rec?.id ?? null, b.decided_by,
       rec ? 'prescription' : b.delivery, b.prescription_ref, l.weight, l.dose, b.route, batch, declaration]);
  }
  await audit(c.db, { actor: c.user.id, action: b.decided_by === 'farmer' ? 'health.self_medication_declared' : 'health.vet_treatment_recorded', resource: 'health_batch', resourceId: batch,
    farmId: fid(c), ip: c.ip, details: { product: b.product, animals: lines.length, hash: declaration?.hash ?? null, recommendation: rec?.id ?? null } });
  return { batch_id: batch, count: lines.length, doses: lines.map((l) => ({ animal_id: l.a.id, dose_ml: l.dose, weight_kg: l.weight })), declaration_hash: declaration?.hash ?? null };
}));

// ---------- Registre des traitements (PDF, mentions du registre d'élevage) ----------
healthPlusRouter.get('/health/register.pdf', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const farm = (await c.db.query('select name, ede_number from farms where id = $1', [fid(c)])).rows[0];
  const { rows } = await c.db.query(
    `select h.*, a.internal_id, a.official_id, a.name as animal_name, u.first_name || ' ' || u.last_name as author_name, r.vet_name, r.vet_ordinal
       from health_events h join animals a on a.id = h.animal_id left join users u on u.id = h.author_id left join vet_recommendations r on r.id = h.recommendation_id
      where h.farm_id = $1 and h.type = 'treatment' order by h.date, a.internal_id`, [fid(c)]);
  const pdf = await buildTreatmentRegisterPdf({ farm: farm?.name ?? '', ede: farm?.ede_number ?? null, rows });
  c.res.setHeader('Content-Type', 'application/pdf');
  c.res.setHeader('Content-Disposition', `attachment; filename="registre-traitements.pdf"`);
  c.res.send(Buffer.from(pdf));
}));
