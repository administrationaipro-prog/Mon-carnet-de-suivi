/**
 * « Mes comptes » : charges, recettes et indicateurs descriptifs de rentabilité.
 * Les ventes, entrées de stock et achats d'animaux sont repris de l'application ; le reste est saisi par l'éleveur.
 * Aucun conseil : les chiffres constatent.
 */

export const EXPENSE_CATS = ['feed', 'health', 'animals', 'equipment', 'fuel', 'utilities', 'labour', 'insurance', 'other'] as const;
export const INCOME_CATS = ['sales', 'aid', 'products', 'other'] as const;

export type Op = {
  id: string;
  /** Factures jointes aux fiches des animaux achetés */
  docs?: { animal_id: string; id: string; name: string }[];
  source: 'manual' | 'sale' | 'stock' | 'purchase';
  kind: 'expense' | 'income';
  category: string;
  date: string;
  amount: number;
  vat: number | null;
  label: string;
  party: string | null;
  has_receipt?: boolean;
  /** Facture lue et enregistrée (justificatif) */
  invoice_id?: string;
  count?: number;          // animaux concernés (ventes, achats)
  kg?: number;             // poids vif vendu connu
  kg_count?: number;       // animaux vendus dont le poids est connu
};

/** Catégorie d'un article de stock → poste de charges. */
export function stockCategory(c: string) {
  return ['hay', 'grain', 'feed', 'mineral'].includes(c) ? 'feed' : c === 'health' ? 'health' : 'other';
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Mois (AAAA-MM) couverts par la période, au plus 36. */
export function monthsOf(from: string, to: string) {
  const out: string[] = [];
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  const end = to.slice(0, 7);
  while (out.length < 36) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    out.push(k);
    if (k >= end) break;
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

/** Début et fin de la campagne contenant `day`, la campagne commençant le 1er du mois `startMonth`. */
export function campaignOf(day: string, startMonth: number) {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  const y0 = m >= startMonth ? y : y - 1;
  const from = `${y0}-${String(startMonth).padStart(2, '0')}-01`;
  const endM = startMonth === 1 ? 12 : startMonth - 1, endY = startMonth === 1 ? y0 : y0 + 1;
  const last = new Date(Date.UTC(endY, endM, 0)).getUTCDate();
  return { from, to: `${endY}-${String(endM).padStart(2, '0')}-${String(last).padStart(2, '0')}` };
}

export function summarize(ops: Op[], from: string, to: string, females: number) {
  const income = r2(ops.filter((o) => o.kind === 'income').reduce((s, o) => s + o.amount, 0));
  const expense = r2(ops.filter((o) => o.kind === 'expense').reduce((s, o) => s + o.amount, 0));
  const vat = r2(ops.filter((o) => o.kind === 'expense' && o.vat).reduce((s, o) => s + (o.vat ?? 0), 0));
  const byCat = (kind: 'expense' | 'income', cats: readonly string[]) => cats
    .map((k) => ({ category: k, amount: r2(ops.filter((o) => o.kind === kind && o.category === k).reduce((s, o) => s + o.amount, 0)),
      auto: ops.some((o) => o.kind === kind && o.category === k && o.source !== 'manual') }))
    .filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount);
  const sales = ops.filter((o) => o.source === 'sale');
  const sold = sales.reduce((s, o) => s + (o.count ?? 0), 0);
  const kg = r2(sales.reduce((s, o) => s + (o.kg ?? 0), 0));
  const kgCount = sales.reduce((s, o) => s + (o.kg_count ?? 0), 0);
  // Prix moyen au kilo : seulement sur les ventes dont le poids est connu
  const salesWithKg = sales.filter((o) => (o.kg_count ?? 0) > 0);
  const kgPriced = salesWithKg.reduce((s, o) => s + (o.kg ?? 0), 0);
  const amountPriced = salesWithKg.reduce((s, o) => s + o.amount * ((o.kg_count ?? 0) / (o.count || 1)), 0);
  const months = monthsOf(from, to).map((m) => ({
    month: m,
    income: r2(ops.filter((o) => o.kind === 'income' && o.date.startsWith(m)).reduce((s, o) => s + o.amount, 0)),
    expense: r2(ops.filter((o) => o.kind === 'expense' && o.date.startsWith(m)).reduce((s, o) => s + o.amount, 0)),
  }));
  return {
    totals: { income, expense, result: r2(income - expense), vat_recoverable: vat },
    expense_categories: byCat('expense', EXPENSE_CATS),
    income_categories: byCat('income', INCOME_CATS),
    sales: { animals: sold, kg, kg_known: kgCount },
    indicators: {
      cost_per_kg: kg > 0 ? r2(expense / kg) : null,
      price_per_kg: kgPriced > 0 ? r2(amountPriced / kgPriced) : null,
      females,
      cost_per_female: females > 0 ? r2(expense / females) : null,
      margin_per_sold: sold > 0 ? r2((income - expense) / sold) : null,
    },
    months,
  };
}
