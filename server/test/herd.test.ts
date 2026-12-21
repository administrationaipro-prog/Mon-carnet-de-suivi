import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, patch, put, del } from './helpers.js';

const iso = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

describe('Mon cheptel : liste enrichie, ajout groupé, lot groupé, sortie', () => {
  let app: any, admin: any, F: any, base: string, perle: string, ram: string, lamb: string, lot: string;
  const mk = async (o: any) => (await post(F, `${base}/animals`, { breed_code: 'BLACKBELLY', birth_date: '2022-01-01', ...o })).body.id;
  beforeAll(async () => {
    app = await setup(); admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'herd@farm.org'); base = `/api/farms/${F.farmId}`;
    perle = await mk({ internal_id: '0042', official_id: 'FR 972 0042', name: 'Perle', sex: 'F' });
    ram = await mk({ internal_id: 'R1', name: 'Bélier', sex: 'M' });
    lamb = await mk({ internal_id: 'PERLE-1', name: 'Perle-1', sex: 'M', birth_date: iso(20), dam_id: perle });
    lot = (await post(F, `${base}/lots`, { name: 'Brebis pleines' })).body.id;
  });

  it('catégories, mère des agneaux, pastilles « à faire » triées par urgence', async () => {
    await post(F, `${base}/health`, { animal_id: perle, date: iso(2), type: 'treatment', product: 'Produit X', withdrawal_days: 28 });
    await post(F, `${base}/health`, { animal_id: perle, date: iso(1), type: 'observation', severity: 'watch', body_zone: 'legs' });
    const r = (await F.get(`${base}/animals/herd`)).body;
    expect(r.counts).toMatchObject({ total: 3, ewe: 1, ram: 1, young: 1, goat: 0 });
    const p = r.animals.find((a: any) => a.id === perle);
    expect(p.badges.map((b: any) => b.kind)).toEqual(['withdrawal', 'watch']);
    const l = r.animals.find((a: any) => a.id === lamb);
    expect(l).toMatchObject({ category: 'young', dam_name: 'Perle', age_days: 20 });
    expect(l.badges.map((b: any) => b.kind)).toContain('tag');
    expect(r.todo).toMatchObject({ tag: 1, watch: 1, withdrawal: 1 });
  });

  it('ajout groupé : série de boucles, doublons refusés, âge approximatif', async () => {
    const items = ['0101', '0102', '0103'].map((n) => ({ internal_id: n, official_id: `FR 972 ${n}` }));
    const body = { sex: 'F', breed_code: 'BLACKBELLY', birth_date: iso(730), birth_date_approx: true, lot_id: lot, origin: 'bought', entry_date: iso(0), entry_from: 'GAEC Rivière', items };
    const r = await post(F, `${base}/animals/batch`, body);
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(3);
    const a = (await F.get(`${base}/animals/${r.body.ids[0]}`)).body;
    expect(a).toMatchObject({ origin: 'bought', entry_from: 'GAEC Rivière', birth_date_approx: true, lot_id: lot });
    const again = await post(F, `${base}/animals/batch`, { ...body, items: [{ internal_id: '0103' }, { internal_id: '0104' }] });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: 'internal_id_taken', details: { ids: ['0103'] } });
    expect((await post(F, `${base}/animals/batch`, { ...body, items: [{ internal_id: 'X' }, { internal_id: 'X' }] })).body.error).toBe('internal_id_duplicate');
    expect((await post(F, `${base}/animals/batch`, { ...body, entry_date: iso(1000), items: [{ internal_id: 'Y' }] })).body.error).toBe('entry_before_birth');
    expect((await F.get(`${base}/animals?q=0104`)).body).toHaveLength(0);
  });

  it('changer de lot plusieurs animaux, avec historique', async () => {
    const r = await patch(F, `${base}/animals/lot`, { ids: [perle, ram], lot_id: lot });
    expect(r.body).toEqual({ updated: 2 });
    const h = (await F.get(`${base}/animals/herd`)).body.animals.find((a: any) => a.id === perle);
    expect(h).toMatchObject({ lot_id: lot, lot_name: 'Brebis pleines' });
    expect((await patch(F, `${base}/animals/lot`, { ids: [perle], lot_id: null })).body).toEqual({ updated: 1 });
  });

  it('sortie : boucherie bloquée pendant le délai d’attente, mort avec cause versée à la santé', async () => {
    let r = await post(F, `${base}/animals/exit`, { ids: [perle], kind: 'sale_slaughter', date: iso(0), buyer: 'Boucherie Joseph', price: 280 });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('withdrawal_active');
    expect(r.body.details.animals[0]).toMatchObject({ id: perle, animal: 'Perle' });
    r = await post(F, `${base}/animals/exit`, { ids: [perle], kind: 'sale_breeding', date: iso(0), buyer: 'GAEC Voisin', price: 300 });
    expect(r.body).toMatchObject({ exited: 1 });
    const a = (await F.get(`${base}/animals/${perle}`)).body;
    expect(a).toMatchObject({ status: 'sold', exit_kind: 'sale_breeding', exit_buyer: 'GAEC Voisin', exit_price: 300 });
    expect((await post(F, `${base}/animals/exit`, { ids: [perle], kind: 'dead', date: iso(0) })).body.error).toBe('animal_not_active');
    expect((await post(F, `${base}/animals/exit`, { ids: [lamb], kind: 'dead', date: iso(30) })).body.error).toBe('exit_before_birth');
    r = await post(F, `${base}/animals/exit`, { ids: [lamb], kind: 'dead', date: iso(0), death_cause: 'predator' });
    expect(r.status).toBe(200);
    const l = (await F.get(`${base}/animals/${lamb}`)).body;
    expect(l).toMatchObject({ status: 'dead', death_cause: 'predator' });
    expect(l.health[0]).toMatchObject({ type: 'observation', symptoms: expect.stringContaining('prédateur') });
    expect(l.health[0].resolved_at).not.toBeNull();
    const out = (await F.get(`${base}/animals/herd?exited=1`)).body;
    expect(out.animals.map((x: any) => x.id).sort()).toEqual([perle, lamb].sort());
    // retour dans le cheptel par la fiche : la sortie précise est effacée
    const cur = (await F.get(`${base}/animals/${perle}`)).body;
    await put(F, `${base}/animals/${perle}`, { ...cur, status: 'active', exit_date: null, exit_reason: null, birth: null });
    expect((await F.get(`${base}/animals/${perle}`)).body).toMatchObject({ status: 'active', exit_kind: null, exit_buyer: null });
  });
});

