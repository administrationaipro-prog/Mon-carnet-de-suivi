import { describe, it, expect, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, put } from './helpers.js';
import { FORAGES, forageOf, grassQuality } from '../src/lib/forages.js';
import { FEED_VALUES } from '../src/lib/feedValues.js';

const iso = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

describe('Herbes des Antilles (repères INRA – Cemagref 2003)', () => {
  it('qualité selon l’âge de repousse : interpolée, bornée, classe de l’âge mesuré le plus proche', () => {
    const pg = forageOf('pangola')!;
    expect(grassQuality(pg, 32)).toEqual({ days: 32, ufl: 0.72, mat: 112, cls: 1, zone: 'peak' });
    expect(grassQuality(pg, 19)).toMatchObject({ ufl: 0.73, mat: 121, zone: 'young' }); // plus jeune que 4 semaines : valeurs de 4 semaines
    expect(grassQuality(pg, 42)).toMatchObject({ ufl: 0.68, mat: 90, cls: 3, zone: 'declining' });
    expect(grassQuality(pg, 120)).toMatchObject({ ufl: 0.64, mat: 57, cls: 4 });
    expect(grassQuality(forageOf('petitfoin')!, 51)).toMatchObject({ ufl: 0.62, mat: 106, cls: 3, zone: 'old' });
    expect(grassQuality(forageOf('bhum')!, 70)).toMatchObject({ ufl: 0.73, mat: 91 }); // dernier âge mesuré : 7 semaines
    expect(grassQuality(forageOf('para')!, 30)).toBeNull(); // pas de valeurs dans la source
    for (const f of FORAGES) if (f.points) {
      expect(f.points.map((x) => x.w)).toEqual([...f.points.map((x) => x.w)].sort((a, b) => a - b));
      expect(f.ms).not.toBeNull();
    }
  });

  it('catalogue des aliments : fourrages frais aux valeurs de Martinique (6 semaines) avec les âges de coupe', () => {
    const v = (code: string) => FEED_VALUES.find((x) => x.code === code)!;
    expect(v('F_PANGOLA')).toMatchObject({ ms: 21, ufl: 0.68, mat: 90, src: 'antilles' });
    expect(v('F_PANGOLA').ages).toEqual([{ w: 4, ufl: 0.73, mat: 121 }, { w: 6, ufl: 0.68, mat: 90 }, { w: 12, ufl: 0.64, mat: 57 }]);
    expect(v('F_BHUM')).toMatchObject({ ufl: 0.77, mat: 99 });
    expect(v('F_GLYR')).toMatchObject({ ufl: 0.84, mat: 264 });
    expect(v('F_POIS').est).toEqual(['ufl']);
    expect(new Set(FEED_VALUES.map((x) => x.code)).size).toBe(FEED_VALUES.length);
  });
});

describe('Herbe d’une parcelle et passage', () => {
  afterAll(async () => { await pool.end(); });
  it('herbe enregistrée, refusée si inconnue, gardée par une modification ; charge du passage', async () => {
    const app = await setup(); const admin = await makeAdmin(app); const F = await approvedFarmer(app, admin, 'herbes@farm.org'); const base = `/api/farms/${F.farmId}`;
    expect((await F.get('/api/ref/forages')).body.find((f: any) => f.key === 'star').small).toBe('no');
    const pid = (await post(F, `${base}/parcels`, { name: 'Morne Rouge', area_ha: 0.5, herb: 'pangola' })).body.id;
    expect((await post(F, `${base}/parcels`, { name: 'X', herb: 'gazon' })).status).toBe(400);
    // une modification sans « herb » garde l'herbe
    await put(F, `${base}/parcels/${pid}`, { name: 'Morne Rouge', area_ha: 0.5, occupation: 'rest', rest_since: iso(10) });
    let p = (await F.get(`${base}/parcels`)).body.find((x: any) => x.id === pid);
    expect(p).toMatchObject({ herb: 'pangola', rest_days: 10 });
    expect((await put(F, `${base}/parcels/${pid}/herb`, { herb: 'petitfoin' })).body.herb).toBe('petitfoin');
    expect((await put(F, `${base}/parcels/${pid}/herb`, { herb: null })).body.herb).toBeNull();
    expect((await put(F, `${base}/parcels/${pid}/herb`, { herb: 'pangola' })).status).toBe(200);

    expect((await F.get(`${base}/parcels/${pid}/grazing`)).body.pass).toBeNull();
    const lot = (await post(F, `${base}/lots`, { name: 'Brebis' })).body.id;
    const ids: string[] = [];
    for (const i of [1, 2, 3]) ids.push((await post(F, `${base}/animals`, { internal_id: `H${i}`, sex: 'F', breed_code: 'BLACKBELLY', birth_date: '2022-01-01', lot_id: lot })).body.id);
    await post(F, `${base}/animals/${ids[0]}/weighings`, { date: iso(20), weight_kg: 40 });
    await post(F, `${base}/animals/${ids[1]}/weighings`, { date: iso(20), weight_kg: 50 });
    expect((await post(F, `${base}/feeding/plans/${lot}/pasture`, { pasture: true, parcel_id: pid, date: iso(4) })).status).toBe(200);
    let g = (await F.get(`${base}/parcels/${pid}/grazing`)).body.pass;
    // 3 brebis, 2 pesées (moyenne 45 kg) → 135 kg ; 0,5 ha → 270 kg / ha ; 5 jours (aujourd'hui compris)
    expect(g).toMatchObject({ lot_name: 'Brebis', current: true, days: 5, heads: 3, weighed: 2, live_kg: 135, kg_ha: 270, heads_ha: 6 });
    // retour en bergerie : le dernier passage reste visible
    await post(F, `${base}/feeding/plans/${lot}/pasture`, { pasture: false, date: iso(1) });
    g = (await F.get(`${base}/parcels/${pid}/grazing`)).body.pass;
    expect(g).toMatchObject({ current: false, start: iso(4), end: iso(2), days: 3, heads: 3 });
    p = (await F.get(`${base}/parcels`)).body.find((x: any) => x.id === pid);
    expect(p).toMatchObject({ herb: 'pangola', occupation: 'rest', rest_days: 1 });
  });
});
