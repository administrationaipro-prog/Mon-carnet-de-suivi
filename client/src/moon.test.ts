import { describe, it, expect } from 'vitest';
import { moonAt, moonSky, moonLitPath } from './components/moon';

describe('calendrier lunaire', () => {
  it('retrouve les phases connues', () => {
    const full = moonAt(new Date('2026-12-24T01:28:00Z'));
    expect(full.phase).toBe('full');
    expect(full.illum).toBeGreaterThan(0.98);
    expect(moonAt(new Date('2026-12-09T00:52:00Z')).phase).toBe('new');
    const d13 = moonAt(new Date('2026-12-13T12:00:00Z'));
    expect(d13.phase).toBe('waxing_crescent');
    expect(d13.waxing).toBe(true);
    // Prochaine pleine lune annoncée au bon jour
    expect(d13.nextFull.toISOString().slice(0, 10)).toMatch(/2026-12-2[34]/);
  });

  it('place la lune dans le ciel selon son âge', () => {
    const full = moonAt(new Date('2026-12-24T01:28:00Z'));
    // Pleine lune : haute vers minuit, couchée à midi
    expect(moonSky(full, 0)!.h).toBeGreaterThan(0.9);
    expect(moonSky(full, 720)).toBeNull();
    // Premier croissant : visible en début de soirée, couché à 2 h du matin
    const cres = moonAt(new Date('2026-12-13T12:00:00Z'));
    expect(moonSky(cres, 19 * 60)).not.toBeNull();
    expect(moonSky(cres, 19 * 60)!.x).toBeGreaterThan(0.5);
    expect(moonSky(cres, 2 * 60)).toBeNull();
  });

  it('dessine la partie éclairée', () => {
    expect(moonLitPath(moonAt(new Date('2026-12-09T00:52:00Z')), 16)).toBe('');
    expect(moonLitPath(moonAt(new Date('2026-12-13T12:00:00Z')), 16)).toMatch(/^M0 -16 A16 16 0 0 1 0 16 A[\d.]+ 16 0 0 0 0 -16Z$/);
  });
});