afterAll(async () => { await pool.end(); });

describe('Races et croisements', () => {
  let app: any, admin: any, F: any, base: string;
  beforeAll(async () => { app = await setup(); admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'breeds@farm.org'); base = `/api/farms/${F.farmId}`; });

  it('nouvelles races ovines et caprines, avec leur espèce', async () => {
    const b = (await F.get('/api/ref/breeds')).body;
    const by = new Map(b.map((x: any) => [x.code, x]));
    expect(by.get('TEXEL')).toMatchObject({ label_fr: 'Texel', species: 'ovine', grp: 'wool' });
    expect(by.get('TYPE_SM')).toMatchObject({ label_fr: 'Type Saint-Martin (fauve uni)', species: 'ovine', grp: 'local' });
    expect(by.get('C_BOER')).toMatchObject({ label_fr: 'Boer', species: 'caprine' });
    expect(by.get('USUM')).toMatchObject({ label_fr: 'Usum', species: 'ovine', grp: 'hair', is_cross: false });
    expect(by.get('BLACKBELLY').label_fr).toBe('Barbados Blackbelly');
    expect(by.get('UNKNOWN').species).toBe('both');
    expect(b.filter((x: any) => x.species === 'caprine')).toHaveLength(23);
  });

  it('croisement à plusieurs races : code connu ou « autre croisement », espèce contrôlée', async () => {
    let r = await post(F, `${base}/animals`, { internal_id: 'X1', sex: 'F', breed_mix: ['ILE_DE_FRANCE', 'BLACKBELLY'] });
    expect(r.body).toMatchObject({ breed_code: 'BB_X_IDF' });
    r = await post(F, `${base}/animals`, { internal_id: 'X2', sex: 'M', breed_mix: ['BLACKBELLY', 'TEXEL', 'SUFFOLK'] });
    expect(r.status).toBe(200);
    const x2 = (await F.get(`${base}/animals/${r.body.id}`)).body;
    expect(x2).toMatchObject({ breed_code: 'CROSS_OTHER', breed_mix: ['BLACKBELLY', 'TEXEL', 'SUFFOLK'] });
    expect((await F.get(`${base}/animals/herd`)).body.animals.find((a: any) => a.id === r.body.id).breed_fr).toBe('Barbados Blackbelly × Texel × Suffolk');
    expect((await post(F, `${base}/animals`, { internal_id: 'X3', sex: 'F', breed_mix: ['TEXEL'] })).body).toMatchObject({ breed_code: 'TEXEL' });
    expect((await post(F, `${base}/animals`, { internal_id: 'X4', sex: 'F', breed_code: 'C_BOER' })).body.error).toBe('breed_species_mismatch');
    expect((await post(F, `${base}/animals`, { internal_id: 'X5', sex: 'F', species: 'caprine', breed_mix: ['C_BOER', 'C_SAANEN'] })).body.breed_code).toBe('CROSS_OTHER');
    expect((await post(F, `${base}/animals`, { internal_id: 'X6', sex: 'F', breed_mix: ['TEXEL', 'NOPE'] })).body.error).toBe('unknown_breed');
    // ajout groupé avec croisement
    const g = await post(F, `${base}/animals/batch`, { sex: 'F', breed_mix: ['MARTINIK', 'DORPER'], items: [{ internal_id: 'G1' }] });
    expect((await F.get(`${base}/animals/${g.body.ids[0]}`)).body.breed_mix).toEqual(['MARTINIK', 'DORPER']);
  });

  it('mise bas : la race de l’agneau est déduite des parents (croisement)', async () => {
    const ram = (await post(F, `${base}/animals`, { internal_id: 'TITAN', sex: 'M', breed_code: 'TEXEL', birth_date: '2022-01-01' })).body.id;
    const ewe = (await post(F, `${base}/animals`, { internal_id: 'PERLE', sex: 'F', breed_code: 'BLACKBELLY', birth_date: '2022-01-01' })).body.id;
    const r = await post(F, `${base}/repro/lambing`, { ewe_id: ewe, ram_id: ram, date: iso(1), lambs: [{ sex: 'F' }] });
    expect(r.status).toBe(200);
    const lamb = (await F.get(`${base}/animals/${r.body.lambs[0].id}`)).body;
    expect(lamb).toMatchObject({ breed_code: 'CROSS_OTHER', breed_mix: ['TEXEL', 'BLACKBELLY'] });
  });
});

