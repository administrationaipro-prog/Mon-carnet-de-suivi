// Marge par lot et par animal vendu : constats chiffrés à partir des saisies, jamais un conseil.
// Ventes : prix noté à la sortie. Aliment : rations marquées « Donné » (coût au prix du stock).
// Soins et autres frais : dépenses de « Mes comptes » rattachées à un lot.
// Un coût d'un lot est partagé entre les animaux présents ce jour-là, à parts égales (animal-jour).
import { addDays, daysBetween, sortWeighings, type Weighing } from './indicators.js';

export type MAnimal = {
  id: string; internal_id: string; name: string | null; sex: string; birth_date: string | null; entry_date: string | null; created: string;
  lot_id: string | null; status: string; exit_date: string | null; exit_kind: string | null; exit_price: number | null; exit_buyer: string | null;
  purchase_price: number | null;
};
export type Move = { animal_id: string; from_lot: string | null; to_lot: string | null; date: string };
export type CostKind = 'feed' | 'health' | 'other' | 'purchase';
/** Coût daté : d'un lot (partagé), ou d'un animal (direct). from..to inclus. */
export type Cost = { lot_id: string | null; animal_id: string | null; kind: CostKind; amount: number; from: string; to: string };
export type Income = { lot_id: string; amount: number; date: string };
export type Seg = { lot: string | null; start: string; end: string | null }; // end exclusif

const r2 = (x: number) => Math.round(x * 100) / 100;
const KINDS: CostKind[] = ['feed', 'health', 'other', 'purchase'];
const zero = () => ({ feed: 0, health: 0, other: 0, purchase: 0 }) as Record<CostKind, number>;
const total = (c: Record<CostKind, number>) => c.feed + c.health + c.other + c.purchase;
export const isSale = (k: string | null) => k === 'sale_breeding' || k === 'sale_slaughter';

/** Présence d'un animal dans l'élevage : arrivée (achat), sinon naissance, sinon création de la fiche. */
export const startOf = (a: MAnimal) => a.entry_date ?? a.birth_date ?? a.created;

/** Les périodes de l'animal dans chaque lot, d'après les changements de lot enregistrés. */
export function segmentsOf(a: MAnimal, moves: Move[]): Seg[] {
  const start = startOf(a), end = a.exit_date;
  const ms = moves.filter((m) => m.animal_id === a.id).sort((x, y) => x.date.localeCompare(y.date));
  const segs: Seg[] = [];
  let lot = ms.length ? ms[0].from_lot : a.lot_id, from = start;
  for (const m of ms) {
    const d = m.date < start ? start : m.date;
    if (d > from) segs.push({ lot, start: from, end: d });
    lot = m.to_lot; from = d > from ? d : from;
  }
  if (!end || end > from) segs.push({ lot, start: from, end });
  return segs;
}
export const lotAt = (segs: Seg[], day: string) => segs.find((s) => s.start <= day && (s.end === null || day < s.end))?.lot ?? null;
const overlap = (s: Seg, from: string, toExcl: string) => {
  const a = s.start > from ? s.start : from, b = s.end === null || s.end > toExcl ? toExcl : s.end;
  return b > a ? daysBetween(a, b) : 0;
};

export type Ledger = {
  segs: Map<string, Seg[]>;
  /** coûts de chaque animal sur toute sa vie, par nature ; aliment par lot */
  life: Map<string, Record<CostKind, number>>;
  lifeByLot: Map<string, Map<string | null, number>>;
  /** coûts de chaque lot dans la période (y compris ceux sans animal présent) */
  lotPeriod: Map<string | null, Record<CostKind, number>>;
  /** animal-jours dans la période, par lot et par animal */
  lotDays: Map<string | null, number>; animalDays: Map<string, number>; totalDays: number;
};

