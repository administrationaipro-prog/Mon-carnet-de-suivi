import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, registerVerified, post, del } from './helpers.js';
import { _resetTransferGuard } from '../src/routes/transfer.js';

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);

/** Requête de contrôle sous un contexte de service (la base applique la sécurité par ligne). */
async function asCtx(ctx: string, sql: string, params: unknown[] = []) {
  const cl = await pool.connect();
  try {
    await cl.query('begin'); await cl.query("select set_config('app.ctx', $1, true)", [ctx]);
    const r = await cl.query(sql, params); await cl.query('commit'); return r;
  } finally { cl.release(); }
}

let app: any, admin: any, S: any, B: any, C: any, ref: any;
beforeAll(async () => {
  app = await setup(); admin = await makeAdmin(app);
  S = await approvedFarmer(app, admin, 'vendeur@farm.org', 'Bergerie du vendeur');
  B = await approvedFarmer(app, admin, 'acheteur@farm.org', 'Élevage de l’acheteur');
  C = await approvedFarmer(app, admin, 'curieux@farm.org', 'Ferme curieuse');
  ref = await registerVerified(app, 'ref-docs@farm.org');
  await post(S, `/api/farms/${S.farmId}/invitations`, { email: ref.email, role: 'referent' });
  const me = await ref.get('/api/auth/me');
  await post(ref, `/api/invitations/${me.body.invitations[0].id}/accept`);
});
afterAll(async () => { await pool.end(); });

describe('Documents de l’animal', () => {
  it('ajoute, liste, ouvre et supprime ; vérifie le type ; la facture reste privée', async () => {
    const A = S.farmId;
    const ram = (await post(S, `/api/farms/${A}/animals`, { internal_id: 'DOC-1', sex: 'M', birth_date: day(-700), species: 'ovine' })).body;
    const base = `/api/farms/${A}/animals/${ram.id}/documents`;
    expect((await post(S, base, { kind: 'pedigree', name: 'faux.pdf', mime: 'application/pdf', data_base64: JPG.toString('base64') })).body.error).toBe('file_type_mismatch');
    const p = await post(S, base, { kind: 'pedigree', name: 'Pedigree.pdf', mime: 'application/pdf', data_base64: PDF.toString('base64') });
    expect(p.status).toBe(200);
    const inv = await post(S, base, { kind: 'invoice', name: 'Facture.jpg', mime: 'image/jpeg', data_base64: JPG.toString('base64') });
    expect(inv.status).toBe(200);
    expect((await S.get(base)).body.map((d: any) => d.kind)).toEqual(['pedigree', 'invoice']);
    const file = await S.get(`${base}/${p.body.id}`);
    expect(file.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(file.body).subarray(0, 5).toString()).toBe('%PDF-');
    // Le référent voit le pedigree, pas la facture
    expect((await ref.get(base)).body.map((d: any) => d.kind)).toEqual(['pedigree']);
    expect((await ref.get(`${base}/${inv.body.id}`)).status).toBe(404);
    expect((await post(ref, base, { kind: 'other', name: 'x.pdf', mime: 'application/pdf', data_base64: PDF.toString('base64') })).status).toBe(403);
    // Une autre exploitation ne voit rien
    expect((await C.get(base.replace(A, C.farmId))).status).toBe(404);
    expect((await C.get(base)).status).toBe(404);
    expect((await del(S, `${base}/${inv.body.id}`)).status).toBe(204);
    expect((await S.get(base)).body).toHaveLength(1);
  });
});

