import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool, withTx, migrate } from '../src/db.js';
import { setup, registerVerified, makeAdmin, approvedFarmer, post, put, del } from './helpers.js';
import { evaluateEntry, evaluateDeworm, type ContestRules } from '../src/lib/contest.js';

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
// Une image JPEG minimale (en-tête valide)
const JPG = { name: 'p.jpg', mime: 'image/jpeg', data_base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]).toString('base64') };
const SIG = 'data:image/png;base64,iVBORw0KGgo=';

const rules: ContestRules = { deworm_from_day: 30, deworm_to_day: 60, penalty_g_per_day: 5, tolerance_pct: 3, podium_size: 3, close_date: '2027-06-30' };
const base = (o: any = {}) => ({
  birth_date: '2027-01-01', birth_weight_kg: 4, birth_photo: true,
  weighings: [{ date: '2027-01-31', weight_kg: 13, photo: true }, { date: '2027-03-02', weight_kg: 22, photo: true }, { date: '2027-04-01', weight_kg: 31, photo: true }],
  dewormers: [{ date: '2027-02-15', product: 'Cydectine', dose_ml: 3, product_lot: 'L24-118', photo: true }],
  control: null, gap_accepted: false, health_status: null, status: 'active' as const, ...o,
});

describe('Concours : calcul', () => {
  it('croissance 0–90 j à partir de la pesée J90 avec photo', () => {
    const r = evaluateEntry(base(), rules, '2027-04-10');
    expect(r).toMatchObject({ gmq: 300, final: true, source: 'declared', w90: 31, points: 0, score: 300, eliminated: null });
    expect(r.blocking).toEqual([]);
    expect(r.milestones.map((m) => m.state)).toEqual(['done', 'done', 'done']);
  });
  it('photo manquante : l’animal n’est pas classé', () => {
    const r = evaluateEntry(base({ birth_photo: false, weighings: [{ date: '2027-01-31', weight_kg: 13, photo: false }, { date: '2027-04-01', weight_kg: 31, photo: true }] }), rules, '2027-04-10');
    expect(r.blocking).toEqual(expect.arrayContaining(['birth_photo_missing', 'photo_missing_j30']));
    expect(r.flags).toContain('weighing_missing_j60');
  });
  it('vermifuge : 1 point par jour hors fenêtre, absent = éliminé, incomplet = à compléter', () => {
    expect(evaluateDeworm('2027-01-01', '2027-04-10', [{ date: '2027-03-04', product: 'X', dose_ml: 2, product_lot: 'L', photo: true }], rules)).toMatchObject({ state: 'late', age: 62, points: 2 });
    expect(evaluateDeworm('2027-01-01', '2027-04-10', [{ date: '2027-01-26', product: 'X', dose_ml: 2, product_lot: 'L', photo: true }], rules)).toMatchObject({ state: 'early', points: 5 });
    expect(evaluateDeworm('2027-01-01', '2027-02-10', [], rules).state).toBe('pending');
    const late = evaluateEntry(base({ dewormers: [{ date: '2027-03-06', product: 'X', dose_ml: 2, product_lot: 'L', photo: true }] }), rules, '2027-04-10');
    expect(late).toMatchObject({ points: 4, penalty_g: 20, score: 280 });
    expect(evaluateEntry(base({ dewormers: [] }), rules, '2027-04-10').eliminated).toBe('deworm_missing');
    const inc = evaluateEntry(base({ dewormers: [{ date: '2027-02-15', product: 'X', dose_ml: 2, product_lot: null, photo: false }] }), rules, '2027-04-10');
    expect(inc.deworm.missing).toEqual(['lot', 'photo']);
    expect(inc.blocking).toContain('deworm_incomplete');
  });
  it('pesée de contrôle : remplace le poids déclaré, écart comparé à la tolérance', () => {
    const ok = evaluateEntry(base({ control: { weight_kg: 30.8, date: '2027-04-01' } }), rules, '2027-04-10');
    expect(ok).toMatchObject({ source: 'control', gap_ok: true, gmq: 298 });
    const far = evaluateEntry(base({ control: { weight_kg: 28, date: '2027-04-01' } }), rules, '2027-04-10');
    expect(far.gap_ok).toBe(false);
    expect(far.blocking).toContain('gap_exceeded');
    expect(evaluateEntry(base({ control: { weight_kg: 28, date: '2027-04-01' }, gap_accepted: true }), { ...rules, tolerance_pct: 3 }, '2027-04-10').blocking).toEqual([]);
    expect(evaluateEntry(base({ control: { weight_kg: 28, date: '2027-04-01' } }), { ...rules, tolerance_pct: 15 }, '2027-04-10').gap_ok).toBe(true);
  });
  it('santé jugée non bonne par le vétérinaire : éliminé', () => {
    expect(evaluateEntry(base({ health_status: 'not_good' }), rules, '2027-04-10').eliminated).toBe('health_not_good');
  });
});

