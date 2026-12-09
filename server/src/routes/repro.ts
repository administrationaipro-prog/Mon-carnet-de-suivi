import { Router } from 'express';
import { z } from 'zod';
import { h, parse, farmAccess, zDate, zOptText, today, type Ctx } from '../http.js';
import { bad, conflict } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { inbreedingVerdict, toPercent } from '../lib/pedigree.js';
import { loadPedigree, inbreedingLimits } from '../lib/pedigreeDb.js';
import { gmqSeries, mean, round, addDays } from '../lib/indicators.js';
import { listGestations, getAnimal, saveBirth } from './animals.js';

/** Reproduction « en un coup d'œil » : luttes en cours, gestations, mises bas, carrières des brebis. */
export const reproRouter = Router({ mergeParams: true });
const fid = (c: Ctx) => c.req.params.farmId as string;
const label = (a: { name?: string | null; internal_id: string }) => a.name ?? a.internal_id;

reproRouter.get('/repro/overview', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const t = today();
  const all = await listGestations(c, fid(c), null);
  const open = all.filter((g) => g.open), gest = all.filter((g) => !g.open);
  // Luttes en cours regroupées par bélier
  const groups = new Map<string, any>();
  for (const g of open) {
    const k = g.ram_id ?? 'none';
    if (!groups.has(k)) groups.set(k, { ram_id: g.ram_id, ram_name: g.ram_name ?? g.ram_internal_id ?? null, ram_breed_code: g.ram_breed_code ?? null, ram_photo_file_id: g.ram_photo_file_id ?? null, start: g.start, ewes: [] });
    const x = groups.get(k);
    if (g.start < x.start) x.start = g.start;
    x.ewes.push({ repro_id: g.id, ewe_id: g.ewe_id, name: g.ewe_name ?? g.ewe_internal_id, start: g.start, observed: g.observed });
  }
  const imminent = all.filter((g) => !g.open && g.days_left <= 10 && g.confirmed !== false).map((g) => ({ ...g }));
  // Naissances attendues : 6 mois à partir du mois en cours
  const months: { month: string; n: number }[] = [];
  const d0 = new Date(t.slice(0, 7) + '-01T12:00:00Z');
  for (let i = 0; i < 6; i++) { const d = new Date(d0); d.setUTCMonth(d.getUTCMonth() + i); months.push({ month: d.toISOString().slice(0, 7), n: 0 }); }
  for (const g of gest) { const m = months.find((x) => x.month === g.expected.slice(0, 7)); if (m) m.n++; }
  return {
    counts: { in_mating: open.length, pregnant: gest.length, due_10: imminent.length, to_confirm: gest.filter((g) => g.check_due).length },
    luttes: [...groups.values()].map((x) => ({ ...x, days: Math.round((Date.parse(t) - Date.parse(x.start)) / 86400000) })),
    imminent, gestations: gest, calendar: months,
  };
}));

/** Race de l'agneau d'après celles des parents. */
function lambBreed(ram?: string | null, ewe?: string | null) {
  if (!ram || !ewe || ram === 'UNKNOWN' || ewe === 'UNKNOWN') return null;
  if (ram === ewe) return ram;
  const pair = [ram, ewe].sort().join('+');
  if (pair === 'BLACKBELLY+ILE_DE_FRANCE') return 'BB_X_IDF';
  if (pair === 'ILE_DE_FRANCE+SAINT_MARTIN') return 'SM_X_IDF';
  return 'CROSS_OTHER';
}

const zLambing = z.object({
  ewe_id: z.string().uuid(), date: zDate, ram_id: z.string().uuid().nullable().optional(),
  born_dead: z.number().int().min(0).max(8).default(0),
  lambs: z.array(z.object({ sex: z.enum(['M', 'F']), weight_kg: z.number().positive().max(15).nullable().optional(), official_id: zOptText(50), name: zOptText(100) })).max(8),
  note: zOptText(), client_uuid: z.string().uuid().optional(),
});
/**
 * Mise bas en un geste : enregistre l'événement et crée les agneaux nés vivants dans le cheptel,
 * reliés à leur mère et au bélier de la lutte. Idempotent avec client_uuid (saisie hors connexion).
 */