describe('Transfert d’un animal vendu', () => {
  let ramId: string, code: string, transferId: string;
  it('le vendeur crée un code pour un animal vendu seulement', async () => {
    const A = S.farmId;
    const ram = (await post(S, `/api/farms/${A}/animals`, { internal_id: 'BEL-07', official_id: 'FR972000777', name: 'Titan', sex: 'M', birth_date: day(-500), species: 'ovine' })).body;
    ramId = ram.id;
    expect((await post(S, `/api/farms/${A}/animals/${ram.id}/weighings`, { date: day(-30), weight_kg: 58, confirm: true })).status).toBe(200);
    expect((await post(S, `/api/farms/${A}/health`, { animal_id: ram.id, date: day(-3), type: 'treatment', treatment_kind: 'dewormer', molecule: 'Lévamisole', product: 'Produit X', withdrawal_days: 20 })).status).toBe(200);
    await post(S, `/api/farms/${A}/animals/${ram.id}/documents`, { kind: 'cession', name: 'Cession.pdf', mime: 'application/pdf', data_base64: PDF.toString('base64') });
    await post(S, `/api/farms/${A}/animals/${ram.id}/documents`, { kind: 'invoice', name: 'Facture.pdf', mime: 'application/pdf', data_base64: PDF.toString('base64') });
    expect((await post(S, `/api/farms/${A}/transfers`, { animal_ids: [ram.id] })).body.error).toBe('animal_not_sold');
    expect((await post(S, `/api/farms/${A}/animals/exit`, { ids: [ram.id], kind: 'sale_breeding', date: day(-1), buyer: 'M. Acheteur', price: 420 })).status).toBe(200);
    // Le référent ne peut pas créer de transfert
    expect((await post(ref, `/api/farms/${A}/transfers`, { animal_ids: [ram.id] })).status).toBe(403);
    const t = await post(S, `/api/farms/${A}/transfers`, { animal_ids: [ram.id], include: { price: true, notes: false } });
    expect(t.status).toBe(200);
    expect(t.body).toMatchObject({ status: 'pending', buyer_name: 'M. Acheteur', sale_date: day(-1), n: 1 });
    expect(t.body.code).toMatch(/^[A-Z2-9]{8}$/);
    code = t.body.code; transferId = t.body.id;
    expect((await post(S, `/api/farms/${A}/transfers`, { animal_ids: [ram.id] })).body.error).toBe('transfer_exists');
    expect((await S.get(`/api/farms/${A}/transfers?animal_id=${ram.id}`)).body[0]).toMatchObject({ code, status: 'pending' });
  });

  it('l’acheteur voit l’aperçu avec le code ; personne ne peut lister les transferts des autres', async () => {
    expect((await C.get(`/api/farms/${S.farmId}/transfers`)).status).toBe(404);
    expect((await S.get(`/api/transfers/preview?code=${code}`)).body.error).toBe('transfer_own_farm');
    const p = await B.get(`/api/transfers/preview?code=${code.toLowerCase().slice(0, 4)}-${code.slice(4)}`);
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ from_farm_name: 'Bergerie du vendeur', sale_date: day(-1) });
    expect(p.body.items[0]).toMatchObject({ internal_id: 'BEL-07', official_id: 'FR972000777', name: 'Titan', price: 420, counts: { weighings: 1, health: 1 } });
    expect(p.body.items[0].documents.map((d: any) => d.kind).sort()).toEqual(['cession', 'invoice']);
  });

  it('les codes tirés au hasard sont limités', async () => {
    _resetTransferGuard();
    for (let i = 0; i < 20; i++) expect((await C.get('/api/transfers/preview?code=ZZZZZZZ' + (i % 10 === 0 ? '2' : '3'))).status).toBe(404);
    expect((await C.get(`/api/transfers/preview?code=${code}`)).status).toBe(429);
    _resetTransferGuard();
  });

  it('acceptation : l’animal arrive avec son historique, ses documents et son prix ; conflit de numéro géré', async () => {
    const lot = (await post(B, `/api/farms/${B.farmId}/lots`, { name: 'Béliers' })).body.id;
    // L'acheteur a déjà un animal BEL-07
    await post(B, `/api/farms/${B.farmId}/animals`, { internal_id: 'BEL-07', sex: 'F', birth_date: day(-300), species: 'ovine' });
    const c1 = await post(B, `/api/farms/${B.farmId}/transfers/accept`, { code, lot_id: lot });
    expect(c1.status).toBe(409);
    expect(c1.body.error).toBe('transfer_id_conflict');
    const itemId = c1.body.details.items[0].id;
    const ok = await post(B, `/api/farms/${B.farmId}/transfers/accept`, { code, lot_id: lot, internal_ids: { [itemId]: 'TITAN' } });
    expect(ok.status).toBe(200);
    const id = ok.body.ids[0];
    const a = (await B.get(`/api/farms/${B.farmId}/animals/${id}`)).body;
    const animal = a.animal ?? a;
    expect(animal).toMatchObject({ internal_id: 'TITAN', official_id: 'FR972000777', origin: 'bought', entry_from: 'Bergerie du vendeur', lot_id: lot });
    expect(Number(animal.purchase_price)).toBe(420);
    const db = await asCtx('contest_service', 'select (select count(*)::int from weighings where animal_id = $1) w, (select count(*)::int from health_events where animal_id = $1 and withdrawal_days = 20) h, origin_record from animals where id = $1', [id]);
    expect(db.rows[0]).toMatchObject({ w: 1, h: 1 });
    expect(db.rows[0].origin_record).toMatchObject({ from_farm: 'Bergerie du vendeur', seller_internal_id: 'BEL-07' });
    const docs = (await B.get(`/api/farms/${B.farmId}/animals/${id}/documents`)).body;
    expect(docs.map((d: any) => [d.kind, d.source]).sort()).toEqual([['cession', 'transfer'], ['invoice', 'transfer']]);
    // L'achat apparaît dans « Mes comptes » avec la facture
    const ops = (await B.get(`/api/farms/${B.farmId}/finance/operations?from=${day(-30)}&to=${day(0)}`)).body;
    const buy = (ops.operations ?? ops).find((o: any) => o.source === 'purchase');
    expect(buy).toMatchObject({ amount: 420, party: 'Bergerie du vendeur' });
    expect(buy.docs).toHaveLength(1);
    // Le code ne sert qu'une fois ; le vendeur est prévenu ; l'animal reste vendu chez lui
    expect((await B.get(`/api/transfers/preview?code=${code}`)).body.error).toBe('transfer_used');
    expect((await S.get(`/api/farms/${S.farmId}/transfers`)).body[0].status).toBe('accepted');
    const n = await pool.query(`select payload from notifications where user_id = $1 and kind = 'transfer_accepted'`, [S.id]);
    expect(n.rowCount).toBe(1);
    expect((await asCtx('contest_service', 'select status from animals where id = $1', [ramId])).rows[0].status).toBe('sold');
    expect((await asCtx('transfer_service', 'select count(*)::int n from animal_transfer_files f join animal_transfer_items i on i.id = f.item_id where i.transfer_id = $1', [transferId])).rows[0].n).toBe(0);
    // Annuler la sortie d'un animal déjà repris : refusé
    expect((await post(S, `/api/farms/${S.farmId}/animals/exit/undo`, { ids: [ramId] })).body.error).toBe('animal_transferred');
  });

  it('refus, annulation et expiration ; sans prix, la facture et le prix ne partent pas', async () => {
    const A = S.farmId;
    const ewe = (await post(S, `/api/farms/${A}/animals`, { internal_id: 'BR-11', sex: 'F', birth_date: day(-900), species: 'ovine' })).body;
    await post(S, `/api/farms/${A}/animals/${ewe.id}/documents`, { kind: 'invoice', name: 'Facture.pdf', mime: 'application/pdf', data_base64: PDF.toString('base64') });
    await post(S, `/api/farms/${A}/animals/exit`, { ids: [ewe.id], kind: 'sale_breeding', date: day(-2), buyer: 'X', price: 200 });
    const t1 = (await post(S, `/api/farms/${A}/transfers`, { animal_ids: [ewe.id] })).body;
    const p = (await B.get(`/api/transfers/preview?code=${t1.code}`)).body;
    expect(p.items[0].price).toBeNull();
    expect(p.items[0].documents).toEqual([]);
    expect((await post(B, '/api/transfers/refuse', { code: t1.code })).status).toBe(204);
    expect((await B.get(`/api/transfers/preview?code=${t1.code}`)).body.error).toBe('transfer_used');
    expect((await pool.query(`select count(*)::int n from notifications where user_id = $1 and kind = 'transfer_refused'`, [S.id])).rows[0].n).toBe(1);
    // Nouveau code, annulé par le vendeur
    const t2 = (await post(S, `/api/farms/${A}/transfers`, { animal_ids: [ewe.id] })).body;
    expect((await del(S, `/api/farms/${A}/transfers/${t2.id}`)).status).toBe(204);
    expect((await B.get(`/api/transfers/preview?code=${t2.code}`)).body.error).toBe('transfer_cancelled');
    // Code expiré
    const t3 = (await post(S, `/api/farms/${A}/transfers`, { animal_ids: [ewe.id] })).body;
    await asCtx('transfer_service', `update animal_transfers set expires_at = now() - interval '1 minute' where id = $1`, [t3.id]);
    expect((await B.get(`/api/transfers/preview?code=${t3.code}`)).body.error).toBe('transfer_expired');
    expect((await S.get(`/api/farms/${A}/transfers?animal_id=${ewe.id}`)).body[0].status).toBe('expired');
    // Annuler la sortie annule un transfert en attente
    const t4 = (await post(S, `/api/farms/${A}/transfers`, { animal_ids: [ewe.id] })).body;
    expect((await post(S, `/api/farms/${A}/animals/exit/undo`, { ids: [ewe.id] })).status).toBe(200);
    expect((await B.get(`/api/transfers/preview?code=${t4.code}`)).body.error).toBe('transfer_cancelled');
  });
});
