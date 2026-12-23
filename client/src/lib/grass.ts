/**
 * Herbes des parcelles (repères INRA – Cemagref, Antilles 2003), servies par /ref/forages.
 * Même calcul que le serveur (server/src/lib/forages.ts) : valeur interpolée selon l'âge de repousse.
 */
export type GrassPoint = { w: number; ufl: number; mat: number; cls: 1 | 2 | 3 | 4 };
export type Forage = {
  key: string; name_fr: string; name_en: string; latin: string; ms: number | null; points: GrassPoint[] | null;
  small: 'yes' | 'possible' | 'not_recommended' | 'no' | 'cut' | 'unknown'; dry: 'good' | 'medium' | 'low' | null; wet: 'good' | 'medium' | 'low' | null;
  load_fr: string | null; load_en: string | null; rest_days: number | null; rhythm_fr: string | null; rhythm_en: string | null;
  facts_fr: string[]; facts_en: string[]; warn_fr: string | null; warn_en: string | null;
  look_fr?: string[]; look_en?: string[];
};
export type GrassZone = 'young' | 'peak' | 'declining' | 'old';
export type GrassQ = { days: number; ufl: number; mat: number; cls: 1 | 2 | 3 | 4; zone: GrassZone };

export function grassQuality(f: Forage | null | undefined, days: number | null | undefined): GrassQ | null {
  if (!f?.points || days === null || days === undefined || !(days >= 0)) return null;
  const pts = f.points, d = Math.round(days);
  let ufl: number, mat: number;
  if (d <= pts[0].w * 7) { ufl = pts[0].ufl; mat = pts[0].mat; }
  else if (d >= pts[pts.length - 1].w * 7) { ufl = pts[pts.length - 1].ufl; mat = pts[pts.length - 1].mat; }
  else {
    const i = pts.findIndex((x, j) => d >= x.w * 7 && d < pts[j + 1].w * 7);
    const a = pts[i], b = pts[i + 1], t = (d - a.w * 7) / ((b.w - a.w) * 7);
    ufl = a.ufl + t * (b.ufl - a.ufl); mat = a.mat + t * (b.mat - a.mat);
  }
  const near = pts.reduce((best, x) => (Math.abs(x.w * 7 - d) < Math.abs(best.w * 7 - d) ? x : best), pts[0]);
  const zone: GrassZone = d < 28 ? 'young' : d <= 35 ? 'peak' : d <= 42 ? 'declining' : 'old';
  return { days: d, ufl: Math.round(ufl * 100) / 100, mat: Math.round(mat), cls: near.cls, zone };
}
/** Petits ruminants : la source les accepte (oui / possible). */
export const smallOk = (f: Forage) => f.small === 'yes' || f.small === 'possible';
/** Position sur la jauge 0–84 jours (12 semaines), en %. */
export const gaugePos = (days: number) => Math.min(98, Math.max(0, Math.round((days / 84) * 98)));
/** UFL toujours avec 2 décimales (0,70 et non 0,7). */
export const fmtUfl = (v: number, lang: string) => v.toLocaleString(lang === 'en' ? 'en' : 'fr', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
