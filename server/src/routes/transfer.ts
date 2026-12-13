import { Router } from 'express';
import { z } from 'zod';
import { createHash, randomInt } from 'node:crypto';
import { h, parse, farmAccess, today, type Ctx } from '../http.js';
import { HttpError, bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/mail.js';

/**
 * Documents joints à la fiche d'un animal (fiche de cession, pedigree, facture, certificat…)
 * et transfert d'un animal vendu vers l'exploitation de l'acheteur, s'il utilise aussi l'application.
 * Le transfert passe par un code à usage unique remis par le vendeur : aucune recherche par adresse e-mail.
 */
export const documentsRouter = Router({ mergeParams: true });
export const transferRouter = Router({ mergeParams: true });
export const transferPublicRouter = Router();

const fid = (c: Ctx) => c.req.params.farmId as string;
const isUuid = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);
const iso = (d: unknown) => (d == null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

export const DOC_KINDS = ['cession', 'pedigree', 'invoice', 'sanitary', 'other'] as const;
const DOC_MIMES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
const MAX_DOC = 10 * 1024 * 1024, MAX_DOCS = 30;

function checkDoc(mime: string, data: Buffer) {
  if (data.length > MAX_DOC) throw bad('file_too_large');
  const magic = data.subarray(0, 4).toString('hex');
  const ok = mime === 'image/png' ? magic === '89504e47' : mime === 'image/jpeg' ? magic.startsWith('ffd8ff') : data.subarray(0, 5).toString() === '%PDF-';
  if (!ok) throw bad('file_type_mismatch');
}
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function animalOf(c: Ctx, id: unknown) {
  if (!isUuid(id)) throw notFound();
  const a = (await c.db.query('select id, farm_id, status from animals where id = $1 and farm_id = $2', [id, fid(c)])).rows[0];
  if (!a) throw notFound();
  return a;
}

// ---------- Documents de l'animal ----------
documentsRouter.get('/animals/:id/documents', h(async (c) => {
  const role = await farmAccess(c, fid(c), 'read');
  const a = await animalOf(c, c.req.params.id);
  // La facture reste entre l'éleveur et ses collaborateurs : le vétérinaire ne la voit pas
  const { rows } = await c.db.query(
    `select id, kind, name, mime, size, source, created_at from animal_documents
      where animal_id = $1 and farm_id = $2 and ($3 or kind <> 'invoice') order by created_at`, [a.id, fid(c), role === 'owner' || role === 'collaborator']);
  return rows;
}));

documentsRouter.post('/animals/:id/documents', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const a = await animalOf(c, c.req.params.id);
  const b = parse(z.object({
    kind: z.enum(DOC_KINDS), name: z.string().trim().min(1).max(150), mime: z.enum(DOC_MIMES), data_base64: z.string().min(10).max(14_500_000),
  }), c.req.body);
  const n = (await c.db.query('select count(*)::int as n from animal_documents where animal_id = $1', [a.id])).rows[0].n;
  if (n >= MAX_DOCS) throw bad('too_many_documents');
  const data = Buffer.from(b.data_base64, 'base64');
  checkDoc(b.mime, data);
  const { rows } = await c.db.query(
    `insert into animal_documents (farm_id, animal_id, kind, name, mime, size, sha256, data, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id, kind, name, mime, size, source, created_at`,
    [fid(c), a.id, b.kind, b.name, b.mime, data.length, sha(data), data, c.user.id]);
  await audit(c.db, { actor: c.user.id, action: 'animal.document_added', resource: 'animal', resourceId: a.id, farmId: fid(c), details: { kind: b.kind }, ip: c.ip });
  return rows[0];
}));

