import { describe, it, expect } from 'vitest';
import { layout, phaseOf, skyOf, pick, MAX_SHOWN, type SceneAnimal } from './components/sceneLayout';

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
});
