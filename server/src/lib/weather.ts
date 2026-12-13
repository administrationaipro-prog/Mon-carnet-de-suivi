/**
 * Point météo du bandeau d'accueil : prévisions Open-Meteo (gratuit, sans clé, licence CC BY 4.0)
 * et repères d'élevage purement descriptifs (aucun traitement, aucune prescription).
 */

export interface Daily {
  time: string[];
  weather_code: (number | null)[];
  temperature_2m_max: (number | null)[];
  temperature_2m_min: (number | null)[];
  precipitation_sum: (number | null)[];
  precipitation_probability_max: (number | null)[];
  wind_gusts_10m_max: (number | null)[];
  sunrise?: (string | null)[];
  sunset?: (string | null)[];
}
/**
 * Temps qu'il fait maintenant (scène animée, bandeau). « Il pleut » seulement si de l'eau est réellement tombée
 * sur le dernier quart d'heure : un code « bruine » ou « averse possible » à 0 mm ne suffit pas.
 */
export interface Current { code: number | null; temp: number | null; is_day: boolean | null; precip?: number | null; cloud?: number | null; raining?: boolean }
export const RAIN_MM_15MIN = 0.1;
export function currentOf(cur: { temperature_2m?: number | null; weather_code?: number | null; is_day?: number | null; precipitation?: number | null; cloud_cover?: number | null }): Current {
  const precip = cur.precipitation ?? null;
  return { code: cur.weather_code ?? null, temp: cur.temperature_2m ?? null, is_day: cur.is_day === undefined || cur.is_day === null ? null : cur.is_day === 1,
    precip, cloud: cur.cloud_cover ?? null, raining: precip !== null && precip >= RAIN_MM_15MIN };
}

export interface DayForecast { date: string; code: number | null; tmin: number | null; tmax: number | null; rain: number | null; prob: number | null; gusts: number | null; sunrise: string | null; sunset: string | null }
export type WeatherNote =
  | { kind: 'rain_alert'; day: 'today' | 'tomorrow'; mm: number }
  | { kind: 'parasites'; mm: number }
  | { kind: 'heat'; day: 'today' | 'tomorrow'; t: number }
  | { kind: 'wind'; day: 'today' | 'tomorrow'; kmh: number }
  | { kind: 'dry' };

export interface WeatherSummary { today: DayForecast; tomorrow: DayForecast | null; rain_7d: number; notes: WeatherNote[]; now: Current | null }

// Seuils (mm, °C, km/h)
export const THRESHOLDS = { heavyRain: 20, parasiteRain7d: 30, parasiteTmax: 24, heat: 33, gusts: 60, dryRain7d: 3 };

const r1 = (v: number) => Math.round(v * 10) / 10;
/** « 2026-12-13T06:12 » (heure locale de la zone) → « 06:12 ». */
const hm = (v: string | null | undefined) => (v && /T\d\d:\d\d/.test(v) ? v.slice(v.indexOf('T') + 1, v.indexOf('T') + 6) : null);

function day(d: Daily, i: number): DayForecast {
  return { date: d.time[i], code: d.weather_code[i] ?? null, tmin: d.temperature_2m_min[i] ?? null, tmax: d.temperature_2m_max[i] ?? null,
    rain: d.precipitation_sum[i] ?? null, prob: d.precipitation_probability_max[i] ?? null, gusts: d.wind_gusts_10m_max[i] ?? null,
    sunrise: hm(d.sunrise?.[i]), sunset: hm(d.sunset?.[i]) };
}

