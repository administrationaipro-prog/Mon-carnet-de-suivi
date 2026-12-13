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

export interface LitterAnimal { id: string; label: string; age_days: number | null; /** retour du pré (le lot n'était pas en bergerie avant) */ since?: string | null }
export interface Cleaning { date: string; kind: 'bedding' | 'mucking' }
const later = (a: string | null | undefined, b: string | null | undefined) => (!a ? b ?? null : !b ? a : a > b ? a : b);

/**
 * Déjections accumulées par animal depuis le dernier nettoyage, ou depuis son retour du pré s'il est plus récent :
 * un lot qui vient de rentrer ne trouve pas une litière « sale » de trois semaines.
 */
export function litterOf(box: LitterAnimal[], last: Cleaning | null, lastMucking: string | null, today: string) {
  if (!box.length) return null;
  const rows = box.map((a) => {
    const start = later(last?.date, a.since);
    const mstart = later(lastMucking, a.since);
    return { id: a.id, label: a.label, kg_day: dungKgPerDay(a.age_days), d: start ? days(start, today) : null, dm: mstart ? days(mstart, today) : null };
  });
  const total = rows.reduce((s, x) => s + x.kg_day, 0);
  const known = rows.every((x) => x.d !== null);
  const kg = known ? rows.reduce((s, x) => s + x.kg_day * x.d!, 0) : null;
  const pct = kg === null ? null : Math.min(100, Math.round((kg / (total * FULL_DAYS)) * 100));
  const returned = box.reduce<string | null>((m, a) => later(m, a.since), null);
  return {
    box_count: box.length,
    kg_day: r1(total),
    last_date: last?.date ?? null,
    last_kind: last?.kind ?? null,
    days: last ? days(last.date, today) : null,
    /** dernier retour du pré, s'il est postérieur au dernier nettoyage */
    returned: returned && (!last || returned > last.date) ? returned : null,
    kg: kg === null ? null : r1(kg),
    pct,
    level: levelOf(pct),
    // Fumier sous la litière depuis le dernier curage (le paillage recouvre sans retirer)
    since_mucking_kg: rows.every((x) => x.dm !== null) && (lastMucking || returned) ? r1(rows.reduce((s, x) => s + x.kg_day * x.dm!, 0)) : null,
    per_animal: rows
      .map((x) => ({ id: x.id, label: x.label, kg_day: x.kg_day, share: Math.round((x.kg_day / total) * 1000) / 10, kg: x.d === null ? null : r1(x.kg_day * x.d) }))
      .sort((a, b) => b.kg_day - a.kg_day || a.label.localeCompare(b.label)),
  };
}
export type Litter = NonNullable<ReturnType<typeof litterOf>>;

// ---------- Pâturage : charge de la parcelle ----------
/** Repère : 12 brebis adultes par hectare pendant 7 jours = 100 % (≈ 168 kg de déjections / ha). */
export const REF_HEADS_HA = 12;
export const REF_KG_HA = REF_HEADS_HA * 2 * FULL_DAYS;
/** Repos conseillé souvent cité aux Antilles pour casser le cycle des strongles (indicatif). */
export const REST_REF_DAYS = { min: 30, max: 35 };

export function pastureLoad(animals: LitterAnimal[], daysOn: number | null, areaHa: number | null) {
  const rows = animals.map((a) => ({ id: a.id, label: a.label, kg_day: dungKgPerDay(a.age_days) }));
  const total = rows.reduce((s, x) => s + x.kg_day, 0);
  const area = areaHa && areaHa > 0 ? areaHa : null;
  const kg = daysOn === null ? null : total * daysOn;
  const kgHa = kg !== null && area ? kg / area : null;
  const pct = daysOn === null ? null : area ? Math.min(100, Math.round((kgHa! / REF_KG_HA) * 100)) : Math.min(100, Math.round((daysOn / FULL_DAYS) * 100));
  return {
    heads: animals.length,
    heads_ha: area ? r1(animals.length / area) : null,
    kg_day: r1(total),
    kg: kg === null ? null : r1(kg),
    kg_ha: kgHa === null ? null : Math.round(kgHa),
    basis: area ? 'area' as const : 'days' as const,
    pct,
    level: levelOf(pct),
    per_animal: rows
      .map((x) => ({ ...x, share: total ? Math.round((x.kg_day / total) * 1000) / 10 : 0, kg: daysOn === null ? null : r1(x.kg_day * daysOn) }))
      .sort((a, b) => b.kg_day - a.kg_day || a.label.localeCompare(b.label)),
  };
}
