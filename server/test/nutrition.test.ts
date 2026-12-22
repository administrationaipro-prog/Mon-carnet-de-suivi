import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { addDays } from '../src/lib/indicators.js';
import { animalRef } from '../src/lib/breedRefs.js';
import { profile, type Beast } from '../src/lib/ration.js';
import { recentGain, trend } from '../src/lib/weightTrend.js';
import { itemsFor, progress, weekOf, type Proto } from '../src/lib/protocol.js';
import { setup, makeAdmin, approvedFarmer, registerVerified, post, put, del } from './helpers.js';

const today = new Date().toISOString().slice(0, 10);
const day = (n: number) => addDays(today, n);

describe('Repères par race', () => {
  it('race seule, croisé (moyenne des races), race sans repère, mâle, repère du vétérinaire', () => {
    expect(animalRef({ species: 'ovine', sex: 'F', breed_code: 'MARTINIK' }, 150)).toMatchObject({ adult_kg: 40, gain: [80, 120], gain_known: true, weaned: true });
    expect(animalRef({ species: 'ovine', sex: 'F', breed_code: 'MARTINIK' }, 30).gain).toEqual([150, 180]);
    expect(animalRef({ species: 'ovine', sex: 'F', breed_code: 'SM_X_IDF' }, 400).adult_kg).toBe(65);
    expect(animalRef({ species: 'ovine', sex: 'M', breed_code: 'ILE_DE_FRANCE' }, 400).adult_kg).toBe(130);
    expect(animalRef({ species: 'ovine', sex: 'M', breed_code: 'MARTINIK' }, 400).adult_kg).toBe(52);
    expect(animalRef({ species: 'ovine', sex: 'F', breed_code: 'DORPER' }, 400)).toMatchObject({ adult_kg: 50, gain_known: false, adult_known: false });
    expect(animalRef({ species: 'ovine', sex: 'F', breed_code: null }, 400)).toMatchObject({ adult_kg: 50, parts: [] });
    expect(animalRef({ species: 'caprine', sex: 'F', breed_code: null }, 400).adult_kg).toBe(45);
    const ov = new Map([['ILE_DE_FRANCE', { breed_code: 'ILE_DE_FRANCE', adult_kg_f: 70, adult_kg_m: null, gain_min: 150, gain_max: 200 }]]);
    expect(animalRef({ species: 'ovine', sex: 'F', breed_code: 'ILE_DE_FRANCE' }, 200, ov)).toMatchObject({ adult_kg: 70, gain: [150, 200], custom: true });
  });

  it('besoin INRA 2018, poids adulte de la race, coefficient au pâturage', () => {
    const b: Beast = { id: 'a', sex: 'F', species: 'ovine', birth_date: addDays(today, -1500), dam_id: null, lot_id: 'L', weight: null, birth_weight: null, breed_code: 'MARTINIK' };
    const p = profile(b, [b], today);
    expect(p).toMatchObject({ weight: 40, weight_estimated: true });
    expect(p.need_ufl).toBeCloseTo(0.0345 * 40 ** 0.75, 2);
    expect(profile(b, [b], today, { activity: 1.5 }).need_ufl).toBeCloseTo(0.0345 * 40 ** 0.75 * 1.5, 2);
  });
});

