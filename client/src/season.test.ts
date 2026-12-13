import { describe, it, expect } from 'vitest';
import { seasonOf, sunPos } from './components/season';

describe('saisons et soleil', () => {
  it('donne la saison des Antilles', () => {
    expect(seasonOf(new Date(2026, 11, 13))).toBe('careme_start');
    expect(seasonOf(new Date(2027, 3, 15))).toBe('careme');
    expect(seasonOf(new Date(2027, 6, 10))).toBe('bloom');
    expect(seasonOf(new Date(2027, 9, 10))).toBe('hivernage');
  });
  it('soleil plus haut à midi en juin qu’en décembre, couché la nuit', () => {
    const dec = sunPos(new Date(2026, 11, 21), 720, '06:20', '17:40')!;
    const jun = sunPos(new Date(2027, 5, 21), 720, '05:30', '18:30')!;
    expect(dec.el).toBeGreaterThan(48); expect(dec.el).toBeLessThan(56);
    expect(jun.el).toBeGreaterThan(78);
    expect(sunPos(new Date(2026, 11, 21), 22 * 60, '06:20', '17:40')).toBeNull();
    expect(sunPos(new Date(2026, 11, 21), 7 * 60, '06:20', '17:40')!.x).toBeLessThan(0.1);
  });
});
