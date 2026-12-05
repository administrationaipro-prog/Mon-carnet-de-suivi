import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, registerVerified, makeAdmin, approvedFarmer, post, put, patch, del } from './helpers.js';

let app: any, admin: any, F: any, vet: any, G: any;
const ids: Record<string, string> = {};
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
// plus petit JPEG valide (en-tête FF D8 FF)
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString('base64');

beforeAll(async () => {
  app = await setup(); admin = await makeAdmin(app);
  F = await approvedFarmer(app, admin, 'sante-f@farm.org', 'Élevage Santé');
  G = await approvedFarmer(app, admin, 'sante-g@farm.org', 'Autre élevage');
  vet = await registerVerified(app, 'dr.sante@vet.org', 'Léa', 'Sante');
  await post(vet, '/api/vet/profile', { ordinal_number: '30001', clinic: 'Clinique du Nord' });
  await post(admin, `/api/admin/vets/${vet.id}/decision`, { status: 'verified' });
  const k = await post(F, `/api/farms/${F.farmId}/vet-access/code`, { scopes: ['herd', 'health'], hours: 24 });
  await post(vet, '/api/vet/redeem', { code: k.body.code });
  for (const n of ['B1', 'B2']) ids[n] = (await post(F, `/api/farms/${F.farmId}/animals`, { internal_id: n, sex: 'F', birth_date: '2023-01-01', breed_code: 'BLACKBELLY' })).body.id;
});
afterAll(async () => { await pool.end(); });

