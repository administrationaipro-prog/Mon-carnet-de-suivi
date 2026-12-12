import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post } from './helpers.js';
import { ageFr } from '../src/lib/cessionPdf.js';

const today = new Date().toISOString().slice(0, 10);
const Y = Number(today.slice(0, 4));

describe('Registre des entrées et sorties, inventaire', () => {
  let F: any, base: string, ewe: string, ids: string[] = [], deadExit: any;
  beforeAll(async () => {
    const app = await setup(); const admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'registre@farm.org'); base = `/api/farms/${F.farmId}`;
    ewe = (await post(F, `${base}/animals`, { internal_id: 'E1', official_id: 'FR 972 0001', name: 'Perle', sex: 'F', birth_date: '2022-01-01' })).body.id;
    await post(F, `${base}/animals`, { internal_id: 'L1', name: 'Agneau', sex: 'M', birth_date: `${Y}-01-01`, dam_id: ewe });
    await post(F, `${base}/animals`, { internal_id: 'X1', sex: 'F' }); // ni naissance ni achat : « ajouté au carnet »
    const buy = { breed_code: 'BLACKBELLY', birth_date: `${Y - 2}-01-01`, origin: 'bought', entry_date: `${Y}-01-01` };
    const r = await post(F, `${base}/animals/batch`, { ...buy, sex: 'M', entry_from: 'GAEC Rivière', items: [{ internal_id: 'R1', official_id: 'FR 972 0090' }] });
    const b = await post(F, `${base}/animals/batch`, { ...buy, sex: 'F', items: [{ internal_id: '0101', official_id: 'FR 972 0101' }, { internal_id: '0102', official_id: 'FR 972 0102' }] });
    ids = [...r.body.ids, ...b.body.ids];
    await post(F, `${base}/animals/exit`, { ids: [ids[0]], kind: 'sale_breeding', date: today });
    deadExit = (await post(F, `${base}/animals/exit`, { ids: [ids[1]], kind: 'dead', date: today, death_cause: 'predator' })).body;
  });
  afterAll(async () => { await pool.end(); });

  it('mouvements de l’année, effectif cohérent, éléments à compléter', async () => {
    const r = (await F.get(`${base}/register?year=${Y}`)).body;
    expect(r).toMatchObject({ year: Y, opening: 1, entries: 5, exits: 2, closing: 4 });
    expect(r.opening + r.entries - r.exits).toBe(r.closing);
    expect(r.summary).toMatchObject({ birth: 1, purchase: 3, registered: 1, sale_breeding: 1, dead: 1 });
    const purchases = r.moves.filter((m: any) => m.kind === 'purchase');
    expect(purchases.map((m: any) => m.n).sort()).toEqual([1, 2]);
    expect(purchases.find((m: any) => m.n === 1).party).toBe('GAEC Rivière');
    expect(r.moves.find((m: any) => m.kind === 'birth').dam).toBe('Perle');
    expect(r.moves.find((m: any) => m.kind === 'dead').cause).toBe('predator');
    expect(r.todo.purchase_no_seller).toHaveLength(2);
    expect(r.todo.sale_no_buyer).toHaveLength(1);
    expect(r.todo.no_date).toHaveLength(1);
    expect(r.todo.no_tag.map((a: any) => a.internal_id).sort()).toEqual(['L1', 'X1']);
    const prev = (await F.get(`${base}/register?year=${Y - 1}`)).body;
    expect(prev).toMatchObject({ opening: 1, entries: 0, exits: 0, closing: 1 });
    expect((await F.get(`${base}/register?year=${Y + 1}`)).body.error).toBe('invalid_year');
  });

  it('inventaire à une date : catégories d’après âge, sexe et mises bas', async () => {
    const i = (await F.get(`${base}/register/inventory?date=${Y}-01-02`)).body;
    expect(i.ovine).toMatchObject({ ewes: 3, lambs: 1, rams: 1, ewe_lambs: 0, total: 5 }); // X1, ajouté aujourd'hui, n'est pas encore là
    const j = (await F.get(`${base}/register/inventory?date=${Y - 1}-06-01`)).body;
    expect(j).toMatchObject({ total: 1, ovine: { ewes: 1 } });
    expect((await F.get(`${base}/register/inventory?date=nope`)).body.error).toBe('date_iso');
  });

  it('PDF et CSV', async () => {
    const p = await F.get(`${base}/register/moves.pdf?year=${Y}`);
    expect(p.status).toBe(200); expect(p.headers['content-type']).toContain('application/pdf');
    const q = await F.get(`${base}/register/inventory.pdf?date=${today}`);
    expect(q.status).toBe(200);
    const c = await F.get(`${base}/register/moves.csv?year=${Y}`);
    expect(c.text).toContain('GAEC Rivière');
    expect(c.text.split('\r\n').filter(Boolean)).toHaveLength(1 + 7);
  });

  it('« Annuler » une sortie : l’animal revient, la cause de mort versée à la santé est retirée', async () => {
    expect(deadExit.health_ids).toHaveLength(1);
    const r = await post(F, `${base}/animals/exit/undo`, { ids: [ids[1]], health_ids: deadExit.health_ids });
    expect(r.body).toEqual({ restored: 1 });
    const a = (await F.get(`${base}/animals/${ids[1]}`)).body;
    expect(a).toMatchObject({ status: 'active', exit_date: null, death_cause: null });
    expect(a.health.filter((h: any) => h.id === deadExit.health_ids[0])).toHaveLength(0);
    expect((await post(F, `${base}/animals/exit/undo`, { ids: [ids[1]] })).body.error).toBe('animal_active');
    expect((await F.get(`${base}/register?year=${Y}`)).body.exits).toBe(1);
  });
  it('fiche de cession : PDF par animal, parties choisies, contrôles', async () => {
    await post(F, `${base}/health`, { animal_id: ids[0], date: today, type: 'treatment', treatment_kind: 'dewormer', product: 'Cydectine', withdrawal_days: 14, treatment: 'Vermifuge' });
    const one = await F.get(`${base}/register/cession.pdf?ids=${ids[0]}&s=identity,origin,growth,repro,health,price&buyer=GAEC%20des%20Mornes&msg=Calme`);
    expect(one.status).toBe(200);
    expect(one.headers['content-type']).toContain('application/pdf');
    expect(one.headers['content-disposition']).toContain('fiche-cession-FR-972-0090.pdf');
    const two = await F.get(`${base}/register/cession.pdf?ids=${ids[0]},${ewe}`);
    expect(two.status).toBe(200);
    expect(two.headers['content-disposition']).toContain('fiche-cession-2-animaux.pdf');
    expect((await F.get(`${base}/register/cession.pdf?ids=nope`)).body.error).toBe('invalid_ids');
    expect((await F.get(`${base}/register/cession.pdf?ids=00000000-0000-4000-8000-000000000000`)).status).toBe(404);
  });

  it('âge en clair sur la fiche', () => {
    expect(ageFr('2024-03-14', '2026-12-08')).toBe('2 ans 8 mois');
    expect(ageFr('2026-11-20', '2026-12-08')).toBe('18 j');
    expect(ageFr('2026-06-01', '2026-12-08')).toBe('6 mois');
    expect(ageFr(null, '2026-12-08')).toBeNull();
  });
  it('animal sorti : plus de pesée attendue ni en retard sur sa fiche', async () => {
    const born = new Date(Date.now() - 100 * 86400000).toISOString().slice(0, 10);
    const id = (await post(F, `${base}/animals`, { internal_id: 'J1', sex: 'F', birth_date: born })).body.id;
    const before = (await F.get(`${base}/animals/${id}`)).body.growth.schedule;
    expect(before.overdue.length + (before.next ? 1 : 0)).toBeGreaterThan(0);
    await post(F, `${base}/animals/exit`, { ids: [id], kind: 'sale_breeding', date: today, buyer: 'M. Joseph' });
    expect((await F.get(`${base}/animals/${id}`)).body.growth.schedule).toEqual({ next: null, overdue: [] });
  });
});