describe('Scène de l’accueil : pré ou box, à surveiller, mise bas', () => {
  it('lot au pâturage = au pré, les autres en box ; observation en cours et mise bas prévue', async () => {
    const app = await setup(); const admin = await makeAdmin(app); const F = await approvedFarmer(app, admin, 'scene@farm.org'); const base = `/api/farms/${F.farmId}`;
    const mk = async (o: any) => (await post(F, `${base}/animals`, { breed_code: 'SUFFOLK', birth_date: '2022-01-01', ...o })).body.id;
    const brebis = (await post(F, `${base}/lots`, { name: 'Brebis' })).body.id;
    const beliers = (await post(F, `${base}/lots`, { name: 'Béliers' })).body.id;
    const e1 = await mk({ internal_id: 'E1', sex: 'F', lot_id: brebis, breed_code: 'SAINT_MARTIN' });
    const e2 = await mk({ internal_id: 'E2', sex: 'F', lot_id: brebis });
    const r1 = await mk({ internal_id: 'R1', sex: 'M', lot_id: beliers });
    const sans = await mk({ internal_id: 'S1', sex: 'F' });
    await post(F, `${base}/repro`, { ewe_id: e1, ram_id: r1, type: 'mating', date: iso(145) });
    await post(F, `${base}/health`, { animal_id: e2, date: iso(1), type: 'observation', severity: 'watch', body_zone: 'legs' });
    let s = (await F.get(`${base}/animals/scene`)).body.animals;
    expect(s.every((a: any) => a.place === 'box')).toBe(true);
    expect((await post(F, `${base}/feeding/plans/${brebis}/pasture`, { pasture: true })).status).toBe(200);
    s = (await F.get(`${base}/animals/scene`)).body.animals;
    const by = (id: string) => s.find((a: any) => a.id === id);
    expect(by(e1)).toMatchObject({ place: 'pasture', breed_code: 'SAINT_MARTIN', lot_name: 'Brebis', watch: false, lambing_in: 5 });
    expect(by(e2)).toMatchObject({ place: 'pasture', watch: true, lambing_due: null });
    expect(by(r1)).toMatchObject({ place: 'box', lot_name: 'Béliers' });
    expect(by(sans)).toMatchObject({ place: 'box', lot_id: null });
    // stock, commande confirmée livrée aujourd'hui, pâturage, ration du jour, perte de poids
    const d0 = iso(0);
    const hay = (await post(F, `${base}/stock`, { name: 'Foin', category: 'hay', unit: 'botte', quantity: 8, consumption_qty: 1, consumption_days: 7, alert_units: 2 })).body;
    await post(F, `${base}/stock`, { name: 'Granulés', category: 'feed', unit: 'sac', quantity: 0 });
    await post(F, `${base}/stock`, { name: 'Vermifuge', category: 'health', unit: 'flacon', quantity: 1 });
    const sup = (await post(admin, '/api/admin/shop/suppliers', { name: 'Coop scène', territory_code: 'MQ' })).body;
    const prod = (await post(admin, '/api/admin/shop/products', { supplier_id: sup.id, name: 'Foin de pangola', category: 'hay', unit: 'botte', price_eur: 9, reserved_quantity: 50, delivery_days: 2, territory_code: 'MQ' })).body;
    const ord = (await post(F, `${base}/orders`, { product_id: prod.id, quantity: 10 })).body;
    expect((await post(admin, `/api/admin/shop/orders/${ord.id}/status`, { status: 'confirmed', delivery_date: d0 })).status).toBe(200);
    await post(F, `${base}/animals/${e2}/weighings`, { date: iso(15), weight_kg: 60 });
    await post(F, `${base}/animals/${e2}/weighings`, { date: d0, weight_kg: 57.9 });
    await post(F, `${base}/animals/${e1}/weighings`, { date: iso(15), weight_kg: 50 });
    await post(F, `${base}/animals/${e1}/weighings`, { date: d0, weight_kg: 52 });
    const sc = (await F.get(`${base}/animals/scene`)).body;
    expect(sc.stock.map((x: any) => x.name)).toEqual(['Foin', 'Granulés']); // le vermifuge n'est pas dessiné
    expect(sc.stock[0]).toMatchObject({ id: hay.id, category: 'hay', unit: 'botte', estimated: 8, status: 'ok' });
    expect(sc.stock[1]).toMatchObject({ category: 'feed', estimated: 0, status: 'empty' });
    expect(sc.orders).toEqual([expect.objectContaining({ status: 'confirmed', quantity: 10, name: 'Foin de pangola', category: 'hay', unit: 'botte' })]);
    expect(sc.pasture).toEqual([expect.objectContaining({ lot_name: 'Brebis', days: 1 })]);
    expect(sc.fed_today).toEqual([]);
    const sa = (id: string) => sc.animals.find((a: any) => a.id === id);
    expect(sa(e2).loss).toEqual({ kg: 2.1, days: 15 });
    expect(sa(e1).loss).toBeNull();
    // litière : pas encore de nettoyage → niveau inconnu ; animaux en bergerie = béliers, sans lot, et l'infirmerie
    expect(sc.litter).toMatchObject({ box_count: 3, days: null, pct: null, level: 'unknown' });
    expect(sc.litter.per_animal.reduce((x: number, a: any) => x + a.share, 0)).toBeCloseTo(100, 0);
    expect((await post(F, `${base}/barn/cleanings`, { date: iso(-1), kind: 'bedding' })).status).toBe(400);
    const cln = await post(F, `${base}/barn/cleanings`, { date: iso(3), kind: 'bedding', straw_item_id: hay.id, straw_qty: 2 });
    expect(cln.status).toBe(200);
    await post(F, `${base}/barn/cleanings`, { date: iso(10), kind: 'mucking' });
    const lt = (await F.get(`${base}/animals/scene`)).body.litter;
    expect(lt).toMatchObject({ days: 3, pct: 43, level: 'watch', last_kind: 'bedding' });
    expect(lt.kg).toBeCloseTo(lt.kg_day * 3, 1);
    expect(lt.since_mucking_kg).toBeCloseTo(lt.kg_day * 10, 1);
    const hist = (await F.get(`${base}/barn/cleanings`)).body;
    expect(hist[0]).toMatchObject({ kind: 'bedding', straw_qty: 2, straw_name: 'Foin' });
    expect([200, 204]).toContain((await del(F, `${base}/barn/cleanings/${cln.body.id}`)).status);
    expect((await F.get(`${base}/animals/scene`)).body.litter).toMatchObject({ days: 10, last_kind: 'mucking', pct: 100, level: 'very_dirty' });
    // un autre élevage ne voit rien
    const G = await approvedFarmer(app, admin, 'scene2@farm.org');
    expect([403, 404]).toContain((await G.get(`${base}/animals/scene`)).status);
  });
});

