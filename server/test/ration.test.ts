import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { addDays } from '../src/lib/indicators.js';
import { profile, GEST_EXTRA, type Beast } from '../src/lib/ration.js';
import { setup, makeAdmin, approvedFarmer, post, put } from './helpers.js';

const today = new Date().toISOString().slice(0, 10);
const beast = (o: Partial<Beast>): Beast => ({ id: 'x', sex: 'F', species: 'ovine', birth_date: null, dam_id: null, lot_id: 'L', weight: null, birth_weight: null, ...o });

describe('Appétit et besoins selon le stade (références publiées)', () => {
  it('brebis qui allaite 3 %, autre adulte 2 %, jeunes selon l’âge', () => {
    const ewe = beast({ id: 'e', weight: 45, birth_date: addDays(today, -1100) });
    const lamb = (days: number, dam = true) => beast({ id: 'l' + days, weight: 15, birth_date: addDays(today, -days), dam_id: dam ? 'e' : null });
    const herd = [ewe, lamb(85)];
    expect(profile(ewe, herd, today)).toMatchObject({ stage: 'lactating', appetite_kg_dm: 1.35, lactating_young: 1 });
    expect(profile(ewe, [ewe], today)).toMatchObject({ stage: 'adult', appetite_kg_dm: 0.9 });
    expect(profile(lamb(10), herd, today)).toMatchObject({ stage: 'milk', appetite_kg_dm: 0 });
    expect(profile(lamb(30), herd, today)).toMatchObject({ stage: 'starting', appetite_kg_dm: 0.15 });
    expect(profile(lamb(85), herd, today)).toMatchObject({ stage: 'suckling', appetite_kg_dm: 0.375 });
    expect(profile(lamb(85, false), herd, today)).toMatchObject({ stage: 'growing', appetite_kg_dm: 0.6 });
    // besoin d'énergie : entretien + lait (2 petits) ; sans pesée, poids estimé
    const twins = [ewe, lamb(40), { ...lamb(41), id: 'l2' }];
    expect(profile(ewe, twins, today).need_ufl).toBeCloseTo(0.0345 * 45 ** 0.75 + 2.2 * 0.71, 2);
    expect(profile(beast({ id: 'n' }), [], today)).toMatchObject({ weight: 50, weight_estimated: true, stage: 'adult' });
  });
});

describe('Gestation : besoin selon le stade et le nombre d’agneaux', () => {
  const ewe = beast({ id: 'g', weight: 50, birth_date: addDays(today, -1100) });
  const maint = 0.0345 * 50 ** 0.75;
  const at = (daysLeft: number, litter: number | null, confirmed: boolean | null = true) =>
    profile(ewe, [ewe], today, { gest: new Map([['g', { expected: addDays(today, daysLeft), litter, confirmed }]]) });
  it('début de gestation : proche de l’entretien ; 4e mois puis 6 dernières semaines : en hausse', () => {
    expect(at(100, 1)).toMatchObject({ stage: 'pregnant', gestation: { phase: 'early', days_left: 100 } });
    expect(at(100, 1).need_ufl).toBeCloseTo(maint * 1.05, 2);
    expect(at(50, 1).gestation).toMatchObject({ phase: 'month4' });
    expect(at(50, 1).need_ufl).toBeCloseTo(maint * 1.15, 2);
    expect(at(30, 1).need_ufl).toBeCloseTo(maint * 1.5, 2);
    expect(at(30, 1).mat_ref_pct).toBe(12);
  });
  it('total sur la gestation ≈ entretien annuel × (0,049 × agneaux + 0,028) (INRAE 2021, éq. 8)', () => {
    for (const n of [1, 2, 3] as const) {
      const days = [[90, 'early'], [18, 'month4'], [42, 'late']] as const;
      const total = days.reduce((s, [d, ph]) => s + d * GEST_EXTRA[ph][n - 1], 0);
      expect(Math.abs(total / 365 - (0.049 * n + 0.028))).toBeLessThan(0.003);
    }
  });
  it('jumeaux : besoin plus élevé, appétit un peu plus faible ; nombre inconnu compté pour un', () => {
    expect(at(30, 2).need_ufl).toBeCloseTo(maint * 1.88, 2);
    expect(at(30, 2)).toMatchObject({ appetite_pct: 1.8, mat_ref_pct: 14 });
    expect(at(30, 3).need_ufl).toBeCloseTo(maint * 2.27, 2);
    expect(at(30, null, null)).toMatchObject({ appetite_pct: 2, gestation: { litter: null, confirmed: null } });
    expect(at(30, null).need_ufl).toBeCloseTo(maint * 1.5, 2);
  });
  it('agnelle gestante : croissance + gestation', () => {
    const ag = beast({ id: 'a', weight: 30, birth_date: addDays(today, -330) });
    const base = profile(ag, [ag], today);
    const g = profile(ag, [ag], today, { gest: new Map([['a', { expected: addDays(today, 20), litter: 1, confirmed: true }]]) });
    expect(g.stage).toBe('growing');
    expect(g.need_ufl).toBeCloseTo(base.need_ufl + 0.0345 * 30 ** 0.75 * 0.5, 1);
    expect(g.mat_ref_pct).toBe(15);
  });
});

