/**
 * Part de la ration de chaque animal et valeur nutritive : estimations descriptives, jamais un conseil.
 *
 * Appétit (matière sèche, % du poids vif) d'après les références publiées
 * (NRC 2007, CIIRPO/Idele, Inn'Ovin, FAO) :
 *  - brebis / chèvre qui allaite : 3 % ; autre adulte : 2 %
 *  - jeune < 3 semaines : 0 (lait) ; 3–6 semaines : 1 % ; 6 semaines–3 mois sous la mère : 2,5 %
 *  - jeune sevré ou de plus de 3 mois : 4 % (3 % entre 6 et 12 mois)
 * Besoin en énergie (UFL/jour) : entretien 0,0345 × PV^0,75 (INRA 2018), multiplié par le coefficient d'activité
 * au pâturage s'il est fixé par le vétérinaire ; + 0,71 UFL par kg de lait (1,5 kg/j pour un petit, 2,2 kg/j pour deux et plus) ;
 * + croissance avant 1 an, au repère de la race (milieu de la fourchette ; 150 g/j si la race est inconnue).
 * Poids adulte (pour un animal jamais pesé) : repère de la race (moyenne des races pour un croisé).
 */
import { daysBetween } from './indicators.js';
import { animalRef, type GestFeed, type Override } from './breedRefs.js';

export const YOUNG_DAYS = 183; // « jeune » = moins de 6 mois
const SUCKLE_DAYS = 90;
const LACT_DAYS = 120;
export const MAINT = 0.0345; // UFL par kg de poids métabolique (INRA 2018)

export type Beast = {
  id: string; internal_id?: string; sex: 'M' | 'F'; species: string; birth_date: string | null; dam_id: string | null;
  lot_id: string | null; weight: number | null; birth_weight: number | null;
  breed_code?: string | null; breed_mix?: string[] | null;
};
export type RefOpts = { overrides?: Map<string, Override>; activity?: number; gest?: Map<string, GestFeed> };

/**
 * Gestation : supplément d'énergie en part de l'entretien, selon le stade et le nombre d'agneaux portés (1, 2, 3 et plus).
 * Total sur la gestation calé sur Benoit et Veysset, INRAE Productions Animales 2021 (34-2), équation (8), reprenant
 * le GIEC 2019 (éq. 10.13) : par mise bas, entretien annuel × (0,049 × agneaux + 0,028), soit ≈ 28, 46 et 64 jours
 * d'entretien en plus pour 1, 2 et 3 agneaux. Répartition (ordre de grandeur) : l'essentiel pendant les 6 dernières
 * semaines, quand le fœtus grandit ; un peu dès le début (les besoins de début de gestation de l'INRA 2018 étaient
 * jugés un peu sous-estimés). Nombre inconnu : compté pour un.
 */
export type GestPhase = 'early' | 'month4' | 'late';
export const GEST_EXTRA: Record<GestPhase, [number, number, number]> = { early: [0.05, 0.05, 0.05], month4: [0.15, 0.25, 0.35], late: [0.5, 0.88, 1.27] };
export const GEST_MAT: Record<GestPhase, [number, number, number]> = { early: [10, 10, 10], month4: [11, 12, 12], late: [12, 14, 15] };
export function gestPhase(daysLeft: number): GestPhase { return daysLeft <= 42 ? 'late' : daysLeft <= 60 ? 'month4' : 'early'; }
export type Nutri = { ref: string | null; ms: number; ufl: number; mat: number };
export type PlanItem = {
  food: string; label: string; stock_item_id?: string | null; qty?: number | null; from_stock?: boolean;
  split?: 'lot' | 'age'; qty_young?: number | null; nutri?: Nutri | null;
};
export type Stage = 'lactating' | 'pregnant' | 'adult' | 'milk' | 'starting' | 'suckling' | 'growing';

export const ageDays = (b: Beast, date: string) => (b.birth_date ? daysBetween(String(b.birth_date).slice(0, 10), date) : null);
export const isYoung = (b: Beast, date: string) => { const a = ageDays(b, date); return a !== null && a >= 0 && a < YOUNG_DAYS; };

