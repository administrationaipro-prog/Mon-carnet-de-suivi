/**
 * Litière de la bergerie : estimation des déjections accumulées depuis le dernier nettoyage.
 * Repères descriptifs (pas une norme) : fèces fraîches d'un ovin ou caprin par jour,
 * selon l'âge. 100 % = 7 jours de déjections sans paillage ni curage.
 */
export const FULL_DAYS = 7;

/** Déjections (kg / jour) selon l'âge : agneau < 3 mois, jeune < 1 an, adulte (âge inconnu = adulte). */
export function dungKgPerDay(ageDays: number | null): number {
  if (ageDays === null) return 2;
  if (ageDays < 90) return 0.4;
  if (ageDays < 365) return 1.2;
  return 2;
}

export type LitterLevel = 'unknown' | 'clean' | 'watch' | 'dirty' | 'very_dirty';
export const levelOf = (pct: number | null): LitterLevel =>
  pct === null ? 'unknown' : pct < 30 ? 'clean' : pct < 60 ? 'watch' : pct < 85 ? 'dirty' : 'very_dirty';

const r1 = (x: number) => Math.round(x * 10) / 10;
const days = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86400000));

export interface LitterAnimal { id: string; label: string; age_days: number | null }
export interface Cleaning { date: string; kind: 'bedding' | 'mucking' }

export function litterOf(box: LitterAnimal[], last: Cleaning | null, lastMucking: string | null, today: string) {
  if (!box.length) return null;
  const daily = box.map((a) => ({ id: a.id, label: a.label, kg_day: dungKgPerDay(a.age_days) }));
  const total = daily.reduce((s, d) => s + d.kg_day, 0);
  const d = last ? days(last.date, today) : null;
  const pct = d === null ? null : Math.min(100, Math.round((d / FULL_DAYS) * 100));
  return {
    box_count: box.length,
    kg_day: r1(total),
    last_date: last?.date ?? null,
    last_kind: last?.kind ?? null,
    days: d,
    kg: d === null ? null : r1(total * d),
    pct,
    level: levelOf(pct),
    // Fumier sous la litière depuis le dernier curage (le paillage recouvre sans retirer)
    since_mucking_kg: lastMucking ? r1(total * days(lastMucking, today)) : null,
    per_animal: daily
      .map((x) => ({ ...x, share: Math.round((x.kg_day / total) * 1000) / 10, kg: d === null ? null : r1(x.kg_day * d) }))
      .sort((a, b) => b.kg_day - a.kg_day || a.label.localeCompare(b.label)),
  };
}
export type Litter = NonNullable<ReturnType<typeof litterOf>>;
