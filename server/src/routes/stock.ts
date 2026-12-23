import { Router } from 'express';
import { z } from 'zod';
import { h, parse, farmAccess, zDate, zOptText, today, type Ctx } from '../http.js';
import { bad, conflict, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { checkStockAlert, itemEstimate } from '../lib/stockAlerts.js';
import { sendMail, notify } from '../lib/mail.js';
import { refreshPlanRates, planConsumption, type Consumer } from './feeding.js';
import { isAllowedDate, rulesOf } from '../lib/delivery.js';

/** Stocks de l'exploitation et commandes passées dans la boutique (données privées de l'exploitation). */
export const stockRouter = Router({ mergeParams: true });
const fid = (c: Ctx) => c.req.params.farmId as string;
const iso = (v: any) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10));

/** Plus aucune commande en cours pour cet article : « En commande » est levé (le rappel revient si besoin). */
export async function releaseOrdered(db: Ctx['db'], itemId: string) {
  const left = (await db.query(`select 1 from orders where stock_item_id = $1 and status in ('requested','confirmed') limit 1`, [itemId])).rows.length;
  if (!left) await db.query('update stock_items set ordered_on = null, ordered_until = null where id = $1', [itemId]);
}

const isUuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);
export const CATEGORIES = ['hay', 'grain', 'feed', 'mineral', 'bedding', 'health', 'other'] as const;

const zItem = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.enum(CATEGORIES),
  unit: z.string().trim().min(1).max(30),
  consumption_qty: z.number().positive().max(100000).nullable().optional(),
  consumption_days: z.number().positive().max(3650).nullable().optional(),
  alert_units: z.number().min(0).max(100000).default(1),
  lead_days: z.number().int().min(0).max(120).default(7),
  product_id: z.string().uuid().nullable().optional(),
  unit_kg: z.number().positive().max(10000).nullable().optional(), // poids d'une unité (botte, sac)
  unit_price: z.number().min(0).max(100000).nullable().optional(),
  catalog_code: z.string().trim().max(20).nullable().optional(), // entrée du catalogue des aliments
}).refine((v) => !!v.consumption_qty === !!v.consumption_days, { message: 'consumption_incomplete', path: ['consumption_days'] });

/** Prix saisi hors taxe + taux de TVA → prix payé TTC (par unité). Sans HT : le prix saisi est déjà TTC. */
const zVat = { unit_price_ht: z.number().min(0).max(100000).nullable().optional(), vat_rate: z.number().min(0).max(30).nullable().optional() };
function priceTtc(b: { unit_price?: number | null; unit_price_ht?: number | null; vat_rate?: number | null }) {
  if (b.unit_price_ht === null || b.unit_price_ht === undefined) return { ttc: b.unit_price ?? null, ht: null, rate: null };
  if (b.vat_rate === null || b.vat_rate === undefined) throw bad('vat_rate_required');
  return { ttc: Math.round(b.unit_price_ht * (1 + b.vat_rate / 100) * 10000) / 10000, ht: b.unit_price_ht, rate: b.vat_rate };
}

async function getItem(c: Ctx, id: string) {
  if (!isUuid(id)) throw notFound();
  const { rows } = await c.db.query('select * from stock_items where id = $1 and farm_id = $2 and active', [id, fid(c)]);
  if (!rows[0]) throw notFound();
  return rows[0];
}
async function checkProduct(c: Ctx, productId: string | null | undefined) {
  if (!productId) return;
  const p = await c.db.query('select 1 from products where id = $1 and active', [productId]);
  if (!p.rowCount) throw bad('unknown_product');
}
async function checkCatalog(c: Ctx, code: string | null | undefined) {
  if (!code) return;
  if (!(await c.db.query('select 1 from feed_catalog where code = $1', [code])).rowCount) throw bad('unknown_catalog_code');
}
async function withEstimate(c: Ctx, item: any, consumers?: Map<string, Consumer[]>) {
  const product = item.product_id ? (await c.db.query(
    `select p.id, p.name, p.unit, p.price_eur, p.delivery_days, p.reserved_quantity - p.ordered_quantity as remaining, s.name as supplier
       from products p join suppliers s on s.id = p.supplier_id where p.id = $1`, [item.product_id])).rows[0] ?? null : null;
  const last = (await c.db.query(
    `select date, quantity::float as quantity, expected::float as expected from stock_movements where item_id = $1 and type = 'count' order by date desc, created_at desc limit 1`, [item.id])).rows[0] ?? null;
  return { ...item, estimate: await itemEstimate(c.db, item, today()), product, last_count: last, consumers: consumers?.get(item.id) ?? [] };
}

