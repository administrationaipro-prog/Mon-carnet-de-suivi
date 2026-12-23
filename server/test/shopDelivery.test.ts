import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, put } from './helpers.js';
import { deliveryDates, isAllowedDate } from '../src/lib/delivery.js';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const wd = (s: string) => { const w = new Date(`${s}T12:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };

describe('Jours de livraison (calcul)', () => {
  it('samedi uniquement, délai 7 jours, 1er janvier fermé', () => {
    const r = { weekdays: [6], closed: ['2027-01-02'], lead: 7 };
    // commande le mercredi 23 déc. 2026 : au plus tôt le 30 → samedi 2 janv. fermé → samedi 9 janv.
    expect(deliveryDates(r, '2026-12-23', 3)).toEqual(['2027-01-09', '2027-01-16', '2027-01-23']);
    expect(isAllowedDate(r, '2026-12-23', '2027-01-09')).toBe(true);
    expect(isAllowedDate(r, '2026-12-23', '2027-01-02')).toBe(false); // fermé
    expect(isAllowedDate(r, '2026-12-23', '2027-01-08')).toBe(false); // vendredi
    expect(isAllowedDate(r, '2026-12-23', '2026-12-26')).toBe(false); // avant le délai
    expect(deliveryDates({ weekdays: [], closed: [], lead: 0 }, '2026-12-23', 2)).toEqual(['2026-12-23', '2026-12-24']);
  });
});

describe('Boutique : date souhaitée, date fixée, commande liée au stock', () => {
  let admin: any, F: any, base: string, sup: any, hay: any, item: string;
  const stockItem = async (id: string) => (await F.get(`${base}/stock`)).body.find((s: any) => s.id === id);
  beforeAll(async () => {
    const app = await setup(); admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'boutique-dates@farm.org'); base = `/api/farms/${F.farmId}`;
    sup = (await post(admin, '/api/admin/shop/suppliers', { name: 'Coopérative du Sud', delivery_weekdays: [6, 6], closed_dates: [] })).body;
    hay = (await post(admin, '/api/admin/shop/products', { supplier_id: sup.id, name: 'Foin pangola coop', category: 'hay', unit: 'botte', unit_weight_kg: 20, price_eur: 9, reserved_quantity: 100, delivery_days: 7 })).body;
    item = (await post(F, `${base}/stock`, { name: 'Foin de pangola', category: 'hay', unit: 'botte', quantity: 3, consumption_qty: 3, consumption_days: 2, lead_days: 7 })).body.id;
  });
  afterAll(async () => { await pool.end(); });

  it('le fournisseur garde ses jours (sans doublon) ; le catalogue propose des samedis après le délai', async () => {
    expect(sup.delivery_weekdays).toEqual([6]);
    expect(sup.date_mode).toBe('farmer');
    const p = (await F.get(`/api/shop/products?farm=${F.farmId}`)).body.find((x: any) => x.id === hay.id);
    expect(p.dates).toHaveLength(6);
    expect(p.dates.every((d: string) => wd(d) === 6 && d >= plusDays(7))).toBe(true);
  });

  it('commande avec date souhaitée et article lié : stock « En commande », date contrôlée', async () => {
    const p = (await F.get(`/api/shop/products?farm=${F.farmId}`)).body.find((x: any) => x.id === hay.id);
    const bad = await post(F, `${base}/orders`, { product_id: hay.id, quantity: 5, requested_date: plusDays(wd(plusDays(0)) === 5 ? 8 : 1) });
    expect(bad.body.error).toBe('delivery_date_not_allowed');
    const o = await post(F, `${base}/orders`, { product_id: hay.id, quantity: 45, stock_item_id: item, requested_date: p.dates[1] });
    expect(o.status).toBe(200);
    expect(o.body.stock_item_id).toBe(item);
    const it1 = await stockItem(item);
    expect(it1.product_id).toBe(hay.id);
    expect(it1.ordered_on).toBeTruthy();
    expect(String(it1.ordered_until).slice(0, 10)).toBe(p.dates[1]);
    // suivi de l'éleveur : date souhaitée en ISO
    const mine = (await F.get(`${base}/orders`)).body.find((x: any) => x.id === o.body.id);
    expect(mine).toMatchObject({ requested_date: p.dates[1], planned_date: null, product_active: true });
    // admin : la date souhaitée est proposée en premier
    const adm = (await admin.get('/api/admin/shop/orders')).body.find((x: any) => x.id === o.body.id);
    expect(adm.dates[0]).toBe(p.dates[1]);
    expect(adm.dates).toHaveLength(3);
    // confirmation avec une autre date : fixée, et reportée sur le stock
    expect((await post(admin, `/api/admin/shop/orders/${o.body.id}/status`, { status: 'confirmed', planned_date: '2020-01-01' })).body.error).toBe('date_in_past');
    const r = await post(admin, `/api/admin/shop/orders/${o.body.id}/status`, { status: 'confirmed', planned_date: p.dates[2], note: 'Le matin' });
    expect(r.status).toBe(200);
    expect((await F.get(`${base}/orders`)).body.find((x: any) => x.id === o.body.id).planned_date).toBe(p.dates[2]);
    expect(String((await stockItem(item)).ordered_until).slice(0, 10)).toBe(p.dates[2]);
    // livraison : crédite l'article lié (pas de doublon), « En commande » levé
    await post(admin, `/api/admin/shop/orders/${o.body.id}/status`, { status: 'delivered' });
    const all = (await F.get(`${base}/stock`)).body.filter((s: any) => s.product_id === hay.id);
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(item);
    expect(all[0].ordered_on).toBeNull();
    expect(all[0].estimate.estimated).toBe(48);
  });

  it('annulation : « En commande » levé ; « autre aliment » ne lie rien ; le fournisseur peut fixer seul la date', async () => {
    const p = (await F.get(`/api/shop/products?farm=${F.farmId}`)).body.find((x: any) => x.id === hay.id);
    const o = await post(F, `${base}/orders`, { product_id: hay.id, quantity: 2, requested_date: p.dates[0] });
    expect(o.body.stock_item_id).toBe(item); // article déjà lié au produit
    expect((await stockItem(item)).ordered_on).toBeTruthy();
    await post(F, `${base}/orders/${o.body.id}/cancel`);
    expect((await stockItem(item)).ordered_on).toBeNull();
    const o2 = await post(F, `${base}/orders`, { product_id: hay.id, quantity: 1, stock_item_id: null });
    expect(o2.body.stock_item_id).toBeNull();
    expect((await stockItem(item)).ordered_on).toBeNull();
    await put(admin, `/api/admin/shop/suppliers/${sup.id}`, { name: sup.name, delivery_weekdays: [2, 5], closed_dates: [plusDays(30)], date_mode: 'supplier' });
    const o3 = await post(F, `${base}/orders`, { product_id: hay.id, quantity: 1, requested_date: plusDays(1) });
    expect(o3.status).toBe(200);
    expect(o3.body.requested_date).toBeNull(); // ignorée : c'est le fournisseur qui fixe
    const p2 = (await F.get(`/api/shop/products?farm=${F.farmId}`)).body.find((x: any) => x.id === hay.id);
    expect(p2.date_mode).toBe('supplier');
    expect(p2.closed_dates).toEqual([plusDays(30)]);
    expect(p2.dates.every((d: string) => [2, 5].includes(wd(d)) && d !== plusDays(30))).toBe(true);
  });
});
