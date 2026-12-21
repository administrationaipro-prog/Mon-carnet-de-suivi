import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, registerVerified, post, put, del } from './helpers.js';
import { summarize, campaignOf, monthsOf, type Op } from '../src/lib/finance.js';
import { setInvoiceExtractor, completeLine } from '../src/lib/invoiceExtract.js';

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const JPG = { mime: 'image/jpeg', data_base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]).toString('base64') };

describe('Mes comptes : calculs', () => {
  it('campagne et mois de la période', () => {
    expect(campaignOf('2027-03-15', 1)).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    expect(campaignOf('2027-03-15', 9)).toEqual({ from: '2026-09-01', to: '2027-08-31' });
    expect(campaignOf('2027-10-02', 9)).toEqual({ from: '2027-09-01', to: '2028-08-31' });
    expect(campaignOf('2028-02-10', 3)).toEqual({ from: '2027-03-01', to: '2028-02-29' });
    expect(monthsOf('2026-11-15', '2027-02-01')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });
  it('résultat, coût de revient au kilo, charges par femelle, résultat par animal vendu', () => {
    const ops: Op[] = [
      { id: '1', source: 'sale', kind: 'income', category: 'sales', date: '2027-03-02', amount: 600, vat: null, label: '', party: null, count: 4, kg: 120, kg_count: 4 },
      { id: '2', source: 'sale', kind: 'income', category: 'sales', date: '2027-03-20', amount: 300, vat: null, label: '', party: null, count: 2, kg: 30, kg_count: 1 },
      { id: '3', source: 'manual', kind: 'income', category: 'aid', date: '2027-02-10', amount: 500, vat: null, label: '', party: null },
      { id: '4', source: 'stock', kind: 'expense', category: 'feed', date: '2027-01-05', amount: 450, vat: null, label: '', party: null },
      { id: '5', source: 'manual', kind: 'expense', category: 'health', date: '2027-03-01', amount: 120, vat: 20, label: '', party: null },
    ];
    const s = summarize(ops, '2027-01-01', '2027-03-31', 10);
    expect(s.totals).toEqual({ income: 1400, expense: 570, result: 830, vat_recoverable: 20 });
    expect(s.sales).toEqual({ animals: 6, kg: 150, kg_known: 5 });
    expect(s.indicators).toEqual({ cost_per_kg: 3.8, price_per_kg: 5, females: 10, cost_per_female: 57, margin_per_sold: 138.33 });
    expect(s.expense_categories.map((x) => [x.category, x.auto])).toEqual([['feed', true], ['health', false]]);
    expect(s.months).toEqual([{ month: '2027-01', income: 0, expense: 450 }, { month: '2027-02', income: 500, expense: 0 }, { month: '2027-03', income: 900, expense: 120 }]);
    expect(summarize([], '2027-01-01', '2027-01-31', 0).indicators).toEqual({ cost_per_kg: null, price_per_kg: null, females: 0, cost_per_female: null, margin_per_sold: null });
  });
});

let app: any, admin: any, F: any, other: any, col: any, ref: any;
const P = () => `from=${day(-60)}&to=${day(0)}`;
beforeAll(async () => {
  app = await setup(); admin = await makeAdmin(app);
  F = await approvedFarmer(app, admin, 'comptes@farm.org', 'Habitation des comptes');
  other = await approvedFarmer(app, admin, 'voisin@farm.org', 'Ferme voisine');
  col = await registerVerified(app, 'collab-comptes@farm.org');
  ref = await registerVerified(app, 'ref-comptes@farm.org');
  for (const [u, role] of [[col, 'collaborator'], [ref, 'referent']] as const) {
    await post(F, `/api/farms/${F.farmId}/invitations`, { email: u.email, role });
    const me = await u.get('/api/auth/me');
    await post(u, `/api/invitations/${me.body.invitations[0].id}/accept`);
  }
});
afterAll(async () => { await pool.end(); });

describe('Mes comptes : parcours', () => {
  let entryId: string;
  it('reprend ventes, entrées de stock et achats d’animaux ; saisies avec facture', async () => {
    const A = F.farmId;
    // Achat de 2 brebis à 150 € pièce
    const b = await post(F, `/api/farms/${A}/animals/batch`, { sex: 'F', birth_date: day(-800), origin: 'bought', entry_date: day(-50), entry_from: 'GAEC du Morne', purchase_price: 150,
      items: [{ internal_id: 'CPT-1' }, { internal_id: 'CPT-2' }] });
    expect(b.status).toBe(200);
    // Vente de 2 agneaux pesés, 180 € pièce
    const lambs: string[] = [];
    for (const id of ['CPT-L1', 'CPT-L2']) {
      const r = await post(F, `/api/farms/${A}/animals`, { internal_id: id, sex: 'M', birth_date: day(-150), species: 'ovine' });
      lambs.push(r.body.id);
      expect((await post(F, `/api/farms/${A}/animals/${r.body.id}/weighings`, { date: day(-12), weight_kg: 36, confirm: true })).status).toBe(200);
    }
    expect((await post(F, `/api/farms/${A}/animals/exit`, { ids: lambs, kind: 'sale_breeding', date: day(-10), buyer: 'Boucherie Rosette', price: 180 })).status).toBe(200);
    // Achat de foin : 20 bottes à 9,50 €
    const item = (await post(F, `/api/farms/${A}/stock`, { name: 'Foin pangola', category: 'hay', unit: 'botte', quantity: 0 })).body;
    expect((await post(F, `/api/farms/${A}/stock/${item.id}/movements`, { type: 'in', quantity: 20, unit_price: 9.5, date: day(-20) })).status).toBe(200);
    // Entrée sans prix saisi : reprend le dernier prix payé
    await post(F, `/api/farms/${A}/stock/${item.id}/movements`, { type: 'in', quantity: 2, date: day(-5) });
    // Saisies
    expect((await post(F, `/api/farms/${A}/finance/entries`, { kind: 'expense', category: 'sales', amount: 10, date: day(-1) })).status).toBe(400);
    expect((await post(F, `/api/farms/${A}/finance/entries`, { kind: 'expense', category: 'health', amount: 10, date: day(3) })).status).toBe(400);
    expect((await post(F, `/api/farms/${A}/finance/entries`, { kind: 'expense', category: 'health', amount: 10, vat: 12, date: day(-1) })).status).toBe(400);
    const e = await post(F, `/api/farms/${A}/finance/entries`, { kind: 'expense', category: 'health', amount: 85, vat: 6.68, date: day(-7), label: 'Visite vétérinaire', party: 'Clinique du Lamentin', receipt: JPG });
    expect(e.status).toBe(200);
    entryId = e.body.id;
    await post(F, `/api/farms/${A}/finance/entries`, { kind: 'income', category: 'aid', amount: 400, date: day(-30), label: 'Aide ovine' });

    const s = await F.get(`/api/farms/${A}/finance/summary?${P()}`);
    expect(s.status).toBe(200);
    // Charges : 300 (brebis) + 190 + 19 (foin) + 85 = 594 ; recettes : 360 + 400 = 760
    expect(s.body.totals).toEqual({ income: 760, expense: 594, result: 166, vat_recoverable: 6.68 });
    expect(s.body.sales).toEqual({ animals: 2, kg: 72, kg_known: 2 });
    expect(s.body.indicators.cost_per_kg).toBe(8.25);
    expect(s.body.indicators.price_per_kg).toBe(5);
    expect(s.body.indicators.margin_per_sold).toBe(83);
    expect(s.body.expense_categories.map((x: any) => [x.category, x.amount])).toEqual([['animals', 300], ['feed', 209], ['health', 85]]);
    expect(s.body.settings).toMatchObject({ campaign_start_month: 1, finance_collaborators: false, can_manage: true });
    const ops = (await F.get(`/api/farms/${A}/finance/operations?${P()}&kind=income`)).body;
    expect(ops.map((o: any) => o.label)).toEqual(['Vente de 2 animal(aux)', 'Aide ovine']);
    expect(ops[0]).toMatchObject({ source: 'sale', party: 'Boucherie Rosette', amount: 360 });
    expect((await F.get(`/api/farms/${A}/finance/entries/${entryId}/receipt`)).headers['content-type']).toBe('image/jpeg');
  });

  it('confidentialité : responsable seul, collaborateurs s’il l’autorise, jamais le référent ni une autre ferme', async () => {
    const A = F.farmId;
    expect((await col.get(`/api/farms/${A}/finance/summary?${P()}`)).body.error).toBe('finance_owner_only');
    expect((await ref.get(`/api/farms/${A}/finance/summary?${P()}`)).status).toBe(403);
    expect((await other.get(`/api/farms/${A}/finance/summary?${P()}`)).status).toBe(404);
    expect((await put(col, `/api/farms/${A}/finance/settings`, { finance_collaborators: true })).status).toBe(403);
    expect((await put(F, `/api/farms/${A}/finance/settings`, { finance_collaborators: true, campaign_start_month: 9 })).status).toBe(200);
    const s = await col.get(`/api/farms/${A}/finance/summary?${P()}`);
    expect(s.status).toBe(200);
    expect(s.body.settings).toMatchObject({ campaign_start_month: 9, can_manage: false });
    expect((await post(col, `/api/farms/${A}/finance/entries`, { kind: 'expense', category: 'fuel', amount: 40, date: day(-2) })).status).toBe(200);
    expect((await ref.get(`/api/farms/${A}/finance/summary?${P()}`)).status).toBe(403);
    // Les saisies d'une ferme ne se voient pas depuis une autre
    expect((await other.get(`/api/farms/${other.farmId}/finance/operations?${P()}`)).body).toEqual([]);
    await put(F, `/api/farms/${A}/finance/settings`, { finance_collaborators: false });
    expect((await col.get(`/api/farms/${A}/finance/operations?${P()}`)).status).toBe(403);
  });

  it('modification, suppression, exports tableur et PDF', async () => {
    const A = F.farmId;
    expect((await put(F, `/api/farms/${A}/finance/entries/${entryId}`, { kind: 'expense', category: 'health', amount: 95, date: day(-7), label: 'Visite vétérinaire', receipt: null })).status).toBe(200);
    expect((await F.get(`/api/farms/${A}/finance/entries/${entryId}`)).body).toMatchObject({ amount: 95, has_receipt: false });
    const csv = await F.get(`/api/farms/${A}/finance/export.csv?${P()}`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Montant TTC');
    expect(csv.text).toContain('Visite vétérinaire');
    expect(csv.text).toContain('-95,00');
    const pdf = await F.get(`/api/farms/${A}/finance/export.pdf?${P()}`).buffer(true).parse((res: any, cb: any) => { const d: Buffer[] = []; res.on('data', (x: Buffer) => d.push(x)); res.on('end', () => cb(null, Buffer.concat(d))); });
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    expect((await del(F, `/api/farms/${A}/finance/entries/${entryId}`)).status).toBe(204);
    expect((await F.get(`/api/farms/${A}/finance/summary?from=${day(0)}&to=${day(-3)}`)).status).toBe(400);
  });
});

describe('Lecture des factures', () => {
  it('complète une ligne lue sans rien inventer', () => {
    expect(completeLine({ amount_ht: 168, vat_rate: 10, vat: null, amount_ttc: null })).toEqual({ amount_ht: 168, vat_rate: 10, vat: 16.8, amount_ttc: 184.8 });
    expect(completeLine({ amount_ht: 12, vat_rate: null, vat: 2.4, amount_ttc: null })).toEqual({ amount_ht: 12, vat_rate: 20, vat: 2.4, amount_ttc: 14.4 });
    expect(completeLine({ amount_ht: null, vat_rate: null, vat: null, amount_ttc: 50 })).toEqual({ amount_ht: null, vat_rate: null, vat: null, amount_ttc: 50 });
  });
  it('lit, signale les doublons, enregistre en comptes et en stock une seule fois, relit un justificatif', async () => {
    const A = F.farmId, date = day(-2);
    const item = (await post(F, `/api/farms/${A}/stock`, { name: 'Granulés brebis', category: 'feed', unit: 'sac', quantity: 1, date: day(-5) })).body;
    setInvoiceExtractor(async ({ stock }) => ({
      supplier: 'Coopérative des Mornes', invoice_number: 'F-1187', date, date_confidence: 'high',
      lines: [
        { label: 'Granulés brebis 25 kg', quantity: 6, unit: 'sac', amount_ht: 168, vat_rate: 10, vat: null, amount_ttc: null, category: 'feed', stock_kind: 'feed', matched_stock_item_id: stock.find((x) => x.name === 'Granulés brebis')?.id ?? null, confidence: 'high' },
        { label: 'Livraison', quantity: null, unit: null, amount_ht: 12, vat_rate: 20, vat: 2.4, amount_ttc: 14.4, category: 'fuel', stock_kind: null, matched_stock_item_id: 'pas-un-id', confidence: 'high' },
      ],
      total_ht: 180, total_vat: 19.2, total_ttc: 199.2, warnings: [],
    }));
    // opération saisie à la main pour la même facture
    const manual = (await post(F, `/api/farms/${A}/finance/entries`, { kind: 'expense', category: 'feed', amount: 199.2, date, label: 'Coop' })).body;
    const r = await post(F, `/api/farms/${A}/finance/invoices/read`, { file: JPG });
    expect(r.status).toBe(200);
    expect(r.body.extraction.lines[0]).toMatchObject({ amount_ttc: 184.8, vat: 16.8, matched_stock_item_id: item.id });
    expect(r.body.extraction.lines[1].matched_stock_item_id).toBeNull();
    expect(r.body.lines_sum).toEqual({ ht: 180, vat: 19.2, ttc: 199.2 });
    expect(r.body.duplicates).toEqual([expect.objectContaining({ type: 'entry', id: manual.id })]);
    // le référent et une autre exploitation n'y ont pas accès
    expect((await post(ref, `/api/farms/${A}/finance/invoices/read`, { file: JPG })).status).toBe(403);
    expect((await post(other, `/api/farms/${other.farmId}/finance/invoices/${r.body.id}/save`, { date, lines: [{ label: 'x', category: 'other', amount_ttc: 1, vat: null, vat_rate: null, to_stock: null }] })).status).toBe(404);
    // enregistrement : la ligne d'aliment va au stock, la livraison aux comptes ; l'opération saisie est remplacée
    const body = { supplier: 'Coopérative des Mornes', number: 'F-1187', date, replace_entry_id: manual.id, lines: [
      { label: 'Granulés brebis 25 kg', category: 'feed', amount_ttc: 184.8, vat: 16.8, vat_rate: 10, to_stock: { item_id: item.id, new_item: null, quantity: 6 } },
      { label: 'Livraison', category: 'fuel', amount_ttc: 14.4, vat: 2.4, vat_rate: 20, to_stock: null },
    ] };
    const sv = await post(F, `/api/farms/${A}/finance/invoices/${r.body.id}/save`, body);
    expect(sv.status).toBe(200);
    expect(sv.body).toMatchObject({ total_ttc: 199.2, total_vat: 19.2, entries: 1, stock: [{ name: 'Granulés brebis', quantity: 6, unit: 'sac' }], by_category: { feed: 184.8, fuel: 14.4 } });
    expect((await post(F, `/api/farms/${A}/finance/invoices/${r.body.id}/save`, body)).body.error).toBe('invoice_already_saved');
    const ops = (await F.get(`/api/farms/${A}/finance/operations?from=${day(-3)}&to=${day(0)}`)).body;
    expect(ops.find((o: any) => o.id === manual.id)).toBeUndefined();
    const st = ops.find((o: any) => o.source === 'stock' && o.label.startsWith('Granulés brebis · 6'));
    expect(st).toMatchObject({ amount: 184.8, vat: 16.8, party: 'Coopérative des Mornes', invoice_id: r.body.id });
    expect(ops.filter((o: any) => o.amount === 184.8)).toHaveLength(1); // comptée une seule fois
    expect(ops.find((o: any) => o.label === 'Livraison')).toMatchObject({ category: 'fuel', amount: 14.4, has_receipt: true });
    expect((await F.get(`/api/farms/${A}/finance/invoices/${r.body.id}/file`)).headers['content-type']).toBe('image/jpeg');
    const stock = (await F.get(`/api/farms/${A}/stock`)).body.find((x: any) => x.id === item.id);
    expect(stock.estimate.estimated).toBe(7);
    // relire la même facture : doublon signalé
    const again = await post(F, `/api/farms/${A}/finance/invoices/read`, { file: JPG });
    expect(again.body.duplicates).toEqual([expect.objectContaining({ type: 'invoice', label: 'F-1187' })]);
    // relire un justificatif joint à une saisie : l'opération est complétée (remplacée) à l'enregistrement
    const old = (await post(F, `/api/farms/${A}/finance/entries`, { kind: 'expense', category: 'other', amount: 30, date: day(-10), label: 'Ticket', receipt: JPG })).body;
    expect((await F.get(`/api/farms/${A}/finance/invoices/status`)).body).toMatchObject({ available: true, receipts_to_read: 1 });
    expect((await F.get(`/api/farms/${A}/finance/invoices/receipts`)).body.map((x: any) => x.id)).toEqual([old.id]);
    const rr = await post(F, `/api/farms/${A}/finance/invoices/read`, { entry_id: old.id });
    expect(rr.body.source_entry_id).toBe(old.id);
    const s2 = await post(F, `/api/farms/${A}/finance/invoices/${rr.body.id}/save`, { supplier: 'Quincaillerie', number: 'Q-9', date: day(-10), lines: [
      { label: 'Seau', category: 'feed', amount_ttc: 30, vat: 2.73, vat_rate: 10, to_stock: { item_id: null, new_item: { name: 'Seau à lécher', unit: 'seau', category: 'mineral' }, quantity: 1 } }] });
    expect(s2.status).toBe(200);
    expect((await F.get(`/api/farms/${A}/finance/entries/${old.id}`)).status).toBe(404);
    expect((await F.get(`/api/farms/${A}/finance/invoices/receipts`)).body).toEqual([]);
    expect((await F.get(`/api/farms/${A}/stock`)).body.some((x: any) => x.name === 'Seau à lécher' && x.category === 'mineral')).toBe(true);
    // fichier qui ne correspond pas à son type
    expect((await post(F, `/api/farms/${A}/finance/invoices/read`, { file: { mime: 'application/pdf', data_base64: JPG.data_base64 } })).body.error).toBe('file_type_mismatch');
    const pdf = await F.get(`/api/farms/${A}/finance/export.pdf?${P()}`);
    expect(pdf.status).toBe(200);
    setInvoiceExtractor(null);
  });
});
