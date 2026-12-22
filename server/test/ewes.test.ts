import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, put, del } from './helpers.js';
import { buildLambings, careerOf, campaignKpis, campaignOf, DEFAULT_CRITERIA, healthOf, herdMedians, mergeCriteria, reasonsFor, type Kid } from '../src/lib/ewes.js';

const iso = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

describe('Productivité des mères : calculs', () => {
  const T = '2026-12-01';
  const kid = (o: Partial<Kid>): Kid => ({ id: Math.random().toString(36), dam_id: 'e', internal_id: 'K', name: null, sex: 'F', birth_date: null, status: 'active', exit_date: null, birth_weight_kg: null, ...o });
  it('rapproche agneaux et mises bas, compte sevrés, sous la mère, morts', () => {
    const ev = [
      { ewe_id: 'e', type: 'lambing', date: '2025-06-01', born_alive: 2, born_dead: 1, weaned: null },
      { ewe_id: 'e', type: 'lambing', date: '2026-10-01', born_alive: 1, born_dead: 0, weaned: null },
    ];
    const kids = [
      kid({ internal_id: 'A1', birth_date: '2025-06-02' }),
      kid({ internal_id: 'A2', birth_date: '2025-06-01', status: 'dead', exit_date: '2025-06-05' }),
      kid({ internal_id: 'B1', birth_date: '2026-10-01' }),
      kid({ internal_id: 'Z', birth_date: '2024-03-10', status: 'sold', exit_date: '2024-09-01' }), // sans événement de mise bas
    ];
    const ls = buildLambings(ev, kids, new Map(), T);
    expect(ls.map((l) => l.date)).toEqual(['2024-03-10', '2025-06-01', '2026-10-01']);
    expect(ls[1]).toMatchObject({ born_alive: 2, born_dead: 1, weaned: 1, dead_young: 2, nursing: 0 });
    expect(ls[2]).toMatchObject({ nursing: 1, weaned: 0, gap_months: 16 });
    const c = careerOf({ id: 'e', internal_id: 'E', name: null, breed_code: null, birth_date: '2023-01-01', status: 'active' }, ev, ls, T);
    expect(c).toMatchObject({ n_lambings: 3, born_total: 5, weaned: 2, nursing: 1, dead_young: 2, age_first_months: 14 });
    expect(c.weaned_pct).toBe(0.5); // 2 sevrés sur 4 dont le sort est connu
  });
  it('un sevrage noté complète une mise bas sans fiches agneaux', () => {
    const ev = [
      { ewe_id: 'e', type: 'lambing', date: '2025-01-01', born_alive: 2, born_dead: 0, weaned: null },
      { ewe_id: 'e', type: 'weaning', date: '2025-04-01', born_alive: null, born_dead: null, weaned: 2 },
    ];
    const [l] = buildLambings(ev, [], new Map(), T);
    expect(l).toMatchObject({ weaned: 2, unknown: 0 });
  });
  it('critères : pas d\'agneau sevré, FAMACHA, mammite, âge', () => {
    const ewe = { id: 'e', internal_id: 'E', name: null, breed_code: null, birth_date: '2018-01-01', status: 'active' };
    const ev = [{ ewe_id: 'e', type: 'mating', date: '2025-09-01', born_alive: null, born_dead: null, weaned: null }];
    const c = careerOf(ewe, ev, [], T);
    const hl = healthOf([
      { animal_id: 'e', date: '2026-08-01', famacha: 4, bcs: 2, kind: 'exam' },
      { animal_id: 'e', date: '2026-10-01', famacha: 5, bcs: null, kind: 'exam' },
      { animal_id: 'e', date: '2026-11-03', famacha: null, bcs: null, kind: 'event', body_zone: 'udder' },
    ], T);
    const cr = mergeCriteria({ age: { on: true, years: 7 } });
    const rs = reasonsFor(ewe, c, hl, [], cr, herdMedians([]), T);
    expect(rs.map((r) => r.code).sort()).toEqual(['age', 'famacha', 'mastitis', 'no_weaned']);
    expect(rs.find((r) => r.code === 'no_weaned')).toMatchObject({ months: 14, never: true });
    // seuils plus larges : plus signalée pour ces critères
    const loose = mergeCriteria({ no_weaned: { on: true, months: 18 }, famacha: { on: true, count: 3 } });
    expect(reasonsFor(ewe, c, hl, [], loose, herdMedians([]), T).map((r) => r.code)).not.toContain('no_weaned');
    expect(DEFAULT_CRITERIA.age.on).toBe(false);
  });
  it('campagne : fertilité × prolificité × survie', () => {
    expect(campaignOf('2026-02-01')).toBe(2025);
    const e = (id: string) => ({ id, internal_id: id, name: null, breed_code: null, birth_date: '2022-01-01', status: 'active' });
    const mating = (id: string) => ({ ewe_id: id, type: 'mating', date: '2025-09-10', born_alive: null, born_dead: null, weaned: null });
    const lam = (w: number, n: number) => ({ date: '2026-02-08', born_alive: n, born_dead: 0, gap_months: null, lambs: [], weaned: w, nursing: 0, dead_young: n - w, unknown: 0, j30_mean: null });
    const k = campaignKpis(2025, [
      { ewe: e('a'), events: [mating('a')], lambings: [lam(2, 2)] },
      { ewe: e('b'), events: [mating('b')], lambings: [lam(1, 2)] },
      { ewe: e('c'), events: [mating('c')], lambings: [] },
      { ewe: e('d'), events: [], lambings: [lam(1, 1)] }, // mise bas sans lutte notée
    ]);
    expect(k).toMatchObject({ mated: 4, lambed: 3 });
    expect(k.fertility.value).toBe(0.75);
    expect(k.prolificacy.value).toBe(1.67);
    expect(k.productivity.value).toBe(1);
    expect(k.missing.without_mating_date).toBe(1);
    expect(k.not_lambed.map((x) => x.id)).toEqual(['c']);
    expect(k.per_month[1]).toBe(3);
  });
});

