import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, patch } from './helpers.js';

const iso = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

describe('Reproduction : suivi, échographie, mise bas, carrières', () => {
  let app: any, admin: any, F: any, ram: string, ewe: string, ewe2: string, daughter: string, base: string;
  const mk = async (o: any) => (await post(F, `${base}/animals`, { breed_code: 'BLACKBELLY', birth_date: '2022-01-01', ...o })).body.id;
  beforeAll(async () => {
    app = await setup(); admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'repro-hub@farm.org'); base = `/api/farms/${F.farmId}`;
    ram = await mk({ internal_id: 'R1', name: 'Bélier 1', sex: 'M', breed_code: 'ILE_DE_FRANCE' });
    ewe = await mk({ internal_id: 'PERLE', name: 'Perle', sex: 'F' });
    ewe2 = await mk({ internal_id: 'CALINE', name: 'Câline', sex: 'F' });
    daughter = await mk({ internal_id: 'NINA', name: 'Nina', sex: 'F', birth_date: '2024-01-01', sire_id: ram, dam_id: ewe2 });
  });
  afterAll(async () => { await pool.end(); });

  it('parenté du bélier avec chaque brebis (mise en lutte)', async () => {
    const r = (await F.get(`${base}/mating/check?ram=${ram}`)).body;
    const by = new Map(r.ewes.map((x: any) => [x.ewe_id, x]));
    expect(by.get(ewe)).toMatchObject({ level: 'ok', coefficient_percent: 0 });
    expect((by.get(daughter) as any).level).toBe('refused'); // père × fille : 25 %
    expect((await F.get(`${base}/mating/check?ram=${ewe}`)).body.error).toBe('sire_must_be_male');
  });

  it('lutte en cours regroupée par bélier, saillie vue, retrait du bélier', async () => {
    for (const e of [ewe, ewe2]) expect((await post(F, `${base}/repro`, { ewe_id: e, ram_id: ram, type: 'mating', date: iso(12) })).status).toBe(200);
    let o = (await F.get(`${base}/repro/overview`)).body;
    expect(o.counts).toMatchObject({ in_mating: 2, pregnant: 0 });
    expect(o.luttes).toHaveLength(1);
    expect(o.luttes[0]).toMatchObject({ ram_id: ram, ram_name: 'Bélier 1', days: 12 });
    const perle = o.luttes[0].ewes.find((x: any) => x.ewe_id === ewe);
    // saillie vue : la brebis reste dans la lutte, marquée
    expect((await patch(F, `${base}/repro/${perle.repro_id}`, { observed_date: iso(5) })).status).toBe(200);
    o = (await F.get(`${base}/repro/overview`)).body;
    expect(o.luttes[0].ewes.find((x: any) => x.ewe_id === ewe).observed).toBe(iso(5));
    // retirer le bélier : fin de lutte (pas avant le début, pas dans le futur)
    expect((await patch(F, `${base}/repro/${perle.repro_id}`, { end_date: iso(20) })).body.error).toBe('end_before_start');
    expect((await patch(F, `${base}/repro/${perle.repro_id}`, { end_date: iso(-2) })).body.error).toBe('date_in_future');
    expect((await patch(F, `${base}/repro/${perle.repro_id}`, { end_date: iso(6) })).body.error).toBe('observed_outside_mating');
    for (const x of o.luttes[0].ewes) expect((await patch(F, `${base}/repro/${x.repro_id}`, { end_date: iso(0) })).status).toBe(200);
    o = (await F.get(`${base}/repro/overview`)).body;
    expect(o.luttes).toHaveLength(0);
    expect(o.counts.pregnant).toBe(2);
    expect(o.calendar).toHaveLength(6);
    expect(o.calendar.reduce((s: number, m: any) => s + m.n, 0)).toBe(2);
    expect((await F.get(`${base}/history?record=${perle.repro_id}`)).body.filter((h: any) => h.action === 'update').length).toBeGreaterThanOrEqual(2);
  });

  it('échographie : à confirmer après 45 jours, vide → plus en gestation', async () => {
    const e3 = await mk({ internal_id: 'ROSA', name: 'Rosa', sex: 'F' });
    await post(F, `${base}/repro`, { ewe_id: e3, ram_id: ram, type: 'mating', date: iso(80), end_date: iso(60) });
    let g = (await F.get(`${base}/repro/overview`)).body.gestations.find((x: any) => x.ewe_id === e3);
    expect(g).toMatchObject({ check_due: true, confirmed: null, open: false });
    expect((await F.get(`${base}/repro/overview`)).body.counts.to_confirm).toBe(1);
    await post(F, `${base}/repro`, { ewe_id: e3, type: 'pregnancy_check', date: iso(0), result: 'negative' });
    g = (await F.get(`${base}/repro/overview`)).body.gestations.find((x: any) => x.ewe_id === e3);
    expect(g).toBeUndefined();
  });

  it('mise bas : agneaux créés avec mère, père, race, boucle ; idempotente ; rappel de bouclage', async () => {
    const cu = '7d0f3c1e-8a52-4b7e-9d8e-2f6b1c0a9e11';
    const body = { ewe_id: ewe, date: iso(0), born_dead: 1, client_uuid: cu, lambs: [{ sex: 'M', weight_kg: 3.4, official_id: 'FR9720001' }, { sex: 'F' }] };
    const r = (await post(F, `${base}/repro/lambing`, body)).body;
    expect(r.event).toMatchObject({ type: 'lambing', born_alive: 2, born_dead: 1, ram_id: ram });
    expect(r.lambs).toHaveLength(2);
    expect(r.sire_skipped).toBe(false);
    const a = (await F.get(`${base}/animals/${r.lambs[0].id}`)).body;
    expect(a).toMatchObject({ sire_id: ram, dam_id: ewe, sex: 'M', official_id: 'FR9720001', breed_code: 'BB_X_IDF', birth_date: iso(0) });
    expect(a.internal_id).toBe(`PERLE-${iso(0).slice(0, 4)}-1`);
    // renvoi hors connexion : rien n'est créé deux fois
    const again = (await post(F, `${base}/repro/lambing`, body)).body;
    expect(again.duplicate).toBe(true);
    expect((await F.get(`${base}/animals?q=PERLE-`)).body).toHaveLength(2);
    // la gestation est close
    expect((await F.get(`${base}/repro/overview`)).body.gestations.some((x: any) => x.ewe_id === ewe)).toBe(false);
    // boucle déjà utilisée
    expect((await post(F, `${base}/repro/lambing`, { ewe_id: ewe2, date: iso(0), lambs: [{ sex: 'F', official_id: 'FR9720001' }] })).body.error).toBe('official_id_taken');
    // agneau sans boucle → rappel « Boucler l'agneau »
    const al = (await F.get(`${base}/alerts`)).body;
    const list = Array.isArray(al) ? al : al.alerts;
    expect(list.some((x: any) => x.type === 'lamb_untagged' && x.animal_id === r.lambs[1].id)).toBe(true);
    expect(list.some((x: any) => x.type === 'lamb_untagged' && x.animal_id === r.lambs[0].id)).toBe(false);
  });

  it('mise bas d\'un couple trop apparenté : agneaux reliés à la mère seulement', async () => {
    const r = (await post(F, `${base}/repro/lambing`, { ewe_id: daughter, ram_id: ram, date: iso(0), lambs: [{ sex: 'F' }] })).body;
    expect(r.sire_skipped).toBe(true);
    const a = (await F.get(`${base}/animals/${r.lambs[0].id}`)).body;
    expect(a.sire_id).toBeNull();
    expect(a.dam_id).toBe(daughter);
    expect(a.notes).toMatch(/Père probable/);
  });

  it('carrières des brebis', async () => {
    await post(F, `${base}/repro`, { ewe_id: ewe2, type: 'lambing', date: '2024-03-01', born_alive: 1 });
    await post(F, `${base}/repro`, { ewe_id: ewe2, type: 'lambing', date: '2024-12-01', born_alive: 2, born_dead: 1 });
    const c = (await F.get(`${base}/repro/careers`)).body;
    const x = c.find((e: any) => e.id === ewe2);
    // Nina (née le 01/01/2024, mère Câline) donne une mise bas déduite de sa fiche, en plus des deux notées
    expect(x).toMatchObject({ n_lambings: 3, litter_mean: 1.3, born_total: 5, lost: 1 });
    expect(x.interval_months).toBeCloseTo(5.5, 0);
    expect(x.lambings.map((l: any) => l.born_alive)).toEqual([1, 1, 2]);
    expect(c.find((e: any) => e.id === ewe).n_lambings).toBe(1);
    expect(c.some((e: any) => e.internal_id.startsWith('PERLE-'))).toBe(false); // agnelles nées aujourd'hui
  });
});
