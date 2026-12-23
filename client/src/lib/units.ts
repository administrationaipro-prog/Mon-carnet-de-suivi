/** Pluriel d'une unité de stock : « 3 bottes », « 2 balles rondes », « 1,5 kg ». */
export function unitWord(unit: string, v: number): string {
  if (!(v >= 2) && !(v > 1)) return unit;
  if (/^(kg|g|l|t|kilos?)$/i.test(unit.trim())) return unit;
  if (/^big bag$/i.test(unit.trim())) return unit + 's';
  return unit.split(' ').map((w) => (/[sxz]$/i.test(w) || !/[a-zà-ÿ]$/i.test(w) ? w : w + 's')).join(' ');
}
