import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, put, del } from './helpers.js';
import { backfillDerivedLambings } from '../src/lib/derivedLambings.js';

const iso = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

describe('Mises bas déduites des fiches d’agneaux', () => {
  let app: any, admin: any, F: any, base: string, eve: string, adam: string;
  const lambings = async (ewe: string) => ((await F.get(`${base}/animals/${ewe}`)).body.repro as any[])
    .filter((r) => r.type === 'lambing').sort((a, b) => a.date.localeCompare(b.date));
  const mk = async (o: any) => (await post(F, `${base}/animals`, { breed_code: 'BLACKBELLY', ...o })).body;
  beforeAll(async () => {
    app = await setup(); admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'meres@farm.org'); base = `/api/farms/${F.farmId}`;
    eve = (await mk({ internal_id: 'EVE', name: 'Ève', sex: 'F', birth_date: '2021-01-01' })).id;
    adam = (await mk({ internal_id: 'ADAM', name: 'Adam', sex: 'M', birth_date: '2020-01-01' })).id;
  });
  afterAll(async () => { await pool.end(); });

  it('la fiche de Marie (mère Ève) crée la mise bas d’Ève ; le jumeau la complète', async () => {
    const marie = await mk({ internal_id: 'MARIE', name: 'Marie', sex: 'F', birth_date: iso(100), dam_id: eve, sire_id: adam });
    let l = await lambings(eve);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ date: iso(100), born_alive: 1, ram_id: adam, derived: true, note: 'Marie' });
    await mk({ internal_id: 'PAUL', name: 'Paul', sex: 'M', birth_date: iso(99), dam_id: eve });
    l = await lambings(eve);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ born_alive: 2, note: 'Marie, Paul' });
    // carrières (Reproduction → Carrières) et onglet Carrière comptent la même mise bas
    const car = (await F.get(`${base}/repro/careers`)).body.find((x: any) => x.id === eve);
    expect(car).toMatchObject({ n_lambings: 1, born_total: 2 });
    expect((await F.get(`${base}/repro/ewes/${eve}/career`)).body.career.n_lambings).toBe(1);
    // Marie corrigée : née un an plus tôt → deux mises bas
    const full = (await F.get(`${base}/animals/${marie.id}`)).body;
    expect((await put(F, `${base}/animals/${marie.id}`, { ...pick(full), birth_date: iso(465) })).status).toBe(200);
    l = await lambings(eve);
    expect(l.map((x) => [x.date, x.born_alive])).toEqual([[iso(465), 1], [iso(99), 1]]);
  });

  it('une mise bas notée par l’éleveur l’emporte ; supprimée, la mise bas déduite revient', async () => {
    const manual = (await post(F, `${base}/repro`, { ewe_id: eve, type: 'lambing', date: iso(464), born_alive: 2, born_dead: 1 })).body;
    let l = await lambings(eve);
    expect(l.map((x) => [x.date, x.derived])).toEqual([[iso(464), false], [iso(99), true]]);
    expect(l[0].born_alive).toBe(2);
    expect((await del(F, `${base}/repro/${manual.id}`)).status).toBe(204);
    l = await lambings(eve);
    expect(l.map((x) => [x.date, x.derived])).toEqual([[iso(465), true], [iso(99), true]]);
  });

  it('mère changée ou fiche supprimée : la mise bas déduite suit', async () => {
    const paul = (await F.get(`${base}/animals?q=PAUL`)).body.find((a: any) => a.internal_id === 'PAUL');
    const full = (await F.get(`${base}/animals/${paul.id}`)).body;
    expect((await put(F, `${base}/animals/${paul.id}`, { ...pick(full), dam_id: null })).status).toBe(200);
    expect((await lambings(eve)).map((x) => x.date)).toEqual([iso(465)]);
    expect((await del(F, `${base}/animals/${paul.id}?reason=test`)).status).toBe(204);
  });

  it('rattrapage des fiches saisies avant : la mise bas manquante est créée une fois', async () => {
    const lise = (await mk({ internal_id: 'LISE', name: 'Lise', sex: 'F', birth_date: '2021-06-01' })).id;
    await pool.query('alter table animals disable trigger animals_lambing_sync');
    await mk({ internal_id: 'ZOE', name: 'Zoé', sex: 'F', birth_date: iso(300), dam_id: lise });
    await pool.query('alter table animals enable trigger animals_lambing_sync');
    expect(await lambings(lise)).toHaveLength(0);
    expect(await backfillDerivedLambings()).toBeGreaterThan(0);
    expect((await lambings(lise)).map((x) => [x.date, x.born_alive, x.derived])).toEqual([[iso(300), 1, true]]);
    expect(await backfillDerivedLambings()).toBe(0); // déjà fait
    // un autre élevage ne voit rien
    const G = await approvedFarmer(app, admin, 'autre-meres@farm.org');
    expect((await G.get(`${base}/animals/${lise}`)).status).toBe(404);
  });
});

function pick(a: any) {
  const keys = ['internal_id', 'official_id', 'name', 'sex', 'birth_date', 'breed_code', 'status', 'sire_id', 'dam_id', 'lot_id', 'notes'];
  return Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));
}

describe('Mise bas déduite : pas de suppression directe', () => {
  it('se corrige depuis la fiche de l’agneau', async () => {
    const app = await setup(); const admin = await makeAdmin(app); const F = await approvedFarmer(app, admin, 'deduite@farm.org'); const base = `/api/farms/${F.farmId}`;
    const ewe = (await post(F, `${base}/animals`, { internal_id: 'E', sex: 'F', breed_code: 'BLACKBELLY' })).body.id;
    await post(F, `${base}/animals`, { internal_id: 'K', sex: 'M', breed_code: 'BLACKBELLY', birth_date: iso(20), dam_id: ewe });
    const ev = ((await F.get(`${base}/animals/${ewe}`)).body.repro as any[]).find((r) => r.derived);
    expect((await del(F, `${base}/repro/${ev.id}`)).body.error).toBe('derived_lambing');
  });
});