/** Résume la réponse quotidienne (7 jours passés + prévisions) en « aujourd'hui », « demain » et repères. */
export function summarize(d: Daily, todayIso: string, now: Current | null = null): WeatherSummary | null {
  let i = d.time.indexOf(todayIso);
  if (i < 0) i = Math.min(7, d.time.length - 1);
  if (i < 0) return null;
  const today = day(d, i), tomorrow = i + 1 < d.time.length ? day(d, i + 1) : null;
  const past = d.precipitation_sum.slice(Math.max(0, i - 7), i).filter((v): v is number => v !== null);
  const pastT = d.temperature_2m_max.slice(Math.max(0, i - 7), i).filter((v): v is number => v !== null);
  const rain7 = r1(past.reduce((s, v) => s + v, 0));
  const notes: WeatherNote[] = [];
  const days: ['today' | 'tomorrow', DayForecast | null][] = [['today', today], ['tomorrow', tomorrow]];
  const heavy = days.find(([, f]) => (f?.rain ?? 0) >= THRESHOLDS.heavyRain);
  if (heavy) notes.push({ kind: 'rain_alert', day: heavy[0], mm: r1(heavy[1]!.rain!) });
  const meanT = pastT.length ? pastT.reduce((s, v) => s + v, 0) / pastT.length : 0;
  if (rain7 >= THRESHOLDS.parasiteRain7d && meanT >= THRESHOLDS.parasiteTmax) notes.push({ kind: 'parasites', mm: rain7 });
  const hot = days.find(([, f]) => (f?.tmax ?? -99) >= THRESHOLDS.heat);
  if (hot) notes.push({ kind: 'heat', day: hot[0], t: Math.round(hot[1]!.tmax!) });
  const windy = days.find(([, f]) => (f?.gusts ?? 0) >= THRESHOLDS.gusts);
  if (windy) notes.push({ kind: 'wind', day: windy[0], kmh: Math.round(windy[1]!.gusts!) });
  if (past.length >= 5 && rain7 < THRESHOLDS.dryRain7d && (today.rain ?? 0) + (tomorrow?.rain ?? 0) < 2) notes.push({ kind: 'dry' });
  return { today, tomorrow, rain_7d: rain7, notes, now };
}

/** Arrondit une position à 0,1° (≈ 10 km) : la position exacte de l'élevage n'est jamais transmise ni conservée. */
export function roundCoord(lat: number, lon: number) {
  return { lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 };
}

// Réponse de démonstration (tests, développement hors réseau) : fortes pluies demain après une semaine humide
export function fakeDaily(todayIso: string): Daily {
  const base = new Date(todayIso + 'T12:00:00Z').getTime();
  const time = Array.from({ length: 10 }, (_, k) => new Date(base + (k - 7) * 86400000).toISOString().slice(0, 10));
  return {
    time,
    weather_code: [61, 80, 3, 61, 63, 80, 2, 80, 65, 3],
    temperature_2m_max: [30, 29, 31, 30, 29, 30, 31, 30, 28, 31],
    temperature_2m_min: [24, 23, 24, 24, 23, 24, 24, 24, 23, 24],
    precipitation_sum: [6, 8, 0, 7, 12, 5, 0, 4, 26, 1],
    precipitation_probability_max: [70, 80, 10, 75, 85, 60, 5, 55, 90, 20],
    wind_gusts_10m_max: [35, 40, 30, 38, 45, 40, 30, 42, 55, 35],
    sunrise: time.map((t) => `${t}T06:12`),
    sunset: time.map((t) => `${t}T17:48`),
  };
}

const cache = new Map<string, { at: number; data: { daily: Daily; today: string; now: Current | null } }>();
// 15 min : le temps « actuel » de la scène suit les averses (Open-Meteo actualise ses données au quart d'heure)
const TTL = 15 * 60 * 1000;

/** Prévisions pour une zone (cache d'une heure par case de 0,1°). Renvoie null si le service est injoignable. */
export async function forecast(lat: number, lon: number): Promise<{ daily: Daily; today: string; now: Current | null } | null> {
  const p = roundCoord(lat, lon);
  const key = `${p.lat},${p.lon}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  let data: { daily: Daily; today: string; now: Current | null } | null = null;
  if (process.env.WEATHER_FAKE === '1') {
    const today = new Date().toISOString().slice(0, 10);
    data = { daily: fakeDaily(today), today, now: currentOf({ weather_code: 2, temperature_2m: 29, is_day: 1, precipitation: 0, cloud_cover: 30 }) };
  } else {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&timezone=auto&past_days=7&forecast_days=3`
      + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_gusts_10m_max,sunrise,sunset&current=temperature_2m,weather_code,is_day,precipitation,cloud_cover';
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) return hit?.data ?? null;
      const j = await r.json() as { daily?: Daily; current?: { time?: string; temperature_2m?: number | null; weather_code?: number | null; is_day?: number | null; precipitation?: number | null; cloud_cover?: number | null } };
      if (!j.daily?.time?.length) return hit?.data ?? null;
      const cur = j.current;
      data = { daily: j.daily, today: cur?.time?.slice(0, 10) ?? j.daily.time[Math.min(7, j.daily.time.length - 1)],
        now: cur ? currentOf(cur) : null };
    } catch { return hit?.data ?? null; }
  }
  if (cache.size > 1000) cache.clear();
  cache.set(key, { at: Date.now(), data });
  return data;
}
