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

export function gestation(start: string, end: string | null, today: string) {
  const stop = end && end > start ? end : start;
  const mid = add(start, Math.floor(diff(start, stop) / 2));
  const expected = add(mid, GESTATION_DAYS);
  const earliest = add(start, GESTATION_DAYS - GESTATION_MARGIN);
  const latest = add(stop, GESTATION_DAYS + GESTATION_MARGIN);
  // jours de gestation comptés depuis le milieu de la lutte (borné entre 0 et 150)
  const day = Math.max(0, Math.min(GESTATION_DAYS, diff(mid, today)));
  let status: GestationStatus;
  if (today <= stop) status = 'mating';
  else if (today > latest) status = 'overdue';
  else if (today >= earliest) status = 'due';
  else if (diff(today, earliest) <= 14) status = 'due_soon';
  else status = 'pregnant';
  return { start, end: end ?? null, mid, expected, earliest, latest, day, progress: Math.round((day / GESTATION_DAYS) * 100), days_left: Math.max(0, diff(today, expected)), status };
}
