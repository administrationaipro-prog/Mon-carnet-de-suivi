/**
 * Simulateur d'import de foin en conteneur (réservé à l'administrateur).
 * Ordres de grandeur à remplacer par les devis : rien n'est un conseil.
 * Base douanière (valeur CAF) = marchandise HT + transport jusqu'au port + fret + assurance.
 * Octroi de mer (OM + OMR) sur la valeur CAF ; TVA locale sur CAF + octroi de mer.
 */
export type Container = '20' | '40';
export type HayInput = {
  container: Container;
  pallets: number; palletKg: number; balesPerPallet: number;
  palletPrice: number; priceTtc: boolean; frVatPct: number; // TVA française incluse dans le prix affiché (foin : 5,5 %)
  preCarriage: number; freight: number; insurancePct: number; arrival: number;
  omPct: number; vatPct: number; vatRecoverable: boolean;
  localPerKg: number | null;
};
export const HAY_DEFAULTS: Record<Container, Pick<HayInput, 'pallets' | 'preCarriage' | 'freight' | 'arrival'>> = {
  '20': { pallets: 10, preCarriage: 1000, freight: 3000, arrival: 1150 },
  '40': { pallets: 20, preCarriage: 1250, freight: 4150, arrival: 1500 },
};
export const hayDefaults = (container: Container = '20'): HayInput => ({
  container, ...HAY_DEFAULTS[container], palletKg: 750, balesPerPallet: 30,
  palletPrice: 324, priceTtc: true, frVatPct: 5.5, insurancePct: 0.5, omPct: 0, vatPct: 2.1, vatRecoverable: false, localPerKg: null,
});
export type HayResult = {
  goods: number; preCarriage: number; freight: number; insurance: number; arrival: number;
  cif: number; om: number; vat: number; total: number; net: number;
  kg: number; bales: number; perKg: number; perBale: number; perPallet: number;
  localTotal: number | null; diff: number | null;
};
const r2 = (v: number) => Math.round(v * 100) / 100;
const pos = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
export function simulateHay(i: HayInput): HayResult {
  const pallets = pos(i.pallets);
  const goods = pallets * pos(i.palletPrice) / (i.priceTtc ? 1 + pos(i.frVatPct) / 100 : 1);
  const pre = pos(i.preCarriage), freight = pos(i.freight), arrival = pos(i.arrival);
  const insurance = (goods + pre + freight) * pos(i.insurancePct) / 100;
  const cif = goods + pre + freight + insurance;
  const om = cif * pos(i.omPct) / 100;
  const vat = (cif + om) * pos(i.vatPct) / 100;
  const total = cif + arrival + om + vat;
  const net = i.vatRecoverable ? total - vat : total;
  const kg = pallets * pos(i.palletKg), bales = pallets * pos(i.balesPerPallet);
  const localTotal = i.localPerKg != null && i.localPerKg > 0 && kg > 0 ? kg * i.localPerKg : null;
  return {
    goods: r2(goods), preCarriage: r2(pre), freight: r2(freight), insurance: r2(insurance), arrival: r2(arrival),
    cif: r2(cif), om: r2(om), vat: r2(vat), total: r2(total), net: r2(net),
    kg, bales, perKg: kg ? r2(net / kg) : 0, perBale: bales ? r2(net / bales) : 0, perPallet: pallets ? r2(net / pallets) : 0,
    localTotal: localTotal == null ? null : r2(localTotal), diff: localTotal == null ? null : r2(net - localTotal),
  };
}
