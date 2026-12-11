/**
 * Portrait dessiné de l'animal, fidèle à sa race : robe, ventre, pattes, tête, laine ou poil.
 * Agneau (plus petit, grosse tête, longues pattes), bélier (encolure épaisse, crinière chez les races à poil),
 * brebis (mamelle). Les chèvres ont leur propre silhouette. Les zones servent à « J'ai remarqué quelque chose ».
 */
import { useId } from 'react';

export type ArtAnimal = { species?: string | null; breed_code?: string | null; breed_mix?: string[] | null; sex?: string | null; birth_date?: string | null; age_days?: number | null };
export type Zone = 'head' | 'fleece' | 'belly' | 'rear' | 'legs' | 'udder';

type Look = { body: string; belly?: string; legs: string; hoof: string; face: string; marks?: string; brow?: string; ear: string; nose: string; head?: string; woolly: 0 | 1 | 2; mane?: string };
const DARK = '#211617';
export const LOOKS: Record<string, Look> = {
  // Black Belly : robe fauve à rousse, ventre, intérieur des pattes et bandes de la face noirs, sans laine
  BLACKBELLY: { body: '#A8602F', belly: DARK, legs: DARK, hoof: '#120c0c', face: '#A8602F', marks: DARK, brow: '#E9C79A', ear: '#8E4E24', nose: DARK, woolly: 0, mane: '#7A3F1C' },
  // Martinik : mouton à poil fauve clair, ventre plus foncé
  MARTINIK: { body: '#C39058', belly: '#5B3B22', legs: '#6E4A2C', hoof: '#2a1d14', face: '#C39058', marks: '#5B3B22', brow: '#EAD2AE', ear: '#A87745', nose: '#3a2618', woolly: 0, mane: '#94683c' },
  // Saint-Martin : mouton à poil blanc crème
  SAINT_MARTIN: { body: '#EFE6D6', legs: '#E2D6C2', hoof: '#6b5a4a', face: '#EFE6D6', ear: '#E3D3BD', nose: '#C9A99A', woolly: 0, mane: '#E2D6C2' },
  // Île-de-France : toison blanche abondante, tête et pattes blanches dégagées, nez rosé
  ILE_DE_FRANCE: { body: '#F7F2E8', legs: '#EFE6DA', hoof: '#7b6a5c', face: '#F4E9E0', ear: '#F0E0D6', nose: '#E3AFA2', woolly: 2 },
  // Dorper : corps blanc, tête noire
  DORPER: { body: '#F2ECE1', legs: '#EDE5D8', hoof: '#5c4c40', face: DARK, head: DARK, ear: DARK, nose: '#0d0909', woolly: 1 },
  // American Blackbelly : même robe que la Barbados, un peu plus foncée
  AMERICAN_BLACKBELLY: { body: '#93502A', belly: DARK, legs: DARK, hoof: '#120c0c', face: '#93502A', marks: DARK, brow: '#E2BC8C', ear: '#7A4220', nose: DARK, woolly: 0, mane: '#6A3518' },
  // Sainte-Croix : mouton à poil tout blanc
  SAINTE_CROIX: { body: '#F7F3EA', legs: '#EEE7DA', hoof: '#6b5a4a', face: '#F7F3EA', ear: '#F0E6D8', nose: '#D9B3A6', woolly: 0, mane: '#EEE7DA' },
  // Katahdin : mouton à poil, robe claire tachetée de fauve
  KATAHDIN: { body: '#E8D8BE', legs: '#C9B08C', hoof: '#4a3a2c', face: '#E3CDAA', marks: '#B78A5A', ear: '#D8BC94', nose: '#6b5040', woolly: 0, mane: '#D2B993' },
  // Basco-Béarnaise : laine blanche longue, tête blanche busquée
  BASCO_BEARNAISE: { body: '#F3EBDD', legs: '#EDE2D0', hoof: '#6b5a4a', face: '#F0E4D2', ear: '#EADBC6', nose: '#D8B5A4', woolly: 2 },
  // Charollais : laine blanche, tête nue rose-gris
  CHAROLLAIS: { body: '#F4EEE3', legs: '#E2C9BE', hoof: '#6b5a4a', face: '#E6C8BD', ear: '#E0BEB2', nose: '#C99A8E', woolly: 2 },
  // Corse : toison longue brune à noire
  CORSE: { body: '#6E4C36', legs: '#4E3424', hoof: '#1d140e', face: '#5E3F2B', ear: '#4E3424', nose: '#2a1d14', woolly: 1 },
  // Lacaune : laine blanche sur le corps, tête et pattes blanches dégagées, longues oreilles
  LACAUNE_LAIT: { body: '#F2EBDF', legs: '#EAE0D2', hoof: '#6b5a4a', face: '#EFE6DA', ear: '#E9DDCD', nose: '#D8B6A8', woolly: 1 },
  LACAUNE_VIANDE: { body: '#F1E9DC', legs: '#E8DDCD', hoof: '#6b5a4a', face: '#EDE3D5', ear: '#E6D9C8', nose: '#D3B0A2', woolly: 2 },
  // Limousine : laine blanche, tête blanche à rosée
  LIMOUSINE: { body: '#F5EFE4', legs: '#EDE2D5', hoof: '#6b5a4a', face: '#F0E1D6', ear: '#EBD8CB', nose: '#DDB0A2', woolly: 2 },
  // Manech : laine blanche longue, tête et pattes noires (tête noire) ou rousses (tête rousse)
  MANECH_TN: { body: '#F0E8DA', legs: DARK, hoof: '#120c0c', face: DARK, head: DARK, ear: DARK, nose: '#0d0909', woolly: 2 },
  MANECH_TR: { body: '#F0E7D8', legs: '#9A5A34', hoof: '#3a2010', face: '#9A5A34', head: '#9A5A34', ear: '#874C2A', nose: '#3a2010', woolly: 2 },
  // Mérinos d'Arles : laine blanche très fine et dense, tête laineuse
  MERINOS_ARLES: { body: '#F4EEE2', legs: '#EAE0CF', hoof: '#6b5a4a', face: '#EFE5D5', ear: '#E8DCC8', nose: '#D8B9A9', woolly: 2 },
  // Noire du Velay : toison et tête noires
  NOIRE_VELAY: { body: '#2E2626', legs: '#1f1818', hoof: '#0a0606', face: '#241c1c', head: '#241c1c', ear: '#1f1818', nose: '#0a0606', woolly: 2 },
  // Rava : laine blanche, tête et pattes grises mouchetées de noir
  RAVA: { body: '#F1EADE', legs: '#9C948C', hoof: '#2a2420', face: '#B5ADA4', head: '#B5ADA4', marks: '#3a3030', ear: '#8E867E', nose: '#2a2420', woolly: 2 },
  // Suffolk : laine blanche, tête et pattes noires nues
  SUFFOLK: { body: '#F3ECE0', legs: DARK, hoof: '#120c0c', face: DARK, head: DARK, ear: DARK, nose: '#0d0909', woolly: 2 },
  // Texel : laine blanche, tête blanche nue, nez noir
  TEXEL: { body: '#F5F0E6', legs: '#EEE6DA', hoof: '#5c4c40', face: '#F4EEE4', ear: '#EEE4D6', nose: '#1a1414', woolly: 2 },
  // Vendéen : laine blanche, tête et pattes brun-gris
  VENDEEN: { body: '#F2EADC', legs: '#7A6A5E', hoof: '#2a2018', face: '#7A6A5E', head: '#7A6A5E', ear: '#6A5A4E', nose: '#2a2018', woolly: 2 },
  // Types locaux (sans race certifiée)
  TYPE_BB: { body: '#B06A36', belly: DARK, legs: DARK, hoof: '#120c0c', face: '#B06A36', marks: DARK, ear: '#955A2C', nose: DARK, woolly: 0, mane: '#855027' },
  TYPE_BLANC: { body: '#F3EDE2', legs: '#E7DDCF', hoof: '#6b5a4a', face: '#F1E9DD', ear: '#E9DDCC', nose: '#D2AE9F', woolly: 0, mane: '#E7DDCF' },
  TYPE_CREOLE: { body: '#B98B5E', belly: '#6E4A2E', legs: '#7E5A3A', hoof: '#2a1d14', face: '#A87A4E', marks: '#F0E2CC', ear: '#9C7046', nose: '#3a2618', woolly: 0, mane: '#8E6440' },
  TYPE_SM: { body: '#C8955A', legs: '#B98550', hoof: '#3a2818', face: '#C8955A', ear: '#B07C48', nose: '#5a3e26', woolly: 0, mane: '#B07C48' },
  BB_X_IDF: { body: '#C9A57E', belly: '#5E4231', legs: '#6A4B37', hoof: '#2a1d14', face: '#C29A6E', marks: '#6A4B37', ear: '#B08559', nose: '#3a2618', woolly: 1 },
  SM_X_IDF: { body: '#F1E8D9', legs: '#E6DACA', hoof: '#6b5a4a', face: '#EFE3D4', ear: '#E6D5C2', nose: '#D2AFA2', woolly: 1 },
  CROSS_OTHER: { body: '#CDB89F', legs: '#9C8670', hoof: '#3a2e24', face: '#C7B095', ear: '#B49B80', nose: '#5a4636', woolly: 0 },
  UNKNOWN: { body: '#CDB89F', legs: '#9C8670', hoof: '#3a2e24', face: '#C7B095', ear: '#B49B80', nose: '#5a4636', woolly: 0 },
};
/** Croisement : mélange des couleurs des races choisies ; laine et marques de la première race qui en a. */
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const blend = (cs: string[]) => '#' + cs.map(hex).reduce((a, b) => a.map((x, i) => x + b[i]), [0, 0, 0]).map((x) => Math.round(x / cs.length).toString(16).padStart(2, '0')).join('');
export function lookOf(codes: string[], table: Record<string, Look> = LOOKS): Look {
  const ls = codes.map((c) => table[c]).filter(Boolean);
  if (ls.length < 2) return ls[0] ?? table.UNKNOWN ?? LOOKS.UNKNOWN;
  const col = (k: keyof Look) => { const v = ls.map((l) => l[k]).filter((x): x is string => typeof x === 'string' && x.startsWith('#')); return v.length ? blend(v) : undefined; };
  const anyOf = (k: keyof Look) => (ls.filter((l) => l[k]).length >= ls.length / 2 ? col(k) : undefined);
  return { body: col('body')!, legs: col('legs')!, hoof: col('hoof')!, face: col('face')!, ear: col('ear')!, nose: col('nose')!, belly: anyOf('belly'), marks: anyOf('marks'), brow: anyOf('brow'), head: anyOf('head'), mane: anyOf('mane'),
    woolly: Math.round(ls.reduce((a, l) => a + l.woolly, 0) / ls.length) as 0 | 1 | 2 };
}
const GOAT: Look = { body: '#5E3B26', belly: '#3A2416', legs: '#3A2416', hoof: '#140d09', face: '#5E3B26', marks: '#F1E6D6', ear: '#4A2E1E', nose: '#1d120c', woolly: 0 };
/** Chèvres : robe propre à chaque race (même silhouette). Les champs absents reprennent la chèvre par défaut. */
const g = (x: Partial<Look>): Look => ({ ...GOAT, ...x });
export const GOAT_LOOKS: Record<string, Look> = {
  C_CREOLE: GOAT,
  C_PEI: g({ body: '#7A5233', face: '#7A5233', ear: '#5E3E26', belly: '#4A3020', legs: '#4A3020' }),
  C_ALPINE: g({ body: '#8A5A32', face: '#8A5A32', belly: '#211617', legs: '#211617', marks: '#211617', ear: '#6E4626' }),
  C_LORRAINE: g({ body: '#5A524C', face: '#4E4642', belly: '#3A3430', legs: '#3A3430', ear: '#4A423E', marks: '#D8D0C6' }),
  C_FOSSES: g({ body: '#3B2A20', face: '#3B2A20', belly: '#2A1C14', legs: '#2A1C14', ear: '#2E2018', marks: '#C9A57E' }),
  C_SAVOIE: g({ body: '#7A5A48', face: '#F0E8DC', belly: '#F0E8DC', legs: '#6A4A38', ear: '#5E4232', marks: '#5E4232' }),
  C_MASSIF_CENTRAL: g({ body: '#4A3A30', face: '#4A3A30', belly: '#2E241E', legs: '#2E241E', ear: '#3A2C24' }),
  C_ROVE: g({ body: '#8B3E22', face: '#8B3E22', belly: '#6A2E18', legs: '#6A2E18', ear: '#702F1A', marks: '#E9D2B8' }),
  C_CORSE: g({ body: '#4A3A32', face: '#4A3A32', belly: '#2E2420', legs: '#2E2420', ear: '#3A2C26' }),
  C_POITEVINE: g({ body: '#2E2420', face: '#2E2420', belly: '#F1E8DA', legs: '#F1E8DA', marks: '#F1E8DA', ear: '#241C18' }),
  C_PROVENCALE: g({ body: '#8A6A50', face: '#EEE2D2', belly: '#EEE2D2', legs: '#7A5C44', ear: '#6E523C', marks: '#6E523C' }),
  C_PYRENEENNE: g({ body: '#3A2C24', face: '#3A2C24', belly: '#6E5240', legs: '#2A201A', ear: '#2E221C', marks: '#B89A7C' }),
  C_SAANEN: g({ body: '#F6F2EA', face: '#F6F2EA', belly: '#ECE4D6', legs: '#ECE4D6', ear: '#EDE4D6', nose: '#D9B8AC', marks: '#E6DCCC', hoof: '#6b5a4a' }),
  C_ANGORA: g({ body: '#F2ECE2', face: '#F2ECE2', belly: '#E8DECE', legs: '#E8DECE', ear: '#E8DECE', nose: '#CFAF9F', marks: '#E8DECE', hoof: '#6b5a4a', woolly: 2 }),
  C_BOER: g({ body: '#F4EEE4', face: '#8B3A1E', head: '#8B3A1E', belly: '#EAE0D0', legs: '#EAE0D0', ear: '#7A3218', nose: '#3a1a0e', marks: '#F4EEE4', hoof: '#5c4c40' }),
  C_ANGLO_NUBIAN: g({ body: '#9C6A3E', face: '#9C6A3E', belly: '#7A5030', legs: '#7A5030', ear: '#6A4428', marks: '#E8D4B8' }),
  C_BEETAL: g({ body: '#6B4630', face: '#6B4630', belly: '#4E3222', legs: '#4E3222', ear: '#4E3222', marks: '#D9C2A6' }),
  C_KIKO: g({ body: '#EFE9DE', face: '#EFE9DE', belly: '#E2D8C8', legs: '#E2D8C8', ear: '#E2D8C8', nose: '#C9A99A', marks: '#E2D8C8', hoof: '#6b5a4a' }),
  C_NIGERIAN_DWARF: g({ body: '#7B5536', face: '#7B5536', belly: '#F0E6D6', legs: '#5E402A', ear: '#5E402A', marks: '#F0E6D6' }),
  C_OBERHASLI: g({ body: '#8E4A24', face: '#8E4A24', belly: '#211617', legs: '#211617', ear: '#211617', marks: '#211617' }),
  C_SAVANNA: g({ body: '#F4EFE6', face: '#F4EFE6', belly: '#E8E0D2', legs: '#E8E0D2', ear: '#E8E0D2', nose: '#3a2e28', marks: '#E8E0D2', hoof: '#3a2e28' }),
  C_SPANISH: g({ body: '#7A5A40', face: '#6A4C34', belly: '#5A402C', legs: '#5A402C', ear: '#5A402C', marks: '#D8C0A0' }),
  C_TOGGENBURG: g({ body: '#A07E5A', face: '#A07E5A', belly: '#8A6A48', legs: '#F0E6D6', ear: '#8A6A48', marks: '#F0E6D6' }),
};

