import { describe, it, expect } from 'vitest';
import { layout, penPlan, penRects, phaseOf, skyOf, pick, stockView, MAX_SHOWN, type SceneAnimal, type StockItem, type Order, plural, toMin } from './components/sceneLayout';

const mk = (id: string, o: Partial<SceneAnimal> = {}): SceneAnimal => ({ id, label: id, sex: 'F', species: 'ovine', breed_code: 'SUFFOLK', breed_mix: null, birth_date: null, age_days: 900,
  lot_id: 'l1', lot_name: 'Brebis', dam_id: null, place: 'pasture', watch: false, lambing_due: null, lambing_in: null, ...o });

describe('Scène de l’accueil', () => {
  it('moment de la journée d’après le lever et le coucher réels', () => {
    expect(phaseOf(6 * 60 + 15, '06:12', '17:48')).toBe('dawn');
    expect(phaseOf(12 * 60, '06:12', '17:48')).toBe('day');
    expect(phaseOf(17 * 60 + 40, '06:12', '17:48')).toBe('dusk');
    expect(phaseOf(22 * 60, '06:12', '17:48')).toBe('night');
    expect(phaseOf(4 * 60, null, null)).toBe('night');
  });
  it('temps : pluie (code WMO actuel), forte chaleur en journée seulement', () => {
    expect(skyOf({ now: { code: 63 }, today: { code: 1 } }, 'day')).toBe('rain');
    expect(skyOf({ now: { code: 80, raining: false, precip: 0 } }, 'day')).toBe('clear'); // averse annoncée, rien ne tombe
    expect(skyOf({ now: { code: 3, raining: true, precip: 0.3 } }, 'day')).toBe('rain');
    expect(skyOf({ today: { code: 81 } }, 'day')).toBe('clear'); // jamais d'après le résumé de la journée
    expect(skyOf({ now: { code: 51 } }, 'day')).toBe('clear'); // bruine légère sans mesure
    expect(skyOf({ now: { code: 1, temp: 34 } }, 'day')).toBe('heat');
    expect(skyOf({ now: { code: 1, temp: 34 } }, 'night')).toBe('clear');
    expect(skyOf(null, 'day')).toBe('clear');
  });
  it('pré + bergerie : animal à surveiller à l’infirmerie, agneau qui tète sa mère, tout le monde couché la nuit', () => {
    const herd = [mk('e1'), mk('e2', { lambing_due: '2027-01-01', lambing_in: 5 }), mk('lamb', { age_days: 30, dam_id: 'e1' }), mk('sick', { watch: true }), mk('ram', { sex: 'M', place: 'box', lot_name: 'Béliers' })];
    const L = layout(herd, 360, 'day', 'clear');
    expect(L.mode).toBe('split');
    expect(L.counts).toEqual({ pasture: 3, box: 2 });
    const by = (id: string) => L.sprites.find((s) => s.a.id === id)!;
    expect(by('sick')).toMatchObject({ area: 'infirmary', pose: 'sick', badge: 'watch' });
    expect(by('ram').area).toBe('box');
    expect(by('e2').badge).toBe('lambing');
    expect(by('ram').x).toBeGreaterThanOrEqual(L.barnX);
    expect(L.sprites.filter((s) => s.area === 'pasture').every((s) => s.x < L.barnX)).toBe(true);
    // la tétée dépend de l'identifiant : si l'agneau tète, il est collé à sa mère
    const lamb = by('lamb');
    if (lamb.pose === 'suckle') expect(Math.abs(lamb.x - by('e1').x)).toBeLessThan(by('e1').w);
    expect(layout(herd, 360, 'night', 'clear').sprites.filter((s) => s.area !== 'infirmary').every((s) => s.pose === 'lie')).toBe(true);
    expect(layout(herd, 360, 'day', 'rain').sprites.some((s) => s.pose === 'suckle')).toBe(false);
  });
  it('aucun lot au pré : tout le troupeau dans la bergerie ; tout au pré : pas de bergerie', () => {
    expect(layout([mk('a', { place: 'box' }), mk('b', { place: 'box' })], 360, 'day', 'clear').mode).toBe('barn');
    expect(layout([mk('a'), mk('b')], 360, 'day', 'clear').mode).toBe('pasture');
  });
  it('grand troupeau : 25 animaux affichés, les animaux signalés d’abord, « + N »', () => {
    const big = Array.from({ length: 60 }, (_, i) => mk(`a${i}`, { place: i % 3 ? 'pasture' : 'box', watch: i === 59 }));
    const p = pick(big);
    expect(p.shown).toHaveLength(MAX_SHOWN);
    expect(p.hidden).toBe(35);
    expect(p.shown.some((a) => a.id === 'a59')).toBe(true);
    expect(layout(big, 360, 'day', 'clear').sprites).toHaveLength(16);
    const L = layout(big, 800, 'day', 'clear');
    expect(L.sprites).toHaveLength(MAX_SHOWN);
    expect(L.counts.pasture + L.counts.box).toBe(60);
  });

  it('stock : une botte dessinée par botte (8 au plus), étiquettes, alerte sans commande, camion le jour de la livraison', () => {
    const item = (o: Partial<StockItem>): StockItem => ({ id: 'x', name: 'Foin', category: 'hay', unit: 'botte', estimated: 5, status: 'ok', days_left: 30, ...o });
    const order = (o: Partial<Order>): Order => ({ id: 'o', status: 'confirmed', quantity: 10, delivery_date: '2027-01-10', name: 'Foin de pangola', category: 'hay', unit: 'botte', ...o });
    const herd = [mk('r', { place: 'box', lot_id: 'b' })];
    let v = stockView({ animals: herd, stock: [item({ estimated: 12 }), item({ id: 's', category: 'feed', unit: 'sac', estimated: 2 }), item({ id: 'm', category: 'mineral', unit: 'bloc', estimated: 1 })] }, '2027-01-10');
    expect(v.hay).toMatchObject({ qty: 12, drawn: 8, status: 'ok' });
    expect(v.feed).toMatchObject({ qty: 2, drawn: 2 });
    expect(v).toMatchObject({ mineral: true, alert: null, truck: null, hungry: false, rack: 'half', any: true });
    // plus que 2 bottes, commande confirmée livrée aujourd'hui → camion, alerte orange
    v = stockView({ animals: herd, stock: [item({ estimated: 2, status: 'order' })], orders: [order({})] }, '2027-01-10');
    expect(v.truck).toMatchObject({ quantity: 10, late: false });
    expect(v.alert).toMatchObject({ level: 'warn', cat: 'hay', kind: 'low', order: 'confirmed' });
    expect(stockView({ animals: herd, stock: [item({ estimated: 2, status: 'order' })], orders: [order({ delivery_date: '2027-01-12' })] }, '2027-01-10').truck).toBeNull();
    // foin et granulés épuisés, aucune commande → alerte rouge, râtelier vide, faim en box
    v = stockView({ animals: herd, stock: [item({ estimated: 0, status: 'empty' }), item({ id: 's', category: 'feed', unit: 'sac', estimated: 0, status: 'empty' })] }, '2027-01-10');
    expect(v).toMatchObject({ hungry: true, rack: 'empty', alert: { level: 'err', kind: 'none' } });
    const L = layout([...herd, mk('p')], 360, 'day', 'clear', { withBarn: true, hungry: true });
    expect(L.sprites.find((s) => s.a.id === 'r')!.hungry).toBe(true);
    expect(L.sprites.find((s) => s.a.id === 'p')!.hungry).toBeFalsy();
    // ration « Donnée » aujourd'hui : râtelier plein ; herbe rase après 21 jours au pré ; rien de saisi : rien de dessiné
    expect(stockView({ animals: herd, stock: [item({})], fed_today: ['b'] }, '2027-01-10').rack).toBe('full');
    expect(stockView({ animals: herd, pasture: [{ lot_id: 'l1', lot_name: 'Brebis', parcel_name: null, days: 21 }] }, '2027-01-10')).toMatchObject({ grass: 'short', pastureDays: 21 });
    expect(stockView({ animals: herd }, '2027-01-10')).toMatchObject({ any: false, hungry: false, rack: null, alert: null });
    // tout le troupeau au pré mais du stock : la bergerie reste dessinée
    expect(layout([mk('a')], 360, 'day', 'clear', { withBarn: true }).mode).toBe('split');
  });
  it('perte de poids : pastille « perte d’énergie » avant la mise bas', () => {
    const L = layout([mk('a', { loss: { kg: 2.1, days: 15 }, lambing_due: '2027-01-01' })], 360, 'day', 'clear');
    expect(L.sprites[0].badge).toBe('loss');
  });
});

