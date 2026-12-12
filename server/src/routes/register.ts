import { Router } from 'express';
import { h, farmAccess, today, type Ctx } from '../http.js';
import { bad } from '../lib/errors.js';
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

