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

describe('Vermifuge : vétérinaire ou automédication sous la responsabilité de l’éleveur', () => {
  it('notices et déclaration fournies avec le référentiel', async () => {
    const c = (await F.get(`/api/farms/${F.farmId}/health/catalog`)).body;
    expect(c.notices.map((n: any) => n.brand)).toEqual(['Cydectine', 'Cestocur', 'Panacur', 'Capizol', 'Ivomec', 'Synanthic', 'Supaverm', 'Oramec']);
    expect(c.notices.find((n: any) => n.brand === 'Supaverm')).toMatchObject({ kg_per_ml: 5, meat_days: 65, milk_excluded: true });
    expect(c.declaration.version).toBe('2026-12-v1');
  });
  const base = () => ({ decided_by: 'farmer', date: day(0), product: 'Cydectine 0,1 % solution orale pour ovins', molecule: 'Moxidectine', kg_per_ml: 5, route: 'Orale',
    withdrawal_days: 14, withdrawal_milk_days: 5, delivery: 'prescription', prescription_ref: 'ORD-118', animals: [{ animal_id: ids.B1, weight_kg: 42 }, { animal_id: ids.B2, weight_kg: 39 }] });
  it('automédication refusée sans la case cochée ni la provenance du produit', async () => {
    expect((await post(F, `/api/farms/${F.farmId}/health/treatments`, base())).body.error).toBe('declaration_required');
    expect((await post(F, `/api/farms/${F.farmId}/health/treatments`, { ...base(), declaration_accepted: true, declaration_version: 'ancienne' })).body.error).toBe('declaration_required');
    expect((await post(F, `/api/farms/${F.farmId}/health/treatments`, { ...base(), delivery: null, declaration_accepted: true, declaration_version: '2026-12-v1' })).body.error).toBe('delivery_required');
    expect((await post(vet, `/api/farms/${F.farmId}/health/treatments`, { ...base(), declaration_accepted: true, declaration_version: '2026-12-v1' })).body.error).toBe('read_only');
  });
  it('automédication validée : doses calculées selon le poids, déclaration horodatée, inscrite dans chaque fiche', async () => {
    const r = await post(F, `/api/farms/${F.farmId}/health/treatments`, { ...base(), declaration_accepted: true, declaration_version: '2026-12-v1' });
    expect(r.status).toBe(200);
    expect(r.body.doses.map((d: any) => d.dose_ml)).toEqual([8.4, 7.8]);
    expect(r.body.declaration_hash).toMatch(/^[0-9a-f]{64}$/);
    const a = (await F.get(`/api/farms/${F.farmId}/animals/${ids.B1}`)).body;
    const ev = a.health.find((h: any) => h.batch_id === r.body.batch_id);
    expect(ev).toMatchObject({ decided_by: 'farmer', dose: '8,4 mL', delivery: 'prescription', prescription_ref: 'ORD-118' });
    expect(Number(ev.dose_ml)).toBe(8.4);
    expect(ev.declaration).toMatchObject({ version: '2026-12-v1', name: 'Test User', hash: r.body.declaration_hash });
    expect(ev.declaration.text).toMatch(/sous mon entière responsabilité/);
    expect(a.withdrawal.meat).toEqual({ until: day(14), product: 'Cydectine 0,1 % solution orale pour ovins' });
    expect(a.withdrawal.milk).toMatchObject({ until: day(5), excluded: false });
    const audit = await pool.query(`select details from audit_logs where action = 'health.self_medication_declared'`);
    expect(audit.rows[0].details.hash).toBe(r.body.declaration_hash);
    expect((await F.get(`/api/farms/${F.farmId}/alerts`)).body.some((x: any) => x.type === 'milk_withdrawal' && x.animal_id === ids.B2)).toBe(true);
    // plafond de la notice (Capizol : 25 mL max.)
    const cap = await post(F, `/api/farms/${F.farmId}/health/treatments`, { ...base(), product: 'Capizol', kg_per_ml: 2, max_ml: 25, animals: [{ animal_id: ids.B2, weight_kg: 60 }], declaration_accepted: true, declaration_version: '2026-12-v1' });
    expect(cap.body.doses[0].dose_ml).toBe(25);
  });
  it('préconisation du vétérinaire : pas de déclaration, dose par kg du vétérinaire', async () => {
    const rec = (await post(vet, `/api/farms/${F.farmId}/health/recommendations`, { kind: 'dewormer', code: 'oxfendazole', label: 'Oxfendazole', product: 'Synanthic', start_date: day(0), kg_per_ml: 4.5, route: 'Orale', withdrawal_days: 14 })).body;
    expect(rec).toMatchObject({ kg_per_ml: 4.5, route: 'Orale' });
    expect((await post(F, `/api/farms/${F.farmId}/health/treatments`, { decided_by: 'vet', date: day(0), product: 'Synanthic', animals: [{ animal_id: ids.B1, weight_kg: 45 }] })).body.error).toBe('prescription_required');
    const r = await post(F, `/api/farms/${F.farmId}/health/treatments`, { decided_by: 'vet', recommendation_id: rec.id, date: day(0), product: 'Synanthic', route: 'Orale', animals: [{ animal_id: ids.B1, weight_kg: 45 }] });
    expect(r.body).toMatchObject({ count: 1, declaration_hash: null, doses: [{ dose_ml: 10 }] });
    const ev = (await F.get(`/api/farms/${F.farmId}/health`)).body.find((h: any) => h.batch_id === r.body.batch_id);
    expect(ev).toMatchObject({ decided_by: 'vet', recommendation_id: rec.id, molecule: 'Oxfendazole', withdrawal_days: 14, delivery: 'prescription' });
  });
  it('registre des traitements en PDF', async () => {
    const pdf = await F.get(`/api/farms/${F.farmId}/health/register.pdf`).buffer(true).parse((res: any, cb: any) => { const d: Buffer[] = []; res.on('data', (x: Buffer) => d.push(x)); res.on('end', () => cb(null, Buffer.concat(d))); });
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('Santé ludique : observation par zone, accueil (météo, missions, bonnes pratiques), photo de l’animal', () => {
  let H: any; const a: Record<string, string> = {};
  beforeAll(async () => {
    H = await approvedFarmer(app, admin, 'sante-h@farm.org', 'Élevage ludique');
    for (const n of ['P1', 'P2', 'P3']) a[n] = (await post(H, `/api/farms/${H.farmId}/animals`, { internal_id: n, sex: 'F', birth_date: '2023-01-01', breed_code: 'ILE_DE_FRANCE' })).body.id;
  });
  it('troupeau sans souci : soleil, tournée d’examen à faire, aucun badge', async () => {
    const o = (await H.get(`/api/farms/${H.farmId}/health/overview`)).body;
    expect(o).toMatchObject({ total: 3, weather: 'sunny', counts: { fine: 3, watch: 0, urgent: 0, withdrawal: 0 } });
    expect(o.missions.map((m: any) => m.kind)).toContain('exam_tour');
    expect(o.badges.every((b: any) => !b.earned)).toBe(true);
  });
  it('« J’ai remarqué » : zone, signes, gravité ; urgence = orage ; observation revue puis réglée', async () => {
    const r = await post(H, `/api/farms/${H.farmId}/health`, { animal_id: a.P1, date: day(-3), type: 'observation', symptoms: 'Pattes : Boiterie', body_zone: 'legs', signs: ['Boiterie', 'Plaie entre les onglons'], severity: 'watch' });
    expect(r.body).toMatchObject({ body_zone: 'legs', signs: ['Boiterie', 'Plaie entre les onglons'], severity: 'watch', resolved_at: null });
    expect((await post(H, `/api/farms/${H.farmId}/health`, { animal_id: a.P2, date: day(0), type: 'observation', body_zone: 'tail', severity: 'watch' })).status).toBe(400);
    let o = (await H.get(`/api/farms/${H.farmId}/health/overview`)).body;
    expect(o).toMatchObject({ weather: 'mostly_sunny', counts: { fine: 2, watch: 1 } });
    expect(o.missions.find((m: any) => m.kind === 'revisit' && !m.done)).toMatchObject({ animal: 'P1', zone: 'legs' });
    await post(H, `/api/farms/${H.farmId}/health`, { animal_id: a.P2, date: day(0), type: 'observation', body_zone: 'belly', signs: ['Ventre gonflé'], severity: 'urgent' });
    expect((await H.get(`/api/farms/${H.farmId}/health/overview`)).body).toMatchObject({ weather: 'storm', counts: { urgent: 1, watch: 2 } });
    expect((await patch(H, `/api/farms/${H.farmId}/health/${r.body.id}/resolve`, {})).body.resolved_at).toBe(day(0));
    o = (await H.get(`/api/farms/${H.farmId}/health/overview`)).body;
    expect(o.counts.watch).toBe(1);
    expect(o.missions.find((m: any) => m.kind === 'revisit' && m.done)).toMatchObject({ animal: 'P1' });
    // un traitement ne porte pas de zone ni de gravité
    const tr = await post(H, `/api/farms/${H.farmId}/health`, { animal_id: a.P3, date: day(0), type: 'treatment', product: 'X', body_zone: 'legs', severity: 'urgent' });
    expect(tr.body).toMatchObject({ body_zone: null, severity: null });
  });
  it('bonnes pratiques : pesé avant de traiter, analyse avant vermifuge, registre complet, familles alternées, FAMACHA du mois', async () => {
    expect((await post(H, `/api/farms/${H.farmId}/animals/${a.P3}/weighings`, { date: day(-12), weight_kg: 40 })).status).toBe(200);
    await post(H, `/api/farms/${H.farmId}/parasite/exams`, { animal_id: a.P3, date: day(-11), famacha: 3, bcs: 3, dag: 0 });
    await post(H, `/api/farms/${H.farmId}/health`, { animal_id: a.P3, date: day(-10), type: 'treatment', treatment_kind: 'dewormer', product: 'Panacur', molecule: 'Fenbendazole', dose: '8 mL', withdrawal_days: 16 });
    await post(H, `/api/farms/${H.farmId}/health`, { animal_id: a.P3, date: day(-1), type: 'treatment', treatment_kind: 'dewormer', product: 'Cydectine', molecule: 'Moxidectine', dose: '8 mL', withdrawal_days: 14 });
    // le traitement « X » sans dose rend le registre incomplet
    const b = Object.fromEntries((await H.get(`/api/farms/${H.farmId}/health/overview`)).body.badges.map((x: any) => [x.key, x.earned]));
    expect(b).toMatchObject({ weighed: true, analysed: true, register: false, alternate: true, famacha: true, vet: false });
    const o = (await H.get(`/api/farms/${H.farmId}/health/overview`)).body;
    expect(o.counts.withdrawal).toBe(1);
  });
  it('photo de l’animal : envoi, lecture, remplacement, refus d’un faux JPEG, suppression', async () => {
    const up = await post(H, `/api/farms/${H.farmId}/animals/${a.P1}/photo`, { name: 'p1.jpg', mime: 'image/jpeg', data_base64: JPG });
    expect(up.status).toBe(200);
    const g = await H.get(`/api/farms/${H.farmId}/animals/${a.P1}/photo`);
    expect(g.headers['content-type']).toBe('image/jpeg');
    expect((await H.get(`/api/farms/${H.farmId}/animals/${a.P1}`)).body.animal?.photo_file_id ?? (await H.get(`/api/farms/${H.farmId}/animals/${a.P1}`)).body.photo_file_id).toBe(up.body.photo_file_id);
    const up2 = await post(H, `/api/farms/${H.farmId}/animals/${a.P1}/photo`, { name: 'p1b.jpg', mime: 'image/jpeg', data_base64: JPG });
    expect(Number((await pool.query(`select count(*) from files where kind = 'animal_photo' and id = $1`, [up.body.photo_file_id])).rows[0].count)).toBe(0);
    expect(up2.body.photo_file_id).not.toBe(up.body.photo_file_id);
    expect((await post(H, `/api/farms/${H.farmId}/animals/${a.P1}/photo`, { name: 'x.jpg', mime: 'image/jpeg', data_base64: Buffer.from('pas une image').toString('base64') })).body.error).toBe('file_type_mismatch');
    expect((await F.get(`/api/farms/${H.farmId}/animals/${a.P1}/photo`)).status).toBe(404);
    await del(H, `/api/farms/${H.farmId}/animals/${a.P1}/photo`);
    expect((await H.get(`/api/farms/${H.farmId}/animals/${a.P1}/photo`)).status).toBe(404);
  });
});

describe('Missions : une préconisation déjà appliquée n’est plus à faire', () => {
  it('traitement rattaché à la préconisation le jour prévu', async () => {
    const K = await approvedFarmer(app, admin, 'sante-k@farm.org', 'Élevage missions');
    const an = (await post(K, `/api/farms/${K.farmId}/animals`, { internal_id: 'K1', sex: 'F', birth_date: '2023-01-01', breed_code: 'MARTINIK' })).body.id;
    const code = await post(K, `/api/farms/${K.farmId}/vet-access/code`, { scopes: ['herd', 'health'], hours: 24 });
    await post(vet, '/api/vet/redeem', { code: code.body.code });
    const rec = (await post(vet, `/api/farms/${K.farmId}/health/recommendations`, { kind: 'dewormer', code: 'closantel', label: 'Closantel', start_date: day(0), animal_ids: [an] })).body;
    expect(rec.id).toBeTruthy();
    const before = (await K.get(`/api/farms/${K.farmId}/health/overview`)).body.missions;
    expect(before.some((m: any) => m.kind === 'vet_rec' && !m.done)).toBe(true);
    await post(K, `/api/farms/${K.farmId}/health/treatments`, { decided_by: 'vet', recommendation_id: rec.id, date: day(0), treatment_kind: 'dewormer', product: 'Seponver', molecule: 'Closantel', withdrawal_days: 28, animals: [{ animal_id: an, dose_ml: 8 }] });
    const after = (await K.get(`/api/farms/${K.farmId}/health/overview`)).body.missions;
    expect(after.some((m: any) => m.kind === 'vet_rec' && !m.done)).toBe(false);
    expect(after.some((m: any) => m.kind === 'vet_rec' && m.done)).toBe(true);
  });
});