documentsRouter.get('/animals/:id/documents/:docId', h(async (c) => {
  const role = await farmAccess(c, fid(c), 'read');
  const a = await animalOf(c, c.req.params.id);
  if (!isUuid(c.req.params.docId)) throw notFound();
  const d = (await c.db.query('select name, mime, kind, data from animal_documents where id = $1 and animal_id = $2 and farm_id = $3',
    [c.req.params.docId, a.id, fid(c)])).rows[0];
  if (!d || (d.kind === 'invoice' && role !== 'owner' && role !== 'collaborator')) throw notFound();
  c.res.setHeader('Content-Type', d.mime);
  c.res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(d.name)}"`);
  c.res.setHeader('Cache-Control', 'private, max-age=300');
  c.res.send(d.data);
}));

documentsRouter.delete('/animals/:id/documents/:docId', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const a = await animalOf(c, c.req.params.id);
  if (!isUuid(c.req.params.docId)) throw notFound();
  const r = await c.db.query('delete from animal_documents where id = $1 and animal_id = $2 and farm_id = $3 returning kind', [c.req.params.docId, a.id, fid(c)]);
  if (!r.rowCount) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'animal.document_deleted', resource: 'animal', resourceId: a.id, farmId: fid(c), details: { kind: r.rows[0].kind }, ip: c.ip });
}));

// ---------- Transfert : côté vendeur ----------
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
export const normCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

const zCreate = z.object({
  animal_ids: z.array(z.string().uuid()).min(1).max(100).transform((a) => [...new Set(a)]),
  include: z.object({ price: z.boolean().default(false), notes: z.boolean().default(false), docs: z.boolean().default(true) }).default({ price: false, notes: false, docs: true }),
});

/** Copie figée de la fiche : identité, pesées, naissance, santé (délais d'attente compris), reproduction, documents et photo. */
async function snapshotOf(c: Ctx, a: any, include: { price: boolean; notes: boolean; docs: boolean }) {
  const par = async (id: string | null, ext: string | null) => {
    if (id) {
      const p = (await c.db.query('select internal_id, official_id, name from animals where id = $1', [id])).rows[0];
      if (p) return [p.name, p.official_id || p.internal_id].filter(Boolean).join(' · ');
    }
    return ext ?? null;
  };
  const strip = (r: any, ...keys: string[]) => { const o = { ...r }; for (const k of keys) delete o[k]; return o; };
  const w = await c.db.query('select * from weighings where animal_id = $1 and farm_id = $2 order by date', [a.id, fid(c)]);
  const birth = (await c.db.query('select * from births where animal_id = $1 and farm_id = $2', [a.id, fid(c)])).rows[0] ?? null;
  const he = await c.db.query('select * from health_events where animal_id = $1 and farm_id = $2 order by date', [a.id, fid(c)]);
  const re = await c.db.query(
    `select r.type, r.date::text, r.end_date::text, r.result, r.born_alive, r.born_dead, r.weaned, r.note,
            coalesce(m.name, m.official_id, m.internal_id) as mate
       from repro_events r left join animals m on m.id = (case when r.ewe_id = $1 then r.ram_id else r.ewe_id end)
      where r.farm_id = $2 and (r.ewe_id = $1 or r.ram_id = $1) order by r.date`, [a.id, fid(c)]);
  return {
    animal: {
      internal_id: a.internal_id, official_id: a.official_id, name: a.name, sex: a.sex, species: a.species,
      birth_date: iso(a.birth_date), birth_date_approx: a.birth_date_approx, breed_code: a.breed_code, breed_declared: a.breed_declared,
      breed_mix: a.breed_mix, objective: a.objective, origin: a.origin, entry_date: iso(a.entry_date), entry_from: a.entry_from,
      sire: await par(a.sire_id, a.sire_external), dam: await par(a.dam_id, a.dam_external),
      parentage_source: a.parentage_source, parentage_certainty: a.parentage_certainty,
      exit_date: iso(a.exit_date), price: include.price ? (a.exit_price == null ? null : Number(a.exit_price)) : null,
      notes: include.notes ? a.notes : null,
    },
    weighings: w.rows.map((r) => strip(r, 'id', 'farm_id', 'animal_id', 'operator_id', 'client_uuid', 'photo_file_id')),
    birth: birth ? strip(birth, 'animal_id', 'farm_id', 'photo_file_id') : null,
    health: he.rows.map((r) => strip(r, 'id', 'farm_id', 'animal_id', 'author_id', 'recommendation_id', 'batch_id', 'product_photo_id')),
    repro: re.rows,
  };
}

