// Productivité des mères : carrière de chaque brebis, critères d'examen choisis par l'éleveur,
// indicateurs de reproduction par campagne. Calculs purs, descriptifs, sans conseil :
// une donnée absente donne null, jamais une valeur inventée.
import { addDays, daysBetween, mean, median, round, weightAtAge, wilson, type Weighing } from './indicators.js';

/** Âge (jours) à partir duquel un agneau vivant est compté comme sevré. */
export const WEAN_DAYS = 90;
const MONTH = 30.44;
const months = (a: string, b: string) => daysBetween(a, b) / MONTH;

export type ReproEv = { ewe_id: string; type: string; date: string; born_alive: number | null; born_dead: number | null; weaned: number | null };
export type Kid = { id: string; dam_id: string; internal_id: string; name: string | null; sex: string; birth_date: string | null; status: string; exit_date: string | null; birth_weight_kg: number | null };
export type HealthRow = { animal_id: string; date: string; famacha: number | null; bcs: number | null; kind: 'exam' | 'event'; treatment_kind?: string | null; body_zone?: string | null };
export type Ewe = { id: string; internal_id: string; name: string | null; breed_code: string | null; birth_date: string | null; status: string; lot_name?: string | null; species?: string };

export type LambFate = 'weaned' | 'nursing' | 'dead' | 'exited';
export type Lambing = {
  date: string; born_alive: number; born_dead: number; gap_months: number | null;
  lambs: { id: string; internal_id: string; name: string | null; sex: string; birth_weight_kg: number | null; fate: LambFate; j30: number | null }[];
  weaned: number; nursing: number; dead_young: number; unknown: number; j30_mean: number | null;
};

function fate(k: Kid, today: string): LambFate {
  const b = k.birth_date!;
  const weanDate = addDays(b, WEAN_DAYS);
  if (k.status === 'dead' && (!k.exit_date || k.exit_date < weanDate)) return 'dead';
  if (k.status !== 'active' && k.exit_date && k.exit_date < weanDate) return 'exited';
  if (k.status === 'active' && today < weanDate) return 'nursing';
  return 'weaned';
}

/** Mises bas d'une brebis : événements « mise bas » + agneaux reliés à leur mère (les deux sont rapprochés à ±3 jours). */
export function buildLambings(events: ReproEv[], kids: Kid[], wsBy: Map<string, Weighing[]>, today: string, maxGap = 30): Lambing[] {
  const ev = events.filter((e) => e.type === 'lambing').sort((a, b) => a.date.localeCompare(b.date));
  const weanings = events.filter((e) => e.type === 'weaning').sort((a, b) => a.date.localeCompare(b.date));
  const pool = kids.filter((k) => k.birth_date);
  const used = new Set<string>();
  const raw: { date: string; born_alive: number | null; born_dead: number; kids: Kid[] }[] = [];
  for (const e of ev) {
    const mine = pool.filter((k) => !used.has(k.id) && Math.abs(daysBetween(e.date, k.birth_date!)) <= 3);
    mine.forEach((k) => used.add(k.id));
    raw.push({ date: e.date, born_alive: e.born_alive, born_dead: e.born_dead ?? 0, kids: mine });
  }
  // agneaux sans événement de mise bas (cheptel importé, saisie directe) : regroupés par date de naissance
  const rest = pool.filter((k) => !used.has(k.id)).sort((a, b) => a.birth_date!.localeCompare(b.birth_date!));
  for (const k of rest) {
    const r = raw.find((x) => Math.abs(daysBetween(x.date, k.birth_date!)) <= 3);
    if (r) r.kids.push(k); else raw.push({ date: k.birth_date!, born_alive: null, born_dead: 0, kids: [k] });
  }
  raw.sort((a, b) => a.date.localeCompare(b.date));
  return raw.map((r, i) => {
    const lambs = r.kids.sort((a, b) => a.internal_id.localeCompare(b.internal_id)).map((k) => ({
      id: k.id, internal_id: k.internal_id, name: k.name, sex: k.sex, birth_weight_kg: k.birth_weight_kg,
      fate: fate(k, today), j30: weightAtAge(k.birth_date, wsBy.get(k.id) ?? [], 30, maxGap),
    }));
    const bornAlive = Math.max(r.born_alive ?? 0, lambs.length);
    let weaned = lambs.filter((l) => l.fate === 'weaned').length;
    const nursing = lambs.filter((l) => l.fate === 'nursing').length;
    const deadYoung = lambs.filter((l) => l.fate === 'dead').length + r.born_dead;
    let unknown = bornAlive - lambs.length; // nés vivants notés sans fiche agneau
    if (unknown > 0) {
      // un sevrage noté au carnet entre cette mise bas et la suivante complète l'information
      const next = raw[i + 1]?.date ?? '9999-12-31';
      const w = weanings.find((x) => x.date > r.date && x.date < next && x.weaned !== null);
      if (w) { const extra = Math.max(0, Math.min(unknown, (w.weaned ?? 0) - weaned)); weaned += extra; unknown = 0; }
    }
    const j30s = lambs.map((l) => l.j30).filter((x): x is number => x !== null);
    return {
      date: r.date, born_alive: bornAlive, born_dead: r.born_dead, gap_months: i > 0 ? round(months(raw[i - 1].date, r.date), 1) : null,
      lambs, weaned, nursing, dead_young: deadYoung, unknown, j30_mean: j30s.length ? round(mean(j30s)!, 1) : null,
    };
  });
}

