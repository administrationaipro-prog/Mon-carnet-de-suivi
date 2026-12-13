import { describe, it, expect } from 'vitest';
import { dungKgPerDay, litterOf, levelOf } from '../src/lib/litter.js';

describe('litière', () => {
  it('déjections selon l’âge', () => {
    expect(dungKgPerDay(30)).toBe(0.4);
    expect(dungKgPerDay(200)).toBe(1.2);
    expect(dungKgPerDay(900)).toBe(2);
    expect(dungKgPerDay(null)).toBe(2);
  });
  it('part de chaque animal et niveau depuis le dernier nettoyage', () => {
    const box = [{ id: 'a', label: 'Brebis', age_days: 900 }, { id: 'b', label: 'Agneau', age_days: 30 }, { id: 'c', label: 'Antenaise', age_days: 200 }];
    const l = litterOf(box, { date: '2026-12-10', kind: 'bedding' }, '2026-12-01', '2026-12-14')!;
    expect(l.kg_day).toBe(3.6);
    expect(l).toMatchObject({ days: 4, kg: 14.4, pct: 57, level: 'watch', since_mucking_kg: 46.8 });
    expect(l.per_animal.map((x) => [x.id, x.share, x.kg])).toEqual([['a', 55.6, 8], ['c', 33.3, 4.8], ['b', 11.1, 1.6]]);
    expect(litterOf([], null, null, '2026-12-14')).toBeNull();
    expect(litterOf(box, null, null, '2026-12-14')!.level).toBe('unknown');
    expect([0, 29, 30, 59, 60, 84, 85, 100].map(levelOf)).toEqual(['clean', 'clean', 'watch', 'watch', 'dirty', 'dirty', 'very_dirty', 'very_dirty']);
  });
});
