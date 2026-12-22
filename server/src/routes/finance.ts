import { Router } from 'express';
import { z } from 'zod';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { h, parse, farmAccess, today, zDate, zOptText, type Ctx } from '../http.js';
import { bad, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { clean, fr, wrap } from '../lib/registerPdf.js';
import { summarize, stockCategory, EXPENSE_CATS, INCOME_CATS, type Op } from '../lib/finance.js';
import { extractInvoice, completeLine, invoiceReaderAvailable, STOCK_KINDS } from '../lib/invoiceExtract.js';
import { checkStockAlert } from '../lib/stockAlerts.js';
import { createHash } from 'node:crypto';
const sha256Buf = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export const financeRouter = Router({ mergeParams: true });
const fid = (c: Ctx) => c.req.params.farmId as string;
const isUuid = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);
const iso = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/** Comptes : le responsable, et les collaborateurs s'il l'a permis. Jamais le vétérinaire, le référent ou l'administrateur. */
export async function financeAccess(c: Ctx, mode: 'read' | 'write' | 'manage' = 'read') {
  const role = await farmAccess(c, fid(c), mode === 'manage' ? 'manage' : mode === 'write' ? 'write' : 'read');
  if (role === 'owner') return role;
  if (role === 'collaborator' && mode !== 'manage') {
    const f = (await c.db.query('select finance_collaborators from farms where id = $1', [fid(c)])).rows[0];
    if (f?.finance_collaborators) return role;
  }
  throw forbidden('finance_owner_only');
}

const zPeriod = z.object({ from: zDate, to: zDate }).refine((v) => v.to >= v.from, { message: 'end_before_start', path: ['to'] })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86400000 <= 3 * 366, { message: 'period_too_long', path: ['to'] });

/** Opérations de la période : saisies + reprises automatiques (ventes, entrées de stock, achats d'animaux). */
async function loadOps(c: Ctx, from: string, to: string): Promise<{ ops: Op[]; unpriced_stock: number }> {
  const f = fid(c), en = c.user.lang === 'en';
  const ops: Op[] = [];
  const manual = await c.db.query(
    `select id, kind, category, amount, vat, date, label, party, (receipt is not null or invoice_id is not null) as has_receipt, invoice_id from finance_entries
      where farm_id = $1 and date between $2 and $3`, [f, from, to]);
  for (const r of manual.rows) ops.push({ id: r.id, source: 'manual', kind: r.kind, category: r.category, date: iso(r.date), amount: Number(r.amount),
    vat: r.vat === null ? null : Number(r.vat), label: r.label ?? '', party: r.party, has_receipt: r.has_receipt, invoice_id: r.invoice_id });

  // Ventes : prix par animal saisi à la sortie (fiche de cession), regroupées par jour, acheteur et type de vente
  const sales = await c.db.query(
    `select a.exit_date as date, a.exit_buyer as party, a.exit_kind as kind, count(*)::int as n, sum(a.exit_price) as amount,
            sum(w.kg) as kg, count(w.kg)::int as kg_n, min(a.id::text) as id,
            (select json_agg(json_build_object('animal_id', d.animal_id, 'id', d.id, 'name', d.name) order by d.created_at)
               from animal_documents d where d.farm_id = $1 and d.kind = 'invoice' and d.animal_id = any(array_agg(a.id))) as docs
       from animals a
       left join lateral (select weight_kg as kg from weighings w where w.animal_id = a.id and w.date <= a.exit_date order by w.date desc limit 1) w on true
      where a.farm_id = $1 and a.exit_kind in ('sale_breeding','sale_slaughter') and a.exit_price > 0 and a.exit_date between $2 and $3
      group by a.exit_date, a.exit_buyer, a.exit_kind`, [f, from, to]);
  for (const r of sales.rows) ops.push({ id: `sale-${r.id}`, source: 'sale', kind: 'income', category: 'sales', date: iso(r.date), amount: Number(r.amount), vat: null,
    label: en ? `Sale of ${r.n} animal(s)${r.kind === 'sale_slaughter' ? ' (slaughter)' : ''}` : `Vente de ${r.n} animal(aux)${r.kind === 'sale_slaughter' ? ' (boucherie)' : ''}`,
    party: r.party, count: r.n, kg: r.kg === null ? 0 : Number(r.kg), kg_count: r.kg_n });

  // Entrées de stock (achats, livraisons de la boutique) : quantité × prix payé (ou prix de l'article)
  const stock = await c.db.query(
    `select m.id, m.date, m.quantity, coalesce(m.unit_price, i.unit_price) as price, i.name, i.unit, i.category, (m.order_id is not null) as shop,
            m.invoice_id, inv.supplier, m.unit_price_ht, m.vat_rate
       from stock_movements m join stock_items i on i.id = m.item_id left join invoices inv on inv.id = m.invoice_id
      where m.farm_id = $1 and m.type = 'in' and m.quantity > 0 and m.date between $2 and $3`, [f, from, to]);
  let unpriced = 0;
  for (const r of stock.rows) {
    if (r.price === null) { unpriced++; continue; }
    const q = Number(r.quantity), amount = Math.round(q * Number(r.price) * 100) / 100;
    if (amount <= 0) continue;
    const vat = r.unit_price_ht !== null ? Math.round((amount - q * Number(r.unit_price_ht)) * 100) / 100 : null;
    ops.push({ id: `stock-${r.id}`, source: 'stock', kind: 'expense', category: stockCategory(r.category), date: iso(r.date), amount, vat: vat !== null && vat > 0 ? vat : null,
      label: `${r.name} · ${String(q).replace('.', en ? '.' : ',')} ${r.unit}`, party: r.supplier ?? (r.shop ? (en ? 'Shop' : 'Boutique') : null),
      invoice_id: r.invoice_id ?? undefined, has_receipt: !!r.invoice_id });
  }

  // Achats d'animaux : prix d'achat saisi à l'entrée
  const bought = await c.db.query(
    `select coalesce(a.entry_date, a.created_at::date) as date, a.entry_from as party, count(*)::int as n, sum(a.purchase_price) as amount, min(a.id::text) as id,
            (select json_agg(json_build_object('animal_id', d.animal_id, 'id', d.id, 'name', d.name) order by d.created_at)
               from animal_documents d where d.farm_id = $1 and d.kind = 'invoice' and d.animal_id = any(array_agg(a.id))) as docs
       from animals a where a.farm_id = $1 and a.origin = 'bought' and a.purchase_price > 0 and coalesce(a.entry_date, a.created_at::date) between $2 and $3
      group by 1, 2`, [f, from, to]);
  for (const r of bought.rows) ops.push({ id: `buy-${r.id}`, source: 'purchase', kind: 'expense', category: 'animals', date: iso(r.date), amount: Number(r.amount), vat: null,
    label: en ? `Purchase of ${r.n} animal(s)` : `Achat de ${r.n} animal(aux)`, party: r.party, count: r.n, docs: r.docs ?? [] });

  ops.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return { ops, unpriced_stock: unpriced };
}

