import { describe, it, expect } from 'vitest';
import { setup, makeAdmin, approvedFarmer, post, put } from './helpers.js';
import { litterOf, pastureLoad } from '../src/lib/litter.js';

const iso = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

describe('charge de la parcelle et litière au retour du pré (calcul)', () => {
  it('litière comptée depuis le retour du pré s’il est plus récent que le nettoyage', () => {
    const box = [{ id: 'a', label: 'A', age_days: 900, since: '2026-12-13' }, { id: 'b', label: 'B', age_days: 900 }];
    const l = litterOf(box, { date: '2026-11-20', kind: 'bedding' }, null, '2026-12-14')!;
    // A : 1 jour depuis son retour ; B : 24 jours depuis le paillage
    expect(l.per_animal.find((x) => x.id === 'a')!.kg).toBe(2);
    expect(l.per_animal.find((x) => x.id === 'b')!.kg).toBe(48);
    expect(l).toMatchObject({ returned: '2026-12-13', days: 24, pct: 100 });
    const only = litterOf([{ id: 'a', label: 'A', age_days: 900, since: '2026-12-13' }], { date: '2026-11-20', kind: 'bedding' }, null, '2026-12-14')!;
    expect(only).toMatchObject({ pct: 14, level: 'clean' });
    // jamais nettoyé mais rentré hier : on sait compter
    expect(litterOf([{ id: 'a', label: 'A', age_days: 900, since: '2026-12-13' }], null, null, '2026-12-14')!.level).toBe('clean');
  });
  it('charge par hectare, ou par jours si la surface manque', () => {
    const herd = Array.from({ length: 12 }, (_, i) => ({ id: `e${i}`, label: `E${i}`, age_days: 900 }));
    expect(pastureLoad(herd, 7, 1)).toMatchObject({ heads: 12, heads_ha: 12, kg: 168, kg_ha: 168, pct: 100, basis: 'area', level: 'very_dirty' });
    expect(pastureLoad(herd, 7, 4)).toMatchObject({ heads_ha: 3, kg_ha: 42, pct: 25, level: 'clean' });
    expect(pastureLoad(herd, 3, null)).toMatchObject({ basis: 'days', pct: 43, kg_ha: null });
    expect(pastureLoad(herd, null, 1)).toMatchObject({ pct: null, level: 'unknown' });
  });
});

describe('pâturage : changer de parcelle, parcelles et alimentation d’accord', () => {
  it('changement en une fois, parcelle occupée refusée, synchro depuis les parcelles', async () => {
    const app = await setup(); const admin = await makeAdmin(app); const F = await approvedFarmer(app, admin, 'pature@farm.org'); const base = `/api/farms/${F.farmId}`;
    const lotA = (await post(F, `${base}/lots`, { name: 'Brebis' })).body.id;
    const lotB = (await post(F, `${base}/lots`, { name: 'Antenaises' })).body.id;
    for (const [i, lot] of [[1, lotA], [2, lotA], [3, lotB]] as const) await post(F, `${base}/animals`, { internal_id: `P${i}`, sex: 'F', breed_code: 'BLACKBELLY', birth_date: '2022-01-01', lot_id: lot });
    const p1 = (await post(F, `${base}/parcels`, { name: 'Savane', area_ha: 0.5 })).body.id;
    const p2 = (await post(F, `${base}/parcels`, { name: 'Bas-fond', area_ha: 1, occupation: 'rest', rest_since: iso(40) })).body.id;
    expect((await post(F, `${base}/feeding/plans/${lotA}/pasture`, { pasture: true, parcel_id: p1, date: iso(4) })).status).toBe(200);
    // un autre lot ne peut pas aller sur une parcelle occupée
    const busy = await post(F, `${base}/feeding/plans/${lotB}/pasture`, { pasture: true, parcel_id: p1 });
    expect(busy.status).toBe(409); expect(busy.body.error).toBe('parcel_occupied');
    let sc = (await F.get(`${base}/animals/scene`)).body;
    const pa = sc.pasture.find((x: any) => x.lot_id === lotA);
    // 2 brebis × 2 kg × 4 jours / 0,5 ha = 32 kg/ha → 19 %
    expect(pa).toMatchObject({ parcel_name: 'Savane', days: 5, heads: 2, heads_ha: 4, kg: 16, kg_ha: 32, pct: 19, basis: 'area', level: 'clean' });
    expect(sc.parcels.find((x: any) => x.id === p2)).toMatchObject({ occupation: 'rest', rest_days: 40 });
    // changer de parcelle : Savane au repos aujourd'hui, Bas-fond occupé
    expect((await post(F, `${base}/feeding/plans/${lotA}/move`, { parcel_id: p1 })).status).toBe(409);
    expect((await post(F, `${base}/feeding/plans/${lotA}/move`, { parcel_id: p2 })).status).toBe(200);
    sc = (await F.get(`${base}/animals/scene`)).body;
    expect(sc.pasture.find((x: any) => x.lot_id === lotA)).toMatchObject({ parcel_name: 'Bas-fond', days: 1, pct: 0 });
    expect(sc.parcels.find((x: any) => x.id === p1)).toMatchObject({ occupation: 'rest', rest_days: 0 });
    // depuis la page des parcelles : occuper Savane avec le lot B le met au pré
    expect((await put(F, `${base}/parcels/${p1}`, { name: 'Savane', area_ha: 0.5, occupation: 'occupied', lot_id: lotB })).status).toBe(200);
    sc = (await F.get(`${base}/animals/scene`)).body;
    expect(sc.pasture.find((x: any) => x.lot_id === lotB)).toMatchObject({ parcel_name: 'Savane', days: 1 });
    expect(sc.animals.find((a: any) => a.label === 'P3').place).toBe('pasture');
    // libérer Bas-fond : le lot A rentre, la parcelle est au repos datée comme demandé
    expect((await put(F, `${base}/parcels/${p2}`, { name: 'Bas-fond', area_ha: 1, occupation: 'rest', rest_since: iso(0) })).status).toBe(200);
    sc = (await F.get(`${base}/animals/scene`)).body;
    expect(sc.animals.filter((a: any) => a.lot_id === lotA).every((a: any) => a.place === 'box')).toBe(true);
    // la litière du lot A compte depuis son retour (aujourd'hui), même sans nettoyage enregistré
    expect(sc.litter).toMatchObject({ box_count: 2, returned: iso(0), pct: 0, level: 'clean' });
  });
});
