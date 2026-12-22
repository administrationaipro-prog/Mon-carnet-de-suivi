/**
 * Repères indicatifs par race (ovins) : poids adulte et croissance des agneaux.
 * Le calcul du besoin est le même pour toutes les races (INRA 2018) ; la race intervient par le poids adulte
 * et la vitesse de croissance attendue (catégorie race × sexe, Nozière et al., 2026).
 * Sources : INRAE Antilles, Mahieu et al. 1997 (Martinik) ; Wildeus et al. 2005 (Saint-Martin, Blackbelly, au pâturage) ;
 * OSON et Institut de l'Élevage (Île-de-France, contrôle de performances en métropole).
 * Ces repères peuvent être remplacés, élevage par élevage, par le vétérinaire.
 */
import { gestation } from './gestation.js';
import { partsOf } from './breeds.js';

export type Range = [number, number]; // g/jour
export type BreedRef = {
  adult_f: number | null; adult_m: number | null;
  gain_pre: Range | null; // avant sevrage
  gain_post: Range | null; // après sevrage
};

export const DEFAULT_REFS: Record<string, BreedRef> = {
  MARTINIK: { adult_f: 40, adult_m: null, gain_pre: [150, 180], gain_post: [80, 120] },
  BLACKBELLY: { adult_f: 40, adult_m: null, gain_pre: null, gain_post: [60, 90] },
  SAINT_MARTIN: { adult_f: 50, adult_m: null, gain_pre: null, gain_post: [70, 100] },
  ILE_DE_FRANCE: { adult_f: 80, adult_m: 130, gain_pre: [270, 360], gain_post: null },
};

/** Repère générique, utilisé quand la race est inconnue ou sans référence. */
export const GENERIC: Required<{ adult_f: number; male_factor: number; goat_f: number; gain: Range }> = {
  adult_f: 50, male_factor: 1.3, goat_f: 45, gain: [120, 180],
};

export type Override = { breed_code: string; adult_kg_f: number | null; adult_kg_m: number | null; gain_min: number | null; gain_max: number | null };
export const WEANING_DAYS = 90;

/** Repère d'une race : celui du vétérinaire s'il existe, sinon celui par défaut (champ par champ). */
export function refOf(code: string, overrides: Map<string, Override>): BreedRef & { custom: boolean } {
  const d = DEFAULT_REFS[code] ?? { adult_f: null, adult_m: null, gain_pre: null, gain_post: null };
  const o = overrides.get(code);
  if (!o) return { ...d, custom: false };
  const gain: Range | null = o.gain_min != null && o.gain_max != null ? [o.gain_min, o.gain_max] : null;
  return {
    adult_f: o.adult_kg_f ?? d.adult_f, adult_m: o.adult_kg_m ?? d.adult_m,
    gain_pre: d.gain_pre, gain_post: gain ?? d.gain_post, custom: true,
  };
}

export type AnimalRef = {
  adult_kg: number; gain: Range; gain_known: boolean; adult_known: boolean;
  parts: string[]; weaned: boolean; custom: boolean;
};

const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;

/**
 * Repère d'un animal : moyenne des races qui le composent (croisés).
 * Une race sans repère compte pour le repère générique.
 */
export function animalRef(
  b: { species: string; sex: 'M' | 'F'; breed_code?: string | null; breed_mix?: string[] | null },
  ageDays: number | null, overrides: Map<string, Override> = new Map(),
): AnimalRef {
  const weaned = ageDays === null || ageDays >= WEANING_DAYS;
  if (b.species === 'caprine') {
    const kg = GENERIC.goat_f * (b.sex === 'M' ? GENERIC.male_factor : 1);
    return { adult_kg: kg, gain: GENERIC.gain, gain_known: false, adult_known: false, parts: [], weaned, custom: false };
  }
  const parts = partsOf(b.breed_code, b.breed_mix);
  const refs = parts.map((p) => refOf(p, overrides));
  const adult = refs.map((r) => {
    if (b.sex === 'M') return r.adult_m ?? (r.adult_f !== null ? r.adult_f * GENERIC.male_factor : null);
    return r.adult_f;
  });
  const gains = refs.map((r) => (weaned ? r.gain_post ?? null : r.gain_pre ?? r.gain_post ?? null));
  const adultKnown = adult.length > 0 && adult.every((x) => x !== null);
  const gainKnown = gains.length > 0 && gains.every((x) => x !== null);
  const genericAdult = GENERIC.adult_f * (b.sex === 'M' ? GENERIC.male_factor : 1);
  const adultKg = adult.length ? avg(adult.map((x) => x ?? genericAdult)) : genericAdult;
  const gain: Range = gains.length
    ? [Math.round(avg(gains.map((g) => (g ?? GENERIC.gain)[0]))), Math.round(avg(gains.map((g) => (g ?? GENERIC.gain)[1])))]
    : GENERIC.gain;
  return {
    adult_kg: Math.round(adultKg * 10) / 10, gain, gain_known: gainKnown, adult_known: adultKnown,
    parts, weaned, custom: refs.some((r) => r.custom),
  };
}

type Q = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };
/** Repères du vétérinaire et coefficient d'activité au pâturage de l'élevage. */
export async function loadRefSettings(db: Q, farmId: string) {
  const o = (await db.query('select breed_code, adult_kg_f::float, adult_kg_m::float, gain_min, gain_max from breed_refs where farm_id = $1', [farmId])).rows as Override[];
  const s = (await db.query('select grazing_pct from feeding_settings where farm_id = $1', [farmId])).rows[0];
  return { overrides: new Map(o.map((x) => [x.breed_code, x])), grazing_pct: (s?.grazing_pct ?? null) as number | null, gest: await loadGestations(db, farmId) };
}

/**
 * Gestations en cours (même règle que la carte Gestations : dernière lutte sans mise bas ni avortement depuis,
 * pas d'échographie « vide ») → date de mise bas estimée et nombre d'agneaux annoncé par l'échographie.
 */
export type GestFeed = { expected: string; litter: number | null; confirmed: boolean | null };
export async function loadGestations(db: Q, farmId: string, date = new Date().toISOString().slice(0, 10)) {
  const { rows } = await db.query(
    `select r.ewe_id, r.date::text as start, r.end_date::text as "end", r.observed_date::text as observed,
            (select x.result from repro_events x where x.ewe_id = r.ewe_id and x.type = 'pregnancy_check' and x.date > r.date order by x.date desc limit 1) as check_result
       from repro_events r join animals e on e.id = r.ewe_id
      where r.farm_id = $1 and r.type = 'mating' and e.status = 'active' and coalesce(r.end_date, r.date) > $2::date - 200
        and not exists (select 1 from repro_events x where x.ewe_id = r.ewe_id and x.type in ('lambing','abortion') and x.date > r.date)
        and not exists (select 1 from repro_events m where m.ewe_id = r.ewe_id and m.type = 'mating' and m.date > r.date)`, [farmId, date]);
  const out = new Map<string, GestFeed>();
  for (const r of rows) {
    const res = String(r.check_result ?? '').trim();
    if (/^(n[ée]g|vide|non|-|empty|negative)/i.test(res)) continue;
    const g = gestation(r.start, r.end, date, r.observed);
    if (g.status === 'mating') continue; // bélier encore présent : gestation pas encore établie
    const n = /(\d)/.exec(res);
    out.set(r.ewe_id, { expected: g.expected, litter: n ? Math.min(3, Number(n[1])) : null, confirmed: res ? /^(pos|plein|gest|oui|\+)/i.test(res) : null });
  }
  return out;
}