transferRouter.post('/transfers', h(async (c) => {
  const role = await farmAccess(c, fid(c), 'write');
  if (role !== 'owner' && role !== 'collaborator') throw forbidden();
  const b = parse(zCreate, c.req.body);
  const animals = (await c.db.query('select * from animals where farm_id = $1 and id = any($2::uuid[])', [fid(c), b.animal_ids])).rows;
  if (animals.length !== b.animal_ids.length) throw notFound();
  const unsold = animals.filter((a) => a.status !== 'sold');
  if (unsold.length) throw conflict('animal_not_sold', { ids: unsold.map((a) => a.internal_id) });
  const busy = await c.db.query(
    `select a.internal_id from animal_transfer_items i join animal_transfers t on t.id = i.transfer_id join animals a on a.id = i.animal_id
      where i.animal_id = any($1::uuid[]) and (t.status = 'accepted' or (t.status = 'pending' and t.expires_at > now()))`, [b.animal_ids]);
  if (busy.rowCount) throw conflict('transfer_exists', { ids: busy.rows.map((r) => r.internal_id) });
  const farm = (await c.db.query('select name from farms where id = $1', [fid(c)])).rows[0];
  const buyers = [...new Set(animals.map((a) => a.exit_buyer).filter(Boolean))];
  const dates = animals.map((a) => iso(a.exit_date)).filter(Boolean).sort() as string[];
  let t: any;
  for (let i = 0; i < 5 && !t; i++) {
    t = (await c.db.query(
      `insert into animal_transfers (code, from_farm_id, from_farm_name, buyer_name, sale_date, include, created_by)
       values ($1,$2,$3,$4,$5,$6,$7) on conflict (code) do nothing returning *`,
      [newCode(), fid(c), farm.name, buyers.length === 1 ? buyers[0] : null, dates.at(-1) ?? null, JSON.stringify(b.include), c.user.id])).rows[0];
  }
  if (!t) throw new Error('transfer_code');
  for (const a of animals) {
    const snap = await snapshotOf(c, a, b.include);
    const it = (await c.db.query('insert into animal_transfer_items (transfer_id, animal_id, snapshot) values ($1,$2,$3) returning id',
      [t.id, a.id, JSON.stringify(snap)])).rows[0];
    if (b.include.docs) await c.db.query(
      `insert into animal_transfer_files (item_id, kind, name, mime, size, sha256, data)
       select $1, kind, name, mime, size, sha256, data from animal_documents where animal_id = $2 and farm_id = $3 and ($4 or kind <> 'invoice')`,
      [it.id, a.id, fid(c), b.include.price]);
    if (a.photo_file_id) await c.db.query(
      `insert into animal_transfer_files (item_id, kind, name, mime, size, sha256, data)
       select $1, 'photo', name, mime, size, sha256, data from files where id = $2 and farm_id = $3`, [it.id, a.photo_file_id, fid(c)]);
  }
  await audit(c.db, { actor: c.user.id, action: 'transfer.created', resource: 'transfer', resourceId: t.id, farmId: fid(c), details: { n: animals.length }, ip: c.ip });
  return present(t, animals.length);
}));

const present = (t: any, n?: number) => ({
  id: t.id, code: t.code, status: t.status === 'pending' && new Date(t.expires_at) <= new Date() ? 'expired' : t.status,
  buyer_name: t.buyer_name, sale_date: iso(t.sale_date), include: t.include, expires_at: t.expires_at, created_at: t.created_at,
  decided_at: t.decided_at, ...(n === undefined ? {} : { n }),
});

