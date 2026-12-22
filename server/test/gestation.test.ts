import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { gestation } from '../src/lib/gestation.js';
import { setup, makeAdmin, approvedFarmer, post, patch } from './helpers.js';

describe('Estimation de la mise bas à partir d’une lutte', () => {
  it('lutte du 1er au 31 mars : mise bas vers le 13 août, fenêtre 24 juillet → 2 septembre', () => {
    const g = gestation('2026-03-01', '2026-03-31', '2026-05-01');
    expect(g).toMatchObject({ mid: '2026-03-16', expected: '2026-08-13', earliest: '2026-07-24', latest: '2026-09-02', status: 'pregnant' });
    expect(g.day).toBe(46);
  });
  it('saillie d’un seul jour : 150 j ± 5', () => {
    expect(gestation('2026-01-10', null, '2026-01-10')).toMatchObject({ expected: '2026-06-09', earliest: '2026-06-04', latest: '2026-06-14', status: 'mating', day: 0 });
  });
  it('statuts : lutte en cours, mise bas proche, attendue, dépassée', () => {
    expect(gestation('2026-03-01', '2026-03-31', '2026-03-20').status).toBe('mating');
    expect(gestation('2026-03-01', '2026-03-31', '2026-07-15').status).toBe('due_soon');
    expect(gestation('2026-03-01', '2026-03-31', '2026-08-10').status).toBe('due');
    expect(gestation('2026-03-01', '2026-03-31', '2026-09-10').status).toBe('overdue');
  });
  it('saillie constatée le 10 mars dans une lutte du 1er au 31 : 150 j ± 5 depuis ce jour', () => {
    expect(gestation('2026-03-01', '2026-03-31', '2026-05-01', '2026-03-10')).toMatchObject({ observed: '2026-03-10', expected: '2026-08-07', earliest: '2026-08-02', latest: '2026-08-12', status: 'pregnant', day: 52 });
    // bélier encore présent mais saillie vue : la brebis est comptée gestante
    expect(gestation('2026-03-01', '2026-03-31', '2026-03-20', '2026-03-10').status).toBe('pregnant');
    // une date hors lutte est ignorée par le calcul
    expect(gestation('2026-03-01', '2026-03-31', '2026-05-01', '2026-02-01').expected).toBe('2026-08-13');
  });
});