/** Répartit les coûts entre lots et animaux. Une plage de plus de 400 jours est ramenée à 400. */
export function buildLedger(animals: MAnimal[], moves: Move[], costs: Cost[], from: string, to: string): Ledger {
  const segs = new Map(animals.map((a) => [a.id, segmentsOf(a, moves)]));
  const byLot = new Map<string | null, { id: string; s: Seg }[]>();
  for (const a of animals) for (const s of segs.get(a.id)!) {
    if (!byLot.has(s.lot)) byLot.set(s.lot, []);
    byLot.get(s.lot)!.push({ id: a.id, s });
  }
  const life = new Map<string, Record<CostKind, number>>(), lifeByLot = new Map<string, Map<string | null, number>>();
  const lotPeriod = new Map<string | null, Record<CostKind, number>>();
  const addAnimal = (id: string, lot: string | null, k: CostKind, v: number) => {
    if (!life.has(id)) life.set(id, zero());
    life.get(id)![k] += v;
    if (k !== 'feed') return;
    if (!lifeByLot.has(id)) lifeByLot.set(id, new Map());
    const m = lifeByLot.get(id)!; m.set(lot, (m.get(lot) ?? 0) + v);
  };
  const addLot = (lot: string | null, day: string, k: CostKind, v: number) => {
    if (day < from || day > to) return;
    if (!lotPeriod.has(lot)) lotPeriod.set(lot, zero());
    lotPeriod.get(lot)![k] += v;
  };
  for (const c of costs) {
    if (!(c.amount > 0)) continue;
    if (c.animal_id) {
      const s = segs.get(c.animal_id);
      if (!s) continue;
      const lot = lotAt(s, c.from) ?? (s.length ? s[0].lot : null);
      addAnimal(c.animal_id, lot, c.kind, c.amount);
      addLot(lot, c.from, c.kind, c.amount);
      continue;
    }
    let n = Math.max(1, daysBetween(c.from, c.to < c.from ? c.from : c.to) + 1);
    if (n > 400) n = 400;
    const perDay = c.amount / n, members = byLot.get(c.lot_id) ?? [];
    for (let i = 0; i < n; i++) {
      const day = addDays(c.from, i);
      addLot(c.lot_id, day, c.kind, perDay);
      const here = members.filter((m) => m.s.start <= day && (m.s.end === null || day < m.s.end));
      for (const m of here) addAnimal(m.id, c.lot_id, c.kind, perDay / here.length);
    }
  }
  const toExcl = addDays(to, 1);
  const lotDays = new Map<string | null, number>(), animalDays = new Map<string, number>();
  let totalDays = 0;
  for (const a of animals) for (const s of segs.get(a.id)!) {
    const d = overlap(s, from, toExcl);
    if (!d) continue;
    lotDays.set(s.lot, (lotDays.get(s.lot) ?? 0) + d);
    animalDays.set(a.id, (animalDays.get(a.id) ?? 0) + d);
    totalDays += d;
  }
  return { segs, life, lifeByLot, lotPeriod, lotDays, animalDays, totalDays };
}

/** Animaux vendus dans la période, avec le lot où ils étaient à la sortie. */
export function salesIn(animals: MAnimal[], L: Ledger, from: string, to: string) {
  return animals.filter((a) => isSale(a.exit_kind) && a.exit_date && a.exit_date >= from && a.exit_date <= to)
    .map((a) => ({ a, lot: lotAt(L.segs.get(a.id)!, addDays(a.exit_date!, -1)) ?? a.lot_id }));
}

export type LotLine = {
  id: string | null; name: string | null; animals: number; sold: number; sales: number; costs: Record<CostKind, number>;
  cost_total: number; common: number; margin: number; per_sold: number | null; per_head: number | null; no_sale: boolean;
};