describe('Gestation dans la ration de la fiche : échographie avec nombre d’agneaux', () => {
  it('la lutte passée et l’échographie « 2 agneaux » arrivent dans le calcul', async () => {
    const app = await setup(); const admin = await makeAdmin(app); const F = await approvedFarmer(app, admin, 'gestante@farm.org'); const base = `/api/farms/${F.farmId}`;
    const lot = (await post(F, `${base}/lots`, { name: 'Brebis' })).body.id;
    const e = (await post(F, `${base}/animals`, { internal_id: 'STEPH', sex: 'F', birth_date: addDays(today, -1100), lot_id: lot })).body.id;
    const o = (await post(F, `${base}/animals`, { internal_id: 'AUTRE', sex: 'F', birth_date: addDays(today, -1100), lot_id: lot })).body.id;
    for (const x of [e, o]) await post(F, `${base}/animals/${x}/weighings`, { date: today, weight_kg: 50 });
    await put(F, `${base}/feeding/plans/${lot}`, { items: [{ food: 'hay', label: 'Foin', qty: 1.2, split: 'lot', nutri: { ref: 'HAY', ms: 85, ufl: 0.65, mat: 100 } }] });
    await post(F, `${base}/repro`, { ewe_id: e, type: 'mating', date: addDays(today, -125), end_date: addDays(today, -115) });
    const before = (await F.get(`${base}/animals/${e}/ration`)).body;
    expect(before.profile).toMatchObject({ stage: 'pregnant', gestation: { phase: 'late', litter: null, confirmed: null } });
    await post(F, `${base}/repro`, { ewe_id: e, type: 'pregnancy_check', date: addDays(today, -60), result: 'positive:2' });
    const r = (await F.get(`${base}/animals/${e}/ration`)).body;
    expect(r.profile.gestation).toMatchObject({ phase: 'late', litter: 2, confirmed: true });
    expect(r.nutrition.need_ufl).toBeGreaterThan(before.nutrition.need_ufl);
    // l'autre brebis du lot n'est pas gestante
    expect((await F.get(`${base}/animals/${o}/ration`)).body.profile).toMatchObject({ stage: 'adult', gestation: null });
    // la carte Gestations lit le même résultat
    const g = (await F.get(`${base}/gestations?ewe=${e}`)).body;
    expect(g[0]).toMatchObject({ confirmed: true, check_result: 'positive:2' });
    // échographie vide : plus de supplément
    await post(F, `${base}/repro`, { ewe_id: e, type: 'pregnancy_check', date: addDays(today, -1), result: 'negative' });
    expect((await F.get(`${base}/animals/${e}/ration`)).body.profile.gestation).toBeNull();
  });
});

