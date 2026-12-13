/**
 * Mouton (ou chèvre) de profil, plus réaliste que le portrait : corps modelé et ombré, laine en relief ou poil ras,
 * pattes articulées (genou, jarret, onglons), tête sur l'encolure (broute, relève la tête), oreilles, queue.
 * Les parties portent des classes pour l'animation (marche, broutage, respiration) de la scène d'accueil.
 * Les couleurs viennent des races (LOOKS) : Black Belly fauve au ventre noir, Île-de-France blanc laineux, etc.
 */
import { LOOKS, GOAT_LOOKS, lookOf, stageOf, type ArtAnimal } from './SheepArt';

export type Pose = 'graze' | 'walk' | 'stand' | 'lie' | 'sick' | 'suckle' | 'eat';

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (v: number[]) => '#' + v.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
/** Éclaircit (k > 0) ou assombrit (k < 0) une couleur. */
export const shade = (c: string, k: number) => toHex(hex(c).map((x) => (k >= 0 ? x + (255 - x) * k : x * (1 + k))));

type Props = { a: ArtAnimal; pose?: Pose; uid: string; pregnant?: boolean; className?: string; title?: string };

const NECK = (ram: boolean) => `M 184 ${ram ? 80 : 86} C 198 72 214 61 232 61 C 237 70 239 80 239 90 C 228 96 217 108 209 ${ram ? 130 : 124} C 200 ${ram ? 124 : 120} 191 112 184 104 Z`;