export type Career = ReturnType<typeof careerOf>;
export function careerOf(ewe: Ewe, events: ReproEv[], lambings: Lambing[], today: string) {
  const n = lambings.length;
  const first = lambings[0]?.date ?? null;
  const bornTotal = lambings.reduce((s, l) => s + l.born_alive + l.born_dead, 0);
  const weaned = lambings.reduce((s, l) => s + l.weaned, 0);
  const nursing = lambings.reduce((s, l) => s + l.nursing, 0);
  const deadYoung = lambings.reduce((s, l) => s + l.dead_young, 0);
  const unknown = lambings.reduce((s, l) => s + l.unknown, 0);
  const settled = bornTotal - nursing - unknown;
  const gaps = lambings.map((l) => l.gap_months).filter((x): x is number => x !== null);
  // agneaux sevrés par an : sur la carrière écoulée jusqu'à il y a 90 j (au moins 12 mois), pour ne pas pénaliser une mise bas récente
  const span = first ? months(first, addDays(today, -WEAN_DAYS)) : null;
  const perYear = span !== null && span >= 0 ? round((weaned * 12) / Math.max(12, span), 2) : null;
  const allJ30 = lambings.flatMap((l) => l.lambs.map((x) => x.j30)).filter((x): x is number => x !== null);
  const weanedDates = lambings.flatMap((l) => l.lambs.filter((x) => x.fate === 'weaned').map(() => addDays(l.date, WEAN_DAYS)));
  const reproDates = events.filter((e) => ['mating', 'lambing'].includes(e.type)).map((e) => e.date).concat(lambings.map((l) => l.date)).sort();
  return {
    n_lambings: n, first_lambing: first,
    age_first_months: first && ewe.birth_date ? round(months(ewe.birth_date, first), 0) : null,
    career_months: first ? round(months(first, today), 0) : null,
    born_total: bornTotal, born_alive: lambings.reduce((s, l) => s + l.born_alive, 0),
    litter_mean: n ? round(bornTotal / n, 2) : null,
    weaned, nursing, dead_young: deadYoung, unknown,
    weaned_pct: settled > 0 ? round(weaned / settled, 3) : null,
    interval_months: gaps.length ? round(mean(gaps)!, 1) : null,
    weaned_per_year: perYear,
    j30_mean: allJ30.length ? round(mean(allJ30)!, 1) : null,
    last_weaned: weanedDates.sort().pop() ?? null,
    first_repro: reproDates[0] ?? null,
    matings: events.filter((e) => e.type === 'mating').length,
    last_lambing: lambings[n - 1]?.date ?? null,
  };
}

export function healthOf(rows: HealthRow[], today: string) {
  const since = addDays(today, -365);
  const tours = rows.filter((r) => r.famacha !== null || r.bcs !== null).sort((a, b) => a.date.localeCompare(b.date));
  // une tournée par date : l'examen 5 points prime sur l'observation
  const byDate = new Map<string, { date: string; famacha: number | null; bcs: number | null }>();
  for (const r of tours) {
    const x = byDate.get(r.date) ?? { date: r.date, famacha: null, bcs: null };
    if (r.famacha !== null && (x.famacha === null || r.kind === 'exam')) x.famacha = r.famacha;
    if (r.bcs !== null && (x.bcs === null || r.kind === 'exam')) x.bcs = r.bcs;
    byDate.set(r.date, x);
  }
  const all = [...byDate.values()];
  const year = rows.filter((r) => r.date >= since);
  return {
    tours: all.slice(-4),
    famacha_high: all.filter((x) => x.date >= since && (x.famacha ?? 0) >= 4).map((x) => x.date),
    dewormers_12m: year.filter((r) => r.kind === 'event' && r.treatment_kind === 'dewormer').length,
    mastitis: year.filter((r) => r.kind === 'event' && r.body_zone === 'udder').map((r) => r.date).sort(),
    lameness: year.filter((r) => r.kind === 'event' && r.body_zone === 'legs').map((r) => r.date).sort(),
  };
}
export type Health = ReturnType<typeof healthOf>;