transferRouter.get('/transfers', h(async (c) => {
  const role = await farmAccess(c, fid(c), 'read');
  if (role !== 'owner' && role !== 'collaborator') throw forbidden();
  const animal = c.req.query.animal_id;
  const { rows } = await c.db.query(
    `select t.*, (select count(*)::int from animal_transfer_items i where i.transfer_id = t.id) as n,
            (select json_agg(json_build_object('animal_id', i.animal_id, 'internal_id', i.snapshot->'animal'->>'internal_id', 'name', i.snapshot->'animal'->>'name'))
               from animal_transfer_items i where i.transfer_id = t.id) as animals
       from animal_transfers t where t.from_farm_id = $1
        and ($2::uuid is null or exists (select 1 from animal_transfer_items i where i.transfer_id = t.id and i.animal_id = $2::uuid))
      order by t.created_at desc limit 100`, [fid(c), isUuid(animal) ? animal : null]);
  return rows.map((t) => ({ ...present(t, t.n), animals: t.animals ?? [] }));
}));

transferRouter.delete('/transfers/:tid', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!isUuid(c.req.params.tid)) throw notFound();
  const r = await c.db.query(`update animal_transfers set status = 'cancelled', decided_at = now(), decided_by = $3
                               where id = $1 and from_farm_id = $2 and status = 'pending' returning id`, [c.req.params.tid, fid(c), c.user.id]);
  if (!r.rowCount) throw conflict('transfer_not_pending');
  // Les copies figées ne servent plus : on libère la place
  await c.db.query('delete from animal_transfer_files where item_id in (select id from animal_transfer_items where transfer_id = $1)', [c.req.params.tid]);
  await audit(c.db, { actor: c.user.id, action: 'transfer.cancelled', resource: 'transfer', resourceId: c.req.params.tid, farmId: fid(c), ip: c.ip });
}));

// ---------- Transfert : côté acheteur (lecture par le code uniquement) ----------
const SVC = { ctx: 'transfer_service' } as const;
/** Limite les essais de codes au hasard : 20 codes inconnus par heure et par compte. */
const misses = new Map<string, { n: number; until: number }>();
function miss(userId: string) {
  const m = misses.get(userId);
  if (!m || m.until <= Date.now()) misses.set(userId, { n: 1, until: Date.now() + 3600_000 });
  else m.n++;
}
export const _resetTransferGuard = () => misses.clear();

async function byCode(c: Ctx, raw: unknown, lock = false) {
  const code = normCode(String(raw ?? ''));
  const m = misses.get(c.user.id);
  if (m && m.until > Date.now() && m.n >= 20) throw new HttpError(429, 'too_many_attempts');
  if (code.length !== 8) throw bad('transfer_code_invalid');
  const t = (await c.db.query(`select * from animal_transfers where code = $1 ${lock ? 'for update' : ''}`, [code])).rows[0];
  if (!t) { miss(c.user.id); throw notFound('transfer_not_found'); }
  if (t.status === 'cancelled') throw conflict('transfer_cancelled');
  if (t.status !== 'pending') throw conflict('transfer_used');
  if (new Date(t.expires_at) <= new Date()) throw conflict('transfer_expired');
  return t;
}