describe('Tendance de poids', () => {
  it('gain récent (moindres carrés), écart trop court', () => {
    const ws = [{ date: day(-90), kg: 19.8 }, { date: day(-60), kg: 20.7 }, { date: day(-30), kg: 21.5 }, { date: day(0), kg: 22.9 }];
    expect(recentGain(ws, today)).toMatchObject({ gain_g: 37, points: 3 });
    expect(recentGain([{ date: day(-5), kg: 20 }, { date: day(0), kg: 21 }], today)).toBeNull();
  });
  it('croissance lente + ration insuffisante = confiance élevée ; désaccord = faible ; adulte qui maigrit', () => {
    const ws = [{ date: day(-30), kg: 21.5 }, { date: day(0), kg: 22.9 }];
    const t = trend({ weighings: ws, today, growing: true, ref_gain: [80, 120], coverage_pct: 81 });
    expect(t).toMatchObject({ verdict: 'slow', confidence: 'high', projection: { days: 30, kg: 24.3 }, ref_zone: [25.3, 26.5] });
    expect(trend({ weighings: ws, today, growing: true, ref_gain: [80, 120], coverage_pct: 120 }).confidence).toBe('low');
    expect(trend({ weighings: ws, today, growing: true, ref_gain: [80, 120], coverage_pct: null }).confidence).toBe('medium');
    const adult = trend({ weighings: [{ date: day(-40), kg: 45 }, { date: day(0), kg: 43 }], today, growing: false, ref_gain: [0, 0], coverage_pct: 85 });
    expect(adult).toMatchObject({ verdict: 'loss', confidence: 'high', ref_zone: null });
    expect(trend({ weighings: [], today, growing: false, ref_gain: [0, 0], coverage_pct: 100 })).toMatchObject({ verdict: 'ration_ok', confidence: 'low' });
    expect(trend({ weighings: [], today, growing: false, ref_gain: [0, 0], coverage_pct: null })).toMatchObject({ verdict: 'unknown', confidence: null });
  });
});

describe('Suivi d’un protocole', () => {
  const P: Proto = {
    start_date: day(-26), weeks: 8, target_kg: 28, weigh_days: [0, 14, 28, 42, 56],
    steps: [
      { week_from: 1, week_to: 2, title: 'Transition', items: [{ food: 'hay', label: 'Foin', qty: null }, { food: 'pellets', label: 'Granulés', qty: 0.2, qty_to: 0.4 }] },
      { week_from: 3, week_to: 8, title: 'Finition', items: [{ food: 'hay', label: 'Foin', qty: null }, { food: 'pellets', label: 'Granulés', qty: 0.4 }] },
    ],
  };
  it('semaine, étape, quantité progressive', () => {
    expect(weekOf(P, today)).toBe(4);
    expect(itemsFor(P, today)![1].qty).toBe(0.4);
    expect(itemsFor(P, day(-26))![1].qty).toBe(0.2);
    expect(itemsFor(P, day(-26 + 13))![1].qty).toBe(0.4);
    expect(itemsFor(P, day(-26 + 6))![1].qty).toBeCloseTo(0.29, 2);
    expect(itemsFor(P, day(-30))).toBeNull();
  });
  it('courbe visée, gain mesuré, animal sous la courbe, prochaine pesée', () => {
    const animals = [{ id: 'a', internal_id: 'A' }, { id: 'b', internal_id: 'B' }];
    const ws = [
      { animal_id: 'a', date: day(-26), kg: 22.6 }, { animal_id: 'b', date: day(-27), kg: 22.6 },
      { animal_id: 'a', date: day(-12), kg: 24.6 }, { animal_id: 'b', date: day(-12), kg: 23.0 },
    ];
    const g = progress(P, animals, ws, today);
    expect(g.start_kg).toBe(22.6);
    expect(g.points.map((p) => p.kg)).toEqual([22.6, 23.8]);
    expect(g.gmq_g).toBe(86);
    expect(g.flagged).toEqual([{ id: 'b', internal_id: 'B', gain_kg: 0.4, days: 15 }]);
    expect(g.next_weighing).toMatchObject({ day: 28, in_days: 2 });
    expect(g.status).toBe('on_track');
  });
});

