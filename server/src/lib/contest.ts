// Concours des jeunes : croissance de la naissance à 90 jours, par catégorie (espèce × sexe × naissance simple/double/triple).
// Calcul pur, sans base de données : testé directement.

export type ContestRules = {
  deworm_from_day: number; deworm_to_day: number; penalty_g_per_day: number; tolerance_pct: number;
  podium_size: number; close_date: string;
};
export type EntryInput = {
  birth_date: string; birth_weight_kg: number | null; birth_photo: boolean;
  weighings: { id?: string; date: string; weight_kg: number; photo: boolean }[];
  dewormers: { date: string; product: string | null; dose_ml: number | null; product_lot: string | null; photo: boolean }[];
  control: { weight_kg: number; date: string } | null;
  gap_accepted: boolean;
  health_status: 'good' | 'not_good' | null;
  status: 'active' | 'withdrawn' | 'excluded';
};
export type Milestone = { day: 30 | 60 | 90; due: string; weighing_id: string | null; date: string | null; weight_kg: number | null; age: number | null; photo: boolean; state: 'done' | 'no_photo' | 'missing' | 'upcoming' };
export type Deworm = { state: 'pending' | 'ok' | 'late' | 'early' | 'missing' | 'incomplete'; date: string | null; age: number | null; points: number; missing: string[] };
export type EntryResult = {
  age: number; milestones: Milestone[];
  gmq: number | null; final: boolean; source: 'control' | 'declared' | 'provisional' | null; w90: number | null;
  declared_gmq: number | null; gap_pct: number | null; gap_ok: boolean | null;
  deworm: Deworm; points: number; penalty_g: number; score: number | null;
  flags: string[];          // codes affichés à l'organisateur
  blocking: string[];       // raisons pour lesquelles l'animal ne peut pas être classé (en l'état)
  eliminated: string | null; // élimination définitive
};

export const WINDOWS: Record<30 | 60 | 90, [number, number]> = { 30: [20, 40], 60: [50, 70], 90: [80, 100] };

const day = (iso: string) => Date.parse(iso + 'T12:00:00Z') / 86400000;
export const ageAt = (birth: string, iso: string) => Math.round(day(iso) - day(birth));
export const addDays = (iso: string, n: number) => new Date((day(iso) + n) * 86400000).toISOString().slice(0, 10);
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Pesée retenue pour une étape : la plus proche du jour cible dans la fenêtre, en préférant celles qui ont une photo. */
function pick(birth: string, ws: EntryInput['weighings'], target: 30 | 60 | 90) {
  const [lo, hi] = WINDOWS[target];
  const c = ws.map((w) => ({ ...w, age: ageAt(birth, w.date) })).filter((w) => w.age >= lo && w.age <= hi);
  c.sort((a, b) => Number(b.photo) - Number(a.photo) || Math.abs(a.age - target) - Math.abs(b.age - target));
  return c[0] ?? null;
}

const gmqOf = (bw: number, w: number, age: number) => (age > 0 ? ((w - bw) * 1000) / age : null);

export function evaluateDeworm(birth: string, today: string, list: EntryInput['dewormers'], rules: ContestRules): Deworm {
  const age = ageAt(birth, today);
  const cands = list.map((d) => ({ ...d, age: ageAt(birth, d.date) })).filter((d) => d.age >= 0 && d.age <= 100);
  const pts = (a: number) => (a < rules.deworm_from_day ? rules.deworm_from_day - a : a > rules.deworm_to_day ? a - rules.deworm_to_day : 0);
  if (!cands.length) {
    // Rien d'enregistré : en attente tant que la fenêtre n'est pas close, puis élimination une fois les 90 jours passés
    if (age > 90 || today > rules.close_date) return { state: 'missing', date: null, age: null, points: 0, missing: [] };
    return { state: 'pending', date: null, age: null, points: age > rules.deworm_to_day ? age - rules.deworm_to_day : 0, missing: [] };
  }
  cands.sort((a, b) => pts(a.age) - pts(b.age) || a.age - b.age);
  const d = cands[0];
  const missing = [!d.product && 'product', d.dose_ml == null && 'dose', !d.product_lot && 'lot', !d.photo && 'photo'].filter(Boolean) as string[];
  const p = pts(d.age);
  const state = missing.length ? 'incomplete' : d.age < rules.deworm_from_day ? 'early' : d.age > rules.deworm_to_day ? 'late' : 'ok';
  return { state, date: d.date, age: d.age, points: p, missing };
}

