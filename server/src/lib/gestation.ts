/**
 * Estimation de la mise bas à partir d'une lutte (période de mise en contact).
 * Durée moyenne de gestation : 150 jours (ovins comme caprins), variation usuelle ± 5 jours.
 * La fenêtre va du début de lutte + 145 j à la fin de lutte + 155 j ; la date la plus probable
 * correspond au milieu de la lutte + 150 j. Estimation indicative, à confirmer par échographie.
 */
export const GESTATION_DAYS = 150;
export const GESTATION_MARGIN = 5;

const add = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diff = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);

export type GestationStatus = 'mating' | 'pregnant' | 'due_soon' | 'due' | 'overdue';

/** Jour de référence : la saillie constatée si l'éleveur l'a vue, sinon le milieu de la lutte. */
function reference(start: string, end: string | null, observed?: string | null) {
  const stop = end && end > start ? end : start;
  const obs = observed && observed >= start ? observed : null;
  return { stop, obs, mid: obs ?? add(start, Math.floor(diff(start, stop) / 2)) };
}

export function gestation(start: string, end: string | null, today: string, observed?: string | null) {
  const { stop, obs, mid } = reference(start, end, observed);
  const expected = add(mid, GESTATION_DAYS);
  // saillie constatée : 150 j ± 5 depuis ce jour ; sinon fenêtre couvrant toute la lutte
  const earliest = add(obs ?? start, GESTATION_DAYS - GESTATION_MARGIN);
  const latest = add(obs ?? stop, GESTATION_DAYS + GESTATION_MARGIN);
  // jours de gestation comptés depuis le milieu de la lutte (borné entre 0 et 150)
  const day = Math.max(0, Math.min(GESTATION_DAYS, diff(mid, today)));
  let status: GestationStatus;
  if (today <= stop && !obs) status = 'mating';
  else if (today > latest) status = 'overdue';
  else if (today >= earliest) status = 'due';
  else if (diff(today, earliest) <= 14) status = 'due_soon';
  else status = 'pregnant';
  return { start, end: end ?? null, observed: obs, mid, expected, earliest, latest, day, progress: Math.round((day / GESTATION_DAYS) * 100), days_left: Math.max(0, diff(today, expected)), status };
}

/**
 * Protocole d'accompagnement de la reproduction (repères techniques, jamais une prescription) :
 * préparation à la lutte → lutte → début de gestation (1er tiers ≈ 50 j) → milieu → 6 dernières semaines → lactation.
 */
export type PhaseKey = 'prep' | 'mating' | 'early' | 'mid' | 'late' | 'lactation';
export function phases(start: string, end: string | null, observed?: string | null) {
  const { stop, mid } = reference(start, end, observed);
  const expected = add(mid, GESTATION_DAYS);
  const all: { key: PhaseKey; from: string; to: string }[] = [
    { key: 'prep', from: add(start, -30), to: add(start, -1) },
    { key: 'mating', from: start, to: stop },
    { key: 'early', from: add(stop, 1), to: add(mid, 50) },
    { key: 'mid', from: add(mid, 51), to: add(expected, -43) },
    { key: 'late', from: add(expected, -42), to: expected },
    { key: 'lactation', from: add(expected, 1), to: add(expected, 56) },
  ];
  const list = all.filter((p) => p.from <= p.to);
  return { list, parasite_check: { from: add(expected, -28), to: add(expected, -14) }, postpartum_check: { from: add(expected, 28), to: add(expected, 42) } };
}
export function currentPhase(list: { key: PhaseKey; from: string; to: string }[], today: string): PhaseKey | null {
  return list.find((p) => today >= p.from && today <= p.to)?.key ?? (today < list[0].from ? null : 'lactation');
}