transferPublicRouter.get('/preview', h(async (c) => {
  const t = await byCode(c, c.req.query.code);
  if (await c.db.query('select 1 from memberships where farm_id = $1 and user_id = $2 and status = \'active\'', [t.from_farm_id, c.user.id]).then((r) => r.rowCount))
    throw conflict('transfer_own_farm');
  const items = await c.db.query(
    `select i.id, i.snapshot,
            (select json_agg(json_build_object('kind', f.kind, 'name', f.name) order by f.kind) from animal_transfer_files f where f.item_id = i.id) as files
       from animal_transfer_items i where i.transfer_id = $1 order by i.snapshot->'animal'->>'internal_id'`, [t.id]);
  return {
    code: t.code, from_farm_name: t.from_farm_name, buyer_name: t.buyer_name, sale_date: iso(t.sale_date), expires_at: t.expires_at, include: t.include,
    items: items.rows.map((r) => {
      const s = r.snapshot, files = (r.files ?? []) as { kind: string; name: string }[];
      return {
        id: r.id, ...s.animal,
        counts: { weighings: s.weighings.length, health: s.health.length, repro: s.repro.length, birth: !!s.birth },
        documents: files.filter((f) => f.kind !== 'photo'), has_photo: files.some((f) => f.kind === 'photo'),
        last_weight: s.weighings.length ? { date: iso(s.weighings.at(-1).date), kg: Number(s.weighings.at(-1).weight_kg) } : null,
      };
    }),
  };
}, SVC));

const zAccept = z.object({
  code: z.string().min(8).max(20),
  lot_id: z.string().uuid().nullable().optional(),
  internal_ids: z.record(z.string().uuid(), z.string().trim().min(1).max(50)).optional().default({}),
});