describe('Ration par adulte et par jeune, part de chacun, valeur nutritive', () => {
  let F: any, base: string, lot: string, ewes: string[], lambs: string[], hay: string;
  beforeAll(async () => {
    const app = await setup(); const admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'nursery@farm.org'); base = `/api/farms/${F.farmId}`;
    lot = (await post(F, `${base}/lots`, { name: 'Nursery' })).body.id;
    ewes = []; lambs = [];
    for (let i = 1; i <= 2; i++) {
      const e = (await post(F, `${base}/animals`, { internal_id: `M${i}`, sex: 'F', birth_date: addDays(today, -1100), lot_id: lot })).body.id;
      ewes.push(e);
      await post(F, `${base}/animals/${e}/weighings`, { date: today, weight_kg: 45 });
      const l = (await post(F, `${base}/animals`, { internal_id: `P${i}`, sex: 'M', birth_date: addDays(today, -85), lot_id: lot, dam_id: e })).body.id;
      lambs.push(l);
      await post(F, `${base}/animals/${l}/weighings`, { date: today, weight_kg: 15 });
    }
    hay = (await post(F, `${base}/stock`, { name: 'Foin', category: 'hay', unit: 'ballot', unit_kg: 25, quantity: 10 })).body.id;
  });
  afterAll(async () => { await pool.end(); });

  it('éditeur : composition du lot et appétit moyen adulte / jeune', async () => {
    const l = (await F.get(`${base}/feeding/today`)).body.lots.find((x: any) => x.id === lot);
    expect(l.shares).toEqual({ adults: 2, young: 2, app_adult: 1.35, app_young: 0.375 });
  });

  it('foin pour tout le lot partagé selon l’appétit ; grains adultes / jeunes tels quels ; stock et « Donné »', async () => {
    const r = await put(F, `${base}/feeding/plans/${lot}`, { items: [
      { food: 'hay', label: 'Foin', stock_item_id: hay, qty: 0.9, split: 'lot', nutri: { ref: 'HAY_LUZ', ms: 85, ufl: 0.65, mat: 170 } },
      { food: 'pellets', label: 'Grains', qty: 0.5, split: 'age', qty_young: 0.125, nutri: { ref: 'GR_ORGE', ms: 87, ufl: 1.15, mat: 115 } },
      { food: 'lick', label: 'Pierre', qty: null },
    ] });
    expect(r.status).toBe(200);
    expect(r.body.items[1]).toMatchObject({ split: 'age', qty_young: 0.125 });
    expect(r.body.items[0].qty_young).toBeUndefined();
    const st = (await F.get(`${base}/feeding/today`)).body.stock.find((s: any) => s.id === hay);
    expect(st.rate_per_day).toBe(0.144); // 0,9 × 4 = 3,6 kg = 0,144 ballot

    const lamb = (await F.get(`${base}/animals/${lambs[0]}/ration`)).body;
    expect(lamb).toMatchObject({ status: 'ok', lot: { name: 'Nursery' }, profile: { stage: 'suckling', weight: 15 } });
    const [foin, grains] = lamb.items;
    expect(foin.kg).toBeCloseTo(3.6 * 0.375 / 3.45, 3);
    expect(foin.share_pct).toBe(10.9);
    expect(grains).toMatchObject({ split: 'age', kg: 0.125 });
    expect(lamb.items).toHaveLength(2); // la pierre à lécher n'entre pas dans le calcul
    expect(lamb.dam).toMatchObject({ internal_id: 'M1' });
    expect(lamb.dam.items[1].kg).toBe(0.5);
    // sous la mère : énergie apportée affichée, pas de taux de couverture (le lait complète)
    expect(lamb.nutrition).toMatchObject({ complete: true, with_milk: true, coverage_pct: null });
    expect(lamb.nutrition.ufl).toBeCloseTo((foin.kg * 0.85 * 0.65) + 0.125 * 0.87 * 1.15, 2);

    const ewe = (await F.get(`${base}/animals/${ewes[0]}/ration`)).body;
    expect(ewe.profile).toMatchObject({ stage: 'lactating', lactating_young: 1 });
    expect(ewe.items[0].kg).toBeCloseTo(3.6 * 1.35 / 3.45, 3);
    const n = ewe.nutrition;
    expect(n.coverage_pct).toBe(Math.round((n.ufl / n.need_ufl) * 100));
    expect(n.mat_ref_pct).toBe(14);

    const g = await post(F, `${base}/feeding/give`, { lot_id: lot });
    const ev = (await F.get(`${base}/feeding`)).body.filter((e: any) => e.batch_id === g.body.batch_id);
    expect(Number(ev.find((e: any) => e.feed === 'Grains').quantity_kg)).toBe(1.25);
    expect(Number(ev.find((e: any) => e.feed === 'Foin').quantity_kg)).toBe(3.6);
  });

  it('à volonté : quantité estimée d’après l’appétit ; valeur manquante signalée', async () => {
    await put(F, `${base}/feeding/plans/${lot}`, { items: [
      { food: 'hay', label: 'Foin', qty: null, nutri: { ref: null, ms: 85, ufl: 0.65, mat: 90 } },
      { food: 'pellets', label: 'Granulés', qty: 0.5, split: 'age', qty_young: 0.2, nutri: { ref: 'FEED_BREB_L', ms: 88, ufl: 1.08, mat: 205 } },
    ] });
    const ewe = (await F.get(`${base}/animals/${ewes[0]}/ration`)).body;
    expect(ewe.items[0]).toMatchObject({ free: true, kg: null });
    expect(ewe.items[0].free_est_kg).toBeCloseTo((1.35 - 0.5 * 0.88) / 0.85, 2);
    expect(ewe.nutrition).toMatchObject({ estimated_free: true, complete: true });
    await put(F, `${base}/feeding/plans/${lot}`, { items: [{ food: 'hay', label: 'Foin', qty: 1 }, { food: 'pellets', label: 'Granulés', qty: 0.5, nutri: { ref: null, ms: 88, ufl: 1, mat: 180 } }] });
    const e2 = (await F.get(`${base}/animals/${ewes[0]}/ration`)).body;
    expect(e2.nutrition).toMatchObject({ complete: false, missing: ['Foin'], coverage_pct: null });
    expect((await put(F, `${base}/feeding/plans/${lot}`, { items: [{ food: 'hay', label: 'Foin', qty: 1, nutri: { ref: null, ms: 2, ufl: 0.5, mat: 60 } }] })).status).toBe(400);
  });

  it('pâturage, sans lot, référentiel des valeurs', async () => {
    await post(F, `${base}/feeding/plans/${lot}/pasture`, { pasture: true });
    expect((await F.get(`${base}/animals/${lambs[0]}/ration`)).body).toMatchObject({ status: 'pasture' });
    const solo = (await post(F, `${base}/animals`, { internal_id: 'SOLO', sex: 'F' })).body.id;
    expect((await F.get(`${base}/animals/${solo}/ration`)).body).toEqual({ status: 'no_lot' });
    const v = (await F.get('/api/ref/feed-values')).body;
    expect(v.find((x: any) => x.code === 'HAY_LUZ')).toMatchObject({ group: 'hay', name_fr: 'Foin de luzerne', ufl: 0.65, mat: 170 });
    expect(v.find((x: any) => x.code === 'F_LUZ')).toMatchObject({ group: 'fresh', ms: 20 });
    expect(v.some((x: any) => /Louisiane/.test(x.name_fr))).toBe(false);
    // produits du commerce : étiquette recopiée, chaque produit présent dans le catalogue d'achat
    const nalovi = v.find((x: any) => x.code === 'BR_NALOVI');
    expect(nalovi).toMatchObject({ group: 'conc', mat: 191, est: ['ms', 'ufl'] });
    expect(nalovi.label.facts).toContainEqual({ k: 'pb', v: 16.8 });
    const feeds = (await F.get('/api/ref/feeds')).body;
    for (const x of v.filter((y: any) => y.label)) {
      expect(feeds.find((f: any) => f.code === x.code)).toMatchObject({ name_fr: x.name_fr, units: [{ unit: 'sac', kg: 25 }, { unit: 'kg', kg: 1 }] });
      expect(Math.round(x.label.facts.find((f: any) => f.k === 'pb').v * 10 / (x.ms / 100))).toBeCloseTo(x.mat, -1);
    }
  });
});
