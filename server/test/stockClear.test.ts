import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, put } from './helpers.js';

const today = new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

describe('Stock : qui le mange, commande passée, inventaire', () => {
  let F: any, base: string, lot: string, hay: string, salt: string;
  const item = async (id: string) => (await F.get(`${base}/stock`)).body.find((s: any) => s.id === id);
  const alerts = async () => (await F.get(`${base}/alerts`)).body;
  beforeAll(async () => {
    const app = await setup(); const admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'stockclair@farm.org'); base = `/api/farms/${F.farmId}`;
    lot = (await post(F, `${base}/lots`, { name: 'Brebis' })).body.id;
    for (let i = 1; i <= 4; i++) await post(F, `${base}/animals`, { internal_id: `S${i}`, sex: 'F', lot_id: lot });
    hay = (await post(F, `${base}/stock`, { name: 'Foin', category: 'hay', unit: 'botte', unit_kg: 20, quantity: 3, lead_days: 7 })).body.id;
    salt = (await post(F, `${base}/stock`, { name: 'Pierre à sel', category: 'mineral', unit: 'bloc', quantity: 2 })).body.id;
    await put(F, `${base}/feeding/plans/${lot}`, { every_days: 2, anchor_date: today, items: [{ food: 'hay', label: 'Foin', stock_item_id: hay, qty: 2.5, unit_kg: 20 }] });
  });
  afterAll(async () => { await pool.end(); });

  it('« Qui le mange ? » : lot, têtes, rythme et unités par jour', async () => {
    const h = await item(hay);
    expect(h.consumers).toEqual([expect.objectContaining({ lot_id: lot, lot: 'Brebis', heads: 4, every_days: 2, per_day: 0.5, per_give: 1, auto: false, paused: false })]);
    expect((await item(salt)).consumers).toEqual([]);
    expect(h.estimate.status).toBe('order'); // 3 bottes, 0,5 / jour = 6 jours < 7 jours de livraison
  });

  it('commande passée : le rappel se met en pause ; l’arrivée (entrée) l’enlève', async () => {
    const key = (a: any[]) => a.filter((x) => x.item_id === hay).length;
    expect(key(await alerts())).toBe(1);
    const r = await post(F, `${base}/stock/${hay}/ordered`, { ordered: true, until: plusDays(5) });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ordered_until: expect.any(String) });
    expect(r.body.ordered_on).toBeTruthy();
    expect(key(await alerts())).toBe(0);
    expect((await post(F, `${base}/stock/${hay}/ordered`, { ordered: true, until: '2020-01-01' })).body.error).toBe('date_in_past');
    await post(F, `${base}/stock/${hay}/movements`, { type: 'in', quantity: 10 });
    const h = await item(hay);
    expect(h.ordered_on).toBeNull();
    expect(h.estimate.estimated).toBe(13);
    // annuler une commande passée
    await post(F, `${base}/stock/${hay}/ordered`, { ordered: true });
    expect((await post(F, `${base}/stock/${hay}/ordered`, { ordered: false })).body.ordered_on).toBeNull();
  });

  it('inventaire : plusieurs articles d’un coup, écart avec l’estimation', async () => {
    const r = await post(F, `${base}/stock/inventory`, { counts: [{ id: hay, quantity: 11 }, { id: salt, quantity: 2 }] });
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([
      expect.objectContaining({ id: hay, quantity: 11, expected: 13, diff: -2 }),
      expect.objectContaining({ id: salt, quantity: 2, expected: 2, diff: 0 }),
    ]);
    const h = await item(hay);
    expect(h.estimate.estimated).toBe(11);
    expect(h.last_count).toMatchObject({ quantity: 11, expected: 13 });
    expect((await post(F, `${base}/stock/inventory`, { counts: [{ id: hay, quantity: 1 }, { id: hay, quantity: 2 }] })).body.error).toBe('duplicate_item');
    expect((await post(F, `${base}/stock/inventory`, { counts: [] })).status).toBe(400);
  });
});
