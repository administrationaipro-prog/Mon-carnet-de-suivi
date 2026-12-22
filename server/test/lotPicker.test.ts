import { describe, it, expect, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, put, patch } from './helpers.js';

describe('Changer de lot ou de parcelle depuis la fiche', () => {
  afterAll(async () => { await pool.end(); });
  it('les lots disent s’ils sont au pré ; une parcelle libre reçoit un nouveau lot et ses animaux', async () => {
    const app = await setup(); const admin = await makeAdmin(app); const F = await approvedFarmer(app, admin, 'lotpicker@farm.org'); const base = `/api/farms/${F.farmId}`;
    const barn = (await post(F, `${base}/lots`, { name: 'Bergerie' })).body.id;
    const a = (await post(F, `${base}/animals`, { internal_id: 'LP1', sex: 'F', lot_id: barn })).body.id;
    const parcel = (await post(F, `${base}/parcels`, { name: 'Savane', area_ha: 1.5, occupation: 'free' })).body;
    let lots = (await F.get(`${base}/lots`)).body;
    expect(lots.find((l: any) => l.id === barn)).toMatchObject({ animals: 1, pasture: false });
    // « Créer un lot ici » : lot au nom de la parcelle, animal déplacé, parcelle occupée → lot au pré
    const nl = (await post(F, `${base}/lots`, { name: 'Savane' })).body.id;
    expect((await patch(F, `${base}/animals/lot`, { ids: [a], lot_id: nl })).body.updated).toBe(1);
    expect((await put(F, `${base}/parcels/${parcel.id}`, { name: 'Savane', area_ha: 1.5, notes: null, occupation: 'occupied', lot_id: nl })).status).toBe(200);
    lots = (await F.get(`${base}/lots`)).body;
    expect(lots.find((l: any) => l.id === nl)).toMatchObject({ animals: 1, pasture: true });
    expect(lots.find((l: any) => l.id === barn)).toMatchObject({ animals: 0 });
    expect((await F.get(`${base}/animals/${a}/ration`)).body.status).toBe('pasture');
    // sans lot : la fiche le dit
    await patch(F, `${base}/animals/lot`, { ids: [a], lot_id: null });
    expect((await F.get(`${base}/animals/${a}/ration`)).body.status).toBe('no_lot');
    expect((await F.get(`${base}/feeding/today`)).body.no_lot).toBe(1);
  });
});