describe('Productivité des mères : API', () => {
  let app: any, admin: any, F: any, base: string, ram: string, perle: string, rose: string, vieille: string, jeune: string;
  const mk = async (o: any) => (await post(F, `${base}/animals`, { breed_code: 'BLACKBELLY', birth_date: '2021-01-01', ...o })).body.id;
  beforeAll(async () => {
    app = await setup(); admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'meres@farm.org'); base = `/api/farms/${F.farmId}`;
    ram = await mk({ internal_id: 'R1', sex: 'M' });
    perle = await mk({ internal_id: 'PERLE', sex: 'F' });
    rose = await mk({ internal_id: 'ROSE', sex: 'F' });
    vieille = await mk({ internal_id: 'VIEILLE', sex: 'F', birth_date: '2016-05-01' });
    jeune = await mk({ internal_id: 'AGNELLE', sex: 'F', birth_date: iso(100) });
    // Perle : deux mises bas, agneaux pesés
    await post(F, `${base}/repro`, { ewe_id: perle, ram_id: ram, type: 'mating', date: iso(560), end_date: iso(530) });
    const l1 = (await post(F, `${base}/repro/lambing`, { ewe_id: perle, date: iso(400), ram_id: ram, lambs: [{ sex: 'M', weight_kg: 3.2 }, { sex: 'F', weight_kg: 2.9 }] })).body;
    for (const l of l1.lambs) {
      await post(F, `${base}/animals/${l.id}/weighings`, { date: iso(380), weight_kg: 8 });
      await post(F, `${base}/animals/${l.id}/weighings`, { date: iso(360), weight_kg: 11 });
    }
    await post(F, `${base}/repro/lambing`, { ewe_id: perle, date: iso(20), ram_id: ram, lambs: [{ sex: 'F', weight_kg: 3 }] });
    // Rose : mise en lutte il y a 14 mois, rien depuis ; deux FAMACHA 4
    await post(F, `${base}/repro`, { ewe_id: rose, ram_id: ram, type: 'mating', date: iso(430), end_date: iso(400) });
    for (const n of [120, 40]) await post(F, `${base}/health`, { animal_id: rose, date: iso(n), type: 'analysis', famacha: 4 });
    // Vieille : mammite notée
    await post(F, `${base}/health`, { animal_id: vieille, date: iso(30), type: 'observation', body_zone: 'udder', symptoms: 'Mamelle chaude' });
  });
  afterAll(async () => { await pool.end(); });

  it('carrière d\'une brebis', async () => {
    const r = (await F.get(`${base}/repro/ewes/${perle}/career`)).body;
    expect(r.career).toMatchObject({ n_lambings: 2, born_total: 3, weaned: 2, nursing: 1 });
    expect(r.lambings[0].lambs).toHaveLength(1);
    expect(r.lambings[0].lambs[0].fate).toBe('nursing');
    expect(r.lambings[1].j30_mean).toBe(9.5);
    expect(r.reasons).toEqual([]);
    expect(r.medians.n).toBe(1);
  });

  it('brebis à examiner selon les critères, aperçu, réglage', async () => {
    let r = (await F.get(`${base}/repro/review`)).body;
    const ids = r.items.map((x: any) => x.internal_id);
    expect(ids).toEqual(['ROSE', 'VIEILLE']); // ROSE : 2 critères, en tête
    expect(r.items[0].reasons.map((x: any) => x.code).sort()).toEqual(['famacha', 'no_weaned']);
    expect(ids).not.toContain('AGNELLE');
    expect(r.counts).toMatchObject({ no_weaned: 1, famacha: 1, mastitis: 1, age: 1 }); // âge : compté même désactivé
    const cr = { ...r.criteria, age: { on: true, years: 8 }, mastitis: { on: false } };
    const p = (await post(F, `${base}/repro/review/preview`, cr)).body;
    expect(p.flagged).toBe(2);
    expect((await put(F, `${base}/repro/criteria`, { ...cr, famacha: { on: true, count: 9 } })).body.error).toBeTruthy();
    expect((await put(F, `${base}/repro/criteria`, cr)).status).toBe(200);
    r = (await F.get(`${base}/repro/review`)).body;
    expect(r.items.find((x: any) => x.internal_id === 'VIEILLE').reasons.map((x: any) => x.code)).toEqual(['age']);
  });

  it('garder une brebis : retirée de la liste jusqu\'à un critère nouveau', async () => {
    expect((await post(F, `${base}/repro/keeps`, { ewe_id: rose, months: 5 })).status).toBe(400);
    const k = (await post(F, `${base}/repro/keeps`, { ewe_id: rose, months: 6, reason: 'Bonne mère' })).body;
    expect(k.until > iso(-170)).toBe(true);
    let r = (await F.get(`${base}/repro/review`)).body;
    expect(r.items.map((x: any) => x.internal_id)).not.toContain('ROSE');
    expect(r.kept[0]).toMatchObject({ internal_id: 'ROSE', keep: { reason: 'Bonne mère' } });
    // un critère nouveau (boiterie répétée) la fait revenir
    const cr = { ...r.criteria, lameness: { on: true, count: 1 } };
    await put(F, `${base}/repro/criteria`, cr);
    await post(F, `${base}/health`, { animal_id: rose, date: iso(2), type: 'observation', body_zone: 'legs', symptoms: 'Boite' });
    r = (await F.get(`${base}/repro/review`)).body;
    expect(r.items.map((x: any) => x.internal_id)).toContain('ROSE');
    expect((await del(F, `${base}/repro/keeps/${rose}`)).status).toBe(200);
  });

  it('indicateurs de reproduction par campagne', async () => {
    const r = (await F.get(`${base}/repro/kpis`)).body;
    expect(r.campaigns.length).toBeGreaterThan(0);
    const all = await Promise.all(r.campaigns.map(async (y: number) => (await F.get(`${base}/repro/kpis?campaign=${y}`)).body.current));
    const withPerle = all.find((k: any) => k.lambed === 1 && k.prolificacy.num === 2)!;
    expect(withPerle.fertility.value).toBe(1);
    expect(withPerle.productivity.value).toBe(2);
    const withRose = all.find((k: any) => k.not_lambed.some((x: any) => x.internal_id === 'ROSE'));
    expect(withRose).toBeTruthy();
  });

  it('un vétérinaire ou un autre élevage ne modifie pas les critères', async () => {
    const G = await approvedFarmer(app, admin, 'autre-meres@farm.org');
    expect((await G.get(`${base}/repro/review`)).status).toBe(404);
    expect((await put(G, `${base}/repro/criteria`, DEFAULT_CRITERIA)).status).toBe(404);
  });
});