export function evaluateEntry(e: EntryInput, rules: ContestRules, today: string): EntryResult {
  const age = ageAt(e.birth_date, today);
  const flags: string[] = [], blocking: string[] = [];
  let eliminated: string | null = null;
  const bw = e.birth_weight_kg;
  const closed = today > rules.close_date;

  const milestones: Milestone[] = ([30, 60, 90] as const).map((t) => {
    const w = pick(e.birth_date, e.weighings, t);
    const due = addDays(e.birth_date, t);
    if (w) return { day: t, due, weighing_id: w.id ?? null, date: w.date, weight_kg: w.weight_kg, age: w.age, photo: w.photo, state: w.photo ? 'done' : 'no_photo' };
    return { day: t, due, weighing_id: null, date: null, weight_kg: null, age: null, photo: false, state: age > WINDOWS[t][1] || closed ? 'missing' : 'upcoming' };
  });

  if (!e.birth_photo) { flags.push('birth_photo_missing'); blocking.push('birth_photo_missing'); }
  if (bw == null) { flags.push('birth_weight_missing'); blocking.push('birth_weight_missing'); }
  for (const m of milestones) {
    if (m.state === 'no_photo') { flags.push(`photo_missing_j${m.day}`); blocking.push(`photo_missing_j${m.day}`); }
    if (m.state === 'missing') flags.push(`weighing_missing_j${m.day}`);
  }

  // Croissance : pesée de contrôle > pesée J90 déclarée > dernière pesée avec photo (provisoire)
  const j90 = milestones[2];
  const declared = bw != null && j90.weight_kg != null && j90.age ? gmqOf(bw, j90.weight_kg, j90.age) : null;
  let gmq: number | null = null, source: EntryResult['source'] = null, final = false;
  let gap_pct: number | null = null, gap_ok: boolean | null = null;
  if (bw != null && e.control) {
    const ca = ageAt(e.birth_date, e.control.date);
    gmq = gmqOf(bw, e.control.weight_kg, ca); source = 'control'; final = gmq != null;
    if (ca < WINDOWS[90][0] || ca > WINDOWS[90][1]) flags.push('control_out_of_window');
    if (declared != null && ca > 0) {
      const expected = bw + (declared * ca) / 1000;
      gap_pct = r1(((e.control.weight_kg - expected) / expected) * 100);
      gap_ok = Math.abs(gap_pct) <= rules.tolerance_pct;
      if (!gap_ok) { flags.push('gap_exceeded'); if (!e.gap_accepted) blocking.push('gap_exceeded'); }
    }
  } else if (declared != null && j90.photo) {
    gmq = declared; source = 'declared'; final = true;
  } else if (bw != null) {
    const last = e.weighings.filter((w) => w.photo).map((w) => ({ ...w, age: ageAt(e.birth_date, w.date) })).filter((w) => w.age > 0 && w.age <= 100).sort((a, b) => b.age - a.age)[0];
    if (last) { gmq = gmqOf(bw, last.weight_kg, last.age); source = 'provisional'; }
  }
  if (!final && (j90.state === 'missing')) blocking.push('weighing_missing_j90');

  const deworm = evaluateDeworm(e.birth_date, today, e.dewormers, rules);
  if (deworm.state === 'missing') { flags.push('deworm_missing'); eliminated = 'deworm_missing'; }
  if (deworm.state === 'incomplete') { flags.push('deworm_incomplete'); blocking.push('deworm_incomplete'); }
  if (deworm.state === 'late' || deworm.state === 'early' || (deworm.state === 'incomplete' && deworm.points)) flags.push('deworm_out_of_window');
  if (e.health_status === 'not_good') { flags.push('health_not_good'); eliminated = 'health_not_good'; }
  if (e.status === 'excluded') eliminated = 'excluded';
  if (e.status === 'withdrawn') eliminated = 'withdrawn';

  const points = deworm.points;
  const penalty_g = r1(points * rules.penalty_g_per_day);
  const g = gmq == null ? null : Math.round(gmq);
  const w90 = gmq != null && bw != null ? r1(bw + (gmq * 90) / 1000) : null;
  return {
    age, milestones, gmq: g, final, source, w90, declared_gmq: declared == null ? null : Math.round(declared), gap_pct, gap_ok,
    deworm, points, penalty_g, score: g == null ? null : r1(g - penalty_g), flags, blocking, eliminated,
  };
}

export type Ranked<T> = T & { r: EntryResult; rank: number | null; podium: boolean; needs_control: boolean; needs_health: boolean };

/** Classement d'une catégorie : classables (finals, sans blocage) d'abord, puis provisoires, puis non classés / éliminés. */
export function rankCategory<T extends { control_done: boolean; health_status: string | null; r: EntryResult }>(items: T[], rules: ContestRules): Ranked<T>[] {
  const cmp = (a: T, b: T) => (b.r.score ?? -1e9) - (a.r.score ?? -1e9) || (b.r.w90 ?? 0) - (a.r.w90 ?? 0);
  const rankable = items.filter((x) => !x.r.eliminated && !x.r.blocking.length && x.r.final).sort(cmp);
  const prov = items.filter((x) => !x.r.eliminated && !x.r.blocking.length && !x.r.final && x.r.gmq != null).sort(cmp);
  const rest = items.filter((x) => !rankable.includes(x) && !prov.includes(x)).sort(cmp);
  return [
    ...rankable.map((x, i) => ({ ...x, rank: i + 1, podium: i < rules.podium_size, needs_control: i < rules.podium_size && !x.control_done, needs_health: i < rules.podium_size && x.health_status !== 'good' })),
    ...prov.map((x) => ({ ...x, rank: null, podium: false, needs_control: false, needs_health: false })),
    ...rest.map((x) => ({ ...x, rank: null, podium: false, needs_control: false, needs_health: false })),
  ];
}

/** Publication possible : date de clôture passée ou plus aucun animal en cours, et podiums contrôlés (pesée + santé). */
export function publishBlockers(cats: { key: string; rows: Ranked<{ control_done: boolean; health_status: string | null; r: EntryResult }>[] }[], rules: ContestRules, today: string) {
  const out: { code: string; category?: string; n?: number }[] = [];
  const pending = cats.flatMap((c) => c.rows).filter((x) => !x.r.eliminated && !x.r.final).length;
  if (today <= rules.close_date && pending) out.push({ code: 'entries_in_progress', n: pending });
  for (const c of cats) {
    const ctrl = c.rows.filter((x) => x.needs_control).length, health = c.rows.filter((x) => x.needs_health).length;
    if (ctrl) out.push({ code: 'controls_missing', category: c.key, n: ctrl });
    if (health) out.push({ code: 'health_missing', category: c.key, n: health });
  }
  if (!cats.some((c) => c.rows.some((x) => x.rank))) out.push({ code: 'nobody_ranked' });
  return out;
}

export const categoryKey = (species: string, sex: string, litter: number) => `${species}-${sex}-${litter}`;