stockRouter.get('/stock', h(async (c) => {
  const role = await farmAccess(c, fid(c), 'read');
  // consommation prévue par les rations (et qui mange quoi)
  const consumers = role === 'owner' || role === 'collaborator' ? await refreshPlanRates(c) : (await planConsumption(c)).consumers;
  const { rows } = await c.db.query('select * from stock_items where farm_id = $1 and active order by name', [fid(c)]);
  const out = [];
  for (const it of rows) out.push(await withEstimate(c, it, consumers));
  const rank: Record<string, number> = { empty: 0, order: 1, ok: 2, unknown: 3 };
  return out.sort((a, b) => rank[a.estimate.status] - rank[b.estimate.status] || a.name.localeCompare(b.name));
}));

stockRouter.post('/stock', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  // purchase : article créé par un achat (hors boutique) → premier mouvement = entrée au prix payé, sinon inventaire initial
  const b = parse(zItem.and(z.object({ quantity: z.number().min(0).max(1000000), date: zDate.optional(),
    purchase: z.object({ supplier: zOptText(120) }).optional(), ...zVat })), c.req.body);
  const pr = priceTtc(b);
  const itemPrice = pr.ttc === null ? null : Math.round(pr.ttc * 100) / 100;
  if (b.date && b.date > today()) throw bad('date_in_future');
  if (b.purchase && b.quantity <= 0) throw bad('quantity_not_positive');
  await checkProduct(c, b.product_id);
  await checkCatalog(c, b.catalog_code);
  const { rows } = await c.db.query(
    `insert into stock_items (farm_id, name, category, unit, consumption_qty, consumption_days, alert_units, lead_days, product_id, unit_kg, unit_price, catalog_code, vat_rate)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning *`,
    [fid(c), b.name, b.category, b.unit, b.consumption_qty ?? null, b.consumption_days ?? null, b.alert_units, b.lead_days, b.product_id ?? null,
      b.unit_kg ?? null, itemPrice, b.catalog_code || null, pr.rate]);
  if (b.purchase) {
    await c.db.query(`insert into stock_movements (farm_id, item_id, type, quantity, date, note, author_id, unit_price, unit_price_ht, vat_rate) values ($1,$2,'in',$3,$4,$5,$6,$7,$8,$9)`,
      [fid(c), rows[0].id, b.quantity, b.date ?? today(), b.purchase.supplier ? `Achat · ${b.purchase.supplier}` : 'Achat', c.user.id, pr.ttc, pr.ht, pr.rate]);
  } else {
    await c.db.query(`insert into stock_movements (farm_id, item_id, type, quantity, date, note, author_id) values ($1,$2,'count',$3,$4,$5,$6)`,
      [fid(c), rows[0].id, b.quantity, b.date ?? today(), 'Stock initial', c.user.id]);
  }
  await audit(c.db, { actor: c.user.id, action: 'stock.item_created', resource: 'stock_item', resourceId: rows[0].id, farmId: fid(c), ip: c.ip });
  await checkStockAlert(c.db, rows[0]);
  return withEstimate(c, (await c.db.query('select * from stock_items where id = $1', [rows[0].id])).rows[0]);
}));

