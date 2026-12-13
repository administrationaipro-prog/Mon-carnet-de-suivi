/**
 * Scène animée de l'accueil : choix du moment (aube, jour, crépuscule, nuit), du temps qu'il fait
 * et placement de chaque animal au pré ou en box, d'après les fiches. Fonctions pures (testées).
 */
import type { Pose } from './HerdSheep';

export type SceneAnimal = {
  id: string; label: string; sex: 'M' | 'F'; species: string | null; breed_code: string | null; breed_mix: string[] | null;
  birth_date: string | null; age_days: number | null; lot_id: string | null; lot_name: string | null; dam_id: string | null;
  place: 'pasture' | 'box'; watch: boolean; lambing_due: string | null; lambing_in: number | null;
};
export type Phase = 'dawn' | 'day' | 'dusk' | 'night';
export type Sky = 'clear' | 'rain' | 'heat';
export type Area = 'pasture' | 'box' | 'infirmary';
export type Sprite = {
  a: SceneAnimal; area: Area; pose: Pose; x: number; bottom: number; w: number; flip: boolean; z: number;
  move?: 'stroll' | 'frolic'; delay: number; badge?: 'watch' | 'lambing';
};
export type Layout = { mode: 'split' | 'pasture' | 'barn'; sprites: Sprite[]; hidden: number; pastureW: number; barnX: number; split: number | null; counts: { pasture: number; box: number } };

