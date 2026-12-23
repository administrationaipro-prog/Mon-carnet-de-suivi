/**
 * Scène animée de l'accueil : choix du moment (aube, jour, crépuscule, nuit), du temps qu'il fait
 * et placement de chaque animal au pré ou en box, d'après les fiches. Fonctions pures (testées).
 */
import type { Pose } from './HerdSheep';

export type SceneAnimal = {
  id: string; label: string; sex: 'M' | 'F'; species: string | null; breed_code: string | null; breed_mix: string[] | null;
  birth_date: string | null; age_days: number | null; lot_id: string | null; lot_name: string | null; dam_id: string | null;
  place: 'pasture' | 'box'; watch: boolean; lambing_due: string | null; lambing_in: number | null; loss?: { kg: number; days: number } | null;
};
export type Phase = 'dawn' | 'day' | 'dusk' | 'night';
export type Sky = 'clear' | 'rain' | 'heat';
export type Area = 'pasture' | 'box' | 'infirmary';
export type Sprite = {
  a: SceneAnimal; area: Area; pose: Pose; x: number; bottom: number; w: number; flip: boolean; z: number;
  move?: 'stroll' | 'frolic'; delay: number; badge?: 'watch' | 'loss' | 'lambing'; hungry?: boolean;
  /** Bergerie : boit à l'abreuvoir, fait ses crottes (animation), tas de crottes laissés depuis le nettoyage. */
  drink?: boolean; poop?: boolean; dung?: number; flies?: boolean;
};
export type Layout = { mode: 'split' | 'pasture' | 'barn'; sprites: Sprite[]; hidden: number; pastureW: number; barnX: number; split: number | null; counts: { pasture: number; box: number }; pens: Pen[] };

// ---------- Bergerie par lots : une case par lot, dans l'ordre choisi par l'éleveur ----------
export type PenWidth = 'narrow' | 'normal' | 'wide';
export type BarnSlot = { kind: 'lot'; lot_id: string; width: PenWidth } | { kind: 'empty'; label?: string | null; width: PenWidth };
export type BarnLotItem = { food: string; label: string; qty: number | null; qty_young: number | null; split: 'lot' | 'age' };
export type BarnLot = { id: string; name: string; pasture: boolean; times: string[]; foods: string[]; items: BarnLotItem[] };
export type Barn = { slots: BarnSlot[] | null; lots: BarnLot[] };
/** Une case de la bergerie : lot (ou « sans lot ») ou case vide (couloir, stockage). `young` : petits avec leur mère dans la case. Abscisses en pixels du bloc. */
export type Pen = { key: string; lot_id: string | null; label: string | null; n: number; young: number; x0: number; x1: number; empty: boolean; foods: string[] };
export const PEN_W: Record<PenWidth, number> = { narrow: 0.6, normal: 1, wide: 1.6 };
type PenPlan = Omit<Pen, 'x0' | 'x1'> & { width: PenWidth; list: SceneAnimal[] };

/**
 * Ordre des cases : la disposition enregistrée (lots présents en bergerie et cases vides), puis les lots
 * pas encore placés (à droite), puis les animaux sans lot. Un seul lot sans case vide : pas de cases (bergerie d'un seul tenant).
 */
export function penPlan(shown: SceneAnimal[], all: SceneAnimal[], barn: Barn | null | undefined): PenPlan[] {
  const inBox = (a: SceneAnimal) => !a.watch && a.place !== 'pasture';
  const key = (a: SceneAnimal) => a.lot_id ?? 'none';
  const groups = new Map<string, SceneAnimal[]>();
  for (const a of all.filter(inBox)) groups.set(key(a), [...(groups.get(key(a)) ?? []), a]);
  if (!groups.size) return [];
  const lotOf = new Map((barn?.lots ?? []).map((l) => [l.id, l]));
  const mk = (k: string, width: PenWidth): PenPlan => {
    const g = groups.get(k)!;
    const lot = k === 'none' ? null : lotOf.get(k);
    return { key: k, lot_id: k === 'none' ? null : k, label: k === 'none' ? null : lot?.name ?? g[0].lot_name, n: g.length, young: g.filter((a) => a.age_days !== null && a.age_days < 180 && !!a.dam_id && g.some((d) => d.id === a.dam_id)).length,
      empty: false, foods: lot?.foods ?? [], width, list: shown.filter((a) => inBox(a) && key(a) === k) };
  };
  const out: PenPlan[] = [];
  const used = new Set<string>();
  (barn?.slots ?? []).forEach((sl, i) => {
    if (sl.kind === 'empty') out.push({ key: `empty${i}`, lot_id: null, label: sl.label ?? null, n: 0, young: 0, empty: true, foods: [], width: sl.width, list: [] });
    else if (groups.has(sl.lot_id) && !used.has(sl.lot_id)) { used.add(sl.lot_id); out.push(mk(sl.lot_id, sl.width)); }
  });
  const rest = [...groups.keys()].filter((k) => k !== 'none' && !used.has(k)).sort((a, b) => (groups.get(a)![0].lot_name ?? '').localeCompare(groups.get(b)![0].lot_name ?? ''));
  for (const k of rest) out.push(mk(k, 'normal'));
  if (groups.has('none')) out.push(mk('none', 'normal'));
  // cases vides au bout : inutiles ; une seule case occupée sans case vide : bergerie d'un seul tenant
  while (out.length && out[out.length - 1].empty) out.pop();
  while (out.length && out[0].empty) out.shift();
  return out.filter((p) => !p.empty).length > 1 || out.some((p) => p.empty) ? out : [];
}

