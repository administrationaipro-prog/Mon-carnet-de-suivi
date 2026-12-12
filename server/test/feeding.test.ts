import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, put, del } from './helpers.js';

const today = new Date().toISOString().slice(0, 10);

describe('Alimentation : ration habituelle, « Donné », stock, pâturage', () => {
  let F: any, base: string, lot: string, hay: string, pellets: string, parcel: string;
  beforeAll(async () => {
    const app = await setup(); const admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'ration@farm.org'); base = `/api/farms/${F.farmId}`;
    lot = (await post(F, `${base}/lots`, { name: 'Brebis' })).body.id;
    for (let i = 1; i <= 10; i++) await post(F, `${base}/animals`, { internal_id: `B${i}`, sex: 'F', lot_id: lot });
    hay = (await post(F, `${base}/stock`, { name: 'Foin', category: 'hay', unit: 'botte', quantity: 20, consumption_qty: 1, consumption_days: 7 })).body.id;
    pellets = (await post(F, `${base}/stock`, { name: 'Granulés', category: 'feed', unit: 'kg', quantity: 100 })).body.id;
    parcel = (await post(F, `${base}/parcels`, { name: 'Savane' })).body.id;
  });
  afterAll(async () => { await pool.end(); });

  it('ration : enregistrée, poids de la botte retenu, consommation prévue', async () => {
    const r = await put(F, `${base}/feeding/plans/${lot}`, { times: ['morning', 'evening'], items: [
      { food: 'hay', label: 'Foin', stock_item_id: hay, qty: 2, unit_kg: 20 },
      { food: 'pellets', label: 'Granulés', stock_item_id: pellets, qty: 0.3 },
      { food: 'banana', label: 'Bananes vertes', qty: 0.5 },
      { food: 'lick', label: 'Pierre à lécher', qty: null },
    ] });
    expect(r.status).toBe(200);
    const t = (await F.get(`${base}/feeding/today`)).body;
    const l = t.lots.find((x: any) => x.id === lot);
    expect(l).toMatchObject({ heads: 10, given: null, pasture: null });
    expect(l.plan.items).toHaveLength(4);
    const h = t.stock.find((s: any) => s.id === hay);
    expect(h).toMatchObject({ kg_per_unit: 20, rate_per_day: 1, days_left: 20 }); // 2 kg × 10 bêtes = 1 botte de 20 kg / jour
    expect(t.stock.find((s: any) => s.id === pellets)).toMatchObject({ kg_per_unit: 1, rate_per_day: 3 });
    expect((await put(F, `${base}/feeding/plans/${lot}`, { items: [{ food: 'hay', label: 'Foin', stock_item_id: '00000000-0000-4000-8000-000000000000', qty: 1 }] })).body.error).toBe('unknown_stock_item');
  });

  it('« Donné » : distributions du jour et retrait du stock ; pas de double retrait ; annulation', async () => {
    const g = await post(F, `${base}/feeding/give`, { lot_id: lot });
    expect(g.status).toBe(200);
    expect(g.body.withdrawn.map((w: any) => [w.name, w.units])).toEqual([['Foin', 1], ['Granulés', 3]]);
    const t = (await F.get(`${base}/feeding/today`)).body;
    expect(t.lots[0].given.items).toHaveLength(4);
    expect(t.stock.find((s: any) => s.id === hay).estimated).toBe(19);
    expect((await post(F, `${base}/feeding/give`, { lot_id: lot })).body.error).toBe('already_given');
    expect((await del(F, `${base}/feeding/give/${g.body.batch_id}`)).status).toBe(200);
    expect((await F.get(`${base}/feeding/today`)).body.stock.find((s: any) => s.id === hay).estimated).toBe(20);
  });

  it('ration changée ce jour : le foin non utilisé n’est pas retiré du stock', async () => {
    const g = await post(F, `${base}/feeding/give`, { lot_id: lot, items: [
      { food: 'hay', label: 'Foin', stock_item_id: hay, qty: 2, from_stock: false },
      { food: 'pellets', label: 'Granulés', stock_item_id: pellets, qty: 0.5 },
      { food: 'banana', label: 'Bananes vertes', qty: 0.5, given: false },
    ] });
    expect(g.body.withdrawn).toEqual([expect.objectContaining({ name: 'Granulés', units: 5 })]);
    const ev = (await F.get(`${base}/feeding`)).body.filter((e: any) => e.batch_id === g.body.batch_id);
    expect(ev.map((e: any) => e.feed).sort()).toEqual(['Foin', 'Granulés']);
    expect(ev.every((e: any) => e.source === 'change' && e.heads === 10)).toBe(true);
    const stock = (await F.get(`${base}/stock`)).body;
    expect(stock.find((s: any) => s.id === hay).estimate.estimated).toBe(20);
    expect(stock.find((s: any) => s.id === pellets).estimate.estimated).toBe(95);
  });

  it('pâturage : ration en pause, rien n’est retiré, semaine et mois', async () => {
    expect((await post(F, `${base}/feeding/plans/${lot}/pasture`, { pasture: true, parcel_id: parcel })).status).toBe(200);
    const t = (await F.get(`${base}/feeding/today`)).body;
    expect(t.lots[0].pasture).toMatchObject({ day: 1, parcel_name: 'Savane' });
    expect(t.stock.find((s: any) => s.id === hay)).toMatchObject({ rate_per_day: null, days_left: null });
    expect((await F.get(`${base}/parcels`)).body[0]).toMatchObject({ occupation: 'occupied', lot_id: lot });
    expect((await post(F, `${base}/feeding/plans/${lot}/pasture`, { pasture: true })).body.error).toBe('already_on_pasture');
    const w = (await F.get(`${base}/feeding/week?end=${today}`)).body;
    expect(w.days).toHaveLength(7);
    expect(w.lots[0].days[6]).toBe('given'); // donné aujourd'hui avant de partir au pré
    expect(w.lots[0].days[0]).toBe('before'); // avant la ration : pas « oublié »
    expect(w.month).toMatchObject({ head_days: 10 });
    expect(w.month.stock).toEqual([expect.objectContaining({ name: 'Granulés', units: 5 })]);
    expect((await post(F, `${base}/feeding/plans/${lot}/pasture`, { pasture: false })).status).toBe(200);
    expect((await F.get(`${base}/parcels`)).body[0]).toMatchObject({ occupation: 'rest', lot_id: null });
    expect((await F.get(`${base}/feeding/today`)).body.stock.find((s: any) => s.id === hay).rate_per_day).toBe(1);
  });

});
