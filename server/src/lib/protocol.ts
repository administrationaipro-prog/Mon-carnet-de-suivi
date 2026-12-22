/**
 * Protocole d'alimentation rédigé et signé par le vétérinaire : étapes par semaine, poids visé, pesées de contrôle.
 * Ce module calcule le suivi (semaine, étape, ration du jour, courbe visée, écarts) ; il ne prescrit rien.
 */
import { addDays, daysBetween } from './indicators.js';

export type StepItem = { food: string; label: string; qty: number | null; qty_to?: number | null };
export type Step = { week_from: number; week_to: number; title: string; items: StepItem[] };
export type Proto = { start_date: string; weeks: number; steps: Step[]; target_kg: number | null; weigh_days: number[] };
export type AW = { animal_id: string; date: string; kg: number };

const r = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

export function dayOf(p: Proto, date: string) { return daysBetween(p.start_date, date); }
export function weekOf(p: Proto, date: string) {
  const d = dayOf(p, date);
  return d < 0 ? 0 : Math.min(p.weeks, Math.floor(d / 7) + 1);
}
export function stepIndex(p: Proto, date: string) {
  const w = weekOf(p, date);
  return p.steps.findIndex((s) => w >= s.week_from && w <= s.week_to);
}

/** Quantités de l'étape pour ce jour : une quantité « de … à … » progresse jour après jour sur la durée de l'étape. */
export function itemsFor(p: Proto, date: string): StepItem[] | null {
  const i = stepIndex(p, date);
  if (i < 0) return null;
  const s = p.steps[i];
  const first = (s.week_from - 1) * 7, len = (s.week_to - s.week_from + 1) * 7;
  const t = len > 1 ? Math.min(1, Math.max(0, (dayOf(p, date) - first) / (len - 1))) : 1;
  return s.items.map((it) => ({
    food: it.food, label: it.label,
    qty: it.qty == null ? null : it.qty_to == null ? it.qty : r(it.qty + (it.qty_to - it.qty) * t, 2),
  }));
}

/** Pesée d'un animal la plus proche d'un jour donné (à ± tol jours). */
function near(ws: AW[], id: string, date: string, tol: number) {
  let best: AW | null = null;
  for (const w of ws) {
    if (w.animal_id !== id) continue;
    const gap = Math.abs(daysBetween(date, w.date));
    if (gap <= tol && (!best || gap < Math.abs(daysBetween(date, best.date)))) best = w;
  }
  return best;
}
const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

export function progress(p: Proto, animals: { id: string; internal_id: string }[], ws: AW[], today: string) {
  const total = p.weeks * 7;
  const startW = new Map<string, AW>();
  for (const a of animals) { const w = near(ws, a.id, p.start_date, 7); if (w) startW.set(a.id, w); }
  const startMean = mean([...startW.values()].map((w) => w.kg));
  // poids moyen à chaque pesée de contrôle passée (pesées à ± 3 jours)
  const days = [...new Set([0, ...p.weigh_days])].sort((a, b) => a - b);
  const points: { day: number; date: string; kg: number; n: number }[] = [];
  for (const d of days) {
    const date = addDays(p.start_date, d);
    if (date > today) break;
    const got = d === 0 ? [...startW.values()] : animals.map((a) => near(ws, a.id, date, 3)).filter((w): w is AW => !!w);
    const m = mean(got.map((w) => w.kg));
    if (m !== null) points.push({ day: d, date, kg: r(m), n: got.length });
  }
  const last = points[points.length - 1] ?? null;
  const target = p.target_kg ?? null;
  const targetAt = (d: number) => (startMean !== null && target !== null ? r(startMean + ((target - startMean) * d) / total) : null);
  const gmq = startMean !== null && last && last.day > 0 ? Math.round(((last.kg - startMean) / last.day) * 1000) : null;
  const gap = last && targetAt(last.day) !== null ? r(last.kg - targetAt(last.day)!) : null;
  const status = gap === null ? null : gap < -0.5 ? 'below' : gap > 1.5 ? 'above' : 'on_track';
  const targetRate = startMean !== null && target !== null ? (target - startMean) / total : null; // kg/j
  // animaux nettement sous la courbe : moins de la moitié du gain visé depuis le début
  const flagged: { id: string; internal_id: string; gain_kg: number; days: number }[] = [];
  if (targetRate !== null && targetRate > 0) {
    for (const a of animals) {
      const s = startW.get(a.id);
      const l = ws.filter((w) => w.animal_id === a.id && w.date > (s?.date ?? p.start_date) && w.date <= today).sort((x, y) => x.date.localeCompare(y.date)).pop();
      if (!s || !l) continue;
      const dd = daysBetween(s.date, l.date);
      if (dd >= 10 && l.kg - s.kg < targetRate * dd * 0.5) flagged.push({ id: a.id, internal_id: a.internal_id, gain_kg: r(l.kg - s.kg), days: dd });
    }
  }
  // pesée du jour déjà faite pour tout le lot : on passe à la suivante
  const doneToday = (d: number) => points.some((pt) => pt.day === d && pt.date === today && pt.n >= animals.length);
  const nextDay = p.weigh_days.filter((d) => addDays(p.start_date, d) > today || (addDays(p.start_date, d) === today && !doneToday(d))).sort((a, b) => a - b)[0];
  return {
    day: dayOf(p, today), week: weekOf(p, today), total_days: total,
    start_kg: startMean === null ? null : r(startMean), points, target_kg: target,
    target_line: startMean !== null && target !== null ? [{ day: 0, kg: r(startMean) }, { day: total, kg: target }] : null,
    gmq_g: gmq, gap_kg: gap, status,
    projection_kg: startMean !== null && gmq !== null ? r(startMean + (gmq * total) / 1000) : null,
    flagged,
    next_weighing: nextDay === undefined ? null : { day: nextDay, date: addDays(p.start_date, nextDay), in_days: daysBetween(today, addDays(p.start_date, nextDay)) },
  };
}
