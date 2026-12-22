import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, put, patch } from './helpers.js';
import { buildLedger, lotLines, segmentsOf, soldAnimal, soldSummary, type MAnimal } from '../src/lib/margins.js';
import { DEFAULT_GOALS, mergeGoals, progress } from '../src/lib/goals.js';

const iso = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

describe('L\'argent par lot : calculs', () => {
  const A = (o: Partial<MAnimal>): MAnimal => ({
    id: 'a', internal_id: 'A', name: null, sex: 'M', birth_date: '2026-01-01', entry_date: null, created: '2026-01-01', lot_id: 'L1', status: 'active',
    exit_date: null, exit_kind: null, exit_price: null, exit_buyer: null, purchase_price: null, ...o,
  });
  const a = A({ id: 'a', internal_id: 'A', status: 'sold', exit_date: '2026-03-01', exit_kind: 'sale_slaughter', exit_price: 200 });
  const b = A({ id: 'b', internal_id: 'B', lot_id: 'L2' });
  const moves = [{ animal_id: 'b', from_lot: 'L1', to_lot: 'L2', date: '2026-02-11' }];

  it('périodes dans chaque lot d\'après les changements de lot', () => {
    expect(segmentsOf(b, moves)).toEqual([{ lot: 'L1', start: '2026-01-01', end: '2026-02-11' }, { lot: 'L2', start: '2026-02-11', end: null }]);
    expect(segmentsOf(a, [])).toEqual([{ lot: 'L1', start: '2026-01-01', end: '2026-03-01' }]);
  });

  it('l\'aliment d\'un lot est partagé entre les animaux présents chaque jour', () => {
    // 100 € sur 20 jours (5 €/j) : 10 jours à deux, puis 10 jours A seul
    const L = buildLedger([a, b], moves, [{ lot_id: 'L1', animal_id: null, kind: 'feed', amount: 100, from: '2026-02-01', to: '2026-02-20' }], '2026-01-01', '2026-12-31');
    expect(L.life.get('a')!.feed).toBeCloseTo(75);
    expect(L.life.get('b')!.feed).toBeCloseTo(25);
    expect(L.lotPeriod.get('L1')!.feed).toBeCloseTo(100);
    const s = soldAnimal(a, L, [{ date: '2026-02-01', weight_kg: 20 }, { date: '2026-02-28', weight_kg: 30 }], 3, 0, false);
    expect(s).toMatchObject({ price: 200, margin: 125, weight: 30, price_per_kg: 6.67, gain_kg: 27, days: 59 });
    const lines = lotLines([a, b], [{ id: 'L1', name: 'Engraissement' }, { id: 'L2', name: 'Brebis' }], L, [], 40, true, '2026-01-01', '2026-12-31');
    const l1 = lines.find((l) => l.id === 'L1')!;
    expect(l1).toMatchObject({ sales: 200, cost_total: 100, sold: 1 });
    expect(l1.common).toBeGreaterThan(0);
    expect(lines.reduce((x, l) => x + l.common, 0)).toBeCloseTo(40, 1); // les frais communs sont entièrement répartis
    const sum = soldSummary([s]);
    expect(sum).toMatchObject({ n: 1, margin: 125, per_sold: 125, avg_price: 200 });
  });

  it('objectifs : bornes, sens et progression', () => {
    expect(mergeGoals(null)).toEqual(DEFAULT_GOALS);
    expect(mergeGoals({ fertility: { target: 140 } }).fertility.target).toBe(100);
    expect(mergeGoals({ weight_at: { age: 77 } }).weight_at.age).toBe(120);
    expect(progress('weaned_per_ewe', 1, 1.4)).toEqual({ reached: false, ratio: 0.71 });
    expect(progress('lamb_mortality', 7, 10)).toEqual({ reached: true, ratio: 1 });
    expect(progress('feed_per_kg', 3, 2.5)).toEqual({ reached: false, ratio: 0.83 });
    expect(progress('fertility', null, 90)).toEqual({ reached: null, ratio: null });
  });
});