describe('Santé : photos, analyses, vermifuges, compléments, préconisations', () => {
  it('référentiel : analyses ovin/caprin, vermifuges par famille, compléments', async () => {
    const c = (await F.get(`/api/farms/${F.farmId}/health/catalog`)).body;
    expect(c.analyses.find((a: any) => a.code === 'caev').species).toEqual(['caprine']);
    expect(c.analyses.find((a: any) => a.code === 'maedi_visna').species).toEqual(['ovine']);
    expect(c.dewormers.find((d: any) => d.code === 'albendazole').note.fr).toMatch(/premier tiers/);
    expect(c.supplements.find((s: any) => s.code === 'copper').warn.fr).toMatch(/ovins/);
    const by = (b: string) => c.dewormers.find((d: any) => (d.brands ?? []).includes(b))?.code;
    expect(['Cydectine', 'Cestocur', 'Panacur', 'Capizol', 'Ivomec', 'Synanthic', 'Supaverm', 'Oramec'].map(by)).toEqual(['moxidectin', 'praziquantel', 'fenbendazole', 'levamisole', 'ivermectin', 'oxfendazole', 'closantel_mebendazole', 'ivermectin']);
  });
  it('l’éleveur choisit ses analyses ; le vétérinaire ne peut pas les modifier', async () => {
    expect((await F.get(`/api/farms/${F.farmId}/health/prefs`)).body).toMatchObject({ configured: false });
    const r = await put(F, `/api/farms/${F.farmId}/health/prefs`, { analyses: ['copro_strongyles', 'q_fever'], custom_analyses: ['Recherche de gale'] });
    expect(r.body).toMatchObject({ analyses: ['copro_strongyles', 'q_fever'], custom_analyses: ['Recherche de gale'], configured: true });
    expect((await put(F, `/api/farms/${F.farmId}/health/prefs`, { analyses: ['inconnue'], custom_analyses: [] })).body.error).toBe('unknown_analysis');
    expect((await put(vet, `/api/farms/${F.farmId}/health/prefs`, { analyses: [], custom_analyses: [] })).body.error).toBe('read_only');
  });
  it('observation avec photos, visibles par le vétérinaire, pas par un autre élevage', async () => {
    const ev = (await post(F, `/api/farms/${F.farmId}/health`, { animal_id: ids.B1, date: day(0), type: 'observation', symptoms: 'Boiterie antérieure gauche' })).body;
    const p = await post(F, `/api/farms/${F.farmId}/health/${ev.id}/photos`, { name: 'pied.jpg', mime: 'image/jpeg', data_base64: JPG });
    expect(p.status).toBe(200);
    expect((await post(F, `/api/farms/${F.farmId}/health/${ev.id}/photos`, { name: 'faux.jpg', mime: 'image/jpeg', data_base64: Buffer.from('pas une image').toString('base64') })).body.error).toBe('file_type_mismatch');
    const list = (await vet.get(`/api/farms/${F.farmId}/health`)).body;
    expect(list[0].photos).toEqual([{ id: p.body.id, name: 'pied.jpg' }]);
    const img = await vet.get(`/api/farms/${F.farmId}/health/${ev.id}/photos/${p.body.id}`);
    expect(img.status).toBe(200); expect(img.headers['content-type']).toBe('image/jpeg');
    expect((await G.get(`/api/farms/${F.farmId}/health/${ev.id}/photos/${p.body.id}`)).status).toBe(404);
    expect((await post(vet, `/api/farms/${F.farmId}/health/${ev.id}/photos`, { name: 'x.jpg', mime: 'image/jpeg', data_base64: JPG })).body.error).toBe('read_only');
    for (let i = 0; i < 3; i++) await post(F, `/api/farms/${F.farmId}/health/${ev.id}/photos`, { name: `p${i}.jpg`, mime: 'image/jpeg', data_base64: JPG });
    expect((await post(F, `/api/farms/${F.farmId}/health/${ev.id}/photos`, { name: 'p5.jpg', mime: 'image/jpeg', data_base64: JPG })).body.error).toBe('too_many_photos');
    expect((await del(F, `/api/farms/${F.farmId}/health/${ev.id}/photos/${p.body.id}`)).status).toBe(204);
  });
  it('vermifuge avec rappel, complément avec durée : alertes de rappel et délai d’attente compté depuis la fin', async () => {
    const t = await post(F, `/api/farms/${F.farmId}/health`, { animal_id: ids.B1, date: day(-15), type: 'treatment', treatment_kind: 'dewormer', molecule: 'Lévamisole', product: 'Produit X', dose: '1 ml / 10 kg', withdrawal_days: 3, recall_date: day(5) });
    expect(t.body).toMatchObject({ treatment_kind: 'dewormer', molecule: 'Lévamisole' });
    await post(F, `/api/farms/${F.farmId}/health`, { animal_id: ids.B2, date: day(-2), type: 'treatment', treatment_kind: 'supplement', product: 'Calcium / phosphore', duration_days: 14, withdrawal_days: 2 });
    expect((await post(F, `/api/farms/${F.farmId}/health`, { animal_id: ids.B2, date: day(-2), type: 'treatment', recall_date: day(-3) })).body.error).toBeTruthy();
    expect((await post(F, `/api/farms/${F.farmId}/health`, { animal_id: ids.B2, date: day(-2), type: 'treatment', duration_days: 0 })).status).toBe(400);
    const alerts = (await F.get(`/api/farms/${F.farmId}/alerts`)).body;
    expect(alerts.find((a: any) => a.type === 'treatment_recall')).toMatchObject({ animal_id: ids.B1, product: 'Produit X', due_date: day(5) });
    expect(alerts.find((a: any) => a.type === 'withdrawal_period' && a.animal_id === ids.B2).due_date).toBe(day(-2 + 13 + 2));
  });
  it('préconisations : saisies par le vétérinaire seulement, notifiées, réalisées par l’éleveur', async () => {
    const body = { kind: 'dewormer', species: 'ovine', animal_ids: [ids.B1, ids.B2], code: 'closantel', label: 'Closantel', dose: 'Selon le poids, voie orale', start_date: day(1), recall_days: [21, 42], withdrawal_days: 28, note: 'Haemonchus confirmé à la coproculture' };
    expect((await post(F, `/api/farms/${F.farmId}/health/recommendations`, body)).body.error).toBe('vet_access_required');
    const r = await post(vet, `/api/farms/${F.farmId}/health/recommendations`, body);
    expect(r.body).toMatchObject({ label: 'Closantel', vet_name: 'Dr Léa Sante', vet_ordinal: '30001', recalls: [day(22), day(43)], status: 'active' });
    await post(vet, `/api/farms/${F.farmId}/health/recommendations`, { kind: 'analysis', code: 'coproculture', label: 'Coproculture', start_date: day(0) });
    await post(vet, `/api/farms/${F.farmId}/health/recommendations`, { kind: 'supplement', code: 'calcium', label: 'Calcium / phosphore', start_date: day(0), duration_days: 21 });
    expect((await post(vet, `/api/farms/${F.farmId}/health/recommendations`, { ...body, animal_ids: [G.farmId] })).status).toBe(404);
    const list = (await F.get(`/api/farms/${F.farmId}/health/recommendations`)).body;
    expect(list).toHaveLength(3);
    expect(list.find((x: any) => x.kind === 'supplement').end_date).toBe(day(20));
    expect(list.find((x: any) => x.kind === 'dewormer').animals.map((a: any) => a.internal_id)).toEqual(['B1', 'B2']);
    const n = await pool.query(`select payload from notifications where kind = 'vet_recommendation' order by created_at`);
    expect(n.rows[0].payload).toMatchObject({ vet: 'Dr Léa Sante', label: 'Closantel' });
    expect((await F.get(`/api/farms/${F.farmId}/alerts`)).body.filter((a: any) => a.type === 'vet_recommendation')).toHaveLength(3);
    // l'éleveur enregistre le traitement en le rattachant à la préconisation, puis la marque réalisée
    await post(F, `/api/farms/${F.farmId}/health`, { animal_id: ids.B1, date: day(0), type: 'treatment', treatment_kind: 'dewormer', molecule: 'Closantel', recommendation_id: r.body.id });
    expect((await patch(F, `/api/farms/${F.farmId}/health/recommendations/${r.body.id}`, { status: 'done' })).body.status).toBe('done');
    expect((await F.get(`/api/farms/${F.farmId}/health/recommendations`)).body).toHaveLength(2);
    const all = (await F.get(`/api/farms/${F.farmId}/health/recommendations?all=1`)).body;
    expect(all.find((x: any) => x.id === r.body.id)).toMatchObject({ status: 'done', records: 1 });
    expect((await G.get(`/api/farms/${F.farmId}/health/recommendations`)).status).toBe(404);
  });
});
