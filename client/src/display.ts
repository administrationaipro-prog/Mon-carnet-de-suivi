/** Taille du texte choisie dans « Mon compte » (A, A+, A++), mémorisée sur l'appareil. */
export type TextSize = 'm' | 'l' | 'xl';
const KEY = 'carnet.text';
export function getTextSize(): TextSize {
  try { const v = localStorage.getItem(KEY); return v === 'l' || v === 'xl' ? v : 'm'; } catch { return 'm'; }
}
export function applyTextSize(v: TextSize = getTextSize()) {
  if (v === 'm') document.documentElement.removeAttribute('data-text'); else document.documentElement.setAttribute('data-text', v);
}
export function setTextSize(v: TextSize) {
  try { if (v === 'm') localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch { /* */ }
  applyTextSize(v);
}
