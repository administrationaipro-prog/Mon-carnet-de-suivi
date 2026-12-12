/**
 * Registre des entrées et sorties : tout est déduit des fiches (origine, achat, naissance, sortie).
 * Un animal est présent un jour J s'il est arrivé au plus tard J et n'est pas sorti avant ou le jour J.
 * Effectif au 1er janvier + entrées − sorties = effectif en fin de période (même définition partout).
 */
export type RegAnimal = {
  id: string; internal_id: string; official_id: string | null; name: string | null; sex: 'M' | 'F'; species: string | null;
  birth_date: string | null; origin: string | null; entry_date: string | null; entry_from: string | null; created: string;
  status: string; exit_date: string | null; exit_kind: string | null; exit_buyer: string | null; exit_reason: string | null; death_cause: string | null;
  dam_id: string | null; dam_label: string | null;
};
export type InKind = 'birth' | 'purchase' | 'registered';
export type OutKind = 'sale_breeding' | 'sale_slaughter' | 'dead' | 'culled';

export function arrival(a: RegAnimal): { date: string; kind: InKind } {
  if (a.origin === 'bought') return { date: a.entry_date ?? a.created, kind: 'purchase' };
  if (a.birth_date) return { date: a.birth_date, kind: 'birth' };
  return { date: a.created, kind: 'registered' };
}
export function departure(a: RegAnimal): { date: string; kind: OutKind } | null {
  if (a.status === 'active' || !a.exit_date) return null;
  const kind = (a.exit_kind as OutKind | null) ?? (a.status === 'dead' ? 'dead' : a.status === 'culled' ? 'culled' : 'sale_breeding');
  return { date: a.exit_date, kind };
}
export const presentAt = (a: RegAnimal, d: string) => { const ar = arrival(a), dp = departure(a); return ar.date <= d && (!dp || dp.date > d); };
const presentBefore = (a: RegAnimal, d: string) => { const ar = arrival(a), dp = departure(a); return ar.date < d && (!dp || dp.date >= d); };

const brief = (a: RegAnimal) => ({ id: a.id, internal_id: a.internal_id, official_id: a.official_id, name: a.name, sex: a.sex, species: a.species ?? 'ovine' });

export function buildRegister(animals: RegAnimal[], year: number, today: string) {
  const start = `${year}-01-01`, yearEnd = `${year}-12-31`;
  const end = yearEnd < today ? yearEnd : today;
  const groups = new Map<string, any>();
  const add = (key: string, base: any, a: RegAnimal) => {
    const g = groups.get(key) ?? { ...base, animals: [] };
    g.animals.push(brief(a)); groups.set(key, g);
  };
  const summary: Record<string, number> = { birth: 0, purchase: 0, registered: 0, sale_breeding: 0, sale_slaughter: 0, dead: 0, culled: 0 };
  const todo = { purchase_no_seller: [] as any[], sale_no_buyer: [] as any[], no_tag: [] as any[], no_date: [] as any[] };
  for (const a of animals) {
    const ar = arrival(a), dp = departure(a);
    if (ar.date >= start && ar.date <= end) {
      summary[ar.kind]++;
      const party = ar.kind === 'purchase' ? a.entry_from : null;
      add(`in|${ar.date}|${ar.kind}|${party ?? ''}|${ar.kind === 'birth' ? a.dam_id ?? '' : ''}`,
        { dir: 'in', date: ar.date, kind: ar.kind, party, dam: ar.kind === 'birth' ? a.dam_label : null }, a);
      if (ar.kind === 'purchase' && !a.entry_from) todo.purchase_no_seller.push(brief(a));
      if (ar.kind === 'registered') todo.no_date.push(brief(a));
    }
    if (dp && dp.date >= start && dp.date <= end) {
      summary[dp.kind]++;
      const sale = dp.kind.startsWith('sale');
      const party = sale ? a.exit_buyer : null;
      add(`out|${dp.date}|${dp.kind}|${party ?? ''}|${a.death_cause ?? ''}`,
        { dir: 'out', date: dp.date, kind: dp.kind, party, cause: dp.kind === 'dead' ? a.death_cause : null, reason: a.exit_reason }, a);
      if (sale && !a.exit_buyer) todo.sale_no_buyer.push(brief(a));
    }
    if (presentAt(a, end) && !a.official_id) todo.no_tag.push(brief(a));
  }
  const moves = [...groups.values()].map((g) => ({ ...g, n: g.animals.length }))
    .sort((x, y) => (x.date === y.date ? (x.dir === y.dir ? 0 : x.dir === 'in' ? 1 : -1) : x.date < y.date ? 1 : -1));
  const opening = animals.filter((a) => presentBefore(a, start)).length;
  const closing = animals.filter((a) => presentAt(a, end)).length;
  const entries = summary.birth + summary.purchase + summary.registered;
  const exits = summary.sale_breeding + summary.sale_slaughter + summary.dead + summary.culled;
  const first = animals.reduce((m, a) => Math.min(m, Number(arrival(a).date.slice(0, 4))), Number(today.slice(0, 4)));
  return { year, start, end, opening, entries, exits, closing, summary, moves, todo, first_year: first };
}

export const KID_DAYS = 183;
/** Inventaire à une date : moins de 6 mois = agneaux / chevreaux ; femelle de 6 à 12 mois sans mise bas = agnelle ; sinon brebis, bélier, chèvre, bouc. */
export function buildInventory(animals: RegAnimal[], date: string, lambedBy: Map<string, string>) {
  const inv = { ovine: { ewes: 0, ewe_lambs: 0, rams: 0, lambs: 0, total: 0 }, caprine: { does: 0, bucks: 0, kids: 0, total: 0 }, total: 0, unknown_age: 0 };
  for (const a of animals) {
    if (!presentAt(a, date)) continue;
    const age = a.birth_date ? (Date.parse(date) - Date.parse(a.birth_date)) / 86400000 : null;
    if (age === null) inv.unknown_age++;
    const lambed = (lambedBy.get(a.id) ?? '9999') <= date;
    const young = age !== null && age < KID_DAYS && !lambed;
    if (a.species === 'caprine') {
      inv.caprine[young ? 'kids' : a.sex === 'F' ? 'does' : 'bucks']++; inv.caprine.total++;
    } else {
      inv.ovine[young ? 'lambs' : a.sex === 'M' ? 'rams' : lambed || age === null || age >= 365 ? 'ewes' : 'ewe_lambs']++; inv.ovine.total++;
    }
    inv.total++;
  }
  return { date, ...inv };
}