// ---------- Critères d'examen ----------
export type Criteria = {
  no_weaned: { on: boolean; months: number };
  light_lambs: { on: boolean; pct: number };
  long_interval: { on: boolean; months: number };
  famacha: { on: boolean; count: number };
  mastitis: { on: boolean };
  lameness: { on: boolean; count: number };
  age: { on: boolean; years: number };
};
export const CRITERIA_CODES = ['no_weaned', 'light_lambs', 'long_interval', 'famacha', 'mastitis', 'lameness', 'age'] as const;
export type CriterionCode = (typeof CRITERIA_CODES)[number];
/** Réglages de départ : modifiables, rien n'est imposé. */
export const DEFAULT_CRITERIA: Criteria = {
  no_weaned: { on: true, months: 12 }, light_lambs: { on: true, pct: 85 }, long_interval: { on: false, months: 12 },
  famacha: { on: true, count: 2 }, mastitis: { on: true }, lameness: { on: false, count: 2 }, age: { on: false, years: 7 },
};
export function mergeCriteria(x: Partial<Criteria> | null | undefined): Criteria {
  const out: any = {};
  for (const k of CRITERIA_CODES) out[k] = { ...DEFAULT_CRITERIA[k], ...((x as any)?.[k] ?? {}) };
  return out;
}

export type Medians = { weaned_per_year: number | null; j30: number | null; interval: number | null; dead_young: number | null; dewormers: number | null; wpy_min: number | null; wpy_max: number | null; n: number };
export function herdMedians(list: { career: Career; health: Health }[]): Medians {
  const withLambing = list.filter((x) => x.career.n_lambings > 0);
  const pick = (f: (x: { career: Career; health: Health }) => number | null) => withLambing.map(f).filter((v): v is number => v !== null);
  const wpy = pick((x) => x.career.weaned_per_year);
  const med = (xs: number[]) => (xs.length ? round(median(xs)!, 2) : null);
  return {
    n: withLambing.length, weaned_per_year: med(wpy), j30: med(pick((x) => x.career.j30_mean)), interval: med(pick((x) => x.career.interval_months)),
    dead_young: med(pick((x) => x.career.dead_young)), dewormers: med(pick((x) => x.health.dewormers_12m)),
    wpy_min: wpy.length ? Math.min(...wpy) : null, wpy_max: wpy.length ? Math.max(...wpy) : null,
  };
}

export type Reason = { code: CriterionCode; [k: string]: unknown };
/** Raisons pour lesquelles une brebis remplit un critère (toutes, actives ou non : le filtrage se fait après). */
export function reasonsFor(ewe: Ewe, career: Career, health: Health, lambings: Lambing[], cr: Criteria, med: Medians, today: string): Reason[] {
  const out: Reason[] = [];
  if (career.first_repro && career.nursing === 0) {
    const ref = career.last_weaned ?? career.first_repro;
    const m = months(ref, today);
    if (m >= cr.no_weaned.months) out.push({ code: 'no_weaned', months: Math.floor(m), never: !career.last_weaned, lambings: career.n_lambings, matings: career.matings });
  }
  const recent = lambings.filter((l) => l.date >= addDays(today, -730)).flatMap((l) => l.lambs.map((x) => x.j30)).filter((x): x is number => x !== null);
  if (recent.length && med.j30 && mean(recent)! < (med.j30 * cr.light_lambs.pct) / 100) out.push({ code: 'light_lambs', value: round(mean(recent)!, 1), median: med.j30 });
  if (career.interval_months !== null && career.interval_months > cr.long_interval.months) out.push({ code: 'long_interval', value: career.interval_months });
  if (health.famacha_high.length >= cr.famacha.count) out.push({ code: 'famacha', dates: health.famacha_high });
  if (health.mastitis.length) out.push({ code: 'mastitis', date: health.mastitis[health.mastitis.length - 1] });
  if (health.lameness.length >= cr.lameness.count) out.push({ code: 'lameness', n: health.lameness.length });
  if (ewe.birth_date) { const y = Math.floor(daysBetween(ewe.birth_date, today) / 365.25); if (y >= cr.age.years) out.push({ code: 'age', years: y }); }
  return out;
}
export const activeReasons = (rs: Reason[], cr: Criteria) => rs.filter((r) => cr[r.code].on);