/** Nombre stable tiré de l'identifiant : la même brebis garde sa place et sa pose d'un affichage à l'autre. */
export function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const toMin = (hm: string | null | undefined, def: number) => {
  const m = hm && /^(\d\d):(\d\d)$/.exec(hm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : def;
};

/** Moment de la journée d'après les heures réelles de lever et de coucher du soleil (sinon 6 h – 18 h). */
export function phaseOf(nowMin: number, sunrise?: string | null, sunset?: string | null): Phase {
  const up = toMin(sunrise, 360), down = toMin(sunset, 1080);
  if (nowMin >= up - 40 && nowMin < up + 50) return 'dawn';
  if (nowMin >= down - 60 && nowMin < down + 30) return 'dusk';
  if (nowMin >= up + 50 && nowMin < down - 60) return 'day';
  return 'night';
}

/** Codes WMO : bruine, pluie, averses, orage. */
export const isRainCode = (c: number | null | undefined) => c !== null && c !== undefined && ((c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95);

export function skyOf(w: any, phase: Phase): Sky {
  if (!w) return 'clear';
  const code = w.now?.code ?? w.today?.code ?? null;
  if (isRainCode(code)) return 'rain';
  const temp = w.now?.temp ?? w.today?.tmax ?? null;
  if (phase === 'day' && temp !== null && temp >= 33) return 'heat';
  return 'clear';
}

export const MAX_SHOWN = 25;
/** Sur téléphone, 16 animaux au plus pour qu'ils restent lisibles. */
export const maxShown = (W: number) => (W < 520 ? 16 : MAX_SHOWN);

/** Grand troupeau : un groupe représentatif (animaux signalés d'abord, puis proportion pré / box). */
export function pick(animals: SceneAnimal[], max = MAX_SHOWN): { shown: SceneAnimal[]; hidden: number } {
  const MAX = max;
  if (animals.length <= MAX) return { shown: animals, hidden: 0 };
  const key = (a: SceneAnimal) => (a.watch ? 0 : a.lambing_due ? 1 : 2) * 1e10 + (hash(a.id) % 1e9);
  const flagged = animals.filter((a) => a.watch || a.lambing_due).sort((x, y) => key(x) - key(y)).slice(0, MAX);
  const rest = animals.filter((a) => !flagged.includes(a));
  const room = MAX - flagged.length;
  const past = rest.filter((a) => a.place === 'pasture').sort((x, y) => hash(x.id) - hash(y.id));
  const box = rest.filter((a) => a.place !== 'pasture').sort((x, y) => hash(x.id) - hash(y.id));
  const nP = Math.round((room * past.length) / Math.max(1, rest.length));
  const shown = [...flagged, ...past.slice(0, nP), ...box.slice(0, room - nP)];
  return { shown, hidden: animals.length - shown.length };
}

const isYoung = (a: SceneAnimal) => a.age_days !== null && a.age_days < 180;
const weight = (a: SceneAnimal) => (isYoung(a) ? 0.6 : 1);

type Box = { x0: number; x1: number; yMin: number; yMax: number; maxS: number; pack?: number };

/** Répartit des animaux en rangées dans une zone (arrière-plan plus petit et plus haut). */
function rows(list: SceneAnimal[], b: Box, poseOf: (a: SceneAnimal, row: number, rowsN: number) => Pose, area: Area, extra?: (s: Sprite) => void): Sprite[] {
  if (!list.length) return [];
  const A = b.x1 - b.x0;
  const total = list.reduce((s, a) => s + weight(a), 0);
  const R = total <= 4 ? 1 : total <= 10 ? 2 : 3;
  const per = Math.ceil(total / R);
  const S = Math.max(40, Math.min(b.maxS, A / (per * (b.pack ?? 0.6) + 0.25)));
  const gap = R > 1 ? Math.min(30, (b.yMax - b.yMin) / (R - 1)) : 0;
  // adultes au fond, agneaux devant
  const order = [...list].sort((x, y) => weight(y) - weight(x) || hash(x.id) - hash(y.id));
  const buckets: SceneAnimal[][] = Array.from({ length: R }, () => []);
  let acc = 0;
  for (const a of order) { const r = Math.min(R - 1, Math.floor(acc / per)); buckets[r].push(a); acc += weight(a); }
  const out: Sprite[] = [];
  buckets.forEach((bk, r) => {
    const depth = R - 1 - r; // 0 = devant
    const k = 1 - depth * 0.1;
    const bottom = b.yMin + depth * gap;
    bk.forEach((a, i) => {
      const h = hash(a.id);
      const w = Math.min(A, S * k * (isYoung(a) ? 0.56 : a.sex === 'M' ? 1.05 : 1));
      const slot = A / bk.length;
      const jitter = ((h % 100) / 100 - 0.5) * slot * 0.24;
      // reste dans sa zone (ne traverse pas le mur de la bergerie)
      const x = Math.max(b.x0, Math.min(b.x1 - w, b.x0 + slot * (i + 0.5) - w / 2 + jitter));
      const s: Sprite = { a, area, pose: poseOf(a, r, R), x, bottom: bottom + ((h >> 8) % 7) - 3, w, flip: ((h >> 4) & 1) === 1, z: 300 - Math.round(bottom), delay: (h % 90) / 10 };
      extra?.(s);
      out.push(s);
    });
  });
  return out;
}

/**
 * Placement : au pré à gauche, bergerie en coupe à droite (box, infirmerie) ; sans lot au pré,
 * toute la scène est dans la bergerie. Les dimensions sont en pixels du bloc affiché.
 */
export function layout(all: SceneAnimal[], W: number, phase: Phase, sky: Sky): Layout {
  const { shown, hidden } = pick(all, maxShown(W));
  const ill = shown.filter((a) => a.watch);
  const past = shown.filter((a) => !a.watch && a.place === 'pasture');
  const box = shown.filter((a) => !a.watch && a.place !== 'pasture');
  const counts = { pasture: all.filter((a) => !a.watch && a.place === 'pasture').length, box: all.filter((a) => a.watch || a.place !== 'pasture').length };
  const mode: Layout['mode'] = past.length === 0 ? 'barn' : box.length + ill.length === 0 ? 'pasture' : 'split';
  const barnW = mode === 'split' ? Math.max(132, Math.min(W * 0.42, 300)) : 0;
  const pastureW = mode === 'barn' ? 0 : W - barnW;
  const barnX = W - barnW;
  const maxS = 110;
  const sprites: Sprite[] = [];
  const night = phase === 'night';

  if (mode !== 'barn') {
    const sheltered = sky !== 'clear' && !night; // pluie : serrés sous l'arbre ; chaleur : à l'ombre
    const b: Box = { x0: 2, x1: sheltered ? pastureW * 0.86 : pastureW - 4, yMin: 58, yMax: 118, maxS, pack: sheltered ? 0.46 : 0.6 };
    const dams = new Map<string, Sprite>();
    const lambs = past.filter((a) => isYoung(a) && a.dam_id && past.some((d) => d.id === a.dam_id));
    const canSuckle = !night && sky === 'clear';
    const suckling = canSuckle ? lambs.filter((a) => hash(a.id) % 3 !== 0) : [];
    const free = past.filter((a) => !suckling.includes(a));
    const pose = (a: SceneAnimal): Pose => {
      const h = hash(a.id + phase);
      if (night) return 'lie';
      if (sky === 'rain') return isYoung(a) ? 'lie' : 'stand';
      if (sky === 'heat') return h % 3 === 0 ? 'stand' : 'lie';
      if (phase === 'dawn') return (['lie', 'stand', 'graze'] as Pose[])[h % 3];
      if (phase === 'dusk') return (['stand', 'graze', 'lie'] as Pose[])[h % 3];
      if (isYoung(a)) return h % 2 ? 'walk' : 'lie';
      return (['graze', 'graze', 'stand', 'walk'] as Pose[])[h % 4];
    };
    const ss = rows(free, b, pose, 'pasture', (s) => {
      if (s.pose === 'walk') {
        if (isYoung(s.a) && s.x + s.w + 70 < pastureW) s.move = 'frolic';
        else if (s.x + s.w + 70 < pastureW) s.move = 'stroll';
        else s.pose = 'graze';
      }
      dams.set(s.a.id, s);
    });
    sprites.push(...ss);
    for (const l of suckling) {
      const d = dams.get(l.dam_id!);
      if (!d) continue;
      const w = d.w * 0.53;
      const x = d.flip ? d.x + d.w - d.w * 0.39 - w : d.x + d.w * 0.39;
      sprites.push({ a: l, area: 'pasture', pose: 'suckle', x, bottom: d.bottom + 2, w, flip: !d.flip, z: d.z + 1, delay: 0 });
      if (d.pose === 'walk' || d.pose === 'lie') { d.pose = 'graze'; d.move = undefined; }
    }
  }

  // Bergerie : box (lots qui ne sont pas au pré) et infirmerie (observation en cours)
  const pose = (a: SceneAnimal, row: number, R: number): Pose => {
    if (night) return 'lie';
    const h = hash(a.id + phase);
    if (isYoung(a)) return h % 2 ? 'lie' : 'stand';
    if (row === 0 && R > 1) return 'eat';
    return (['eat', 'stand', 'lie'] as Pose[])[h % 3];
  };
  if (mode === 'split') {
    const splitX = ill.length ? barnX + barnW * (box.length ? 0.6 : 0) : W;
    sprites.push(...rows(box, { x0: barnX + 4, x1: splitX - 2, yMin: 50, yMax: 68, maxS: 84 }, pose, 'box'));
    sprites.push(...rows(ill, { x0: splitX + 2, x1: W - 2, yMin: 50, yMax: 64, maxS: 80 }, () => 'sick', 'infirmary'));
  } else if (mode === 'barn') {
    const splitX = ill.length ? W * (box.length ? 0.72 : 0.3) : W;
    sprites.push(...rows(box, { x0: 4, x1: splitX - 4, yMin: 52, yMax: 116, maxS }, (a, r, R) => (night ? 'lie' : r === 0 && R > 1 ? 'eat' : pose(a, 1, 1)), 'box'));
    sprites.push(...rows(ill, { x0: splitX + 4, x1: W - 2, yMin: 54, yMax: 80, maxS: 96 }, () => 'sick', 'infirmary'));
  }

  // Pastilles : à surveiller d'abord, puis mises bas proches (3 au plus pour rester lisible)
  let n = 0;
  for (const s of [...sprites].sort((x, y) => Number(y.a.watch) - Number(x.a.watch))) {
    if (n >= 3) break;
    if (s.a.watch) { s.badge = 'watch'; s.z += 60; n++; } else if (s.a.lambing_due) { s.badge = 'lambing'; s.z += 60; n++; }
  }
  const split = mode === 'split' && ill.length ? barnX + barnW * (box.length ? 0.6 : 0) : mode === 'barn' && ill.length ? W * (box.length ? 0.72 : 0.3) : null;
  return { mode, sprites, hidden, pastureW, barnX, split, counts };
}