let app: any, admin: any, F: any, G: any, vet: any, ref: any, stranger: any;
let contestId: string;
const lambs: Record<string, string> = {};

async function lamb(A: any, id: string, sex: 'M' | 'F', litter: number, bw = 4) {
  const r = await post(A, `/api/farms/${A.farmId}/animals`, { internal_id: id, sex, birth_date: day(-10), species: 'ovine', birth: { litter_size: litter, birth_weight_kg: bw } });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  return r.body.id as string;
}
/** Vieillit un agneau inscrit : décale ses dates (naissance, inscription) pour simuler 95 jours. */
async function age(A: any, animalId: string, days: number) {
  await withTx(A.id, async (db) => {
    await db.query('update animals set birth_date = birth_date - $2::int where id = $1', [animalId, days]);
    await db.query('update contest_entries set entry_birth_date = entry_birth_date - $2::int where animal_id = $1', [animalId, days]);
  });
}
async function weigh(A: any, animalId: string, date: string, kg: number, photo = true) {
  const w = await post(A, `/api/farms/${A.farmId}/animals/${animalId}/weighings`, { date, weight_kg: kg, confirm: true, diet: ['milk', 'hay'] });
  if (w.status !== 200) throw new Error(JSON.stringify(w.body));
  if (photo) expect((await post(A, `/api/farms/${A.farmId}/weighings/${w.body.id}/photo`, JPG)).status).toBe(200);
}
async function deworm(A: any, animalId: string, date: string) {
  const t = await post(A, `/api/farms/${A.farmId}/health/treatments`, { decided_by: 'farmer', date, product: 'Cydectine 0,1 %', kg_per_ml: 5, delivery: 'prescription',
    product_lot: 'L24-118', animals: [{ animal_id: animalId, weight_kg: 15 }], declaration_accepted: true, declaration_version: '2026-12-v1' });
  if (t.status !== 200) throw new Error(JSON.stringify(t.body));
  expect((await post(A, `/api/farms/${A.farmId}/health/batches/${t.body.batch_id}/product`, { photo: JPG })).status).toBe(200);
}

beforeAll(async () => {
  app = await setup(); admin = await makeAdmin(app);
  F = await approvedFarmer(app, admin, 'concours-a@farm.org', 'GAEC des Mornes');
  G = await approvedFarmer(app, admin, 'concours-b@farm.org', 'Élevage Joseph');
  vet = await registerVerified(app, 'dr.concours@vet.org', 'Lucas', 'Vet');
  ref = await registerVerified(app, 'referent@concours.org', 'Jean', 'Baptiste');
  stranger = await registerVerified(app, 'curieux@farm.org');
  await post(vet, '/api/vet/profile', { ordinal_number: '27999', clinic: 'Clinique', territory_code: 'MQ' });
  await post(admin, `/api/admin/vets/${vet.id}/decision`, { status: 'verified' });
});
afterAll(async () => { await pool.end(); });

