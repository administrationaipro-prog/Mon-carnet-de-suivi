// Objectifs de l'élevage : l'éleveur fixe ses cibles, l'application mesure l'écart. Aucune cible n'est une recommandation.
export type GoalCode = 'weaned_per_ewe' | 'fertility' | 'lamb_mortality' | 'weight_at' | 'feed_per_kg' | 'margin_per_sold' | 'farm_margin';
export type Goal = { on: boolean; target: number; age?: number };
export type Goals = Record<GoalCode, Goal>;
export const GOAL_CODES: GoalCode[] = ['weaned_per_ewe', 'fertility', 'lamb_mortality', 'weight_at', 'feed_per_kg', 'margin_per_sold', 'farm_margin'];
export const MONEY_GOALS: GoalCode[] = ['feed_per_kg', 'margin_per_sold', 'farm_margin'];
export const WEIGHT_AGES = [30, 60, 90, 120, 150, 180];

/** Sens (au moins / au plus), bornes et pas de réglage. */
export const GOAL_SPEC: Record<GoalCode, { dir: 'min' | 'max'; min: number; max: number; step: number; group: 'repro' | 'growth' | 'money' }> = {
  weaned_per_ewe: { dir: 'min', min: 0.5, max: 3, step: 0.1, group: 'repro' },
  fertility: { dir: 'min', min: 50, max: 100, step: 1, group: 'repro' },
  lamb_mortality: { dir: 'max', min: 0, max: 50, step: 1, group: 'repro' },
  weight_at: { dir: 'min', min: 3, max: 80, step: 0.5, group: 'growth' },
  feed_per_kg: { dir: 'max', min: 0.2, max: 20, step: 0.1, group: 'money' },
  margin_per_sold: { dir: 'min', min: -500, max: 2000, step: 5, group: 'money' },
  farm_margin: { dir: 'min', min: -100000, max: 1000000, step: 100, group: 'money' },
};

/** Valeurs proposées au départ : des exemples à ajuster, pas des références. */
export const DEFAULT_GOALS: Goals = {
  weaned_per_ewe: { on: true, target: 1.4 },
  fertility: { on: true, target: 90 },
  lamb_mortality: { on: true, target: 10 },
  weight_at: { on: true, target: 25, age: 120 },
  feed_per_kg: { on: true, target: 2.5 },
  margin_per_sold: { on: true, target: 150 },
  farm_margin: { on: false, target: 0 },
};

const snap = (v: number, step: number) => Math.round(v / step) * step;
export function mergeGoals(x: Partial<Record<GoalCode, Partial<Goal>>> | null | undefined): Goals {
  const out = {} as Goals;
  for (const k of GOAL_CODES) {
    const d = DEFAULT_GOALS[k], v = x?.[k] ?? {}, sp = GOAL_SPEC[k];
    const t = typeof v.target === 'number' && Number.isFinite(v.target) ? Math.min(sp.max, Math.max(sp.min, v.target)) : d.target;
    out[k] = { on: typeof v.on === 'boolean' ? v.on : d.on, target: Math.round(snap(t, sp.step) * 100) / 100 };
    if (k === 'weight_at') out[k].age = WEIGHT_AGES.includes(v.age as number) ? v.age : d.age;
  }
  return out;
}

/** Où en est-on : atteint, et progression vers la cible (1 = atteint). */
export function progress(code: GoalCode, value: number | null, target: number) {
  if (value === null) return { reached: null, ratio: null };
  const dir = GOAL_SPEC[code].dir;
  const reached = dir === 'min' ? value >= target : value <= target;
  let ratio: number;
  if (reached) ratio = 1;
  else if (dir === 'min') ratio = target > 0 ? Math.max(0, value / target) : 0;
  else ratio = value > 0 ? Math.max(0, target / value) : 0;
  return { reached, ratio: Math.round(Math.min(1, ratio) * 100) / 100 };
}