reproRouter.post('/repro/lambing', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(zLambing, c.req.body);
  const f = fid(c);
  if (b.client_uuid) {
    const prev = (await c.db.query('select * from repro_events where farm_id = $1 and client_uuid = $2', [f, b.client_uuid])).rows[0];
    if (prev) {
      if (prev.ewe_id !== b.ewe_id) throw conflict('client_uuid_conflict');
      const lambs = (await c.db.query('select id, internal_id, official_id, sex from animals where dam_id = $1 and birth_date = $2 order by internal_id', [prev.ewe_id, prev.date])).rows;
      return { event: prev, lambs, sire_skipped: false, duplicate: true };
    }
  }
  if (b.date > today()) throw bad('date_in_future');
  if (b.lambs.length + b.born_dead < 1) throw bad('born_alive_required');
  const ewe = await getAnimal(c, b.ewe_id);
  if (ewe.sex !== 'F') throw bad('dam_must_be_female');
  let ramId = b.ram_id ?? null;
  if (ramId === null && b.ram_id === undefined) ramId = (await listGestations(c, f, ewe.id))[0]?.ram_id ?? null;
  const ram = ramId ? await getAnimal(c, ramId) : null;
  if (ram && ram.sex !== 'M') throw bad('sire_must_be_male');
  for (const l of b.lambs) {
    if (!l.official_id) continue;
    if ((await c.db.query('select 1 from animals where farm_id = $1 and official_id = $2', [f, l.official_id])).rowCount) throw conflict('official_id_taken', { official_id: l.official_id });
  }
  if (new Set(b.lambs.map((l) => l.official_id).filter(Boolean)).size !== b.lambs.filter((l) => l.official_id).length) throw bad('official_id_duplicate');

  const ev = (await c.db.query(
    `insert into repro_events (farm_id, ewe_id, type, date, ram_id, born_alive, born_dead, note, author_id, client_uuid)
     values ($1,$2,'lambing',$3,$4,$5,$6,$7,$8,$9) returning *`,
    [f, ewe.id, b.date, ram?.id ?? null, b.lambs.length, b.born_dead, b.note, c.user.id, b.client_uuid ?? null])).rows[0];

  // Consanguinité : au-delà de la limite, l'agneau est créé sans lien vers le père (règle du carnet).
  let sireId: string | null = ram?.id ?? null, sireSkipped = false, inbreeding: number | null = null;
  if (ram) {
    const ped = await loadPedigree(c.db, f);
    let k: number;
    try { k = ped.kinship(ram.id, ewe.id); } catch { throw bad('pedigree_cycle'); }
    inbreeding = toPercent(k);
    const { warn, max } = await inbreedingLimits(c.db);
    if (inbreedingVerdict(k, warn, max) === 'refused') { sireId = null; sireSkipped = true; }
  }
  const breed = lambBreed(ram?.breed_code, ewe.breed_code);
  const base = `${String(ewe.internal_id).slice(0, 30)}-${b.date.slice(0, 4)}`;
  const taken = new Set((await c.db.query('select internal_id from animals where farm_id = $1 and internal_id like $2', [f, base + '-%'])).rows.map((r) => r.internal_id));
  let n = 1;
  const lambs: any[] = [];
  for (const l of b.lambs) {
    while (taken.has(`${base}-${n}`)) n++;
    const iid = `${base}-${n}`; taken.add(iid);
    const notes = sireSkipped ? `Père probable : ${label(ram!)} — non relié (consanguinité ${inbreeding} % au-delà de la limite).` : null;
    const a = (await c.db.query(
      `insert into animals (farm_id, internal_id, official_id, name, sex, birth_date, breed_code, status, sire_id, dam_id, sire_external, parentage_source, parentage_certainty, lot_id, notes, species)
       values ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9,$10,'observed',$11,$12,$13,$14) returning id, internal_id, official_id, sex`,
      [f, iid, l.official_id, l.name, l.sex, b.date, breed, sireId, ewe.id, sireSkipped ? label(ram!) : null, sireId ? 'probable' : 'certain', ewe.lot_id ?? null, notes, ewe.species ?? 'ovine'])).rows[0];
    await saveBirth(c, a.id, { litter_size: Math.min(6, Math.max(1, b.lambs.length + b.born_dead)), birth_weight_kg: l.weight_kg ?? null });
    await audit(c.db, { actor: c.user.id, action: 'animal.created', resource: 'animal', resourceId: a.id, farmId: f, ip: c.ip });
    lambs.push(a);
  }
  return { event: ev, lambs, sire_skipped: sireSkipped, inbreeding_percent: inbreeding };
}));