/** Largeur de chaque case d'après son réglage (étroite, normale, large) ; une case occupée garde au moins `minPx`. */
export function penRects(plan: { width: PenWidth; empty: boolean }[], x0: number, x1: number, minPx = 58): { x0: number; x1: number }[] {
  const W = Math.max(0, x1 - x0);
  const ws = plan.map((p) => PEN_W[p.width] * (p.empty ? 0.7 : 1));
  const sum = ws.reduce((a, b) => a + b, 0) || 1;
  let px = ws.map((w) => (w / sum) * W);
  const short = px.map((v, i) => !plan[i].empty && v < minPx);
  if (short.some(Boolean)) {
    const need = px.reduce((s, v, i) => s + (short[i] ? minPx - v : 0), 0);
    const room = px.reduce((s, v, i) => s + (short[i] ? 0 : Math.max(0, v - minPx * (plan[i].empty ? 0.4 : 1))), 0);
    const k = room > 0 ? Math.min(1, need / room) : 0;
    px = px.map((v, i) => (short[i] ? minPx : v - k * Math.max(0, v - minPx * (plan[i].empty ? 0.4 : 1))));
    const tot = px.reduce((a, b) => a + b, 0);
    if (tot > W) px = px.map((v) => (v * W) / tot);
  }
  let x = x0;
  return px.map((v) => { const r = { x0: Math.round(x), x1: Math.round(x + v) }; x += v; return r; });
}