/** Le résultat de chaque lot sur la période : ventes de la période − coûts de la période. */
export function lotLines(animals: MAnimal[], lots: { id: string; name: string }[], L: Ledger, incomes: Income[], common: number, share: boolean, from: string, to: string): LotLine[] {
  const sales = salesIn(animals, L, from, to);
  const ids = new Set<string | null>([...lots.map((l) => l.id), ...L.lotPeriod.keys(), ...sales.map((s) => s.lot)]);
  const toExcl = addDays(to, 1);
  const out: LotLine[] = [];
  for (const id of ids) {
    const sold = sales.filter((s) => s.lot === id);
    const priced = sold.filter((s) => s.a.exit_price !== null);
    const sale = priced.reduce((x, s) => x + Number(s.a.exit_price), 0) + incomes.filter((i) => i.lot_id === id && i.date >= from && i.date <= to).reduce((x, i) => x + i.amount, 0);
    const costs = L.lotPeriod.get(id) ?? zero();
    const present = animals.filter((a) => (L.segs.get(a.id) ?? []).some((s) => s.lot === id && overlap(s, from, toExcl) > 0)).length;
    if (!present && !sold.length && !total(costs) && (id === null || !lots.some((l) => l.id === id))) continue;
    const cm = share && L.totalDays > 0 ? common * (L.lotDays.get(id) ?? 0) / L.totalDays : 0;
    const margin = sale - total(costs) - cm;
    out.push({
      id, name: lots.find((l) => l.id === id)?.name ?? null, animals: present, sold: sold.length, sales: r2(sale),
      costs: Object.fromEntries(KINDS.map((k) => [k, r2(costs[k])])) as Record<CostKind, number>, cost_total: r2(total(costs)), common: r2(cm), margin: r2(margin),
      per_sold: priced.length ? r2(margin / priced.length) : null, per_head: present ? r2(margin / present) : null, no_sale: sold.length === 0,
    });
  }
  return out.filter((l) => l.animals || l.sold || l.cost_total || l.id !== null).sort((a, b) => b.margin - a.margin);
}

/** Poids le plus proche avant une date (dans les 45 jours), et premier poids à partir d'une date. */
const weightBefore = (ws: Weighing[], day: string) => {
  const s = sortWeighings(ws).filter((w) => w.date <= day && daysBetween(w.date, day) <= 45);
  return s.length ? s[s.length - 1] : null;
};
const weightFrom = (ws: Weighing[], day: string, birth: { date: string; kg: number } | null) => {
  if (birth && birth.date === day) return { date: day, weight_kg: birth.kg };
  const s = sortWeighings(ws).filter((w) => w.date >= day && daysBetween(day, w.date) <= 30);
  return s.length ? s[0] : null;
};

export type SoldAnimal = {
  id: string; internal_id: string; name: string | null; exit_date: string; buyer: string | null; price: number | null; weight: number | null; price_per_kg: number | null;
  costs: Record<CostKind, number>; cost_total: number; common: number; margin: number | null; days: number; life_days: number;
  gain_kg: number | null; gmq: number | null; feed_in_lot: number; feed_per_kg: number | null; stays: { lot: string | null; days: number }[]; long?: boolean;
};