/** Femelles de plus d'un an présentes en fin de période (pour « charges par brebis »). */
async function femalesAt(c: Ctx, to: string) {
  const r = await c.db.query(
    `select count(*)::int as n from animals where farm_id = $1 and sex = 'F' and coalesce(entry_date, birth_date, created_at::date) <= $2
       and (exit_date is null or exit_date > $2) and (birth_date is null or birth_date <= $2::date - 365)`, [fid(c), to]);
  return r.rows[0].n as number;
}

financeRouter.get('/finance/summary', h(async (c) => {
  const role = await financeAccess(c);
  const p = parse(zPeriod, c.req.query);
  const { ops, unpriced_stock } = await loadOps(c, p.from, p.to);
  const farm = (await c.db.query('select campaign_start_month, finance_collaborators from farms where id = $1', [fid(c)])).rows[0];
  return { ...summarize(ops, p.from, p.to, await femalesAt(c, p.to)), unpriced_stock, period: p,
    settings: { ...farm, can_manage: role === 'owner' }, recent: ops.slice(0, 8) };
}));

financeRouter.get('/finance/operations', h(async (c) => {
  await financeAccess(c);
  const p = parse(zPeriod, c.req.query);
  const q = parse(z.object({ kind: z.enum(['expense', 'income']).optional(), category: z.string().max(20).optional() }), c.req.query);
  const { ops } = await loadOps(c, p.from, p.to);
  return ops.filter((o) => (!q.kind || o.kind === q.kind) && (!q.category || o.category === q.category)).slice(0, 1000);
}));

const zReceipt = z.object({ mime: z.enum(['image/jpeg', 'image/png']), data_base64: z.string().min(10).max(4_000_000) });
const zEntry = z.object({
  kind: z.enum(['expense', 'income']),
  category: z.string().max(20),
  amount: z.number().positive().max(10_000_000),
  vat: z.number().min(0).max(10_000_000).nullable().optional(),
  date: zDate,
  label: zOptText(150),
  party: zOptText(150),
  lot_id: z.string().uuid().nullable().optional(),
  note: zOptText(1000),
  receipt: zReceipt.nullable().optional(),
}).refine((v) => (v.kind === 'expense' ? (EXPENSE_CATS as readonly string[]) : (INCOME_CATS as readonly string[])).includes(v.category), { message: 'category_invalid', path: ['category'] })
  .refine((v) => v.vat === null || v.vat === undefined || v.vat < v.amount, { message: 'vat_too_high', path: ['vat'] });