// ---------- Indicateurs par campagne (luttes de septembre à août) ----------
export const GESTATION = 150;
export const campaignOf = (lambingDate: string) => { const c = addDays(lambingDate, -GESTATION); const y = +c.slice(0, 4); return +c.slice(5, 7) >= 9 ? y : y - 1; };
export const matingCampaign = (d: string) => { const y = +d.slice(0, 4); return +d.slice(5, 7) >= 9 ? y : y - 1; };

export type EweData = { ewe: Ewe; events: ReproEv[]; lambings: Lambing[] };
export function campaignKpis(year: number, data: EweData[]) {
  const mated = new Map<string, EweData>(), lambed: { d: EweData; l: Lambing; idx: number }[] = [], noMatingDate: string[] = [];
  for (const d of data) {
    const hasMating = d.events.some((e) => e.type === 'mating' && matingCampaign(e.date) === year);
    const ls = d.lambings.map((l, idx) => ({ l, idx })).filter(({ l }) => campaignOf(l.date) === year);
    if (hasMating || ls.length) mated.set(d.ewe.id, d);
    // une seule mise bas par brebis et par campagne (la première)
    if (ls.length) { lambed.push({ d, ...ls[0] }); if (!hasMating) noMatingDate.push(d.ewe.id); }
  }
  const nMated = mated.size, nLambed = lambed.length;
  const born = lambed.reduce((s, x) => s + x.l.born_alive + x.l.born_dead, 0);
  const weaned = lambed.reduce((s, x) => s + x.l.weaned, 0);
  const nursing = lambed.reduce((s, x) => s + x.l.nursing, 0);
  const unknown = lambed.reduce((s, x) => s + x.l.unknown, 0);
  const dead = lambed.reduce((s, x) => s + x.l.dead_young, 0);
  const settled = born - nursing - unknown;
  const doubles = lambed.filter((x) => x.l.born_alive + x.l.born_dead >= 2).length;
  const gaps = lambed.map((x) => x.l.gap_months).filter((v): v is number => v !== null);
  const firsts = lambed.filter((x) => x.idx === 0 && x.d.ewe.birth_date).map((x) => round(months(x.d.ewe.birth_date!, x.l.date), 0));
  const perMonth = Array.from({ length: 12 }, () => 0);
  for (const x of lambed) perMonth[+x.l.date.slice(5, 7) - 1]++;
  const lambedIds = new Set(lambed.map((x) => x.d.ewe.id));
  const stat = (xs: number[]) => (xs.length ? { median: round(median(xs)!, 1), min: Math.min(...xs), max: Math.max(...xs), n: xs.length } : { median: null, min: null, max: null, n: 0 });
  return {
    year, mated: nMated, lambed: nLambed,
    fertility: { value: nMated ? round(nLambed / nMated, 3) : null, num: nLambed, den: nMated, ci: wilson(nLambed, nMated) },
    prolificacy: { value: nLambed ? round(born / nLambed, 2) : null, num: born, den: nLambed, doubles, singles: nLambed - doubles },
    survival: { value: settled > 0 ? round(weaned / settled, 3) : null, num: weaned, den: settled },
    mortality: { value: settled > 0 ? round(dead / settled, 3) : null, num: dead, den: settled, first_week: lambed.reduce((s, x) => s + x.l.born_dead, 0) },
    productivity: { value: nMated ? round(weaned / nMated, 2) : null, num: weaned, den: nMated, nursing },
    interval: stat(gaps), first_age: stat(firsts),
    per_month: perMonth,
    missing: { lambings_without_count: lambed.filter((x) => x.l.unknown > 0).length, without_mating_date: noMatingDate.length },
    not_lambed: [...mated.values()].filter((d) => !lambedIds.has(d.ewe.id)).map((d) => ({ id: d.ewe.id, internal_id: d.ewe.internal_id, name: d.ewe.name })),
    dead_lambs: lambed.flatMap((x) => x.l.lambs.filter((l) => l.fate === 'dead').map((l) => ({ id: l.id, internal_id: l.internal_id, dam: x.d.ewe.internal_id }))),
  };
}
export function campaignYears(data: EweData[]): number[] {
  const ys = new Set<number>();
  for (const d of data) {
    for (const e of d.events) if (e.type === 'mating') ys.add(matingCampaign(e.date));
    for (const l of d.lambings) ys.add(campaignOf(l.date));
  }
  return [...ys].sort((a, b) => b - a);
}
