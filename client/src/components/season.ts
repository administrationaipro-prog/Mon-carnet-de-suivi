/**
 * Saisons des Antilles et position du soleil (calcul local).
 * Carême = saison sèche (décembre – mai), hivernage = saison des pluies (juin – novembre).
 */
export type Season = 'careme_start' | 'careme' | 'bloom' | 'hivernage';

/** Saison d'après le mois : début du carême (déc – fév), carême sec (mars – mai),
 *  hivernage avec flamboyants en fleurs (juin – août), hivernage (sept – nov). */
export function seasonOf(d: Date): Season {
  const m = d.getMonth() + 1;
  if (m === 12 || m <= 2) return 'careme_start';
  if (m <= 5) return 'careme';
  if (m <= 8) return 'bloom';
  return 'hivernage';
}

const rad = Math.PI / 180;
const toMin = (hm: string | null | undefined, def: number) => {
  const m = hm && /^(\d\d):(\d\d)$/.exec(hm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : def;
};

/** Déclinaison du soleil (degrés) pour le jour de l'année. */
export function declination(d: Date): number {
  const start = Date.UTC(d.getFullYear(), 0, 0);
  const doy = Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - start) / 86400000);
  return -23.44 * Math.cos((2 * Math.PI / 365) * (doy + 10));
}

/**
 * Position du soleil à l'heure locale `nowMin` : x de 0 (lever, à l'est) à 1 (coucher, à l'ouest)
 * et hauteur en degrés au-dessus de l'horizon. Null s'il est couché.
 * Midi solaire = milieu entre le lever et le coucher réels ; latitude des Antilles par défaut.
 */
export function sunPos(d: Date, nowMin: number, sunrise?: string | null, sunset?: string | null, lat = 15): { x: number; el: number } | null {
  const up = toMin(sunrise, 360), down = toMin(sunset, 1080);
  if (nowMin <= up || nowMin >= down) return null;
  const noon = (up + down) / 2;
  const H = ((nowMin - noon) / 4) * rad; // 15° par heure
  const dec = declination(d) * rad, phi = lat * rad;
  const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H)) / rad;
  return { x: (nowMin - up) / (down - up), el: Math.max(0, el) };
}
