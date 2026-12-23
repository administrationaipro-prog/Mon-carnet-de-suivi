import { addDays, daysBetween } from './indicators.js';

/**
 * Rythme d'une ration : chaque jour (1 ou 2 repas) ou pour plusieurs jours (2 à 7),
 * remise un jour fixe (ex. 1 botte le dimanche pour la semaine).
 */
export type Give = { date: string; meal: 'morning' | 'evening' | null };
export type Sched = { every: number; anchor: string | null; times: string[] };
export type DayState = 'given' | 'partial' | 'covered' | 'waiting' | 'todo';

const mod = (a: number, n: number) => ((a % n) + n) % n;
/** Jour de distribution prévu ? */
export const isScheduled = (s: Pick<Sched, 'every' | 'anchor'>, d: string) => s.every <= 1 || !s.anchor || mod(daysBetween(s.anchor, d), s.every) === 0;
/** Premier jour prévu strictement après `d`. */
export function nextAfter(s: Pick<Sched, 'every' | 'anchor'>, d: string) {
  for (let k = 1; k <= Math.max(1, s.every); k++) if (isScheduled(s, addDays(d, k))) return addDays(d, k);
  return addDays(d, s.every);
}

/**
 * État du jour pour un lot. `gives` : distributions de la ration (habituelle, changée ou automatique), dates ≤ d.
 * - chaque jour : « given » si tous les repas sont notés, « partial » s'il en manque, sinon « todo » ;
 * - plusieurs jours : « given » le jour de la remise, « covered » tant que la ration est en place,
 *   « todo » le jour prévu (ou en retard), « waiting » avant la première remise prévue.
 */
export function dayState(s: Sched, gives: Give[], d: string): { state: DayState; next: string | null; last: string | null; meals: string[] } {
  const todays = gives.filter((g) => g.date === d);
  const past = gives.filter((g) => g.date < d).map((g) => g.date).sort();
  const last = todays.length ? d : past[past.length - 1] ?? null;
  if (s.every <= 1) {
    const meals = s.times.length > 1 ? s.times : [];
    if (todays.some((g) => !g.meal) || (meals.length && meals.every((m) => todays.some((g) => g.meal === m)))) return { state: 'given', next: addDays(d, 1), last, meals: meals.length ? meals : [] };
    const done = todays.map((g) => g.meal!).filter(Boolean);
    return { state: done.length ? 'partial' : 'todo', next: null, last, meals: done };
  }
  if (todays.length) return { state: 'given', next: nextAfter(s, d), last, meals: [] };
  if (last) {
    const n = nextAfter(s, last);
    return n > d ? { state: 'covered', next: n, last, meals: [] } : { state: 'todo', next: null, last, meals: [] };
  }
  return isScheduled(s, d) ? { state: 'todo', next: null, last: null, meals: [] } : { state: 'waiting', next: nextAfter(s, d), last: null, meals: [] };
}

/**
 * Jours à noter tout seuls pour une ration automatique, de `since` à `d` (au plus 14 jours en arrière) :
 * chaque jour prévu sans distribution déjà notée dans la période qui le précède.
 */
export function autoDays(s: Sched, gives: Give[], since: string, d: string): string[] {
  const from = [since, addDays(d, -13)].sort()[1];
  const dates = gives.map((g) => g.date);
  const out: string[] = [];
  for (let x = from; x <= d; x = addDays(x, 1)) {
    if (!isScheduled(s, x)) continue;
    const lo = addDays(x, -(Math.max(1, s.every) - 1));
    if (dates.some((g) => g >= lo && g <= x) || out.some((g) => g >= lo)) continue;
    out.push(x);
  }
  return out;
}