describe('L\'argent par lot : API', () => {
  let app: any, admin: any, F: any, base: string, eng: string, brebis: string, lambs: string[] = [];
  beforeAll(async () => {
    app = await setup(); admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'argent@farm.org'); base = `/api/farms/${F.farmId}`;
    eng = (await post(F, `${base}/lots`, { name: 'Engraissement' })).body.id;
    brebis = (await post(F, `${base}/lots`, { name: 'Brebis' })).body.id;
    for (const n of ['AG1', 'AG2', 'AG3']) {
      const id = (await post(F, `${base}/animals`, { internal_id: n, sex: 'M', birth_date: iso(150), breed_code: 'BLACKBELLY', lot_id: eng })).body.id;
      lambs.push(id);
      await post(F, `${base}/animals/${id}/weighings`, { date: iso(100), weight_kg: 15 });
      await post(F, `${base}/animals/${id}/weighings`, { date: iso(12), weight_kg: 32 });
    }
    await post(F, `${base}/animals`, { internal_id: 'BR1', sex: 'F', birth_date: '2021-01-01', breed_code: 'BLACKBELLY', lot_id: brebis });
    // 90 € d'aliment donné au lot un jour où les 3 agneaux y sont : 30 € chacun
    await post(F, `${base}/feeding`, { lot_id: eng, feed: 'Granulés', quantity_kg: 60, start_date: iso(100), cost_eur: 90 });
    await post(F, `${base}/finance/entries`, { kind: 'expense', category: 'health', amount: 15, date: iso(90), lot_id: eng, label: 'Vermifuge' });
    await post(F, `${base}/finance/entries`, { kind: 'expense', category: 'fuel', amount: 60, date: iso(50), label: 'Carburant' });
    await post(F, `${base}/animals/exit`, { ids: lambs.slice(0, 2), kind: 'sale_slaughter', date: iso(10), price: 200, buyer: 'Boucherie' });
  });
  afterAll(async () => { await pool.end(); });

  it('marge de chaque lot sur la période, frais communs à part ou répartis', async () => {
    const q = `from=${iso(364)}&to=${iso(0)}`;
    let r = (await F.get(`${base}/finance/lots?${q}`)).body;
    const e = r.lots.find((l: any) => l.id === eng);
    expect(e).toMatchObject({ name: 'Engraissement', sold: 2, sales: 400, cost_total: 105, margin: 295, per_sold: 147.5, common: 0 });
    expect(e.costs).toMatchObject({ feed: 90, health: 15 });
    expect(r.totals).toMatchObject({ sales: 400, costs: 105, margin: 295, common: 60, after_common: 235 });
    expect(r.lots.find((l: any) => l.id === brebis)).toMatchObject({ no_sale: true, margin: 0 });
    r = (await F.get(`${base}/finance/lots?${q}&share=1`)).body;
    expect(r.lots.reduce((s: number, l: any) => s + l.common, 0)).toBeCloseTo(60, 0);
  });

  it('détail d\'un lot : animaux vendus, encore présents', async () => {
    const r = (await F.get(`${base}/finance/lots/${eng}?from=${iso(364)}&to=${iso(0)}`)).body;
    expect(r.sold).toMatchObject({ n: 2, sales: 400, feed: 90 - 30, margin: 330, per_sold: 165, avg_price: 200, avg_weight: 32 });
    expect(r.sold.animals[0]).toMatchObject({ price: 200, margin: 165, weight: 32 });
    expect(r.present).toMatchObject({ n: 1, costs: 35 });
  });

  it('rapport d\'un animal vendu, comparé à son lot', async () => {
    const r = (await F.get(`${base}/finance/animals/${lambs[0]}/report`)).body;
    expect(r).toMatchObject({ sold: true, lot: { name: 'Engraissement' }, peers: { n: 2, mean: 165 } });
    expect(r.me).toMatchObject({ margin: 165, price: 200, costs: { feed: 30, health: 5 } });
    expect((await F.get(`${base}/finance/animals/${lambs[2]}/report`)).body).toEqual({ sold: false });
  });

  it('un changement de lot est enregistré', async () => {
    await patch(F, `${base}/animals/lot`, { ids: [lambs[2]], lot_id: brebis });
    const q = `from=${iso(364)}&to=${iso(0)}`;
    expect((await F.get(`${base}/finance/lots/${brebis}?${q}`)).body.present.n).toBe(2);
    // l'aliment déjà donné reste compté à l'agneau, dans son ancien lot
    expect((await F.get(`${base}/finance/lots/${eng}?${q}`)).body.present.n).toBe(0);
    expect((await F.get(`${base}/finance/lots/${brebis}?${q}`)).body.present.costs).toBe(35);
  });

  it('objectifs : lecture, réglage, bornes', async () => {
    let r = (await F.get(`${base}/goals`)).body;
    expect(r.money).toBe(true);
    expect(r.goals.map((g: any) => g.code)).toContain('margin_per_sold');
    const m = r.goals.find((g: any) => g.code === 'margin_per_sold');
    expect(m.current.value).toBe(165);
    expect(m.reached).toBe(true);
    expect((await put(F, `${base}/goals`, { fertility: { on: true, target: 140 } })).status).toBe(400);
    expect((await put(F, `${base}/goals`, { weaned_per_ewe: { on: true, target: 1.6 }, farm_margin: { on: true, target: 100 } })).status).toBe(200);
    r = (await F.get(`${base}/goals`)).body;
    expect(r.goals.find((g: any) => g.code === 'weaned_per_ewe').target).toBe(1.6);
    expect(r.goals.find((g: any) => g.code === 'farm_margin')).toMatchObject({ on: true, current: { value: 235 }, reached: true });
  });

  it('un autre élevage ne voit ni les marges ni les objectifs', async () => {
    const G = await approvedFarmer(app, admin, 'autre-argent@farm.org');
    expect((await G.get(`${base}/finance/lots?from=${iso(30)}&to=${iso(0)}`)).status).toBe(404);
    expect((await G.get(`${base}/goals`)).status).toBe(404);
    expect((await put(G, `${base}/goals`, { fertility: { on: true, target: 80 } })).status).toBe(404);
  });
});