describe('Bergerie par lots : disposition des cases', () => {
  it('ordre et largeur enregistrés, lots d’une autre ferme ignorés, aliments de la ration par lot', async () => {
    const app = await setup(); const admin = await makeAdmin(app); const F = await approvedFarmer(app, admin, 'barn@farm.org'); const base = `/api/farms/${F.farmId}`;
    const nurs = (await post(F, `${base}/lots`, { name: 'Nurserie' })).body.id;
    const fem = (await post(F, `${base}/lots`, { name: 'Femelles' })).body.id;
    await put(F, `${base}/feeding/plans/${nurs}`, { items: [{ food: 'hay', label: 'Foin', qty: 1.5 }, { food: 'pellets', label: 'Granulés', qty: 0.4 }] });
    let b = (await F.get(`${base}/animals/scene`)).body.barn;
    expect(b.slots).toBeNull();
    expect(b.lots.find((l: any) => l.id === nurs)).toMatchObject({ name: 'Nurserie', foods: ['hay', 'pellets'], items: [{ food: 'hay', label: 'Foin', qty: 1.5 }, { food: 'pellets', qty: 0.4 }] });
    const G = await approvedFarmer(app, admin, 'barn2@farm.org');
    const other = (await post(G, `/api/farms/${G.farmId}/lots`, { name: 'Ailleurs' })).body.id;
    const r = await put(F, `${base}/barn-layout`, { slots: [
      { kind: 'lot', lot_id: fem, width: 'wide' }, { kind: 'empty', label: 'Couloir' }, { kind: 'lot', lot_id: other, width: 'normal' },
      { kind: 'lot', lot_id: nurs, width: 'narrow' }, { kind: 'lot', lot_id: fem, width: 'normal' } ] });
    expect(r.status).toBe(200);
    expect(r.body.slots).toEqual([{ kind: 'lot', lot_id: fem, width: 'wide' }, { kind: 'empty', label: 'Couloir', width: 'narrow' }, { kind: 'lot', lot_id: nurs, width: 'narrow' }]);
    b = (await F.get(`${base}/animals/scene`)).body.barn;
    expect(b.slots).toHaveLength(3);
    expect((await put(F, `${base}/barn-layout`, { slots: [{ kind: 'lot', lot_id: fem, width: 'huge' }] })).status).toBe(400);
    expect([403, 404]).toContain((await put(G, `${base}/barn-layout`, { slots: [] })).status);
  });
});