function decodeReceipt(p: z.infer<typeof zReceipt>) {
  const data = Buffer.from(p.data_base64, 'base64');
  if (data.length > 3 * 1024 * 1024) throw bad('file_too_large');
  const magic = data.subarray(0, 4).toString('hex');
  if (p.mime === 'image/png' ? magic !== '89504e47' : !magic.startsWith('ffd8ff')) throw bad('file_type_mismatch');
  return data;
}
async function checkEntry(c: Ctx, b: z.infer<typeof zEntry>) {
  if (b.date > today()) throw bad('date_in_future');
  if (b.lot_id && !(await c.db.query('select 1 from lots where id = $1 and farm_id = $2', [b.lot_id, fid(c)])).rowCount) throw bad('lot_not_found');
}

financeRouter.post('/finance/entries', h(async (c) => {
  await financeAccess(c, 'write');
  const b = parse(zEntry, c.req.body);
  await checkEntry(c, b);
  const rc = b.receipt ? decodeReceipt(b.receipt) : null;
  const r = (await c.db.query(
    `insert into finance_entries (farm_id, kind, category, amount, vat, date, label, party, lot_id, note, receipt, receipt_mime, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
    [fid(c), b.kind, b.category, b.amount, b.vat ?? null, b.date, b.label, b.party, b.lot_id ?? null, b.note, rc, rc ? b.receipt!.mime : null, c.user.id])).rows[0];
  await audit(c.db, { actor: c.user.id, action: 'finance.entry_created', resource: 'finance_entry', resourceId: r.id, farmId: fid(c), ip: c.ip });
  return r;
}));

financeRouter.get('/finance/entries/:id', h(async (c) => {
  await financeAccess(c);
  if (!isUuid(c.req.params.id)) throw notFound();
  const r = (await c.db.query(`select id, kind, category, amount, vat, date, label, party, lot_id, note, (receipt is not null) as has_receipt
    from finance_entries where id = $1 and farm_id = $2`, [c.req.params.id, fid(c)])).rows[0];
  if (!r) throw notFound();
  return { ...r, amount: Number(r.amount), vat: r.vat === null ? null : Number(r.vat), date: iso(r.date) };
}));

// receipt absent : inchangé ; receipt null : retiré
financeRouter.put('/finance/entries/:id', h(async (c) => {
  await financeAccess(c, 'write');
  if (!isUuid(c.req.params.id)) throw notFound();
  const b = parse(zEntry, c.req.body);
  await checkEntry(c, b);
  const r = await c.db.query(
    `update finance_entries set kind = $3, category = $4, amount = $5, vat = $6, date = $7, label = $8, party = $9, lot_id = $10, note = $11, updated_at = now()
      where id = $1 and farm_id = $2`,
    [c.req.params.id, fid(c), b.kind, b.category, b.amount, b.vat ?? null, b.date, b.label, b.party, b.lot_id ?? null, b.note]);
  if (!r.rowCount) throw notFound();
  if (b.receipt !== undefined) {
    const rc = b.receipt ? decodeReceipt(b.receipt) : null;
    await c.db.query('update finance_entries set receipt = $2, receipt_mime = $3 where id = $1', [c.req.params.id, rc, rc ? b.receipt!.mime : null]);
  }
  await audit(c.db, { actor: c.user.id, action: 'finance.entry_updated', resource: 'finance_entry', resourceId: c.req.params.id, farmId: fid(c), ip: c.ip });
  return { ok: true };
}));

financeRouter.delete('/finance/entries/:id', h(async (c) => {
  await financeAccess(c, 'write');
  if (!isUuid(c.req.params.id)) throw notFound();
  const r = await c.db.query('delete from finance_entries where id = $1 and farm_id = $2', [c.req.params.id, fid(c)]);
  if (!r.rowCount) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'finance.entry_deleted', resource: 'finance_entry', resourceId: c.req.params.id, farmId: fid(c), ip: c.ip });
}));

financeRouter.get('/finance/entries/:id/receipt', h(async (c) => {
  await financeAccess(c);
  if (!isUuid(c.req.params.id)) throw notFound();
  const r = (await c.db.query(
    `select coalesce(e.receipt, i.file) as receipt, coalesce(e.receipt_mime, i.mime) as receipt_mime from finance_entries e left join invoices i on i.id = e.invoice_id
      where e.id = $1 and e.farm_id = $2`, [c.req.params.id, fid(c)])).rows[0];
  if (!r?.receipt) throw notFound();
  c.res.setHeader('Content-Type', r.receipt_mime);
  c.res.setHeader('Cache-Control', 'private, max-age=3600');
  c.res.setHeader('X-Content-Type-Options', 'nosniff');
  c.res.end(r.receipt);
}));

financeRouter.put('/finance/settings', h(async (c) => {
  await financeAccess(c, 'manage');
  const b = parse(z.object({ campaign_start_month: z.number().int().min(1).max(12).optional(), finance_collaborators: z.boolean().optional() }), c.req.body);
  if (b.campaign_start_month !== undefined) await c.db.query('update farms set campaign_start_month = $2 where id = $1', [fid(c), b.campaign_start_month]);
  if (b.finance_collaborators !== undefined) await c.db.query('update farms set finance_collaborators = $2 where id = $1', [fid(c), b.finance_collaborators]);
  await audit(c.db, { actor: c.user.id, action: 'finance.settings_changed', resource: 'farm', resourceId: fid(c), farmId: fid(c), details: b, ip: c.ip });
  return { ok: true };
}));

// ---------- Lecture des factures ----------
const zFile = z.object({ mime: z.enum(['image/jpeg', 'image/png', 'application/pdf']), data_base64: z.string().min(10).max(14_000_000) });
function decodeInvoiceFile(p: z.infer<typeof zFile>) {
  const data = Buffer.from(p.data_base64, 'base64');
  if (data.length > 10 * 1024 * 1024) throw bad('file_too_large');
  const magic = data.subarray(0, 4);
  const ok = p.mime === 'application/pdf' ? magic.toString() === '%PDF' : p.mime === 'image/png' ? magic.toString('hex') === '89504e47' : magic.toString('hex').startsWith('ffd8ff');
  if (!ok) throw bad('file_type_mismatch');
  return data;
}
const isoOrNull = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
const norm = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

/** Doublons possibles : même n° de facture déjà enregistré, ou opération saisie le même jour pour le même montant. */
async function invoiceDuplicates(c: Ctx, inv: { id: string; supplier: string | null; number: string | null; date: string | null; total_ttc: number | null; source_entry_id: string | null }) {
  const out: any[] = [];
  if (inv.number) {
    const r = await c.db.query(`select id, date, supplier, number, total_ttc from invoices where farm_id = $1 and status = 'saved' and id <> $2`, [fid(c), inv.id]);
    for (const x of r.rows) if (norm(x.number) === norm(inv.number) && (!inv.supplier || !x.supplier || norm(x.supplier).slice(0, 6) === norm(inv.supplier).slice(0, 6)))
      out.push({ type: 'invoice', id: x.id, date: iso(x.date), amount: x.total_ttc === null ? null : Number(x.total_ttc), label: x.number, party: x.supplier });
  }
  if (inv.date && inv.total_ttc) {
    const r = await c.db.query(
      `select id, date, amount, label, party from finance_entries where farm_id = $1 and kind = 'expense' and invoice_id is null and date = $2 and abs(amount - $3) < 0.01 and id is distinct from $4`,
      [fid(c), inv.date, inv.total_ttc, inv.source_entry_id]);
    for (const x of r.rows) out.push({ type: 'entry', id: x.id, date: iso(x.date), amount: Number(x.amount), label: x.label, party: x.party });
  }
  return out;
}

financeRouter.get('/finance/invoices/status', h(async (c) => {
  await financeAccess(c);
  const n = (await c.db.query(`select count(*)::int n from finance_entries where farm_id = $1 and receipt is not null and invoice_id is null and date >= current_date - 730`, [fid(c)])).rows[0].n;
  return { available: invoiceReaderAvailable(), receipts_to_read: n };
}));

financeRouter.get('/finance/invoices/receipts', h(async (c) => {
  await financeAccess(c);
  const { rows } = await c.db.query(
    `select id, date, amount, label, party, category from finance_entries where farm_id = $1 and receipt is not null and invoice_id is null and date >= current_date - 730 order by date desc limit 50`, [fid(c)]);
  return rows.map((r) => ({ ...r, date: iso(r.date), amount: Number(r.amount) }));
}));

/** Lit une facture (photo, PDF, ou justificatif déjà joint à une opération) : rien n'est compté avant l'enregistrement. */
financeRouter.post('/finance/invoices/read', h(async (c) => {
  await financeAccess(c, 'write');
  const b = parse(z.object({ file: zFile.optional(), entry_id: z.string().uuid().optional() }).refine((v) => !!v.file !== !!v.entry_id, { message: 'file_or_entry' }), c.req.body);
  await c.db.query(`delete from invoices where farm_id = $1 and status = 'draft' and created_at < now() - interval '2 days'`, [fid(c)]);
  let data: Buffer, mime: string, source: string | null = null;
  if (b.file) { data = decodeInvoiceFile(b.file); mime = b.file.mime; } else {
    const e = (await c.db.query('select id, receipt, receipt_mime from finance_entries where id = $1 and farm_id = $2 and receipt is not null and invoice_id is null', [b.entry_id, fid(c)])).rows[0];
    if (!e) throw notFound();
    data = e.receipt; mime = e.receipt_mime; source = e.id;
  }
  const stock = (await c.db.query(`select id, name, unit, category from stock_items where farm_id = $1 and active order by name`, [fid(c)])).rows;
  const ex = await extractInvoice({ data, mime, stock });
  const ids = new Set(stock.map((s) => s.id));
  const lines = ex.lines.map((l) => completeLine({ ...l, matched_stock_item_id: l.matched_stock_item_id && ids.has(l.matched_stock_item_id) ? l.matched_stock_item_id : null }));
  const date = isoOrNull(ex.date);
  const sum = (k: 'amount_ttc' | 'vat' | 'amount_ht') => lines.every((l) => l[k] !== null) ? Math.round(lines.reduce((a, l) => a + (l[k] as number), 0) * 100) / 100 : null;
  const total_ttc = ex.total_ttc ?? sum('amount_ttc');
  const extraction = { ...ex, date, lines };
  const inv = (await c.db.query(
    `insert into invoices (farm_id, supplier, number, date, total_ttc, total_vat, file, mime, sha256, extraction, source_entry_id, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [fid(c), ex.supplier, ex.invoice_number, date, total_ttc, ex.total_vat ?? sum('vat'), data, mime, sha256Buf(data), extraction, source, c.user.id])).rows[0];
  await audit(c.db, { actor: c.user.id, action: 'finance.invoice_read', resource: 'invoice', resourceId: inv.id, farmId: fid(c), ip: c.ip, details: { lines: lines.length, from_entry: !!source } });
  return { id: inv.id, extraction, lines_sum: { ht: sum('amount_ht'), vat: sum('vat'), ttc: sum('amount_ttc') }, stock, source_entry_id: source,
    duplicates: await invoiceDuplicates(c, { id: inv.id, supplier: ex.supplier, number: ex.invoice_number, date, total_ttc, source_entry_id: source }) };
}));

financeRouter.get('/finance/invoices/:id/file', h(async (c) => {
  await financeAccess(c);
  if (!isUuid(c.req.params.id)) throw notFound();
  const r = (await c.db.query('select file, mime from invoices where id = $1 and farm_id = $2', [c.req.params.id, fid(c)])).rows[0];
  if (!r) throw notFound();
  c.res.setHeader('Content-Type', r.mime);
  c.res.setHeader('Cache-Control', 'private, max-age=3600');
  c.res.setHeader('X-Content-Type-Options', 'nosniff');
  c.res.setHeader('Content-Disposition', 'inline');
  c.res.end(r.file);
}));

const zInvLine = z.object({
  label: z.string().trim().min(1).max(150),
  category: z.enum(EXPENSE_CATS),
  amount_ttc: z.number().positive().max(10_000_000),
  vat: z.number().min(0).max(10_000_000).nullable(),
  vat_rate: z.number().min(0).max(30).nullable(),
  to_stock: z.object({
    item_id: z.string().uuid().nullable(),
    new_item: z.object({ name: z.string().trim().min(1).max(120), unit: z.string().trim().min(1).max(30), category: z.enum(STOCK_KINDS) }).nullable(),
    quantity: z.number().positive().max(1_000_000),
  }).nullable(),
}).refine((l) => l.vat === null || l.vat < l.amount_ttc, { message: 'vat_too_high', path: ['vat'] })
  .refine((l) => !l.to_stock || !!l.to_stock.item_id !== !!l.to_stock.new_item, { message: 'stock_item_required', path: ['to_stock'] });

/** Enregistre la facture vérifiée : lignes de comptes, entrées de stock (comptées une seule fois), justificatif joint. */
financeRouter.post('/finance/invoices/:id/save', h(async (c) => {
  await financeAccess(c, 'write');
  if (!isUuid(c.req.params.id)) throw notFound();
  const b = parse(z.object({
    supplier: zOptText(150), number: zOptText(60), date: zDate,
    lines: z.array(zInvLine).min(1).max(60),
    replace_entry_id: z.string().uuid().nullable().optional(),
  }), c.req.body);
  const inv = (await c.db.query(`select * from invoices where id = $1 and farm_id = $2 for update`, [c.req.params.id, fid(c)])).rows[0];
  if (!inv) throw notFound();
  if (inv.status !== 'draft') throw bad('invoice_already_saved');
  if (b.date > today()) throw bad('date_in_future');
  const replace = b.replace_entry_id ?? inv.source_entry_id ?? null;
  if (replace) {
    const r = await c.db.query('delete from finance_entries where id = $1 and farm_id = $2 and invoice_id is null', [replace, fid(c)]);
    if (!r.rowCount) throw notFound('entry_not_found');
    await audit(c.db, { actor: c.user.id, action: 'finance.entry_replaced_by_invoice', resource: 'finance_entry', resourceId: replace, farmId: fid(c), ip: c.ip, details: { invoice: inv.id } });
  }
  const note = [b.supplier, b.number ? `n° ${b.number}` : null].filter(Boolean).join(' · ') || null;
  const stockOut: { name: string; quantity: number; unit: string }[] = [];
  let entries = 0;
  for (const l of b.lines) {
    const vat = l.vat ?? null;
    if (l.to_stock) {
      let item: any;
      if (l.to_stock.item_id) {
        item = (await c.db.query('select * from stock_items where id = $1 and farm_id = $2', [l.to_stock.item_id, fid(c)])).rows[0];
        if (!item) throw notFound('stock_item_not_found');
      } else {
        const n = l.to_stock.new_item!;
        item = (await c.db.query(`insert into stock_items (farm_id, name, category, unit) values ($1,$2,$3,$4) returning *`, [fid(c), n.name, n.category, n.unit])).rows[0];
      }
      const q = l.to_stock.quantity;
      const ttcU = Math.round((l.amount_ttc / q) * 10000) / 10000;
      const htU = vat !== null ? Math.round(((l.amount_ttc - vat) / q) * 10000) / 10000 : null;
      await c.db.query(
        `insert into stock_movements (farm_id, item_id, type, quantity, date, note, author_id, unit_price, unit_price_ht, vat_rate, invoice_id) values ($1,$2,'in',$3,$4,$5,$6,$7,$8,$9,$10)`,
        [fid(c), item.id, q, b.date, note, c.user.id, ttcU, htU, l.vat_rate, inv.id]);
      await c.db.query('update stock_items set last_alert_at = null, active = true, unit_price = $2, vat_rate = coalesce($3, vat_rate) where id = $1', [item.id, Math.round(ttcU * 100) / 100, l.vat_rate]);
      await checkStockAlert(c.db, (await c.db.query('select * from stock_items where id = $1', [item.id])).rows[0]);
      stockOut.push({ name: item.name, quantity: q, unit: item.unit });
    } else {
      await c.db.query(
        `insert into finance_entries (farm_id, kind, category, amount, vat, date, label, party, invoice_id, created_by) values ($1,'expense',$2,$3,$4,$5,$6,$7,$8,$9)`,
        [fid(c), l.category, l.amount_ttc, vat, b.date, l.label, b.supplier, inv.id, c.user.id]);
      entries++;
    }
  }
  const ttc = Math.round(b.lines.reduce((a, l) => a + l.amount_ttc, 0) * 100) / 100;
  const vatSum = b.lines.every((l) => l.vat !== null) ? Math.round(b.lines.reduce((a, l) => a + (l.vat ?? 0), 0) * 100) / 100 : null;
  await c.db.query(`update invoices set status = 'saved', saved_at = now(), supplier = $2, number = $3, date = $4, total_ttc = $5, total_vat = $6 where id = $1`,
    [inv.id, b.supplier, b.number, b.date, ttc, vatSum]);
  await audit(c.db, { actor: c.user.id, action: 'finance.invoice_saved', resource: 'invoice', resourceId: inv.id, farmId: fid(c), ip: c.ip, details: { lines: b.lines.length, stock: stockOut.length, total_ttc: ttc } });
  const byCat: Record<string, number> = {};
  for (const l of b.lines) byCat[l.category] = Math.round(((byCat[l.category] ?? 0) + l.amount_ttc) * 100) / 100;
  return { id: inv.id, total_ttc: ttc, total_vat: vatSum, entries, stock: stockOut, by_category: byCat };
}));

// ---------- Exports pour le comptable ----------
const CAT_FR: Record<string, string> = {
  'expense.feed': 'Alimentation', 'expense.health': 'Santé et vétérinaire', 'expense.animals': 'Achat d’animaux', 'expense.equipment': 'Matériel et clôtures',
  'expense.fuel': 'Carburant et transport', 'expense.utilities': 'Eau et électricité', 'expense.labour': 'Main-d’œuvre', 'expense.insurance': 'Assurance', 'expense.other': 'Autres charges',
  'income.sales': 'Ventes d’animaux', 'income.aid': 'Aides et subventions', 'income.products': 'Viande, lait, laine', 'income.other': 'Autres recettes',
};
const CAT_EN: Record<string, string> = {
  'expense.feed': 'Feed', 'expense.health': 'Health and vet', 'expense.animals': 'Animal purchases', 'expense.equipment': 'Equipment and fencing',
  'expense.fuel': 'Fuel and transport', 'expense.utilities': 'Water and power', 'expense.labour': 'Labour', 'expense.insurance': 'Insurance', 'expense.other': 'Other expenses',
  'income.sales': 'Animal sales', 'income.aid': 'Grants and subsidies', 'income.products': 'Meat, milk, wool', 'income.other': 'Other income',
};
const SRC_FR: Record<string, string> = { manual: 'Saisie', sale: 'Fiche de sortie', stock: 'Entrée de stock', purchase: 'Entrée d’animal' };
const SRC_EN: Record<string, string> = { manual: 'Entry', sale: 'Exit record', stock: 'Stock entry', purchase: 'Animal entry' };
const money = (v: number, en: boolean) => (en ? v.toFixed(2) : v.toFixed(2).replace('.', ','));

financeRouter.get('/finance/export.csv', h(async (c) => {
  await financeAccess(c);
  const p = parse(zPeriod, c.req.query);
  const en = c.user.lang === 'en', CAT = en ? CAT_EN : CAT_FR, SRC = en ? SRC_EN : SRC_FR, sep = en ? ',' : ';';
  const { ops } = await loadOps(c, p.from, p.to);
  const esc = (s: unknown) => { const v = String(s ?? ''); return /[";,\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const head = en ? ['Date', 'Type', 'Category', 'Label', 'Party', 'Amount incl. VAT', 'VAT', 'Source', 'Receipt'] : ['Date', 'Type', 'Poste', 'Libellé', 'Tiers', 'Montant TTC', 'TVA', 'Origine', 'Facture'];
  const lines = [...ops].reverse().map((o) => [o.date, o.kind === 'income' ? (en ? 'Income' : 'Recette') : (en ? 'Expense' : 'Dépense'), CAT[`${o.kind}.${o.category}`] ?? o.category,
    o.label, o.party ?? '', money(o.kind === 'income' ? o.amount : -o.amount, en), o.vat === null ? '' : money(o.vat, en), SRC[o.source], o.has_receipt ? (en ? 'yes' : 'oui') : ''].map(esc).join(sep));
  await audit(c.db, { actor: c.user.id, action: 'finance.exported', resource: 'farm', farmId: fid(c), details: { kind: 'csv', ...p }, ip: c.ip });
  c.res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  c.res.setHeader('Content-Disposition', `attachment; filename="comptes-${p.from}-${p.to}.csv"`);
  c.res.end('﻿' + [head.join(sep), ...lines].join('\r\n'));
}));

financeRouter.get('/finance/export.pdf', h(async (c) => {
  await financeAccess(c);
  const p = parse(zPeriod, c.req.query);
  const { ops } = await loadOps(c, p.from, p.to);
  const s = summarize(ops, p.from, p.to, await femalesAt(c, p.to));
  const farm = (await c.db.query('select name from farms where id = $1', [fid(c)])).rows[0];
  const receipts = (await c.db.query(
    `select id, date, label, party, amount, receipt, receipt_mime from finance_entries where farm_id = $1 and date between $2 and $3 and receipt is not null order by date`,
    [fid(c), p.from, p.to])).rows;
  const invoices = (await c.db.query(
    `select id, date, number as label, supplier as party, total_ttc as amount, file as receipt, mime as receipt_mime from invoices where farm_id = $1 and status = 'saved' and date between $2 and $3 order by date`,
    [fid(c), p.from, p.to])).rows;
  const pdf = await buildFinancePdf(farm.name, p, s, ops, [...receipts, ...invoices].sort((a, b) => (iso(a.date) < iso(b.date) ? -1 : 1)));
  await audit(c.db, { actor: c.user.id, action: 'finance.exported', resource: 'farm', farmId: fid(c), details: { kind: 'pdf', ...p }, ip: c.ip });
  c.res.setHeader('Content-Type', 'application/pdf');
  c.res.setHeader('Content-Disposition', `attachment; filename="comptes-${p.from}-${p.to}.pdf"`);
  c.res.end(Buffer.from(pdf));
}));

const W = 595.28, H = 841.89, M = 40, violet = rgb(0.23, 0.04, 0.21), grey = rgb(0.42, 0.4, 0.42), line = rgb(0.88, 0.84, 0.87),
  green = rgb(0.08, 0.45, 0.28), red = rgb(0.79, 0.27, 0.23);
const eur = (v: number | null) => (v === null ? '-' : `${v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ | /g, ' ')} €`);

async function buildFinancePdf(farmName: string, p: { from: string; to: string }, s: ReturnType<typeof summarize>, ops: Op[], receipts: any[]) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([W, H]); let y = H - M;
  const text = (t: string, x: number, size = 10, f: PDFFont = font, color = rgb(0.14, 0.08, 0.13)) => page.drawText(clean(t), { x, y, size, font: f, color });
  const right = (t: string, xr: number, size = 10, f: PDFFont = font, color = rgb(0.14, 0.08, 0.13)) => page.drawText(clean(t), { x: xr - f.widthOfTextAtSize(clean(t), size), y, size, font: f, color });
  const need = (h: number) => { if (y - h < M) { page = doc.addPage([W, H]); y = H - M; } };

  text('Mes comptes', M, 20, bold, violet); y -= 20;
  text(`${farmName} · du ${fr(p.from)} au ${fr(p.to)}`, M, 11, font, grey); y -= 14;
  text(`Édité le ${fr(new Date().toISOString())} · montants TTC · chiffres descriptifs tirés du carnet`, M, 8.5, font, grey); y -= 26;

  const box = (label: string, v: string, x: number, color = violet) => {
    page.drawRectangle({ x, y: y - 34, width: 162, height: 46, color: rgb(0.98, 0.95, 0.97), borderColor: line, borderWidth: 1 });
    page.drawText(clean(label), { x: x + 10, y: y - 2, size: 8.5, font, color: grey });
    page.drawText(clean(v), { x: x + 10, y: y - 24, size: 15, font: bold, color });
  };
  box('Recettes', eur(s.totals.income), M, green); box('Charges', eur(s.totals.expense), M + 172, red);
  box('Résultat', `${s.totals.result >= 0 ? '+' : ''}${eur(s.totals.result)}`, M + 344, s.totals.result >= 0 ? green : red);
  y -= 60;
  const ind: [string, string][] = [
    ['Coût de revient (charges ÷ kg vifs vendus)', s.indicators.cost_per_kg === null ? '-' : `${eur(s.indicators.cost_per_kg)} / kg`],
    ['Prix de vente moyen', s.indicators.price_per_kg === null ? '-' : `${eur(s.indicators.price_per_kg)} / kg`],
    ['Animaux vendus · kg vifs (poids connu)', `${s.sales.animals} · ${String(s.sales.kg).replace('.', ',')} kg (${s.sales.kg_known} animaux pesés)`],
    ['Charges par femelle de plus d’un an', s.indicators.cost_per_female === null ? '-' : `${eur(s.indicators.cost_per_female)} (${s.indicators.females} femelles)`],
    ['Résultat par animal vendu', s.indicators.margin_per_sold === null ? '-' : eur(s.indicators.margin_per_sold)],
  ];
  if (s.totals.vat_recoverable > 0) ind.push(['TVA sur les charges (saisie)', eur(s.totals.vat_recoverable)]);
  for (const [k, v] of ind) { text(k, M, 10); right(v, W - M, 10, bold); y -= 16; }
  y -= 10;
  for (const [title, cats, kind] of [['Charges par poste', s.expense_categories, 'expense'], ['Recettes par poste', s.income_categories, 'income']] as const) {
    need(40); text(title, M, 12, bold, violet); y -= 16;
    if (!cats.length) { text('Aucune', M, 10, font, grey); y -= 14; }
    for (const ct of cats) { need(16); text(CAT_FR[`${kind}.${ct.category}`] ?? ct.category, M + 6, 10); right(eur(ct.amount), W - M, 10); y -= 15; }
    y -= 8;
  }
  need(50); text('Opérations', M, 12, bold, violet); y -= 16;
  const cols = [M, M + 62, M + 180, M + 400];
  text('Date', cols[0], 8.5, bold, grey); text('Poste', cols[1], 8.5, bold, grey); text('Libellé · tiers', cols[2], 8.5, bold, grey); right('Montant', W - M, 8.5, bold, grey); y -= 4;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: line }); y -= 12;
  for (const o of [...ops].reverse()) {
    const lab = wrap(`${o.label}${o.party ? ` · ${o.party}` : ''}${o.has_receipt ? ' · facture jointe' : ''}`, font, 8.5, cols[3] - cols[2] - 6);
    need(12 * lab.length + 4);
    text(fr(o.date), cols[0], 8.5); text(CAT_FR[`${o.kind}.${o.category}`] ?? o.category, cols[1], 8.5);
    lab.forEach((l, i) => page.drawText(l, { x: cols[2], y: y - i * 11, size: 8.5, font, color: rgb(0.14, 0.08, 0.13) }));
    right(`${o.kind === 'income' ? '+' : '-'} ${eur(o.amount)}`, W - M, 8.5, bold, o.kind === 'income' ? green : red);
    y -= 11 * lab.length + 3;
  }
  // Factures en photo, une par page
  for (const r of receipts) {
    page = doc.addPage([W, H]); y = H - M;
    text(`Facture · ${fr(r.date)} · ${r.label ?? ''}${r.party ? ` · ${r.party}` : ''} · ${eur(Number(r.amount))}`, M, 10, bold, violet);
    if (r.receipt_mime === 'application/pdf') {
      try {
        const src = await PDFDocument.load(r.receipt, { ignoreEncryption: true });
        const pages = await doc.copyPages(src, src.getPageIndices().slice(0, 20));
        for (const pg of pages) doc.addPage(pg);
      } catch { y -= 20; text('PDF illisible', M, 10, font, grey); }
      continue;
    }
    try {
      const img = r.receipt_mime === 'image/png' ? await doc.embedPng(r.receipt) : await doc.embedJpg(r.receipt);
      const k = Math.min((W - 2 * M) / img.width, (H - 2 * M - 30) / img.height, 1.5);
      page.drawImage(img, { x: M, y: H - M - 24 - img.height * k, width: img.width * k, height: img.height * k });
    } catch { y -= 20; text('Image illisible', M, 10, font, grey); }
  }
  return doc.save();
}
