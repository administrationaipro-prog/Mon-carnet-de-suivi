import { describe, it, expect } from 'vitest';
import { simulateHay, hayDefaults } from './lib/hayImport';

describe('simulateur d’import de foin', () => {
  it('20 pieds : 10 palettes de foin de Crau à 324 € TTC', () => {
    const r = simulateHay(hayDefaults('20'));
    expect(r.goods).toBe(3071.09); // 3 240 € TTC sans la TVA française à 5,5 %
    expect(r.insurance).toBe(35.36); // 0,5 % de 7 071,09
    expect(r.cif).toBe(7106.45);
    expect(r.om).toBe(0);
    expect(r.vat).toBe(149.24); // 2,1 %
    expect(r.total).toBe(8405.68);
    expect(r.kg).toBe(7500); expect(r.bales).toBe(300);
    expect(r.perKg).toBe(1.12); expect(r.perBale).toBe(28.02);
  });
  it('40 pieds, octroi de mer, TVA récupérable et comparaison au foin local', () => {
    const r = simulateHay({ ...hayDefaults('40'), omPct: 5, vatRecoverable: true, localPerKg: 0.9 });
    expect(r.goods).toBe(6142.18);
    expect(r.om).toBeCloseTo(r.cif * 0.05, 1);
    expect(r.net).toBeCloseTo(r.total - r.vat, 1);
    expect(r.localTotal).toBe(13500);
    expect(r.diff).toBeCloseTo(r.net - 13500, 1);
  });
  it('prix hors TVA et valeurs vides', () => {
    expect(simulateHay({ ...hayDefaults('20'), priceTtc: false }).goods).toBe(3240);
    const z = simulateHay({ ...hayDefaults('20'), pallets: 0 });
    expect(z.perKg).toBe(0); expect(z.localTotal).toBeNull();
  });
});
