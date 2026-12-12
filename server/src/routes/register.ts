import { Router } from 'express';
import { h, farmAccess, today, type Ctx } from '../http.js';
import { bad, forbidden, notFound } from '../lib/errors.js';
import { buildCessionPdf, CESSION_SECTIONS, type CessionAnimal, type CessionSection } from '../lib/cessionPdf.js';
import { audit } from '../lib/audit.js';
import { buildInventory, buildRegister, type RegAnimal } from '../lib/register.js';
import { buildInventoryPdf, buildMovesPdf, IN_FR, OUT_FR, partyOf } from '../lib/registerMovesPdf.js';

/** Registre des entrées et sorties, inventaire à une date, PDF et CSV. Lecture seule : tout vient des fiches. */
export const registerRouter = Router({ mergeParams: true });
const fid = (c: Ctx) => c.req.params.farmId as string;
const iso = (d: unknown) => (d === null || d === undefined ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

async function load(c: Ctx): Promise<RegAnimal[]> {
  await farmAccess(c, fid(c), 'read');
  const { rows } = await c.db.query(
    `select a.id, a.internal_id, a.official_id, a.name, a.sex, a.species, a.birth_date, a.origin, a.entry_date, a.entry_from, a.created_at, a.status,
            a.exit_date, a.exit_kind, a.exit_buyer, a.exit_reason, a.death_cause, a.dam_id, coalesce(d.name, d.internal_id) as dam_label
       from animals a left join animals d on d.id = a.dam_id where a.farm_id = $1 order by a.internal_id`, [fid(c)]);
  return rows.map((r) => ({ ...r, birth_date: iso(r.birth_date), entry_date: iso(r.entry_date), exit_date: iso(r.exit_date), created: iso(r.created_at)! }));
}
const yearOf = (c: Ctx) => {
  const y = Number(c.req.query.year ?? today().slice(0, 4));
  if (!Number.isInteger(y) || y < 1990 || y > Number(today().slice(0, 4))) throw bad('invalid_year');
  return y;
};
const dateOf = (c: Ctx) => {
  const d = String(c.req.query.date ?? `${Number(today().slice(0, 4)) + 1}-01-01`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw bad('date_iso');
  return d;
};
async function lambed(c: Ctx) {
  const { rows } = await c.db.query(
    `select id, min(d) as first from (
       select dam_id as id, birth_date as d from animals where farm_id = $1 and dam_id is not null and birth_date is not null
       union all select ewe_id, date from repro_events where farm_id = $1 and type = 'lambing') x group by id`, [fid(c)]);
  return new Map<string, string>(rows.map((r) => [r.id, iso(r.first)!]));
}
async function farmOf(c: Ctx) {
  return (await c.db.query('select name, ede_number from farms where id = $1', [fid(c)])).rows[0] ?? { name: '', ede_number: null };
}

registerRouter.get('/register', h(async (c) => buildRegister(await load(c), yearOf(c), today())));
registerRouter.get('/register/inventory', h(async (c) => { const a = await load(c); return buildInventory(a, dateOf(c), await lambed(c)); }));

registerRouter.get('/register/moves.pdf', h(async (c) => {
  const reg = buildRegister(await load(c), yearOf(c), today());
  const f = await farmOf(c);
  const pdf = await buildMovesPdf({ farm: f.name, ede: f.ede_number, reg });
  await audit(c.db, { actor: c.user.id, action: 'register.exported', resource: 'register', farmId: fid(c), details: { kind: 'moves_pdf', year: reg.year }, ip: c.ip });
  c.res.setHeader('Content-Type', 'application/pdf');
  c.res.setHeader('Content-Disposition', `attachment; filename="registre-entrees-sorties-${reg.year}.pdf"`);
  c.res.send(Buffer.from(pdf));
}));
registerRouter.get('/register/inventory.pdf', h(async (c) => {
  const a = await load(c); const inv = buildInventory(a, dateOf(c), await lambed(c));
  const f = await farmOf(c);
  const pdf = await buildInventoryPdf({ farm: f.name, ede: f.ede_number, inv });
  await audit(c.db, { actor: c.user.id, action: 'register.exported', resource: 'register', farmId: fid(c), details: { kind: 'inventory_pdf', date: inv.date }, ip: c.ip });
  c.res.setHeader('Content-Type', 'application/pdf');
  c.res.setHeader('Content-Disposition', `attachment; filename="inventaire-${inv.date}.pdf"`);
  c.res.send(Buffer.from(pdf));
}));
const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[";\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };
registerRouter.get('/register/moves.csv', h(async (c) => {
  const reg = buildRegister(await load(c), yearOf(c), today());
  const lines = [['date', 'sens', 'mouvement', 'identification', 'nom', 'espece', 'sexe', 'provenance_destination'].join(';')];
  for (const m of [...reg.moves].reverse()) for (const a of m.animals)
    lines.push([m.date, m.dir === 'in' ? 'entrée' : 'sortie', m.dir === 'in' ? IN_FR[m.kind] : OUT_FR[m.kind], a.official_id ?? a.internal_id, a.name ?? '', a.species === 'caprine' ? 'caprin' : 'ovin', a.sex, partyOf(m)].map(csvCell).join(';'));
  await audit(c.db, { actor: c.user.id, action: 'register.exported', resource: 'register', farmId: fid(c), details: { kind: 'moves_csv', year: reg.year }, ip: c.ip });
  c.res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  c.res.setHeader('Content-Disposition', `attachment; filename="registre-${reg.year}.csv"`);
  c.res.send('﻿' + lines.join('\r\n') + '\r\n');
}));


// ---------- Fiche de cession pour l'acheteur (une page par animal) ----------
const SECTIONS = new Set<string>(CESSION_SECTIONS);
registerRouter.get('/register/cession.pdf', h(async (c) => {
  const role = await farmAccess(c, fid(c), 'read');
  if (role === 'vet' || role === 'admin_grant') throw forbidden('export_reserved_to_farm');
  const ids = String(c.req.query.ids ?? '').split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (!ids.length || ids.length > 100) throw bad('invalid_ids');
  const sections = new Set((c.req.query.s ? String(c.req.query.s).split(',') : ['identity', 'origin', 'growth', 'repro', 'health']).filter((s) => SECTIONS.has(s))) as Set<CessionSection>;
  const txt = (v: unknown, max: number) => { const s = typeof v === 'string' ? v.trim().slice(0, max) : ''; return s || null; };
  const buyer = txt(c.req.query.buyer, 150), message = txt(c.req.query.msg, 400);
  const farm = (await c.db.query('select name, locality, ede_number from farms where id = $1', [fid(c)])).rows[0];
  const animals = (await c.db.query(
    `select a.*, b.label_fr as breed_label from animals a left join breeds b on b.code = a.breed_code where a.farm_id = $1 and a.id = any($2::uuid[]) order by a.internal_id`,
    [fid(c), ids])).rows;
  if (animals.length !== ids.length) throw notFound('animal_not_found');
  const breedNames = new Map<string, string>((await c.db.query('select code, label_fr from breeds')).rows.map((r) => [r.code, r.label_fr]));
  const day = today();
  const label = (r: any) => (r ? [r.name, r.official_id ?? r.internal_id].filter(Boolean).join(' · ') : null);
  const one = async (id: string | null) => (id ? (await c.db.query('select id, name, official_id, internal_id, sire_id, dam_id, sire_external, dam_external from animals where id = $1 and farm_id = $2', [id, fid(c)])).rows[0] ?? null : null);
  const parent = (row: any, ext: string | null) => label(row) ?? ext ?? null;
  const out: CessionAnimal[] = [];
  for (const a of animals) {
    const [s, d] = [await one(a.sire_id), await one(a.dam_id)];
    const [ss, sd, ds, dd] = [await one(s?.sire_id), await one(s?.dam_id), await one(d?.sire_id), await one(d?.dam_id)];
    const w = (await c.db.query('select date, weight_kg from weighings where animal_id = $1 and farm_id = $2 order by date', [a.id, fid(c)])).rows
      .map((r) => ({ date: iso(r.date)!, kg: Number(r.weight_kg) }));
    const bw = (await c.db.query('select birth_weight_kg from births where animal_id = $1', [a.id])).rows[0]?.birth_weight_kg;
    if (bw && a.birth_date && !w.some((x) => x.date === iso(a.birth_date))) w.unshift({ date: iso(a.birth_date)!, kg: Number(bw) });
    const rp = (await c.db.query(
      `select count(*) filter (where type = 'lambing')::int lambings, coalesce(sum(born_alive) filter (where type = 'lambing'),0)::int born_alive,
              coalesce(sum(born_dead) filter (where type = 'lambing'),0)::int born_dead, coalesce(sum(weaned),0)::int weaned,
              max(date) filter (where type = 'mating')::text last_mating
         from repro_events where farm_id = $1 and ewe_id = $2`, [fid(c), a.id])).rows[0];
    const matings = (await c.db.query(`select count(distinct (date, ewe_id))::int n from repro_events where farm_id = $1 and ram_id = $2 and type = 'mating'`, [fid(c), a.id])).rows[0].n;
    const offspring = (await c.db.query(`select count(*)::int n from animals where farm_id = $1 and ${a.sex === 'M' ? 'sire_id' : 'dam_id'} = $2`, [fid(c), a.id])).rows[0].n;
    const health = (await c.db.query(
      `select date::text, treatment_kind, product, molecule, treatment,
              case when withdrawal_days > 0 then (date + coalesce(duration_days, 1) - 1 + withdrawal_days)::text end as until
         from health_events where farm_id = $1 and animal_id = $2 and type = 'treatment' order by date`, [fid(c), a.id])).rows;
    const photo = a.photo_file_id ? (await c.db.query('select mime, data from files where id = $1 and farm_id = $2', [a.photo_file_id, fid(c)])).rows[0] ?? null : null;
    const breed = a.breed_mix?.length ? a.breed_mix.map((x: string) => breedNames.get(x) ?? x).join(' × ') : a.breed_label;
    out.push({
      a: { ...a, birth_date: iso(a.birth_date), entry_date: iso(a.entry_date), exit_date: iso(a.exit_date) }, breed, photo,
      sire: parent(s, a.sire_external), dam: parent(d, a.dam_external),
      grand: { ss: parent(ss, s?.sire_external ?? null), sd: parent(sd, s?.dam_external ?? null), ds: parent(ds, d?.sire_external ?? null), dd: parent(dd, d?.dam_external ?? null) },
      weights: w, repro: { ...rp, matings, offspring },
      health: health.map((h) => ({ date: h.date, kind: h.treatment_kind, product: h.product, molecule: h.molecule, treatment: h.treatment, until: h.until })),
    });
  }
  const pdf = await buildCessionPdf({ farm: { name: farm?.name ?? '', locality: farm?.locality ?? null, ede_number: farm?.ede_number ?? null }, animals: out, sections, buyer, message, today: day });
  await audit(c.db, { actor: c.user.id, action: 'register.exported', resource: 'register', farmId: fid(c), details: { kind: 'cession_pdf', animals: ids.length, sections: [...sections] }, ip: c.ip });
  const name = animals.length === 1 ? (animals[0].official_id ?? animals[0].internal_id).replace(/[^A-Za-z0-9-]+/g, '-') : `${animals.length}-animaux`;
  c.res.setHeader('Content-Type', 'application/pdf');
  c.res.setHeader('Content-Disposition', `attachment; filename="fiche-cession-${name}.pdf"`);
  c.res.send(Buffer.from(pdf));
}));