describe('API : repères, tendance, protocole du vétérinaire', () => {
  let F: any, vet: any, base: string, lot: string, ids: string[];
  beforeAll(async () => {
    const app = await setup(); const admin = await makeAdmin(app);
    F = await approvedFarmer(app, admin, 'alizes@farm.org'); base = `/api/farms/${F.farmId}`;
    vet = await registerVerified(app, 'dr.marchand@vet.org', 'Léa', 'Marchand');
    await post(vet, '/api/vet/profile', { ordinal_number: '31002', clinic: 'Clinique du Sud' });
    await post(admin, `/api/admin/vets/${vet.id}/decision`, { status: 'verified' });
    lot = (await post(F, `${base}/lots`, { name: 'Agnelles' })).body.id;
    ids = [];
    for (let i = 1; i <= 2; i++) {
      const a = (await post(F, `${base}/animals`, { internal_id: `AG${i}`, sex: 'F', birth_date: addDays(today, -150), lot_id: lot, breed_code: 'MARTINIK' })).body.id;
      ids.push(a);
      await post(F, `${base}/animals/${a}/weighings`, { date: day(-30), weight_kg: 21.5 });
      await post(F, `${base}/animals/${a}/weighings`, { date: today, weight_kg: 22.9 });
    }
    const hay = (await post(F, `${base}/stock`, { name: 'Foin', category: 'hay', unit: 'botte', unit_kg: 20, quantity: 10 })).body.id;
    await put(F, `${base}/feeding/plans/${lot}`, { items: [
      { food: 'hay', label: 'Foin', stock_item_id: hay, qty: 0.6, nutri: { ref: null, ms: 85, ufl: 0.65, mat: 100 } },
      { food: 'pellets', label: 'Granulés', qty: 0.2, nutri: { ref: null, ms: 88, ufl: 1.0, mat: 160 } },
    ] });
  });
  afterAll(async () => { await pool.end(); });

  it('tendance : ration + pesées comparées au repère Martinik', async () => {
    const r = (await F.get(`${base}/animals/${ids[0]}/weight-trend`)).body;
    expect(r).toMatchObject({ status: 'ok', growing: true, ref: { adult_kg: 40, gain: [80, 120], gain_known: true }, trend: { verdict: 'slow', gain: { gain_g: 47 } } });
    expect(r.ration.coverage_pct).toBeLessThan(90);
    expect(r.trend.confidence).toBe('high');
    expect(r.weighings).toHaveLength(2);
  });

  it('repères : lecture pour tous, modification par le vétérinaire seulement', async () => {
    const r = (await F.get(`${base}/feeding/breed-refs`)).body;
    expect(r.can_edit).toBe(false);
    expect(r.breeds[0]).toMatchObject({ code: 'MARTINIK', heads: 2, adult_f: 40, maint_ufl: 0.55 });
    expect(r.breeds.find((b: any) => b.code === 'ILE_DE_FRANCE')).toMatchObject({ adult_f: 80, adult_m: 130, maint_ufl: 0.92 });
    expect((await put(F, `${base}/feeding/breed-refs/MARTINIK`, { adult_kg_f: 42, adult_kg_m: null, gain_min: 60, gain_max: 100 })).body.error).toBe('vet_access_required');
    expect((await post(F, `${base}/feeding/protocol-requests`, { lot_id: lot, objective: 'fattening' })).body.error).toBe('no_vet_access');

    const k = await post(F, `${base}/vet-access/code`, { scopes: ['herd', 'feeding'], hours: 24 });
    await post(vet, '/api/vet/redeem', { code: k.body.code });
    expect((await put(vet, `${base}/feeding/breed-refs/MARTINIK`, { adult_kg_f: 42, adult_kg_m: null, gain_min: 40, gain_max: 70 })).status).toBe(200);
    expect((await put(vet, `${base}/feeding/breed-refs/MARTINIK`, { adult_kg_f: 42, adult_kg_m: null, gain_min: 90, gain_max: 70 })).status).toBe(400);
    expect((await put(vet, `${base}/feeding/settings`, { grazing_pct: 30 })).status).toBe(200);
    const after = (await vet.get(`${base}/feeding/breed-refs`)).body;
    expect(after).toMatchObject({ can_edit: true, grazing_pct: 30 });
    expect(after.breeds[0]).toMatchObject({ adult_f: 42, gain_post: [40, 70], custom: true });
    expect((await F.get(`${base}/animals/${ids[0]}/weight-trend`)).body.trend.verdict).toBe('in_range');
    expect((await del(vet, `${base}/feeding/breed-refs/MARTINIK`)).status).toBe(200);
    expect((await F.get(`${base}/animals/${ids[0]}/weight-trend`)).body.trend.verdict).toBe('slow');
  });

  it('demande → protocole signé → l’éleveur applique la ration de l’étape → suivi', async () => {
    const q = await post(F, `${base}/feeding/protocol-requests`, { lot_id: lot, objective: 'fattening', note: 'Agnelles en retard' });
    expect(q.status).toBe(200);
    expect(q.body.animal_ids).toHaveLength(2);
    expect((await pool.query(`select payload from notifications where kind = 'feeding_protocol_request'`)).rows[0].payload).toMatchObject({ objective: 'fattening', heads: 2 });
    const reqs = (await vet.get(`${base}/feeding/protocol-requests`)).body;
    expect(reqs[0]).toMatchObject({ lot_name: 'Agnelles', objective: 'fattening' });

    const body = {
      request_id: q.body.id, lot_id: lot, animal_ids: ids, objective: 'fattening', start_date: today, weeks: 8, target_kg: 28,
      weigh_days: [0, 14, 28, 42, 56], note: 'Eau propre en permanence.',
      steps: [
        { week_from: 1, week_to: 2, title: 'Transition', items: [{ food: 'hay', label: 'Foin', qty: null }, { food: 'pellets', label: 'Granulés', qty: 0.2, qty_to: 0.4 }] },
        { week_from: 3, week_to: 8, title: 'Finition', items: [{ food: 'hay', label: 'Foin', qty: null }, { food: 'pellets', label: 'Granulés', qty: 0.4 }] },
      ],
    };
    expect((await post(F, `${base}/feeding/protocols`, body)).body.error).toBe('vet_access_required');
    expect((await post(vet, `${base}/feeding/protocols`, { ...body, steps: [{ ...body.steps[0], week_to: 9 }] })).body.error).toBe('step_after_end');
    expect((await post(vet, `${base}/feeding/protocols`, { ...body, steps: [body.steps[0], { ...body.steps[1], week_from: 2 }] })).body.error).toBe('steps_overlap');
    const p = await post(vet, `${base}/feeding/protocols`, body);
    expect(p.status).toBe(200);
    expect((await vet.get(`${base}/feeding/protocol-requests`)).body).toHaveLength(0);
    expect((await pool.query(`select payload from notifications where kind = 'feeding_protocol'`)).rows[0].payload).toMatchObject({ vet: 'Dr Léa Marchand', lot: 'Agnelles' });

    const v = (await F.get(`${base}/feeding/protocols/${p.body.id}`)).body;
    expect(v).toMatchObject({ vet_name: 'Dr Léa Marchand', vet_ordinal: '31002', step_index: 0, needs_apply: true, is_vet: false,
      progress: { week: 1, start_kg: 22.9, next_weighing: { day: 14, in_days: 14 } } });
    expect(v.today_items[1]).toMatchObject({ label: 'Granulés', qty: 0.2 });
    expect(v.animals).toHaveLength(2);

    const ap = await post(F, `${base}/feeding/protocols/${p.body.id}/apply`);
    expect(ap.status).toBe(200);
    const plan = (await F.get(`${base}/feeding/today`)).body.lots.find((l: any) => l.id === lot).plan.items;
    expect(plan[0]).toMatchObject({ food: 'hay', qty: null, stock_item_id: expect.any(String), from_stock: true, nutri: { ufl: 0.65 } });
    expect(plan[1]).toMatchObject({ food: 'pellets', qty: 0.2, nutri: { ufl: 1.0 } });
    expect((await F.get(`${base}/feeding/protocols/${p.body.id}`)).body.needs_apply).toBe(false);
    expect((await F.get(`${base}/animals/${ids[0]}/weight-trend`)).body.protocol).toMatchObject({ objective: 'fattening', week: 1 });

    const list = (await F.get(`${base}/feeding/protocols`)).body;
    expect(list).toMatchObject({ is_vet: false, has_vet: true });
    expect(list.protocols).toHaveLength(1);
    expect((await post(F, `${base}/feeding/protocols/${p.body.id}/status`, { status: 'cancelled' })).body.error).toBe('vet_only');
    expect((await post(F, `${base}/feeding/protocols/${p.body.id}/status`, { status: 'done' })).status).toBe(200);
    expect((await post(F, `${base}/feeding/protocols/${p.body.id}/apply`)).status).toBe(404);
  });
});