/** Nombre stable tiré de l'identifiant : la même brebis garde sa place et sa pose d'un affichage à l'autre. */
export function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export const toMin = (hm: string | null | undefined, def = 0) => {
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
  // Pluie seulement si elle tombe maintenant (mesure du dernier quart d'heure) ; jamais d'après le résumé de la journée,
  // qui retient la plus forte averse prévue et ferait pleuvoir la scène toute la journée.
  const now = w.now;
  if (now && (typeof now.raining === 'boolean' ? now.raining : isRainCode(now.code) && now.code >= 61)) return 'rain';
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

type Box = { x0: number; x1: number; yMin: number; yMax: number; maxS: number; pack?: number; rowsN?: number };

/** Répartit des animaux en rangées dans une zone (arrière-plan plus petit et plus haut). */
function rows(list: SceneAnimal[], b: Box, poseOf: (a: SceneAnimal, row: number, rowsN: number) => Pose, area: Area, extra?: (s: Sprite) => void): Sprite[] {
  if (!list.length) return [];
  const A = b.x1 - b.x0;
  const total = list.reduce((s, a) => s + weight(a), 0);
  const R = b.rowsN ?? (total <= 4 ? 1 : total <= 10 ? 2 : 3);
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
/** Tas de crottes dessinés derrière un animal : 1 tas pour `per` kg de déjections (2 kg en bergerie, 4 kg au pré où elles s'étalent), 4 au plus. */
export function dungPiles(level: LitterLevel, kg: number | null, per = 2): number {
  if (level === 'unknown') return 1;
  if (kg === null) return 0;
  return Math.max(0, Math.min(4, Math.round(kg / per)));
}

export function layout(all: SceneAnimal[], W: number, phase: Phase, sky: Sky, opts: { withBarn?: boolean; hungry?: boolean; litter?: Litter | null; pastures?: Pasture[]; barn?: Barn | null } = {}): Layout {
  const { shown, hidden } = pick(all, maxShown(W));
  const ill = shown.filter((a) => a.watch);
  const past = shown.filter((a) => !a.watch && a.place === 'pasture');
  const box = shown.filter((a) => !a.watch && a.place !== 'pasture');
  const counts = { pasture: all.filter((a) => !a.watch && a.place === 'pasture').length, box: all.filter((a) => a.watch || a.place !== 'pasture').length };
  // avec du stock à montrer, la bergerie reste dessinée même si tout le troupeau est au pré
  const mode: Layout['mode'] = past.length === 0 ? 'barn' : box.length + ill.length === 0 && !opts.withBarn ? 'pasture' : 'split';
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
  // Box : une case par lot (ordre de l'éleveur) ; chaque lot reste dans sa case
  const plan = mode === 'pasture' ? [] : penPlan(box, all, opts.barn);
  const pens: Pen[] = [];
  const inPens = (b: Box, poseOf: (a: SceneAnimal, row: number, rowsN: number) => Pose) => {
    if (!plan.length) { sprites.push(...rows(box, b, poseOf, 'box')); return; }
    penRects(plan, b.x0, b.x1, mode === 'split' ? 40 : 58).forEach((r, i) => {
      const { width: _w, list, ...p } = plan[i];
      pens.push({ ...p, ...r });
      const pad = Math.min(8, (r.x1 - r.x0) * 0.08);
      // case étroite : les animaux se répartissent en profondeur (2 ou 3 rangées) plutôt que de rapetisser
      const tot = list.reduce((acc, a) => acc + weight(a), 0);
      const per = Math.max(1, Math.floor((r.x1 - r.x0) / (mode === 'split' ? 34 : 52)));
      const rowsN = Math.max(1, Math.min(3, Math.ceil(tot / per)));
      sprites.push(...rows(list, { ...b, x0: r.x0 + pad, x1: r.x1 - pad, rowsN, yMin: b.yMin + (mode === 'barn' ? 6 : 0) }, poseOf, 'box'));
    });
  };
  if (mode === 'split') {
    const splitX = ill.length ? barnX + barnW * (box.length ? 0.6 : 0) : W;
    inPens({ x0: barnX + 4, x1: splitX - 2, yMin: 50, yMax: 68, maxS: 84 }, pose);
    sprites.push(...rows(ill, { x0: splitX + 2, x1: W - 2, yMin: 50, yMax: 64, maxS: 80 }, () => 'sick', 'infirmary'));
  } else if (mode === 'barn') {
    const splitX = ill.length ? W * (box.length ? 0.72 : 0.3) : W;
    inPens({ x0: 4, x1: splitX - 4, yMin: 52, yMax: 116, maxS }, (a, r, R) => (night ? 'lie' : r === 0 && R > 1 ? 'eat' : pose(a, 1, 1)));
    sprites.push(...rows(ill, { x0: splitX + 4, x1: W - 2, yMin: 54, yMax: 80, maxS: 96 }, () => 'sick', 'infirmary'));
  }

  // Pastilles : à surveiller, puis perte de poids, puis mise bas proche (3 au plus pour rester lisible)
  const rank = (a: SceneAnimal) => (a.watch ? 0 : a.loss ? 1 : a.lambing_due ? 2 : 3);
  let n = 0;
  for (const s of [...sprites].sort((x, y) => rank(x.a) - rank(y.a))) {
    if (n >= 3 || rank(s.a) === 3) break;
    s.badge = s.a.watch ? 'watch' : s.a.loss ? 'loss' : 'lambing'; s.z += 60; n++;
  }
  // Faim : plus de foin ni de granulés → bulle sur les animaux en box (pas au pré, où ils broutent)
  if (opts.hungry) for (const s of sprites) if (s.area === 'box' && !s.badge) s.hungry = true;
  // Bergerie : crottes selon la litière (par animal), une bête à l'abreuvoir, une ou deux qui font leurs crottes
  const dirty = (l: LitterLevel | undefined) => l === 'dirty' || l === 'very_dirty';
  if (opts.litter) {
    const per = new Map(opts.litter.per_animal.map((x) => [x.id, x]));
    const inBarn = sprites.filter((s) => s.area !== 'pasture');
    for (const s of inBarn) { s.dung = dungPiles(opts.litter.level, per.get(s.a.id)?.kg ?? null, 2); s.flies = dirty(opts.litter.level); }
    if (!night) {
      // L'abreuvoir au premier plan, loin des étiquettes du coin gauche
      const cand = inBarn.filter((s) => s.area === 'box' && !s.badge && !isYoung(s.a) && s.pose !== 'lie')
        .sort((x, y) => Number(x.x < W * 0.22 || x.x > W * 0.62) - Number(y.x < W * 0.22 || y.x > W * 0.62) || x.bottom - y.bottom || hash(x.a.id) - hash(y.a.id));
      if (mode === 'barn' && cand[0]) { const d = cand[0]; d.drink = true; d.pose = 'eat'; d.flip = true; d.hungry = false; }
      for (const s of cand.slice(mode === 'barn' ? 1 : 0, mode === 'barn' ? 3 : 1)) s.poop = true;
    }
  }
  // Au pré : crottes sur l'herbe selon la charge de la parcelle du lot, mouches si elle est forte, une bête à l'abreuvoir
  if (opts.pastures?.length && mode !== 'barn') {
    const byLot = new Map(opts.pastures.map((p) => [p.lot_id, p]));
    const onGrass = sprites.filter((s) => s.area === 'pasture');
    for (const s of onGrass) {
      const p = s.a.lot_id ? byLot.get(s.a.lot_id) : undefined;
      if (!p || !p.level) continue;
      s.dung = dungPiles(p.level, p.per_animal?.find((x) => x.id === s.a.id)?.kg ?? null, 4);
      s.flies = dirty(p.level) && sky !== 'rain';
    }
    if (!night && sky !== 'rain') {
      const cand = onGrass.filter((s) => !s.badge && !s.move && !isYoung(s.a) && s.pose !== 'lie' && s.pose !== 'suckle' && s.x > pastureW * 0.3 && s.x + s.w < pastureW - 8)
        .sort((x, y) => x.bottom - y.bottom || hash(x.a.id) - hash(y.a.id));
      if (cand[0]) { const d = cand[0]; d.drink = true; d.pose = 'graze'; d.flip = true; }
      const c2 = onGrass.filter((s) => !s.drink && !s.badge && !isYoung(s.a) && s.pose !== 'lie' && s.pose !== 'suckle').sort((x, y) => hash(y.a.id) - hash(x.a.id));
      if (c2[0]) c2[0].poop = true;
    }
  }
  const split = mode === 'split' && ill.length ? barnX + barnW * (box.length ? 0.6 : 0) : mode === 'barn' && ill.length ? W * (box.length ? 0.72 : 0.3) : null;
  return { mode, sprites, hidden, pastureW, barnX, split, counts, pens };
}

// ---------- Stock, commandes, alimentation ----------
export type StockItem = { id: string; name: string; category: string; unit: string; estimated: number | null; status: 'ok' | 'order' | 'empty' | 'unknown'; days_left: number | null };
export type Order = { id: string; status: 'requested' | 'confirmed'; quantity: number; delivery_date: string | null; name: string; category: string; unit: string };
export type Share = { id: string; label: string; kg_day: number; share: number; kg: number | null };
export type Pasture = {
  lot_id: string; lot_name: string; parcel_name: string | null; days: number | null;
  parcel_id?: string | null; area_ha?: number | null; since?: string | null;
  heads?: number; heads_ha?: number | null; kg_day?: number; kg?: number | null; kg_ha?: number | null; basis?: 'area' | 'days';
  pct?: number | null; level?: LitterLevel; per_animal?: Share[];
};
export type Parcel = { id: string; name: string; area_ha: number | null; occupation: 'free' | 'occupied' | 'rest'; rest_since: string | null; rest_days: number | null; lot_id: string | null; lot_name: string | null; herb?: string | null };
export type LitterLevel = 'unknown' | 'clean' | 'watch' | 'dirty' | 'very_dirty';
export type Litter = {
  box_count: number; kg_day: number; last_date: string | null; last_kind: 'bedding' | 'mucking' | null; days: number | null; kg: number | null;
  pct: number | null; level: LitterLevel; since_mucking_kg: number | null;
  per_animal: Share[]; returned?: string | null;
};
export type SceneData = { animals: SceneAnimal[]; stock?: StockItem[]; orders?: Order[]; pasture?: Pasture[]; parcels?: Parcel[]; fed_today?: string[]; litter?: Litter | null; barn?: Barn | null; today?: string };
export type Feed = { qty: number; unit: string; drawn: number; status: StockItem['status'] };
export type StockView = {
  hay: Feed | null; feed: Feed | null; grain: Feed | null; mineral: boolean;
  alert: { level: 'err' | 'warn'; cat: 'hay' | 'feed' | 'grain'; kind: 'none' | 'empty_ordered' | 'low' | 'low_none'; qty: number; unit: string; order?: Order['status'] } | null;
  truck: (Order & { late: boolean }) | null; hungry: boolean; rack: 'full' | 'half' | 'empty' | null; grass: 'lush' | 'mid' | 'short'; pastureDays: number | null; any: boolean;
};
const WORST: Record<string, number> = { empty: 0, order: 1, ok: 2, unknown: 3 };
const countable = (unit: string) => /bott|bal|sac|bloc|seau|pierre/i.test(unit);

function feedOf(items: StockItem[], max: number): Feed | null {
  if (!items.length) return null;
  const qty = Math.round(items.reduce((s, i) => s + (i.estimated ?? 0), 0) * 10) / 10;
  const status = [...items].sort((a, b) => WORST[a.status] - WORST[b.status])[0].status;
  const unit = items[0].unit;
  const days = items.map((i) => i.days_left).filter((d): d is number => d !== null);
  // bottes ou sacs : un dessin par unité ; en kg : un tas proportionnel aux jours restants
  const drawn = qty <= 0 ? 0 : countable(unit) ? Math.min(max, Math.max(1, Math.floor(qty))) : Math.min(max, Math.max(1, days.length ? Math.ceil(Math.min(...days) / 7) : Math.ceil(max / 2)));
  return { qty, unit, drawn, status };
}

/** Ce que la scène montre du stock, des livraisons et de l'alimentation (uniquement ce qui est saisi). */
export function stockView(d: SceneData, today: string): StockView {
  const st = d.stock ?? [], orders = d.orders ?? [];
  const of = (c: string) => st.filter((i) => i.category === c);
  const hay = feedOf(of('hay'), 8), feed = feedOf(of('feed'), 3), grain = feedOf(of('grain'), 3);
  const mineral = of('mineral').some((i) => (i.estimated ?? 0) > 0);
  let alert: StockView['alert'] = null;
  for (const [cat, f] of [['hay', hay], ['feed', feed], ['grain', grain]] as const) {
    if (!f || (f.status !== 'empty' && f.status !== 'order')) continue;
    const o = orders.find((x) => x.category === cat);
    const a = f.status === 'empty'
      ? { level: (o ? 'warn' : 'err') as 'warn' | 'err', cat, kind: (o ? 'empty_ordered' : 'none') as 'empty_ordered' | 'none', qty: f.qty, unit: f.unit, order: o?.status }
      : { level: 'warn' as const, cat, kind: (o ? 'low' : 'low_none') as 'low' | 'low_none', qty: f.qty, unit: f.unit, order: o?.status };
    if (!alert || (a.level === 'err' && alert.level !== 'err')) alert = a;
  }
  const due = orders.filter((o) => o.status === 'confirmed' && o.delivery_date && o.delivery_date <= today).sort((a, b) => a.delivery_date!.localeCompare(b.delivery_date!))[0];
  const eat = [...of('hay'), ...of('feed')];
  const hungry = eat.length > 0 && eat.every((i) => (i.estimated ?? 0) <= 0);
  const boxLots = new Set(d.animals.filter((a) => a.place !== 'pasture' && a.lot_id).map((a) => a.lot_id));
  const fed = (d.fed_today ?? []).some((l) => boxLots.has(l));
  const rack = hay && hay.qty <= 0 ? 'empty' : fed ? 'full' : hay ? 'half' : null;
  const days = (d.pasture ?? []).map((p) => p.days).filter((x): x is number => x !== null);
  const pastureDays = days.length ? Math.max(...days) : null;
  // Herbe : d'après la charge de la parcelle (déjections, surface) si elle est connue, sinon les jours sur la parcelle
  const loads = (d.pasture ?? []).map((p) => p.pct).filter((x): x is number => typeof x === 'number');
  const load = loads.length ? Math.max(...loads) : null;
  const grass = load !== null ? (load < 35 ? 'lush' : load < 70 ? 'mid' : 'short') : pastureDays === null || pastureDays <= 10 ? 'lush' : pastureDays <= 20 ? 'mid' : 'short';
  return { hay, feed, grain, mineral, alert, truck: due ? { ...due, late: due.delivery_date! < today } : null, hungry, rack, grass, pastureDays, any: !!(hay || feed || grain || mineral) };
}

/** « 2 botte » → « 2 bottes » (unités saisies au singulier). */
export const plural = (qty: number, unit: string) => (Math.abs(qty) >= 2 && /^\p{L}+$/u.test(unit) && !/[sxz]$/i.test(unit) && !/^(kg|g|l)$/i.test(unit) ? `${unit}s` : unit);