/** Composition d'un lot : adultes et jeunes (moins de 6 mois, d'après la date de naissance). */
export function composition(lot: Beast[], date: string) {
  const young = lot.filter((b) => isYoung(b, date)).length;
  return { heads: lot.length, adults: lot.length - young, young };
}

/** Quantité totale par jour pour le lot (kg brut). */
export function itemTotalKg(it: PlanItem, c: { heads: number; adults: number; young: number }) {
  if (it.split === 'age') return (it.qty ?? 0) * c.adults + (it.qty_young ?? 0) * c.young;
  return (it.qty ?? 0) * c.heads;
}

export function profile(b: Beast, herd: Beast[], date: string, opts: RefOpts = {}) {
  const age = ageDays(b, date);
  const ref = animalRef(b, age, opts.overrides);
  const adultKg = ref.adult_kg;
  const refGain = (ref.gain[0] + ref.gain[1]) / 2000; // kg/jour
  let weight = b.weight, estimated = false;
  if (!weight) {
    estimated = true;
    weight = age !== null && age < 365 ? Math.min(adultKg, (b.birth_weight ?? 3.5) + refGain * Math.max(0, age)) : adultKg;
  }
  const young = herd.filter((y) => y.dam_id === b.id && (ageDays(y, date) ?? 999) < LACT_DAYS && (ageDays(y, date) ?? -1) >= 0).length;
  const dam = b.dam_id ? herd.find((x) => x.id === b.dam_id && x.lot_id && x.lot_id === b.lot_id) : undefined;
  let stage: Stage, pct: number;
  if (age !== null && age < 21) { stage = 'milk'; pct = 0; }
  else if (age !== null && age < 42) { stage = 'starting'; pct = 1; }
  else if (age !== null && age < SUCKLE_DAYS && dam) { stage = 'suckling'; pct = 2.5; }
  else if (age !== null && age < 365) { stage = 'growing'; pct = age < YOUNG_DAYS ? 4 : 3; }
  else if (b.sex === 'F' && young > 0) { stage = 'lactating'; pct = 3; }
  else { stage = 'adult'; pct = 2; }
  const g = b.sex === 'F' ? opts.gest?.get(b.id) : undefined;
  let gest: null | { phase: GestPhase; days_left: number; expected: string; litter: number | null; confirmed: boolean | null; extra_ufl: number } = null;
  const maint = MAINT * weight ** 0.75 * (opts.activity ?? 1);
  let need = maint;
  if (stage === 'lactating') need += (young >= 2 ? 2.2 : 1.5) * 0.71;
  const growing = age !== null && age < 365 && adultKg > weight;
  if (growing) need += refGain * (1.5 + 0.05 * weight);
  let matRef = stage === 'lactating' ? 14 : age !== null && age < 365 ? 15 : 10;
  if (g && (age === null || age >= 180)) {
    const daysLeft = daysBetween(date, g.expected);
    const phase = gestPhase(daysLeft);
    const i = Math.min(3, g.litter ?? 1) - 1;
    const extra = MAINT * weight ** 0.75 * GEST_EXTRA[phase][i];
    need += extra;
    matRef = Math.max(matRef, GEST_MAT[phase][i]);
    // fin de gestation avec plusieurs agneaux : l'utérus occupe de la place, l'appétit baisse un peu
    if (phase === 'late' && i > 0) pct = r(pct * 0.9, 2);
    if (stage === 'adult') stage = 'pregnant';
    gest = { phase, days_left: Math.max(0, daysLeft), expected: g.expected, litter: g.litter, confirmed: g.confirmed, extra_ufl: r(extra, 2) };
  }
  return {
    stage, age_days: age, weight: r(weight, 1), weight_estimated: estimated, appetite_pct: pct,
    appetite_kg_dm: r((weight * pct) / 100, 3), need_ufl: r(need, 2), mat_ref_pct: matRef,
    lactating_young: stage === 'lactating' ? young : 0, dam_id: dam?.id ?? null, gestation: gest,
    maint_ufl: r(maint, 2), ref: { adult_kg: adultKg, gain: ref.gain, gain_known: ref.gain_known, adult_known: ref.adult_known, parts: ref.parts, custom: ref.custom, weaned: ref.weaned },
  };
}
const r = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** Part de chaque article pour un animal du lot, puis valeur nutritive si elle est connue. */
export function animalRation(target: Beast, lot: Beast[], herd: Beast[], items: PlanItem[], date: string, opts: RefOpts = {}) {
  const profs = new Map(lot.map((b) => [b.id, profile(b, herd, date, opts)]));
  const me = profs.get(target.id)!;
  const sumApp = [...profs.values()].reduce((s, p) => s + p.appetite_kg_dm, 0);
  const c = composition(lot, date);
  const young = isYoung(target, date);
  const rows = items.filter((it) => it.food !== 'lick').map((it) => {
    let kg: number | null, share: number | null = null;
    if (it.split === 'age') kg = young ? (it.qty_young ?? null) : (it.qty ?? null);
    else if (it.qty == null) kg = null;
    else {
      share = sumApp > 0 ? me.appetite_kg_dm / sumApp : 1 / lot.length;
      kg = itemTotalKg(it, c) * share;
    }
    return { label: it.label, food: it.food, split: it.split ?? 'lot', kg: kg === null ? null : r(kg, 3), free: kg === null,
      share_pct: share === null ? null : r(share * 100, 1), nutri: it.nutri ?? null, free_est_kg: null as number | null };
  });
  // à volonté : ce qui reste de l'appétit, réparti entre les aliments à volonté dont la matière sèche est connue
  const fixedDm = rows.filter((x) => !x.free).reduce((s, x) => s + (x.nutri ? (x.kg! * x.nutri.ms) / 100 : 0), 0);
  const frees = rows.filter((x) => x.free);
  if (frees.length && frees.every((x) => x.nutri) && rows.filter((x) => !x.free).every((x) => x.nutri || !x.kg)) {
    const left = Math.max(0, me.appetite_kg_dm - fixedDm) / frees.length;
    for (const x of frees) x.free_est_kg = r(left / (x.nutri!.ms / 100), 3);
  }
  const withValue = rows.filter((x) => x.nutri && (x.kg || x.free_est_kg));
  const missing = rows.filter((x) => !x.nutri && (x.kg || x.free)).map((x) => x.label);
  let nutrition = null;
  if (withValue.length) {
    let dm = 0, ufl = 0, mat = 0;
    for (const x of withValue) { const d = ((x.kg ?? x.free_est_kg!) * x.nutri!.ms) / 100; dm += d; ufl += d * x.nutri!.ufl; mat += d * x.nutri!.mat; }
    const complete = missing.length === 0;
    const milk = me.stage === 'milk' || me.stage === 'starting' || me.stage === 'suckling';
    nutrition = {
      dm_kg: r(dm, 3), ufl: r(ufl, 2), mat_g: Math.round(mat), mat_pct: dm ? r(mat / dm / 10, 1) : null,
      need_ufl: me.need_ufl, mat_ref_pct: me.mat_ref_pct, complete, missing, with_milk: milk,
      coverage_pct: complete && !milk && me.need_ufl ? Math.round((ufl / me.need_ufl) * 100) : null,
      estimated_free: rows.some((x) => x.free_est_kg !== null),
    };
  }
  return { profile: me, items: rows, nutrition, composition: c };
}

/** Appétit moyen d'un adulte et d'un jeune du lot (pour l'aperçu dans l'éditeur de ration). */
export function lotShares(lot: Beast[], herd: Beast[], date: string, opts: RefOpts = {}) {
  const ad: number[] = [], yg: number[] = [];
  for (const b of lot) (isYoung(b, date) ? yg : ad).push(profile(b, herd, date, opts).appetite_kg_dm);
  const avg = (a: number[]) => (a.length ? r(a.reduce((s, x) => s + x, 0) / a.length, 3) : null);
  return { adults: ad.length, young: yg.length, app_adult: avg(ad), app_young: avg(yg) };
}