/**
 * Carrière de chaque brebis (chiffres descriptifs tirés des saisies, aucun conseil) :
 * mises bas, agneaux nés vivants par portée, écart moyen entre deux agnelages, agneaux perdus avant sevrage,
 * croissance moyenne de ses agneaux.
 */
reproRouter.get('/repro/careers', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const f = fid(c);
  const ewes = (await c.db.query(
    `select id, internal_id, name, breed_code, birth_date::text as birth_date, photo_file_id, species from animals where farm_id = $1 and sex = 'F' and status = 'active' order by coalesce(name, internal_id)`, [f])).rows;
  const ev = (await c.db.query(`select ewe_id, type, date::text as date, born_alive, born_dead from repro_events where farm_id = $1 and type in ('lambing','abortion','mating') order by date`, [f])).rows;
  const kids = (await c.db.query(`select id, dam_id, birth_date::text as birth_date, status, exit_date::text as exit_date from animals where farm_id = $1 and dam_id is not null`, [f])).rows;
  const ws = (await c.db.query('select animal_id, date, weight_kg from weighings where farm_id = $1 order by date', [f])).rows;
  const wsBy = new Map<string, any[]>();
  for (const w of ws) { if (!wsBy.has(w.animal_id)) wsBy.set(w.animal_id, []); wsBy.get(w.animal_id)!.push(w); }
  const t = today();
  // les agnelles de moins de 8 mois sans événement de reproduction ne sont pas encore des brebis
  return ewes.filter((e) => !e.birth_date || e.birth_date <= addDays(t, -240) || ev.some((x) => x.ewe_id === e.id)).map((e) => {
    const mine = ev.filter((x) => x.ewe_id === e.id);
    const lambings = mine.filter((x) => x.type === 'lambing').map((x) => ({ date: x.date, born_alive: x.born_alive ?? 0, born_dead: x.born_dead ?? 0 }));
    const gaps: number[] = [];
    for (let i = 1; i < lambings.length; i++) gaps.push((Date.parse(lambings[i].date) - Date.parse(lambings[i - 1].date)) / 86400000);
    const myKids = kids.filter((k) => k.dam_id === e.id);
    const lostYoung = myKids.filter((k) => k.status === 'dead' && k.exit_date && k.birth_date && k.exit_date <= addDays(k.birth_date, 100)).length;
    const born = lambings.reduce((s, l) => s + l.born_alive + l.born_dead, 0);
    const lost = lambings.reduce((s, l) => s + l.born_dead, 0) + lostYoung;
    const g = myKids.map((k) => gmqSeries(wsBy.get(k.id) ?? []).overall).filter((x): x is number => x !== null);
    const age = e.birth_date ? Math.floor((Date.parse(t) - Date.parse(e.birth_date)) / (365.25 * 86400000)) : null;
    return {
      id: e.id, internal_id: e.internal_id, name: e.name, breed_code: e.breed_code, birth_date: e.birth_date, photo_file_id: e.photo_file_id, species: e.species, sex: 'F', age_years: age,
      lambings, n_lambings: lambings.length, abortions: mine.filter((x) => x.type === 'abortion').length, matings: mine.filter((x) => x.type === 'mating').length,
      litter_mean: lambings.length ? round(mean(lambings.map((l) => l.born_alive))!, 1) : null,
      interval_months: gaps.length ? round(mean(gaps)! / 30.44, 1) : null,
      born_total: born, lost, lamb_gmq: g.length ? round(mean(g)!, 0) : null, lamb_gmq_n: g.length,
    };
  });
}));