stockRouter.put('/stock/:id', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const it = await getItem(c, c.req.params.id as string);
  const b = parse(zItem, c.req.body);
  await checkProduct(c, b.product_id);
  await checkCatalog(c, b.catalog_code);
  // unit_kg / unit_price / catalog_code : conservés s'ils ne sont pas envoyés
  const { rows } = await c.db.query(
    `update stock_items set name=$2, category=$3, unit=$4, consumption_qty=$5, consumption_days=$6, alert_units=$7, lead_days=$8, product_id=$9,
            unit_kg = case when $10::boolean then $11 else unit_kg end, unit_price = case when $12::boolean then $13 else unit_price end,
            catalog_code = case when $14::boolean then $15 else catalog_code end
      where id=$1 returning *`,
    [it.id, b.name, b.category, b.unit, b.consumption_qty ?? null, b.consumption_days ?? null, b.alert_units, b.lead_days, b.product_id ?? null,
      b.unit_kg !== undefined, b.unit_kg ?? null, b.unit_price !== undefined, b.unit_price ?? null, b.catalog_code !== undefined, b.catalog_code || null]);
  await checkStockAlert(c.db, rows[0]);
  return withEstimate(c, (await c.db.query('select * from stock_items where id = $1', [it.id])).rows[0]);
}));

stockRouter.delete('/stock/:id', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const it = await getItem(c, c.req.params.id as string);
  await c.db.query('update stock_items set active = false where id = $1', [it.id]);
  await audit(c.db, { actor: c.user.id, action: 'stock.item_archived', resource: 'stock_item', resourceId: it.id, farmId: fid(c), ip: c.ip });
}));
/** « Annuler » après « Je n'en utilise plus » : l'article revient dans la liste. */
stockRouter.post('/stock/:id/restore', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const id = c.req.params.id as string;
  if (!isUuid(id)) throw notFound();
  const { rowCount } = await c.db.query('update stock_items set active = true where id = $1 and farm_id = $2', [id, fid(c)]);
  if (!rowCount) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'stock.item_restored', resource: 'stock_item', resourceId: id, farmId: fid(c), ip: c.ip });
}));