/** Ce que chaque animal vendu a rapporté : prix − ce qu'il a coûté sur toute sa vie (± sa part des frais communs de la période). */
export function soldAnimal(a: MAnimal, L: Ledger, ws: Weighing[], birthKg: number | null, common: number, share: boolean): SoldAnimal {
  const segs = L.segs.get(a.id) ?? [];
  const costs = L.life.get(a.id) ?? zero();
  const last = segs.length ? segs[segs.length - 1] : null;
  const cm = share && L.totalDays > 0 ? common * (L.animalDays.get(a.id) ?? 0) / L.totalDays : 0;
  const price = a.exit_price === null ? null : Number(a.exit_price);
  const w = a.exit_date ? weightBefore(ws, a.exit_date) : null;
  const start = last ? last.start : startOf(a);
  const w0 = weightFrom(ws, start, a.birth_date && birthKg ? { date: a.birth_date, kg: birthKg } : null);
  const days = last ? daysBetween(last.start, last.end ?? a.exit_date ?? start) : 0;
  const gain = w && w0 && w.date > w0.date ? w.weight_kg - w0.weight_kg : null;
  const lotFeed = last ? (L.lifeByLot.get(a.id)?.get(last.lot) ?? 0) : 0;
  const stays = new Map<string | null, number>();
  for (const s of segs) stays.set(s.lot, (stays.get(s.lot) ?? 0) + daysBetween(s.start, s.end ?? a.exit_date ?? s.start));
  return {
    id: a.id, internal_id: a.internal_id, name: a.name, exit_date: a.exit_date!, buyer: a.exit_buyer, price,
    weight: w ? w.weight_kg : null, price_per_kg: price !== null && w ? r2(price / w.weight_kg) : null,
    costs: Object.fromEntries(KINDS.map((k) => [k, r2(costs[k])])) as Record<CostKind, number>, cost_total: r2(total(costs)), common: r2(cm),
    margin: price === null ? null : r2(price - total(costs) - cm), days, life_days: daysBetween(startOf(a), a.exit_date!),
    gain_kg: gain !== null && gain > 0 ? r2(gain) : null, feed_in_lot: r2(lotFeed),
    gmq: gain !== null && gain > 0 && w && w0 ? Math.round((gain * 1000) / daysBetween(w0.date, w.date)) : null,
    feed_per_kg: gain !== null && gain > 0 && lotFeed > 0 ? r2(lotFeed / gain) : null,
    stays: [...stays.entries()].map(([lot, d]) => ({ lot, days: d })),
  };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const opt = (x: number | null, dg = 2) => (x === null ? null : Math.round(x * 10 ** dg) / 10 ** dg);

/** Synthèse des animaux vendus d'un lot (vue « animaux vendus »). */
export function soldSummary(list: SoldAnimal[]) {
  const priced = list.filter((x) => x.price !== null);
  const sum = (f: (x: SoldAnimal) => number) => priced.reduce((s, x) => s + f(x), 0);
  const avgDays = mean(list.map((x) => x.days));
  const withGain = priced.filter((x) => x.gain_kg !== null);
  const gainKg = withGain.reduce((s, x) => s + x.gain_kg!, 0);
  const feedOfGain = withGain.reduce((s, x) => s + x.feed_in_lot, 0);
  const weighed = priced.filter((x) => x.weight !== null);
  for (const x of list) x.long = avgDays !== null && list.length >= 3 && x.days > avgDays * 1.25;
  return {
    n: list.length, priced: priced.length,
    sales: r2(sum((x) => x.price!)), feed: r2(sum((x) => x.costs.feed)), health: r2(sum((x) => x.costs.health)),
    other: r2(sum((x) => x.costs.other)), purchase: r2(sum((x) => x.costs.purchase)), common: r2(sum((x) => x.common)),
    margin: r2(sum((x) => x.margin!)), per_sold: priced.length ? r2(sum((x) => x.margin!) / priced.length) : null,
    avg_price: priced.length ? r2(sum((x) => x.price!) / priced.length) : null,
    avg_weight: opt(mean(weighed.map((x) => x.weight!)), 1),
    price_per_kg: weighed.length ? r2(weighed.reduce((s, x) => s + x.price!, 0) / weighed.reduce((s, x) => s + x.weight!, 0)) : null,
    feed_per_head: priced.length ? r2(sum((x) => x.costs.feed) / priced.length) : null,
    feed_per_kg: gainKg > 0 ? r2(feedOfGain / gainKg) : null,
    gmq: opt(mean(priced.map((x) => x.gmq).filter((v): v is number => v !== null)), 0),
    avg_days: opt(avgDays, 0),
    margins: { min: priced.length ? Math.min(...priced.map((x) => x.margin!)) : null, max: priced.length ? Math.max(...priced.map((x) => x.margin!)) : null },
    animals: [...list].sort((a, b) => (a.margin ?? -Infinity) - (b.margin ?? -Infinity)),
  };
}
