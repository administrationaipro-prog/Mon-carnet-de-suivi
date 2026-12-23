import { describe, it, expect } from 'vitest';
import { grassQuality, gaugePos, type Forage } from './lib/grass';

const pangola = { key: 'pangola', points: [{ w: 4, ufl: 0.73, mat: 121, cls: 1 }, { w: 6, ufl: 0.68, mat: 90, cls: 3 }, { w: 12, ufl: 0.64, mat: 57, cls: 4 }] } as Forage;

describe('qualité de l’herbe selon la repousse (même calcul que le serveur)', () => {
  it('interpole, borne et classe', () => {
    expect(grassQuality(pangola, 32)).toEqual({ days: 32, ufl: 0.72, mat: 112, cls: 1, zone: 'peak' });
    expect(grassQuality(pangola, 10)).toMatchObject({ ufl: 0.73, zone: 'young' });
    expect(grassQuality(pangola, 40)).toMatchObject({ zone: 'declining', cls: 3 });
    expect(grassQuality(pangola, 200)).toMatchObject({ ufl: 0.64, mat: 57, zone: 'old', cls: 4 });
    expect(grassQuality(pangola, null)).toBeNull();
    expect(grassQuality({ ...pangola, points: null }, 30)).toBeNull();
    expect(gaugePos(35)).toBe(41); expect(gaugePos(500)).toBe(98);
  });
});