describe('Luttes enregistrées et gestations en cours', () => {
  let app: any, admin: any, F: any;
  beforeAll(async () => { app = await setup(); admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'lutte@farm.org'); });
  afterAll(async () => { await pool.end(); });
  it('lutte bélier A × brebis B avec période, gestation listée puis close à la mise bas', async () => {
    const mk = async (o: any) => (await post(F, `/api/farms/${F.farmId}/animals`, { breed_code: 'BLACKBELLY', birth_date: '2023-01-01', ...o })).body.id;
    const ram = await mk({ internal_id: 'A', name: 'Bélier A', sex: 'M' }), ewe = await mk({ internal_id: 'B', name: 'Brebis B', sex: 'F' });
    const start = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10), end = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
    expect((await post(F, `/api/farms/${F.farmId}/repro`, { ewe_id: ewe, ram_id: ram, type: 'mating', date: end, end_date: start })).body.error).toBe('end_before_start');
    expect((await post(F, `/api/farms/${F.farmId}/repro`, { ewe_id: ewe, ram_id: ram, type: 'mating', date: start, end_date: end })).status).toBe(200);
    const g = (await F.get(`/api/farms/${F.farmId}/gestations`)).body;
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ ewe_name: 'Brebis B', ram_name: 'Bélier A', start, end, status: 'pregnant', day: 25 });
    expect((await F.get(`/api/farms/${F.farmId}/gestations?ewe=${ewe}`)).body).toHaveLength(1);
    // l'éleveur a vu la saillie : il précise le jour, la mise bas est recalculée depuis ce jour
    const iso = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const add150 = (d: string) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 150); return x.toISOString().slice(0, 10); };
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${g[0].id}`, { observed_date: iso(50) })).body.error).toBe('observed_outside_mating');
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${g[0].id}`, { observed_date: iso(5) })).body.error).toBe('observed_outside_mating');
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${g[0].id}`, { observed_date: iso(33) })).status).toBe(200);
    const g2 = (await F.get(`/api/farms/${F.farmId}/gestations`)).body[0];
    expect(g2).toMatchObject({ observed: iso(33), expected: add150(iso(33)), day: 33 });
    expect((await F.get(`/api/farms/${F.farmId}/history?record=${g[0].id}`)).body.filter((h: any) => h.action === 'update')).toHaveLength(1);
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${g[0].id}`, { observed_date: null })).body.observed_date).toBeNull();
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${g[0].id}`, { observed_date: iso(33) })).status).toBe(200);
    // saisie directe à l'enregistrement d'une lutte, refusée dans le futur
    const ewe2 = await mk({ internal_id: 'C', name: 'Brebis C', sex: 'F' });
    expect((await post(F, `/api/farms/${F.farmId}/repro`, { ewe_id: ewe2, type: 'mating', date: iso(3), observed_date: iso(-1) })).body.error).toBe('date_in_future');
    const m2 = (await post(F, `/api/farms/${F.farmId}/repro`, { ewe_id: ewe2, type: 'mating', date: iso(3), observed_date: iso(2) })).body;
    expect(m2.observed_date).toBeTruthy();
    expect((await F.get(`/api/farms/${F.farmId}/gestations?ewe=${ewe2}`)).body[0]).toMatchObject({ observed: iso(2), status: 'pregnant' });
    // lutte mal datée à l'époque : la saillie vue tombe hors de la période ; l'éleveur accepte d'ajuster la période
    const ewe3 = await mk({ internal_id: 'D', name: 'Brebis D', sex: 'F' });
    const m3 = (await post(F, `/api/farms/${F.farmId}/repro`, { ewe_id: ewe3, ram_id: ram, type: 'mating', date: iso(40), end_date: iso(10) })).body;
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${m3.id}`, { observed_date: iso(45) })).body.error).toBe('observed_outside_mating');
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${m3.id}`, { observed_date: iso(200), adjust_span: true })).body.error).toBe('mating_too_long');
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${m3.id}`, { observed_date: iso(-2), adjust_span: true })).body.error).toBe('date_in_future');
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${m3.id}`, { observed_date: iso(45), adjust_span: true })).body).toMatchObject({ observed_date: iso(45) });
    expect((await F.get(`/api/farms/${F.farmId}/gestations?ewe=${ewe3}`)).body[0]).toMatchObject({ start: iso(45), end: iso(10), observed: iso(45), expected: add150(iso(45)) });
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${m3.id}`, { observed_date: iso(5), adjust_span: true })).status).toBe(200);
    expect((await F.get(`/api/farms/${F.farmId}/gestations?ewe=${ewe3}`)).body[0]).toMatchObject({ start: iso(45), end: iso(5), observed: iso(5) });
    // constat de gestation positif puis mise bas : la gestation disparaît
    await post(F, `/api/farms/${F.farmId}/repro`, { ewe_id: ewe, type: 'pregnancy_check', date: new Date().toISOString().slice(0, 10), result: 'positif' });
    expect((await F.get(`/api/farms/${F.farmId}/gestations?ewe=${ewe}`)).body[0].confirmed).toBe(true);
    const lamb = (await post(F, `/api/farms/${F.farmId}/repro`, { ewe_id: ewe, type: 'lambing', date: new Date().toISOString().slice(0, 10), born_alive: 2 })).body;
    expect((await F.get(`/api/farms/${F.farmId}/gestations?ewe=${ewe}`)).body).toHaveLength(0);
    expect((await patch(F, `/api/farms/${F.farmId}/repro/${lamb.id}`, { observed_date: iso(20) })).body.error).toBe('not_a_mating');
  });
});

import { phases, currentPhase } from '../src/lib/gestation.js';
describe('Protocole de reproduction : phases', () => {
  it('lutte du 1er au 31 mars : préparation, lutte, 1er tiers, milieu, 6 dernières semaines, lactation', () => {
    const p = phases('2026-03-01', '2026-03-31');
    expect(p.list.map((x) => [x.key, x.from, x.to])).toEqual([
      ['prep', '2026-01-30', '2026-02-28'], ['mating', '2026-03-01', '2026-03-31'], ['early', '2026-04-01', '2026-05-05'],
      ['mid', '2026-05-06', '2026-07-01'], ['late', '2026-07-02', '2026-08-13'], ['lactation', '2026-08-14', '2026-10-08'],
    ]);
    expect(p.parasite_check).toEqual({ from: '2026-07-16', to: '2026-07-30' });
    expect(currentPhase(p.list, '2026-07-10')).toBe('late');
    expect(currentPhase(p.list, '2026-01-01')).toBeNull();
  });
});
