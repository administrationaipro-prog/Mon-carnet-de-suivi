/**
 * Calendrier lunaire (calcul local, sans service externe).
 * Âge de la lune compté depuis une nouvelle lune de référence (6 janvier 2000, 18 h 14 UTC)
 * sur un mois synodique moyen : précis à quelques heures près, suffisant pour l'illustration.
 */
export const SYNODIC = 29.530588853;
const REF_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
const DAY = 86400000;

export type MoonPhase = 'new' | 'waxing_crescent' | 'first_quarter' | 'waxing_gibbous' | 'full' | 'waning_gibbous' | 'last_quarter' | 'waning_crescent';
export const MOON_PHASES: MoonPhase[] = ['new', 'waxing_crescent', 'first_quarter', 'waxing_gibbous', 'full', 'waning_gibbous', 'last_quarter', 'waning_crescent'];
export const MOON_EMOJI: Record<MoonPhase, string> = {
  new: '🌑', waxing_crescent: '🌒', first_quarter: '🌓', waxing_gibbous: '🌔', full: '🌕', waning_gibbous: '🌖', last_quarter: '🌗', waning_crescent: '🌘',
};

export interface Moon {
  /** Jours depuis la dernière nouvelle lune (0 – 29,5). */
  age: number;
  /** Part éclairée du disque (0 – 1). */
  illum: number;
  waxing: boolean;
  phase: MoonPhase;
  nextFull: Date;
  nextNew: Date;
}

export function moonAt(d: Date): Moon {
  const days = (d.getTime() - REF_NEW_MOON) / DAY;
  const age = ((days % SYNODIC) + SYNODIC) % SYNODIC;
  const illum = (1 - Math.cos((2 * Math.PI * age) / SYNODIC)) / 2;
  const phase = MOON_PHASES[Math.floor((age / SYNODIC) * 8 + 0.5) % 8]!;
  const toFull = (SYNODIC / 2 - age + SYNODIC) % SYNODIC;
  const toNew = SYNODIC - age;
  return { age, illum, waxing: age < SYNODIC / 2, phase, nextFull: new Date(d.getTime() + toFull * DAY), nextNew: new Date(d.getTime() + toNew * DAY) };
}

/**
 * Position de la lune dans le ciel à l'heure locale `nowMin` (minutes depuis minuit).
 * La lune passe au plus haut environ 50 min plus tard chaque jour : à midi solaire à la nouvelle lune,
 * vers minuit à la pleine lune. Elle reste levée environ 12 h autour de ce passage.
 * Renvoie null si elle est sous l'horizon, sinon x (0 = lever à l'est/gauche, 1 = coucher à l'ouest/droite)
 * et h (hauteur 0 – 1).
 */
export function moonSky(moon: Moon, nowMin: number, solarNoonMin = 720): { x: number; h: number } | null {
  const transit = solarNoonMin + (moon.age / SYNODIC) * 1440;
  const ha = ((((nowMin - transit) % 1440) + 1440 + 720) % 1440) - 720; // −720 … 720 min
  if (Math.abs(ha) >= 360) return null;
  return { x: (ha + 360) / 720, h: Math.cos((ha / 360) * (Math.PI / 2)) };
}

/** Partie éclairée du disque (rayon r, centré en 0,0), éclairée à droite quand elle croît (hémisphère nord). */
export function moonLitPath(moon: Moon, r: number): string {
  const k = moon.illum;
  if (k < 0.02) return '';
  const rx = Math.abs(1 - 2 * k) * r;
  const sweep = k < 0.5 ? 0 : 1;
  const p = `M0 ${-r} A${r} ${r} 0 0 1 0 ${r} A${rx.toFixed(2)} ${r} 0 0 ${sweep} 0 ${-r}Z`;
  return p;
}
