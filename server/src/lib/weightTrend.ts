/**
 * Tendance de poids : rapproche deux constats — ce que dit la ration (énergie apportée / besoin estimé)
 * et ce que disent les pesées (gain moyen quotidien) — puis les compare au repère de la race.
 * Descriptif uniquement : aucune conclusion médicale, aucun conseil.
 */
import { daysBetween } from './indicators.js';

export type Weighing = { date: string; kg: number };
export type Signal = 'under' | 'ok' | 'over';
export type Verdict = 'slow' | 'in_range' | 'fast' | 'loss' | 'stable' | 'gain' | 'ration_under' | 'ration_ok' | 'ration_over' | 'unknown';

export const WINDOW_DAYS = 45;
export const MIN_SPAN_DAYS = 14;
export const PROJ_DAYS = 30;
const ADULT_LOSS = -20, ADULT_GAIN = 30; // g/j : en deçà / au-delà, le poids d'un adulte n'est plus « stable »

/** Gain moyen quotidien (g/j) par moindres carrés sur la fenêtre récente (+ la pesée juste avant). */
export function recentGain(ws: Weighing[], today: string): { gain_g: number; days: number; points: number; from: string } | null {
  const sorted = [...ws].sort((a, b) => a.date.localeCompare(b.date));
  const inWin = sorted.filter((w) => daysBetween(w.date, today) <= WINDOW_DAYS);
  const before = sorted.filter((w) => daysBetween(w.date, today) > WINDOW_DAYS).pop();
  const pts = before ? [before, ...inWin] : inWin;
  if (pts.length < 2) return null;
  const span = daysBetween(pts[0].date, pts[pts.length - 1].date);
  if (span < MIN_SPAN_DAYS) return null;
  const xs = pts.map((p) => daysBetween(pts[0].date, p.date)), ys = pts.map((p) => p.kg);
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length, my = ys.reduce((s, y) => s + y, 0) / ys.length;
  let num = 0, den = 0;
  for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  if (!den) return null;
  return { gain_g: Math.round((num / den) * 1000), days: span, points: pts.length, from: pts[0].date };
}

export function rationSignal(coverage: number | null): Signal | null {
  if (coverage === null) return null;
  return coverage < 90 ? 'under' : coverage > 110 ? 'over' : 'ok';
}

export function trend(input: {
  weighings: Weighing[]; today: string; growing: boolean; ref_gain: [number, number]; coverage_pct: number | null;
}) {
  const g = recentGain(input.weighings, input.today);
  const last = [...input.weighings].sort((a, b) => a.date.localeCompare(b.date)).pop() ?? null;
  let wVerdict: Verdict | null = null, wSignal: Signal | null = null;
  if (g) {
    if (input.growing) {
      wVerdict = g.gain_g < 0 ? 'loss' : g.gain_g < input.ref_gain[0] ? 'slow' : g.gain_g > input.ref_gain[1] ? 'fast' : 'in_range';
    } else {
      wVerdict = g.gain_g < ADULT_LOSS ? 'loss' : g.gain_g > ADULT_GAIN ? 'gain' : 'stable';
    }
    wSignal = wVerdict === 'loss' || wVerdict === 'slow' ? 'under' : wVerdict === 'fast' || wVerdict === 'gain' ? 'over' : 'ok';
  }
  const rSignal = rationSignal(input.coverage_pct);
  let verdict: Verdict, confidence: 'high' | 'medium' | 'low' | null;
  if (wVerdict) {
    verdict = wVerdict;
    confidence = rSignal === null ? 'medium' : rSignal === wSignal ? 'high' : 'low';
  } else if (rSignal) {
    verdict = rSignal === 'under' ? 'ration_under' : rSignal === 'over' ? 'ration_over' : 'ration_ok';
    confidence = 'low';
  } else { verdict = 'unknown'; confidence = null; }
  const proj = g && last ? Math.round((last.kg + (g.gain_g * PROJ_DAYS) / 1000) * 10) / 10 : null;
  const zone = input.growing && last
    ? [Math.round((last.kg + (input.ref_gain[0] * PROJ_DAYS) / 1000) * 10) / 10, Math.round((last.kg + (input.ref_gain[1] * PROJ_DAYS) / 1000) * 10) / 10] as [number, number]
    : null;
  return {
    verdict, confidence, gain: g, ration_signal: rSignal, weighing_signal: wSignal,
    last, projection: proj === null ? null : { days: PROJ_DAYS, kg: proj }, ref_zone: zone,
  };
}
