/**
 * Races et croisements. Un croisement est décrit par les races qui le composent (2 à 4, dans l'ordre choisi) ;
 * son code est celui d'un croisement déjà connu (BB_X_IDF…) ou CROSS_OTHER.
 */
export const CROSS_PARTS: Record<string, string[]> = { BB_X_IDF: ['BLACKBELLY', 'ILE_DE_FRANCE'], SM_X_IDF: ['SAINT_MARTIN', 'ILE_DE_FRANCE'] };
export const NO_PARTS = new Set(['UNKNOWN', 'CROSS_OTHER']);
export const MAX_MIX = 4;

/** Races qui composent l'animal (vide si inconnue ou « autre croisement » sans détail). */
export function partsOf(code?: string | null, mix?: string[] | null): string[] {
  if (mix && mix.length > 1) return mix;
  if (!code || NO_PARTS.has(code)) return [];
  return CROSS_PARTS[code] ?? [code];
}

/** Code du croisement pour ces races : croisement connu si la paire correspond, sinon CROSS_OTHER. */
export function codeForMix(mix: string[]): string {
  if (mix.length === 1) return mix[0];
  const key = [...mix].sort().join('+');
  for (const [code, parts] of Object.entries(CROSS_PARTS)) if ([...parts].sort().join('+') === key) return code;
  return 'CROSS_OTHER';
}

/** Race de l'agneau d'après ses parents : même race → cette race ; sinon croisement (races du père puis de la mère). */
export function childBreed(sire: { breed_code?: string | null; breed_mix?: string[] | null } | null | undefined, dam: { breed_code?: string | null; breed_mix?: string[] | null } | null | undefined) {
  const s = partsOf(sire?.breed_code, sire?.breed_mix), d = partsOf(dam?.breed_code, dam?.breed_mix);
  if (!s.length || !d.length) return { breed_code: null as string | null, breed_mix: null as string[] | null };
  const all = [...new Set([...s, ...d])];
  if (all.length === 1) return { breed_code: all[0], breed_mix: null };
  if (all.length > MAX_MIX) return { breed_code: 'CROSS_OTHER', breed_mix: null };
  return { breed_code: codeForMix(all), breed_mix: all };
}

/** Libellé lisible : « Barbados Blackbelly × Texel ». */
export function mixLabel(parts: string[], labels: Map<string, string>): string {
  return parts.map((p) => labels.get(p) ?? p).join(' × ');
}