describe('Bergerie par lots', () => {
  const barn = (slots: any) => ({ slots, lots: [{ id: 'n', name: 'Nurserie', pasture: false, times: [], foods: ['hay', 'pellets'], items: [] }, { id: 'f', name: 'Femelles', pasture: false, times: [], foods: ['hay'], items: [] }, { id: 'b', name: 'Bélier', pasture: false, times: [], foods: [], items: [] }, { id: 'a', name: 'Agnelles', pasture: true, times: [], foods: [], items: [] }] });
  const herd = [
    mk('m1', { lot_id: 'n', lot_name: 'Nurserie', place: 'box' }), mk('l1', { lot_id: 'n', lot_name: 'Nurserie', place: 'box', age_days: 20, dam_id: 'm1' }),
    mk('f1', { lot_id: 'f', lot_name: 'Femelles', place: 'box' }), mk('f2', { lot_id: 'f', lot_name: 'Femelles', place: 'box' }),
    mk('r1', { lot_id: 'b', lot_name: 'Bélier', place: 'box', sex: 'M' }), mk('a1', { lot_id: 'a', lot_name: 'Agnelles', place: 'pasture' }),
    mk('x1', { lot_id: null, lot_name: null, place: 'box' }),
  ];
  it('ordre choisi par l’éleveur, lots non placés à droite, « sans lot » au bout, lot au pré dehors', () => {
    const plan = penPlan(herd, herd, barn([{ kind: 'lot', lot_id: 'b', width: 'narrow' }, { kind: 'empty', label: 'Couloir', width: 'narrow' }, { kind: 'lot', lot_id: 'n', width: 'wide' }, { kind: 'lot', lot_id: 'a', width: 'normal' }]));
    expect(plan.map((p) => p.key)).toEqual(['b', 'empty1', 'n', 'f', 'none']);
    expect(plan.find((p) => p.key === 'n')).toMatchObject({ label: 'Nurserie', n: 2, young: 1, width: 'wide', foods: ['hay', 'pellets'] });
    expect(plan.find((p) => p.key === 'empty1')).toMatchObject({ empty: true, label: 'Couloir' });
  });
  it('un seul lot en bergerie : pas de cases ; cases vides au bout retirées', () => {
    const one = herd.filter((a) => a.lot_id === 'f');
    expect(penPlan(one, one, barn(null))).toEqual([]);
    expect(penPlan(one, one, barn([{ kind: 'lot', lot_id: 'f', width: 'normal' }, { kind: 'empty', label: null, width: 'wide' }]))).toEqual([]);
  });
  it('largeurs : étroite < normale < large, une case occupée garde sa largeur minimale', () => {
    const r = penRects([{ width: 'narrow', empty: false }, { width: 'normal', empty: false }, { width: 'wide', empty: false }], 0, 320, 40);
    expect(r[0].x0).toBe(0); expect(r[2].x1).toBe(320);
    expect(r[0].x1 - r[0].x0).toBeLessThan(r[1].x1 - r[1].x0);
    expect(r[1].x1 - r[1].x0).toBeLessThan(r[2].x1 - r[2].x0);
    const tight = penRects([{ width: 'narrow', empty: false }, { width: 'wide', empty: false }, { width: 'wide', empty: false }], 0, 200, 58);
    expect(tight[0].x1 - tight[0].x0).toBeGreaterThanOrEqual(57);
  });
  it('dans la scène : chaque animal reste dans la case de son lot', () => {
    const L = layout(herd, 380, 'day', 'clear', { barn: barn([{ kind: 'lot', lot_id: 'n', width: 'wide' }, { kind: 'lot', lot_id: 'f', width: 'normal' }]) });
    expect(L.pens.map((p) => p.key)).toEqual(['n', 'f', 'b', 'none']);
    for (const s of L.sprites.filter((x) => x.area === 'box')) {
      const p = L.pens.find((q) => q.lot_id === (s.a.lot_id ?? null))!;
      expect(s.x).toBeGreaterThanOrEqual(p.x0); expect(s.x + s.w).toBeLessThanOrEqual(p.x1 + 0.5);
    }
  });
});

describe('plural', () => {
  it('ne colle pas de « s » à une unité qui n’est pas un mot', () => {
    expect(plural(3, 'botte')).toBe('bottes');
    expect(plural(2.9, '23')).toBe('23');
    expect(plural(5, 'kg')).toBe('kg');
    expect(toMin('06:19')).toBe(379);
  });
});