export function HerdSheep({ a, pose = 'stand', uid, pregnant, className, title }: Props) {
  const goat = a.species === 'caprine';
  const mixed = a.breed_mix && a.breed_mix.length > 1;
  const L = goat ? (mixed ? lookOf(a.breed_mix!, GOAT_LOOKS) : GOAT_LOOKS[a.breed_code ?? ''] ?? GOAT_LOOKS.C_CREOLE)
    : mixed ? lookOf(a.breed_mix!) : LOOKS[a.breed_code ?? 'UNKNOWN'] ?? LOOKS.UNKNOWN;
  const st = stageOf(a);
  const young = st === 'young', ram = st === 'male', ewe = st === 'female' && a.sex === 'F';
  const wool = !goat && L.woolly > 0;
  const lying = pose === 'lie' || pose === 'sick';
  const sick = pose === 'sick';

  // Proportions : l'agneau a les pattes longues et la tête forte ; le bélier une encolure épaisse
  const legK = young ? 1.12 : 1;
  const down = lying ? (young ? 58 : 50) : 0; // couché : le corps touche le sol
  const by = down;
  const headK = young ? 1.18 : ram ? 1.08 : 1;
  const bellyY = young ? 140 : pregnant ? 172 : wool ? 158 : 152;
  const backY = young ? (wool ? 94 : 98) : wool ? 76 : 82;
  const x0 = young ? 92 : 60; // croupe
  const legTop = young ? 130 : 136;
  const legX = young ? { h1: 112, h2: 124, f1: 180, f2: 192 } : { h1: 86, h2: 100, f1: 178, f2: 192 };

  const body = `M ${x0} 116 C ${x0 - 5} ${backY + 12} ${x0 + 12} ${backY - 2} ${x0 + 40} ${backY} C ${x0 + 70} ${backY + 2} 165 ${backY - 3} 192 ${backY + 4}
    C 212 ${backY + 8} 224 104 222 122 C 220 ${bellyY - 14} 206 ${bellyY - 6} 190 ${bellyY - 4} C 160 ${bellyY + 2} ${x0 + 60} ${bellyY + 2} ${x0 + 36} ${bellyY - 4}
    C ${x0 + 14} ${bellyY - 8} ${x0} ${bellyY - 18} ${x0} 116 Z`;
  const c = L.body;
  const leg = L.legs, hoof = L.hoof;
  const face = L.head ?? L.face;
  const ids = { g: `bg${uid}`, w: `wf${uid}`, h: `hf${uid}`, cl: `cl${uid}`, fg: `fg${uid}`, sh: `sh${uid}` };

  const frontLeg = (x: number, cls: string, far: boolean) => (
    <g transform={`translate(${x} ${legTop}) scale(1 ${legK})`}><g className={`leg ${cls}`} style={{ transformBox: 'view-box', transformOrigin: '0 0' }}>
      <path d="M -8 -6 C -8 10 -6 22 -5 30 L -4 52 C -4 55 -3 57 -2 58 L 6 58 C 5 56 4 54 4 52 L 5 30 C 6 22 9 10 9 -6 Z" fill={far ? shade(leg, -0.25) : leg} />
      <path d="M -5 30 C -2 27 3 27 5 30" stroke={shade(leg, -0.35)} strokeWidth={1.2} fill="none" opacity={0.6} />
      <path d="M -3.5 57 L 7 57 L 8.5 62.5 L 2.4 62.5 L 2 59.5 L 1.6 62.5 L -4.6 62.5 Z" fill={far ? shade(hoof, -0.2) : hoof} />
    </g></g>
  );
  const hindLeg = (x: number, cls: string, far: boolean) => (
    <g transform={`translate(${x} ${legTop - 4}) scale(1 ${legK})`}><g className={`leg ${cls}`} style={{ transformBox: 'view-box', transformOrigin: '0 0' }}>
      <path d="M -13 -8 C -15 10 -10 24 -10 32 C -9 38 -6 44 -5 54 C -5 57 -3 59 -2 60 L 6 60 C 5 58 3 56 3 54 L 3 36 C 5 28 12 14 11 -8 Z" fill={far ? shade(leg, -0.25) : leg} />
      <path d="M -10 32 C -8 30 -6 31 -5 33" stroke={shade(leg, -0.35)} strokeWidth={1.2} fill="none" opacity={0.6} />
      <path d="M -3.5 59 L 7 59 L 8.5 64.5 L 2.4 64.5 L 2 61.5 L 1.6 64.5 L -4.6 64.5 Z" fill={far ? shade(hoof, -0.2) : hoof} />
    </g></g>
  );
  // couché : pattes repliées sous le corps, seuls genoux et onglons dépassent
  const fy = 150 + by - 8 - (young ? 8 : 0);
  const folded = (
    <g>
      <path d={`M ${legX.f1 - 12} ${fy} C ${legX.f1} ${fy + 6} ${legX.f2 + 8} ${fy + 6} ${legX.f2 + 20} ${fy + 2} L ${legX.f2 + 22} ${fy + 8} C ${legX.f2 + 8} ${fy + 13} ${legX.f1} ${fy + 13} ${legX.f1 - 14} ${fy + 8} Z`} fill={shade(leg, -0.1)} />
      <path d={`M ${legX.f2 + 18} ${fy + 1} L ${legX.f2 + 26} ${fy + 2} L ${legX.f2 + 25} ${fy + 8} L ${legX.f2 + 17} ${fy + 8} Z`} fill={hoof} />
      <path d={`M ${legX.h1 - 16} ${fy - 4} C ${legX.h1 - 4} ${fy + 6} ${legX.h2 + 2} ${fy + 8} ${legX.h2 + 12} ${fy + 6} L ${legX.h2 + 10} ${fy + 11} C ${legX.h2} ${fy + 13} ${legX.h1 - 6} ${fy + 11} ${legX.h1 - 20} ${fy + 2} Z`} fill={shade(leg, -0.15)} />
    </g>
  );

  // Tête et encolure (pivot à la base de l'encolure) : broute = tête au sol
  const hx = 0;
  const earDroop = sick ? 28 : 0;
  const head = (
    <g transform={`translate(0 ${by}) ${sick ? 'rotate(34 200 100) translate(0 8)' : ''}`}>
    <g className="head" style={{ transformBox: 'view-box', transformOrigin: '200px 100px' }}>
      <g transform={`translate(200 100) scale(${headK}) translate(-200 -100)`}>
        {/* encolure */}
        <path d={NECK(ram)} fill={`url(#${ids.g}n)`} filter={wool ? `url(#${ids.w})` : undefined} />
                {ram && !wool && L.mane && <path d="M 214 98 C 220 110 216 124 209 134 C 205 124 202 114 201 104 Z M 222 94 C 228 104 226 116 220 126 C 216 116 214 106 213 98 Z" fill={L.mane} opacity={0.85} />}
        {L.belly && !goat && <path d="M 239 88 C 228 95 217 107 209 124 L 214 128 C 221 112 230 100 240 94 Z" fill={L.belly} opacity={0.9} />}
        {/* oreille */}
        <g transform={`rotate(${earDroop} 232 66)`} className="ear" style={{ transformOrigin: '232px 66px' }}>
          <path d={goat ? 'M 234 66 C 226 72 220 86 222 96 C 230 88 236 78 238 70 Z' : 'M 233 66 C 222 58 208 60 201 66 C 210 72 224 73 233 71 Z'} fill={L.ear} />
          {!goat && <path d="M 230 67 C 222 64 212 65 206 66 C 213 69 223 70 230 69 Z" fill={shade(L.ear, -0.2)} opacity={0.6} />}
        </g>
        {/* cornes de la chèvre */}
        {goat && <path d="M 236 58 C 232 44 222 36 210 34 C 220 40 226 48 230 60 Z" fill="#8f7a66" />}
        {/* tête de profil : front, chanfrein, museau, ganache */}
        <path d={`M ${228 + hx} 62 C 236 51 251 53 259 63 C 265 70 271 78 271 84 C 271 90 265 93 259 92 C 250 92 240 90 232 86 C 223 82 221 70 228 62 Z`} fill={face} />
        <path d="M 228 62 C 236 51 251 53 259 63 C 265 70 271 78 271 84 C 271 90 265 93 259 92 C 250 92 240 90 232 86 C 223 82 221 70 228 62 Z" fill={`url(#${ids.fg})`} />
        {/* marques de la face (Black Belly : dessous noir, sourcil clair) */}
        {L.marks && !goat && <path d="M 236 87 C 246 88 256 92 262 92 C 268 92 272 88 271 83 C 266 86 258 86 250 84 C 244 83 238 84 236 87 Z" fill={L.marks} />}
        {L.brow && <path d="M 238 62 C 244 59 252 61 256 66" stroke={L.brow} strokeWidth={2.4} strokeLinecap="round" fill="none" />}
        {goat && L.marks && <path d="M 240 58 L 266 78" stroke={L.marks} strokeWidth={3} strokeLinecap="round" opacity={0.85} />}
        {goat && <path d="M 258 92 C 260 100 256 106 252 108 C 252 102 252 96 254 92 Z" fill={shade(face, -0.3)} />}
        {/* laine sur le crâne (races très laineuses) */}
        {L.woolly === 2 && !goat && !L.head && <path d="M 224 70 C 222 58 232 50 244 54 C 240 58 236 62 232 68 Z" fill={c} filter={`url(#${ids.w})`} />}
        {/* œil, paupière (animal abattu : œil mi-clos), naseau, bouche */}
        <ellipse cx={246} cy={67.5} rx={3.6} ry={sick ? 1.2 : 2.7} fill="#1a0f0c" />
        {!sick && <circle cx={247.2} cy={66.6} r={0.9} fill="#fff" opacity={0.9} />}
        <path d="M 241.5 65 C 244 63.3 248.5 63.3 250.6 65.6" stroke={shade(face, -0.35)} strokeWidth={1} fill="none" />
        <path d="M 265.5 79.5 C 267.5 79.5 268.6 81 268.4 82.6" stroke={L.nose} strokeWidth={2} strokeLinecap="round" fill="none" />
        <path d="M 262 89 C 259 90.5 256 90.6 253.5 90" stroke={shade(L.nose, -0.2)} strokeWidth={1.1} strokeLinecap="round" fill="none" />
      </g>
    </g>
    </g>
  );

  return (
    <svg viewBox="0 0 300 220" className={`hs pose-${pose}${young ? ' young' : ''}${className ? ' ' + className : ''}`} role="img" aria-label={title}>
      <defs>
        <linearGradient id={ids.g} gradientUnits="userSpaceOnUse" x1="0" y1={backY - 8 + by} x2="0" y2={bellyY + by}>
          <stop offset="0" stopColor={shade(c, wool ? 0.08 : 0.16)} />
          <stop offset=".55" stopColor={c} />
          <stop offset="1" stopColor={shade(c, wool ? -0.2 : -0.28)} />
        </linearGradient>
        <linearGradient id={`${ids.g}n`} gradientUnits="userSpaceOnUse" x1="0" y1="62" x2="0" y2="130"><stop offset="0" stopColor={shade(wool ? c : face, wool ? 0.06 : 0.12)} /><stop offset=".5" stopColor={wool ? c : face} /><stop offset="1" stopColor={shade(wool ? c : face, -0.18)} /></linearGradient>
        <linearGradient id={ids.sh} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".25" /><stop offset="1" stopColor="#000" stopOpacity=".25" /></linearGradient>
        <linearGradient id={ids.fg} x1="0" y1="0" x2="0.3" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".18" /><stop offset=".6" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".18" /></linearGradient>
        {/* laine : bord frisé + relief des mèches */}
        <filter id={ids.w} x="-10%" y="-15%" width="120%" height="130%">
          <feTurbulence type="fractalNoise" baseFrequency="0.11" numOctaves="2" seed="7" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="7" xChannelSelector="R" yChannelSelector="G" result="d" />
          <feTurbulence type="turbulence" baseFrequency="0.22" numOctaves="2" seed="3" result="t" />
          <feDiffuseLighting in="t" surfaceScale="1.6" lightingColor="#ffffff" result="l"><feDistantLight azimuth="235" elevation="58" /></feDiffuseLighting>
          <feComponentTransfer in="l" result="l2"><feFuncR type="linear" slope="0.55" intercept="0.5" /><feFuncG type="linear" slope="0.55" intercept="0.5" /><feFuncB type="linear" slope="0.55" intercept="0.5" /></feComponentTransfer>
          <feComposite in="l2" in2="d" operator="in" result="lt" />
          <feBlend in="lt" in2="d" mode="multiply" />
        </filter>
        {/* poil ras : grain léger */}
        <filter id={ids.h} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9 0.25" numOctaves="1" seed="5" result="n" />
          <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .16 0" result="g" />
          <feComposite in="g" in2="SourceGraphic" operator="in" result="gg" />
          <feBlend in="SourceGraphic" in2="gg" mode="normal" />
        </filter>
        <clipPath id={ids.cl}><path d={body} transform={`translate(0 ${by})`} /></clipPath>
      </defs>
      {/* ombre portée */}
      <ellipse className="shadow" cx={140} cy={lying ? 208 : 206} rx={lying ? 100 : 92} ry={lying ? 9 : 7} fill="rgba(25,30,10,.28)" />
      {/* queue */}
      <g className="tail" style={{ transformBox: 'view-box', transformOrigin: `${x0 + 4}px ${100 + by}px` }}>
        {wool ? <path d={`M ${x0 + 4} ${100 + by} C ${x0 - 6} ${104 + by} ${x0 - 8} ${116 + by} ${x0 - 4} ${124 + by} C ${x0 + 2} ${122 + by} ${x0 + 6} ${112 + by} ${x0 + 6} ${104 + by} Z`} fill={shade(c, -0.08)} filter={`url(#${ids.w})`} />
          : goat ? <path d={`M ${x0 + 6} ${98 + by} C ${x0} ${88 + by} ${x0 - 2} ${82 + by} ${x0 + 2} ${76 + by} C ${x0 + 4} ${84 + by} ${x0 + 8} ${90 + by} ${x0 + 10} ${96 + by} Z`} fill={shade(c, -0.1)} />
          : <path d={`M ${x0 + 4} ${100 + by} C ${x0 - 6} ${112 + by} ${x0 - 8} ${(young ? 124 : 134) + by} ${x0 - 6} ${(young ? 132 : 150) + by} C ${x0 - 2} ${(young ? 134 : 152) + by} ${x0} ${(young ? 132 : 150) + by} ${x0} ${(young ? 128 : 146) + by} C ${x0} ${120 + by} ${x0 + 4} ${110 + by} ${x0 + 8} ${104 + by} Z`} fill={L.mane ?? shade(c, -0.1)} />}
      </g>
      {/* pattes du côté opposé */}
      {!lying && <>{hindLeg(legX.h1, 'hl far', true)}{frontLeg(legX.f1, 'fl far', true)}{hindLeg(legX.h2, 'hr near', false)}{frontLeg(legX.f2, 'fr near', false)}</>}
      {lying && folded}
      {/* corps */}
      <g className="body" style={{ transformBox: 'view-box', transformOrigin: `140px ${150 + by}px` }}>
        <path d={body} transform={`translate(0 ${by})`} fill={`url(#${ids.g})`} filter={wool ? `url(#${ids.w})` : `url(#${ids.h})`} />
        {L.belly && !goat && <rect x={40} y={(young ? 126 : pregnant ? 140 : 132) + by} width={200} height={60} fill={L.belly} clipPath={`url(#${ids.cl})`} />}
        {L.belly && goat && <rect x={40} y={(young ? 128 : 136) + by} width={200} height={60} fill={L.belly} clipPath={`url(#${ids.cl})`} opacity={0.85} />}
        {/* modelé : épaule et cuisse */}
        <path d={`M 196 ${backY + 12 + by} C 206 ${backY + 24 + by} 206 ${bellyY - 26 + by} 196 ${bellyY - 10 + by}`} stroke={shade(c, -0.25)} strokeWidth={3} fill="none" opacity={wool ? 0.18 : 0.3} clipPath={`url(#${ids.cl})`} />
        <path d={`M ${x0 + 38} ${backY + 6 + by} C ${x0 + 22} ${backY + 20 + by} ${x0 + 20} ${bellyY - 26 + by} ${x0 + 32} ${bellyY - 8 + by}`} stroke={shade(c, -0.25)} strokeWidth={3} fill="none" opacity={wool ? 0.18 : 0.3} clipPath={`url(#${ids.cl})`} />
        {!wool && <path d={`M ${x0 + 44} ${backY + 6 + by} C 140 ${backY + 10 + by} 170 ${backY + 6 + by} 194 ${backY + 10 + by}`} stroke="#fff" strokeWidth={2} fill="none" opacity={0.18} clipPath={`url(#${ids.cl})`} />}
        {/* mamelle de la brebis */}
        {ewe && !lying && <path d={`M 108 ${bellyY - 7 + by} C 110 ${bellyY + 4 + by} 122 ${bellyY + 4 + by} 124 ${bellyY - 7 + by} Z`} fill="#D9A79B" opacity={0.9} />}
      </g>
      {/* pattes du côté visible */}
      {head}
    </svg>
  );
}
