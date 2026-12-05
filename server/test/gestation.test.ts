import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { gestation } from '../src/lib/gestation.js';
import { setup, makeAdmin, approvedFarmer, post } from './helpers.js';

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
    // constat de gestation positif puis mise bas : la gestation disparaît
    await post(F, `/api/farms/${F.farmId}/repro`, { ewe_id: ewe, type: 'pregnancy_check', date: new Date().toISOString().slice(0, 10), result: 'positif' });
    expect((await F.get(`/api/farms/${F.farmId}/gestations`)).body[0].confirmed).toBe(true);
    await post(F, `/api/farms/${F.farmId}/repro`, { ewe_id: ewe, type: 'lambing', date: new Date().toISOString().slice(0, 10), born_alive: 2 });
    expect((await F.get(`/api/farms/${F.farmId}/gestations`)).body).toHaveLength(0);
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