const ageOf = (a: ArtAnimal) => a.age_days ?? (a.birth_date ? Math.round((Date.now() - Date.parse(a.birth_date)) / 86400000) : null);
export function stageOf(a: ArtAnimal): 'young' | 'male' | 'female' {
  const age = ageOf(a);
  if (age !== null && age < 180) return 'young';
  return a.sex === 'M' ? 'male' : 'female';
}

/** Géométrie : adulte ou jeune (corps plus court, tête plus grosse, pattes plus longues en proportion). */
function geo(stage: 'young' | 'male' | 'female', bcs?: number | null) {
  const f = bcs ? 0.72 + (Math.min(5, Math.max(1, bcs)) - 1) * 0.12 : 1; // maigre → gras
  if (stage === 'young') return { cx: 152, cy: 104, rx: 68 * (0.94 + f * 0.06), ry: 34 * f, legTop: 118, legBot: 188, legW: 9, legs: [108, 128, 176, 194], head: { x: 236, y: 70, rx: 25, ry: 18 }, neck: 13, tail: { x: 86, y: 96 } };
  const big = stage === 'male' ? 1.06 : 1;
  return { cx: 150, cy: 100, rx: 92 * big * (0.95 + f * 0.05), ry: 46 * big * f, legTop: 122, legBot: 188, legW: 14, legs: [92, 118, 184, 208], head: { x: 262, y: 64, rx: 30 * big, ry: 19 * big }, neck: stage === 'male' ? 30 : 22, tail: { x: 60, y: 96 } };
}