/** Mouvement : inventaire (quantité comptée), entrée (achat, livraison) ou sortie (perte, don…). */
stockRouter.post('/stock/:id/movements', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const it = await getItem(c, c.req.params.id as string);
  const b = parse(z.object({ type: z.enum(['count', 'in', 'out']), quantity: z.number().min(0).max(1000000), date: zDate.optional(), note: zOptText(300),
    unit_price: z.number().min(0).max(100000).nullable().optional(), ...zVat }), c.req.body);
  const pr = b.type === 'in' ? priceTtc(b) : { ttc: null, ht: null, rate: null };
  const date = b.date ?? today();
  if (date > today()) throw bad('date_in_future');
  if (b.type !== 'count' && b.quantity <= 0) throw bad('quantity_not_positive');
  // Prix payé à l'entrée (pour « Mes comptes ») : celui saisi, sinon le prix unitaire de l'article
  const price = b.type === 'in' ? (pr.ttc ?? (it.unit_price !== null && it.unit_price !== undefined ? Number(it.unit_price) : null)) : null;
  const expected = b.type === 'count' ? (await itemEstimate(c.db, it, date)).estimated : null;
  await c.db.query(`insert into stock_movements (farm_id, item_id, type, quantity, date, note, author_id, unit_price, unit_price_ht, vat_rate, expected) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [fid(c), it.id, b.type, b.quantity, date, b.note, c.user.id, price, pr.ht, pr.rate, expected]);
  if (b.type === 'in') await c.db.query('update stock_items set ordered_on = null, ordered_until = null where id = $1', [it.id]);
  if (b.type !== 'out') await c.db.query('update stock_items set last_alert_at = null where id = $1', [it.id]); // alerte réarmée
  if (b.type === 'in' && pr.ttc !== null) // dernier prix payé (TTC) et dernier taux de TVA
    await c.db.query('update stock_items set unit_price = $2, vat_rate = $3 where id = $1', [it.id, Math.round(pr.ttc * 100) / 100, pr.rate]);
  const fresh = (await c.db.query('select * from stock_items where id = $1', [it.id])).rows[0];
  await checkStockAlert(c.db, fresh);
  return withEstimate(c, (await c.db.query('select * from stock_items where id = $1', [it.id])).rows[0]);
}));

/** « Commande passée » : le rappel se met en pause jusqu'à l'arrivée (« J'ai acheté ») ; ordered=false l'annule. */
stockRouter.post('/stock/:id/ordered', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const it = await getItem(c, c.req.params.id as string);
  const b = parse(z.object({ ordered: z.boolean(), until: zDate.nullable().optional() }), c.req.body);
  if (b.ordered && b.until && b.until < today()) throw bad('date_in_past');
  await c.db.query('update stock_items set ordered_on = $2, ordered_until = $3 where id = $1',
    [it.id, b.ordered ? today() : null, b.ordered ? b.until ?? null : null]);
  await audit(c.db, { actor: c.user.id, action: b.ordered ? 'stock.ordered' : 'stock.order_cleared', resource: 'stock_item', resourceId: it.id, farmId: fid(c), ip: c.ip });
  return withEstimate(c, (await c.db.query('select * from stock_items where id = $1', [it.id])).rows[0]);
}));

/** Inventaire : plusieurs articles comptés d'un coup ; renvoie l'écart avec l'estimation (constat). */
stockRouter.post('/stock/inventory', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(z.object({ date: zDate.optional(), counts: z.array(z.object({ id: z.string().uuid(), quantity: z.number().min(0).max(1000000) })).min(1).max(200) }), c.req.body);
  const date = b.date ?? today();
  if (date > today()) throw bad('date_in_future');
  if (new Set(b.counts.map((x) => x.id)).size !== b.counts.length) throw bad('duplicate_item');
  const out = [];
  for (const x of b.counts) {
    const it = await getItem(c, x.id);
    const expected = (await itemEstimate(c.db, it, date)).estimated;
    await c.db.query(`insert into stock_movements (farm_id, item_id, type, quantity, date, note, author_id, expected) values ($1,$2,'count',$3,$4,$5,$6,$7)`,
      [fid(c), it.id, x.quantity, date, 'Inventaire', c.user.id, expected]);
    await c.db.query('update stock_items set last_alert_at = null where id = $1', [it.id]);
    await checkStockAlert(c.db, (await c.db.query('select * from stock_items where id = $1', [it.id])).rows[0]);
    out.push({ id: it.id, name: it.name, unit: it.unit, quantity: x.quantity, expected, diff: expected === null ? null : Math.round((x.quantity - expected) * 100) / 100 });
  }
  await audit(c.db, { actor: c.user.id, action: 'stock.inventory', resource: 'stock_item', farmId: fid(c), details: { n: out.length }, ip: c.ip });
  return { date, items: out };
}));

stockRouter.get('/stock/:id/movements', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const it = await getItem(c, c.req.params.id as string);
  const { rows } = await c.db.query(
    `select m.*, u.first_name || ' ' || u.last_name as author_name from stock_movements m left join users u on u.id = m.author_id
      where m.item_id = $1 order by m.date desc, m.created_at desc limit 200`, [it.id]);
  return rows;
}));

// ---------- Commandes de l'exploitation ----------
stockRouter.get('/orders', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const { rows } = await c.db.query(
    `select o.*, p.name as product_name, p.unit, p.category, p.unit_weight_kg, p.active and s.active as product_active, s.name as supplier_name
       from orders o join products p on p.id = o.product_id
       join suppliers s on s.id = p.supplier_id where o.farm_id = $1 order by o.created_at desc limit 200`, [fid(c)]);
  return rows.map((o) => ({ ...o, requested_date: o.requested_date ? iso(o.requested_date) : null, planned_date: o.planned_date ? iso(o.planned_date) : null,
    delivery_date: o.delivery_date ? iso(o.delivery_date) : null }));
}));

stockRouter.post('/orders', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  // stock_item_id : article du stock lié (null = « c'est un autre aliment », absent = celui déjà lié au produit)
  const b = parse(z.object({ product_id: z.string().uuid(), quantity: z.number().int().min(1).max(10000), note: zOptText(500),
    stock_item_id: z.string().uuid().nullable().optional(), requested_date: zDate.nullable().optional() }), c.req.body);
  const farm = (await c.db.query('select name, territory_code from farms where id = $1', [fid(c)])).rows[0];
  // verrou sur le produit : deux commandes simultanées ne peuvent pas dépasser la réserve
  const { rows } = await c.db.query(
    `select p.*, s.name as supplier_name, s.delivery_weekdays, s.closed_dates::text[] as closed_dates, s.date_mode
       from products p join suppliers s on s.id = p.supplier_id
      where p.id = $1 and p.active and s.active for update of p`, [b.product_id]);
  const p = rows[0];
  if (!p || (p.territory_code && p.territory_code !== farm.territory_code)) throw notFound('product_not_found');
  const remaining = p.reserved_quantity - p.ordered_quantity;
  if (b.quantity > remaining) throw conflict('reserve_insufficient', { remaining });
  // date souhaitée : seulement si l'éleveur choisit, et un jour de livraison du fournisseur après son délai
  const reqDate = p.date_mode === 'farmer' ? (b.requested_date ?? null) : null;
  if (reqDate && !isAllowedDate(rulesOf(p, p.delivery_days), today(), reqDate)) throw bad('delivery_date_not_allowed');
  let itemId: string | null = null;
  if (b.stock_item_id) {
    const it = (await c.db.query('select id from stock_items where id = $1 and farm_id = $2 and active', [b.stock_item_id, fid(c)])).rows[0];
    if (!it) throw notFound('item_not_found');
    itemId = it.id;
  } else if (b.stock_item_id === undefined) {
    itemId = (await c.db.query('select id from stock_items where farm_id = $1 and product_id = $2 and active order by created_at limit 1', [fid(c), p.id])).rows[0]?.id ?? null;
  }
  const o = (await c.db.query(
    `insert into orders (farm_id, product_id, quantity, unit_price_eur, note, requested_by, requested_date, stock_item_id) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
    [fid(c), p.id, b.quantity, p.price_eur, b.note, c.user.id, reqDate, itemId])).rows[0];
  // l'article du stock passe « En commande » (rappel en pause jusqu'à la livraison) et reste lié au produit
  if (itemId) await c.db.query(
    `update stock_items set product_id = coalesce(product_id, $2), ordered_on = $3,
            ordered_until = case when $4::date is null then ordered_until else greatest(coalesce(ordered_until, $4::date), $4::date) end, last_alert_at = null where id = $1`,
    [itemId, p.id, today(), reqDate]);
  await c.db.query('update products set ordered_quantity = ordered_quantity + $2 where id = $1', [p.id, b.quantity]);
  await audit(c.db, { actor: c.user.id, action: 'shop.order_created', resource: 'order', resourceId: o.id, farmId: fid(c), details: { product: p.name, quantity: b.quantity }, ip: c.ip });
  const admins = (await c.db.query(`select id, email, lang from users where platform_role = 'admin' and status = 'active'`)).rows;
  for (const a of admins) {
    await notify(c.db, a.id, 'new_order', { farm: farm.name, product: p.name, quantity: b.quantity });
    await sendMail(c.db, a.email, a.lang, 'new_order', { farm: farm.name, product: p.name, supplier: p.supplier_name, quantity: b.quantity });
  }
  return o;
}));

stockRouter.post('/orders/:id/cancel', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!isUuid(c.req.params.id)) throw notFound();
  const { rows } = await c.db.query('select * from orders where id = $1 and farm_id = $2 for update', [c.req.params.id, fid(c)]);
  const o = rows[0];
  if (!o) throw notFound();
  if (o.status !== 'requested') throw conflict('order_not_cancellable');
  await c.db.query(`update orders set status = 'cancelled', updated_at = now() where id = $1`, [o.id]);
  await c.db.query('update products set ordered_quantity = greatest(0, ordered_quantity - $2) where id = $1', [o.product_id, o.quantity]);
  if (o.stock_item_id) await releaseOrdered(c.db, o.stock_item_id);
  await audit(c.db, { actor: c.user.id, action: 'shop.order_cancelled', resource: 'order', resourceId: o.id, farmId: fid(c), ip: c.ip });
  return { ok: true };
}));
