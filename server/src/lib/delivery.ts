// Dates de livraison possibles d'un fournisseur : jours de la semaine permis (ISO 1 = lundi … 7 = dimanche ;
// aucun = tous les jours), dates fermées, et délai minimum depuis la commande.

export type DeliveryRules = { weekdays: number[]; closed: string[]; lead: number };

const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isoWeekday = (iso: string) => { const w = new Date(`${iso}T12:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };

/** Le jour est-il un jour de livraison (jour de la semaine permis, pas fermé) ? */
export function isDeliveryDay(r: DeliveryRules, iso: string): boolean {
  return (!r.weekdays.length || r.weekdays.includes(isoWeekday(iso))) && !r.closed.includes(iso);
}

/** Les n premières dates de livraison possibles pour une commande passée le jour `from`. */
export function deliveryDates(r: DeliveryRules, from: string, n: number): string[] {
  const out: string[] = [];
  let d = addDays(from, Math.max(0, r.lead));
  for (let i = 0; i < 400 && out.length < n; i++, d = addDays(d, 1)) if (isDeliveryDay(r, d)) out.push(d);
  return out;
}

/** Date souhaitée acceptable : jour de livraison, pas avant le délai minimum, au plus 120 jours après. */
export function isAllowedDate(r: DeliveryRules, from: string, iso: string): boolean {
  return iso >= addDays(from, Math.max(0, r.lead)) && iso <= addDays(from, 120) && isDeliveryDay(r, iso);
}

export function rulesOf(s: { delivery_weekdays?: number[] | null; closed_dates?: string[] | null }, lead: number): DeliveryRules {
  return { weekdays: (s.delivery_weekdays ?? []).map(Number), closed: (s.closed_dates ?? []).map((x) => String(x).slice(0, 10)), lead: Number(lead) || 0 };
}