export function zonesOf(a: ArtAnimal): { zone: Zone; x: number; y: number }[] {
  const st = stageOf(a), g = geo(st);
  const z: { zone: Zone; x: number; y: number }[] = [
    { zone: 'head', x: g.head.x + 6, y: g.head.y - g.head.ry - 8 },
    { zone: 'fleece', x: g.cx - 8, y: g.cy - g.ry - 6 },
    { zone: 'belly', x: g.cx + 14, y: g.cy + g.ry * 0.45 },
    { zone: 'rear', x: g.cx - g.rx + 6, y: g.cy - 14 },
    { zone: 'legs', x: g.legs[3] + 4, y: g.legBot - 22 },
  ];
  if (st === 'female' && a.sex === 'F') z.push({ zone: 'udder', x: g.legs[1] + 10, y: g.cy + g.ry + 6 });
  return z;
}

export function SheepArt({ a, bcs, className, style, title }: { a: ArtAnimal; bcs?: number | null; className?: string; style?: React.CSSProperties; title?: string }) {
  const uid = useId().replace(/[:]/g, '');
  const goat = a.species === 'caprine';
  const mixed = a.breed_mix && a.breed_mix.length > 1;
  const L = goat ? (mixed ? lookOf(a.breed_mix!, GOAT_LOOKS) : GOAT_LOOKS[a.breed_code ?? ''] ?? GOAT)
    : mixed ? lookOf(a.breed_mix!) : LOOKS[a.breed_code ?? 'UNKNOWN'] ?? LOOKS.UNKNOWN;
  const st = stageOf(a), g = geo(st, bcs);
  const h = g.head;
  const outline = 'rgba(40,20,30,.55)';
  const bodyPath = goat
    ? `M ${g.cx - g.rx} ${g.cy - g.ry * 0.55} Q ${g.cx - g.rx} ${g.cy - g.ry} ${g.cx - g.rx + 30} ${g.cy - g.ry} L ${g.cx + g.rx - 24} ${g.cy - g.ry * 1.05} Q ${g.cx + g.rx + 4} ${g.cy - g.ry} ${g.cx + g.rx} ${g.cy - g.ry * 0.2} L ${g.cx + g.rx - 8} ${g.cy + g.ry * 0.7} Q ${g.cx} ${g.cy + g.ry * 1.15} ${g.cx - g.rx + 14} ${g.cy + g.ry * 0.75} Z`
    : null;
  const leg = (x: number, i: number) => {
    const back = i === 0 || i === 2; // pattes du côté opposé, un peu plus sombres
    return (
      <g key={i} opacity={back ? 0.82 : 1}>
        <path d={`M ${x - g.legW / 2} ${g.legTop} L ${x - g.legW / 2 + 1} ${g.legBot - 6} L ${x + g.legW / 2 - 1} ${g.legBot - 6} L ${x + g.legW / 2} ${g.legTop} Z`} fill={L.legs} />
        <rect x={x - g.legW / 2 - 0.5} y={g.legBot - 8} width={g.legW + 1} height={8} rx={2} fill={L.hoof} />
      </g>
    );
  };
  // toison : nuage de boucles (laineux), ou simple contour (poil)
  const curls: [number, number, number][] = [];
  if (!goat && L.woolly) {
    const n = L.woolly === 2 ? 11 : 8, r = (L.woolly === 2 ? 0.3 : 0.25) * g.ry;
    for (let i = 0; i < n; i++) {
      const t = Math.PI * (1.05 + (0.9 * i) / (n - 1));
      curls.push([g.cx + Math.cos(t) * (g.rx - r * 0.55), g.cy + Math.sin(t) * (g.ry - r * 0.55), r * (1 + (i % 2) * 0.15)]);
    }
    curls.push([g.cx - g.rx + r * 0.6, g.cy + r * 0.3, r], [g.cx + g.rx - r * 0.8, g.cy + r * 0.2, r]);
  }
  const neck = `M ${g.cx + g.rx * 0.8} ${g.cy - g.ry * 0.25} Q ${h.x - 22} ${h.y + 4} ${h.x - 6} ${h.y + 2}`;
  return (
    <svg viewBox="0 0 320 210" className={className} style={style} role="img" aria-label={title}>
      <defs>
        <clipPath id={`b${uid}`}>{bodyPath ? <path d={bodyPath} /> : <ellipse cx={g.cx} cy={g.cy} rx={g.rx} ry={g.ry} />}</clipPath>
        <radialGradient id={`s${uid}`} cx="45%" cy="30%" r="75%"><stop offset="0" stopColor="#fff" stopOpacity=".28" /><stop offset="1" stopColor="#000" stopOpacity=".12" /></radialGradient>
      </defs>
      <ellipse cx={g.cx + 10} cy={g.legBot + 2} rx={g.rx + 30} ry={7} fill="rgba(40,20,30,.12)" />
      {/* queue */}
      {goat ? <path d={`M ${g.cx - g.rx + 6} ${g.cy - g.ry + 6} q -10 -16 -4 -24`} stroke={L.body} strokeWidth={7} strokeLinecap="round" fill="none" />
        : <ellipse cx={g.tail.x} cy={g.tail.y + (L.woolly ? 6 : 14)} rx={7} ry={L.woolly ? 13 : 20} fill={L.woolly ? L.body : L.mane ?? L.body} stroke={outline} strokeWidth={1.5} transform={`rotate(12 ${g.tail.x} ${g.tail.y})`} />}
      {g.legs.map(leg)}
      <path d={neck} stroke={outline} strokeWidth={g.neck + 9} strokeLinecap="round" fill="none" />
      {/* encolure (+ crinière du bélier chez les races à poil) */}
      <path d={neck} stroke={L.woolly && !goat ? L.body : L.face} strokeWidth={g.neck + 6} strokeLinecap="round" fill="none" />
      {L.belly && !goat && <path d={`M ${g.cx + g.rx * 0.8} ${g.cy + g.ry * 0.25} Q ${h.x - 14} ${h.y + 26} ${h.x - 4} ${h.y + 12}`} stroke={L.belly} strokeWidth={(g.neck + 6) * 0.35} strokeLinecap="round" fill="none" />}
      {/* corps */}
      {bodyPath ? <path d={bodyPath} fill={L.body} stroke={outline} strokeWidth={2} /> : <ellipse cx={g.cx} cy={g.cy} rx={g.rx} ry={g.ry} fill={L.body} stroke={outline} strokeWidth={2} />}
      {L.belly && <rect x={0} y={g.cy + g.ry * 0.38} width={320} height={120} fill={L.belly} clipPath={`url(#b${uid})`} />}
      {L.belly && <path d={`M ${g.cx - g.rx * 0.95} ${g.cy + g.ry * 0.38} Q ${g.cx} ${g.cy + g.ry * 0.2} ${g.cx + g.rx * 0.95} ${g.cy + g.ry * 0.38}`} fill="none" stroke={L.belly} strokeWidth={6} clipPath={`url(#b${uid})`} />}
      {curls.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill={L.body} stroke={outline} strokeWidth={1.4} />)}
      {L.woolly > 0 && !goat && [0.2, 0.45, 0.7].map((k, i) => <path key={i} d={`M ${g.cx - g.rx * 0.6 + k * g.rx} ${g.cy - 6} q 6 -6 12 0 q 6 6 12 0`} fill="none" stroke="rgba(120,100,80,.25)" strokeWidth={2} />)}
      <ellipse cx={g.cx} cy={g.cy} rx={g.rx} ry={g.ry} fill={`url(#s${uid})`} clipPath={`url(#b${uid})`} />
      {/* mamelle */}
      {st === 'female' && a.sex === 'F' && <ellipse cx={g.legs[1] + 10} cy={g.cy + g.ry - 2} rx={11} ry={7} fill="#E7B3A8" stroke={outline} strokeWidth={1.2} />}
      {/* tête */}
      <g transform={`rotate(${goat ? 8 : 24} ${h.x} ${h.y})`}>
        {goat && <path d={`M ${h.x - 6} ${h.y - h.ry + 2} q -10 -26 -32 -30 q 16 10 22 32 Z`} fill="#8f7a66" stroke={outline} strokeWidth={1.2} />}
        <ellipse cx={h.x - 16} cy={h.y - 6} rx={goat ? 7 : 15} ry={goat ? 16 : 5.5} fill={L.ear} stroke={outline} strokeWidth={1.2} transform={`rotate(${goat ? 30 : -20} ${h.x - 16} ${h.y - 6})`} />
        <ellipse cx={h.x} cy={h.y} rx={h.rx} ry={h.ry} fill={L.head ?? L.face} stroke={outline} strokeWidth={1.8} />
        {L.woolly === 2 && !goat && <><circle cx={h.x - h.rx * 0.55} cy={h.y - h.ry * 0.85} r={h.ry * 0.55} fill={L.body} stroke={outline} strokeWidth={1.2} /><circle cx={h.x - h.rx * 0.1} cy={h.y - h.ry * 0.95} r={h.ry * 0.45} fill={L.body} stroke={outline} strokeWidth={1.2} /></>}
        {L.marks && !goat && <>
          {/* menton, lèvres et dessous du museau noirs ; sourcil clair au-dessus de l'œil (« face de blaireau ») */}
          <path d={`M ${h.x - h.rx * 0.55} ${h.y + h.ry * 0.55} Q ${h.x + h.rx * 0.3} ${h.y + h.ry * 1.05} ${h.x + h.rx * 0.98} ${h.y + h.ry * 0.3} Q ${h.x + h.rx * 0.6} ${h.y + h.ry * 0.25} ${h.x - h.rx * 0.55} ${h.y + h.ry * 0.55} Z`} fill={L.marks} />
          {L.brow && <path d={`M ${h.x - h.rx * 0.42} ${h.y - h.ry * 0.5} Q ${h.x + h.rx * 0.2} ${h.y - h.ry * 0.72} ${h.x + h.rx * 0.78} ${h.y - h.ry * 0.18}`} stroke={L.brow} strokeWidth={h.ry * 0.22} strokeLinecap="round" fill="none" />}
        </>}
        {goat && <><path d={`M ${h.x - h.rx * 0.2} ${h.y - h.ry * 0.7} L ${h.x + h.rx} ${h.y - h.ry * 0.05}`} stroke={L.marks} strokeWidth={4} strokeLinecap="round" /><path d={`M ${h.x + h.rx * 0.45} ${h.y + h.ry * 0.7} q 2 16 -6 22 q -2 -12 -2 -20 Z`} fill={L.belly} /></>}
        <circle cx={h.x - h.rx * 0.12} cy={h.y - h.ry * 0.2} r={h.ry * 0.17} fill="#140b0b" />
        <circle cx={h.x - h.rx * 0.08} cy={h.y - h.ry * 0.26} r={h.ry * 0.06} fill="#fff" />
        <ellipse cx={h.x + h.rx * 0.88} cy={h.y + h.ry * 0.18} rx={h.rx * 0.16} ry={h.ry * 0.2} fill={L.nose} />
      </g>
    </svg>
  );
}