transferRouter.post('/transfers/accept', h(async (c) => {
  const role = await farmAccess(c, fid(c), 'write');
  if (role !== 'owner' && role !== 'collaborator') throw forbidden();
  const b = parse(zAccept, c.req.body);
  const t = await byCode(c, b.code, true);
  if (t.from_farm_id === fid(c)) throw conflict('transfer_own_farm');
  if (b.lot_id && !(await c.db.query('select 1 from lots where id = $1 and farm_id = $2', [b.lot_id, fid(c)])).rowCount) throw bad('lot_not_found');
  const items = (await c.db.query('select * from animal_transfer_items where transfer_id = $1 order by id', [t.id])).rows;
  const ids = items.map((i) => b.internal_ids[i.id] ?? i.snapshot.animal.internal_id);
  const offs = items.map((i) => i.snapshot.animal.official_id).filter(Boolean);
  const takenI = await c.db.query('select internal_id from animals where farm_id = $1 and internal_id = any($2::text[])', [fid(c), ids]);
  const takenO = offs.length ? await c.db.query('select official_id from animals where farm_id = $1 and official_id = any($2::text[])', [fid(c), offs]) : { rowCount: 0, rows: [] };
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  if (takenI.rowCount || takenO.rowCount || dup.length) {
    throw conflict('transfer_id_conflict', {
      items: items.filter((i, k) => takenI.rows.some((r: any) => r.internal_id === ids[k]) || dup.includes(ids[k])).map((i) => ({ id: i.id, internal_id: ids[items.indexOf(i)] })),
      official_ids: takenO.rows.map((r: any) => r.official_id),
    });
  }
  const entry = t.sale_date ? iso(t.sale_date)! : today();
  const created: string[] = [];
  for (const [k, it] of items.entries()) {
    const a = it.snapshot.animal;
    const record = { from_farm: t.from_farm_name, transfer_code: t.code, transferred_at: new Date().toISOString(),
      seller_internal_id: a.internal_id, previous_origin: a.origin, previous_entry_date: a.entry_date, previous_entry_from: a.entry_from,
      repro: it.snapshot.repro, notes: a.notes ?? null };
    const na = (await c.db.query(
      `insert into animals (farm_id, internal_id, official_id, name, sex, species, birth_date, birth_date_approx, breed_code, breed_declared, breed_mix, objective,
                            sire_external, dam_external, parentage_source, parentage_certainty, lot_id, origin, entry_date, entry_from, purchase_price, status, origin_record)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'bought',$18,$19,$20,'active',$21) returning id`,
      [fid(c), ids[k], a.official_id ?? null, a.name ?? null, a.sex, a.species ?? 'ovine', a.birth_date, !!a.birth_date_approx, a.breed_code ?? null,
       a.breed_declared ?? null, a.breed_mix ?? null, a.objective ?? null, a.sire, a.dam, a.sire || a.dam ? (a.parentage_source ?? 'declared') : null,
       a.sire || a.dam ? a.parentage_certainty ?? null : null, b.lot_id ?? null, entry, t.from_farm_name, a.price ?? null, JSON.stringify(record)])).rows[0];
    const over = (x: any) => JSON.stringify({ ...x, farm_id: fid(c), animal_id: na.id });
    for (const w of it.snapshot.weighings)
      await c.db.query(`insert into weighings select (jsonb_populate_record(null::weighings, $1::jsonb || jsonb_build_object('id', gen_random_uuid(), 'source', coalesce($1::jsonb->>'source', 'manual')))).*`, [over(w)]);
    if (it.snapshot.birth) await c.db.query('insert into births select (jsonb_populate_record(null::births, $1::jsonb)).*', [over(it.snapshot.birth)]);
    for (const e of it.snapshot.health)
      await c.db.query(`insert into health_events select (jsonb_populate_record(null::health_events, $1::jsonb || jsonb_build_object('id', gen_random_uuid(), 'author_id', $2::uuid))).*`,
        [over(e), c.user.id]);
    const files = (await c.db.query('select * from animal_transfer_files where item_id = $1', [it.id])).rows;
    for (const f of files) {
      if (f.kind === 'photo') {
        const ph = (await c.db.query(
          `insert into files (farm_id, kind, name, mime, size, sha256, data, uploaded_by) values ($1,'animal_photo',$2,$3,$4,$5,$6,$7) returning id`,
          [fid(c), f.name, f.mime, f.size, f.sha256, f.data, c.user.id])).rows[0];
        await c.db.query('update animals set photo_file_id = $2 where id = $1', [na.id, ph.id]);
      } else {
        await c.db.query(
          `insert into animal_documents (farm_id, animal_id, kind, name, mime, size, sha256, data, source, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,'transfer',$9)`,
          [fid(c), na.id, f.kind, f.name, f.mime, f.size, f.sha256, f.data, c.user.id]);
      }
    }
    await c.db.query('update animal_transfer_items set accepted_animal_id = $2 where id = $1', [it.id, na.id]);
    created.push(na.id);
  }
  await c.db.query(`update animal_transfers set status = 'accepted', accepted_farm_id = $2, decided_by = $3, decided_at = now() where id = $1`, [t.id, fid(c), c.user.id]);
  await c.db.query('delete from animal_transfer_files where item_id in (select id from animal_transfer_items where transfer_id = $1)', [t.id]);
  const buyer = (await c.db.query('select name from farms where id = $1', [fid(c)])).rows[0];
  if (t.created_by) await notify(c.db, t.created_by, 'transfer_accepted', { code: t.code, farm: buyer?.name ?? null, n: created.length, farm_id: t.from_farm_id });
  await audit(c.db, { actor: c.user.id, action: 'transfer.accepted', resource: 'transfer', resourceId: t.id, farmId: fid(c), details: { n: created.length }, ip: c.ip });
  return { accepted: created.length, ids: created };
}, SVC));

transferPublicRouter.post('/refuse', h(async (c) => {
  const b = parse(z.object({ code: z.string().min(8).max(20) }), c.req.body);
  const t = await byCode(c, b.code, true);
  if (await c.db.query('select 1 from memberships where farm_id = $1 and user_id = $2 and status = \'active\'', [t.from_farm_id, c.user.id]).then((r) => r.rowCount))
    throw conflict('transfer_own_farm');
  await c.db.query(`update animal_transfers set status = 'refused', decided_by = $2, decided_at = now() where id = $1`, [t.id, c.user.id]);
  await c.db.query('delete from animal_transfer_files where item_id in (select id from animal_transfer_items where transfer_id = $1)', [t.id]);
  if (t.created_by) await notify(c.db, t.created_by, 'transfer_refused', { code: t.code, farm_id: t.from_farm_id });
}, SVC));