describe('Concours : parcours complet', () => {
  it('seul l’administrateur crée le concours', async () => {
    const body = { name: 'Concours des jeunes 2027', species: 'ovine', birth_from: day(-200), birth_to: day(0), close_date: day(30), tolerance_pct: 3 };
    expect((await post(F, '/api/admin/contests', body)).status).toBe(403);
    expect((await post(admin, '/api/admin/contests', { ...body, close_date: day(-300) })).status).toBe(400);
    const r = await post(admin, '/api/admin/contests', body);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ tolerance_pct: 3, deworm_from_day: 30, deworm_to_day: 60, penalty_g_per_day: 5, podium_size: 3, status: 'open' });
    contestId = r.body.id;
    // Tolérance réglable par l'organisateur
    expect((await put(admin, `/api/admin/contests/${contestId}`, { ...body, tolerance_pct: 4 })).body.tolerance_pct).toBe(4);
    await put(admin, `/api/admin/contests/${contestId}`, body);
  });

  it('inscription depuis la fiche : catégorie automatique, conditions vérifiées', async () => {
    lambs.A1 = await lamb(F, 'A1', 'M', 2, 4);
    lambs.A2 = await lamb(F, 'A2', 'M', 2, 4);
    lambs.B1 = await lamb(G, 'B1', 'M', 2, 4);
    lambs.B2 = await lamb(G, 'B2', 'M', 2, 4);
    const v = (await F.get(`/api/farms/${F.farmId}/contest/animal/${lambs.A1}`)).body;
    expect(v.contests[0]).toMatchObject({ entry: null, category: 'ovine-M-2', eligibility: { ok: true } });
    expect((await post(F, `/api/farms/${F.farmId}/contest/entries`, { contest_id: contestId, animal_id: lambs.A1 })).status).toBe(400); // consentement
    const e = await post(F, `/api/farms/${F.farmId}/contest/entries`, { contest_id: contestId, animal_id: lambs.A1, consent: true });
    expect(e.body.category).toBe('ovine-M-2');
    expect((await post(F, `/api/farms/${F.farmId}/contest/entries`, { contest_id: contestId, animal_id: lambs.A1, consent: true })).body.error).toBe('already_registered');
    expect((await post(G, `/api/farms/${F.farmId}/contest/entries`, { contest_id: contestId, animal_id: lambs.A2, consent: true })).status).toBe(404);
    for (const [A, k] of [[F, 'A2'], [G, 'B1'], [G, 'B2']] as const) expect((await post(A, `/api/farms/${A.farmId}/contest/entries`, { contest_id: contestId, animal_id: lambs[k], consent: true })).status).toBe(200);
    // Trop vieux pour s'inscrire
    const old = await post(F, `/api/farms/${F.farmId}/animals`, { internal_id: 'OLD', sex: 'F', birth_date: day(-45), birth: { litter_size: 1, birth_weight_kg: 4 } });
    expect((await post(F, `/api/farms/${F.farmId}/contest/entries`, { contest_id: contestId, animal_id: old.body.id, consent: true })).body.error).toBe('contest_age_limit');
  });

  it('l’éleveur suit ses chiffres sans voir de classement', async () => {
    // 95 jours plus tard : photos, pesées J30/J60/J90, vermifuge
    for (const [A, k, w90, dw] of [[F, 'A1', 33, 45], [F, 'A2', 31, 64], [G, 'B1', 32, 50], [G, 'B2', 30, 40]] as const) {
      await age(A, lambs[k], 85);
      expect((await post(A, `/api/farms/${A.farmId}/animals/${lambs[k]}/birth-photo`, JPG)).status).toBe(200);
      await weigh(A, lambs[k], day(-65), 13);
      await weigh(A, lambs[k], day(-35), 22);
      await weigh(A, lambs[k], day(-5), w90);
      await deworm(A, lambs[k], day(-95 + dw));
    }
    const mine = (await F.get('/api/contests/mine')).body.contests.find((k: any) => k.id === contestId);
    expect(mine.entries).toHaveLength(2);
    const a1 = mine.entries.find((e: any) => e.animal_id === lambs.A1);
    expect(a1).toMatchObject({ gmq: 322, final: true, points: 0 });
    expect(a1.rank).toBeUndefined();
    expect(mine.results).toBeNull();
    const a2 = mine.entries.find((e: any) => e.animal_id === lambs.A2);
    expect(a2).toMatchObject({ points: 4, penalty_g: 20 });
    // Pas d'accès au classement ni aux fiches des autres
    expect((await F.get(`/api/admin/contests/${contestId}/ranking`)).status).toBe(403);
  });

  it('l’organisateur voit le classement en direct et la fiche complète', async () => {
    const r = (await admin.get(`/api/admin/contests/${contestId}/ranking`)).body;
    const rows = r.categories.find((c: any) => c.key === 'ovine-M-2').rows;
    expect(rows.map((x: any) => [x.label, x.rank, x.r.score])).toEqual([['A1', 1, 322], ['B1', 2, 311], ['B2', 3, 289], ['A2', 4, 280]]);
    expect(rows[0]).toMatchObject({ farm_name: 'GAEC des Mornes', needs_control: true, needs_health: true, photos: 4 });
    expect(r.can_publish).toBe(false);
    expect(r.blockers.map((b: any) => b.code)).toEqual(expect.arrayContaining(['controls_missing', 'health_missing']));
    const sheet = (await admin.get(`/api/admin/contests/${contestId}/entries/${rows[0].entry_id}`)).body;
    expect(sheet.weighings).toHaveLength(3);
    expect(sheet.weighings[0].diet).toEqual(['milk', 'hay']);
    expect(sheet.dewormers[0]).toMatchObject({ product_lot: 'L24-118', age: 45 });
    const photo = await admin.get(`/api/admin/contests/${contestId}/entries/${rows[0].entry_id}/photo/${sheet.weighings[0].photo_id}`);
    expect(photo.status).toBe(200);
    expect(photo.headers['content-type']).toBe('image/jpeg');
    // Une photo d'un autre animal n'est pas servie via cette fiche
    const other = (await admin.get(`/api/admin/contests/${contestId}/entries/${rows[1].entry_id}`)).body;
    expect((await admin.get(`/api/admin/contests/${contestId}/entries/${rows[0].entry_id}/photo/${other.weighings[0].photo_id}`)).status).toBe(404);
  });

  it('validateurs : référent pour la pesée, vétérinaire pour la santé', async () => {
    expect((await post(admin, `/api/admin/contests/${contestId}/validators`, { email: 'referent@concours.org', kind: 'vet' })).body.error).toBe('vet_not_verified');
    expect((await post(admin, `/api/admin/contests/${contestId}/validators`, { email: 'referent@concours.org', kind: 'referent' })).status).toBe(200);
    expect((await post(admin, `/api/admin/contests/${contestId}/validators`, { email: 'dr.concours@vet.org', kind: 'vet' })).status).toBe(200);
    expect((await stranger.get('/api/contests/validate')).body).toEqual([]);
    const todo = (await ref.get('/api/contests/validate')).body[0].todo;
    expect(todo.map((t: any) => t.label)).toEqual(['A1', 'B1', 'B2']);
    expect(todo[0]).toMatchObject({ needs_control: true, needs_health: false, declared_weight_kg: 33 });
    const [A1, B1, B2] = todo.map((t: any) => t.entry_id);
    const ctrl = (w: number) => ({ weight_kg: w, date: day(-4), tag_checked: true, signature: SIG, photo: JPG });
    expect((await post(stranger, `/api/contests/validate/${A1}/weighing`, ctrl(33))).status).toBe(403);
    expect((await post(ref, `/api/contests/validate/${A1}/weighing`, { ...ctrl(33), photo: undefined })).status).toBe(400);
    expect((await post(ref, `/api/contests/validate/${A1}/weighing`, ctrl(33))).status).toBe(200);
    expect((await post(ref, `/api/contests/validate/${B1}/weighing`, ctrl(32.1))).status).toBe(200);
    expect((await post(ref, `/api/contests/validate/${B2}/weighing`, ctrl(27))).status).toBe(200); // écart > 3 %
    const hc = (status: string, note?: string) => ({ status, date: day(-3), signature: SIG, note, checks: { famacha: 2, body_condition: 3, parasites: 'normal', eyes: 'normal', limbs: 'normal' } });
    expect((await post(ref, `/api/contests/validate/${A1}/health`, hc('good'))).body.error).toBe('vet_only');
    expect((await post(vet, `/api/contests/validate/${A1}/health`, hc('not_good'))).body.error).toBe('note_required');
    expect((await post(vet, `/api/contests/validate/${A1}/health`, hc('good'))).status).toBe(200);
    expect((await post(vet, `/api/contests/validate/${B1}/health`, hc('good'))).status).toBe(200);

    let r = (await admin.get(`/api/admin/contests/${contestId}/ranking`)).body;
    let rows = r.categories[0].rows;
    // B2 : écart hors tolérance → sort du classement tant que l'organisateur n'a pas tranché ; A2 remonte et doit être contrôlé
    expect(rows.filter((x: any) => x.rank).map((x: any) => x.label)).toEqual(['A1', 'B1', 'A2']);
    expect(rows.find((x: any) => x.label === 'B2').r.blocking).toContain('gap_exceeded');
    expect(rows.find((x: any) => x.label === 'A2')).toMatchObject({ needs_control: true, needs_health: true });
    expect((await post(admin, `/api/admin/contests/${contestId}/publish`)).body.error).toBe('publish_blocked');

    await post(admin, `/api/admin/contests/${contestId}/entries/${B2}/decision`, { action: 'exclude' }).then((x: any) => expect(x.body.error).toBe('reason_required'));
    expect((await post(admin, `/api/admin/contests/${contestId}/entries/${B2}/decision`, { action: 'exclude', reason: 'Écart de pesée inexpliqué' })).status).toBe(200);
    const A2 = rows.find((x: any) => x.label === 'A2').entry_id;
    await post(ref, `/api/contests/validate/${A2}/weighing`, ctrl(31));
    await post(vet, `/api/contests/validate/${A2}/health`, hc('good'));
    r = (await admin.get(`/api/admin/contests/${contestId}/ranking`)).body;
    expect(r.blockers.filter((b: any) => b.code !== 'entries_in_progress')).toEqual([]);
  });

  it('publication : résultats visibles par tous, chacun repère ses animaux', async () => {
    const before = (await G.get('/api/contests/mine')).body.contests.find((k: any) => k.id === contestId);
    expect(before.results).toBeNull();
    const p = await post(admin, `/api/admin/contests/${contestId}/publish`);
    expect(p.status).toBe(200);
    expect(p.body.ranked).toBe(3);
    const g = (await G.get('/api/contests/mine')).body.contests.find((k: any) => k.id === contestId);
    const rows = g.results.categories[0].rows;
    expect(rows.map((x: any) => [x.rank, x.label, x.farm_name, x.mine])).toEqual([[1, 'A1', 'GAEC des Mornes', false], [2, 'B1', 'Élevage Joseph', true], [3, 'A2', 'GAEC des Mornes', false]]);
    expect(rows[0].entry_id).toBeUndefined();
    const s = (await stranger.get('/api/contests/mine')).body.contests.find((k: any) => k.id === contestId);
    expect(s.results.categories[0].rows).toHaveLength(3);
    const n = await pool.query(`select count(*)::int n from notifications where kind = 'contest_results'`);
    expect(n.rows[0].n).toBeGreaterThanOrEqual(2);
    // Figé après publication
    expect((await post(ref, `/api/contests/validate/${rows[0].entry_id ?? '00000000-0000-0000-0000-000000000000'}/weighing`, {})).status).toBe(404);
    expect((await del(F, `/api/farms/${F.farmId}/contest/entries/${(await F.get(`/api/farms/${F.farmId}/contest/animal/${lambs.A1}`)).body.contests[0].entry.entry_id}`)).body.error).toBe('contest_published');
  });

  it('le schéma se rejoue au redémarrage avec des photos de concours en base', async () => {
    await expect(migrate(pool)).resolves.toBeUndefined();
  });
});
