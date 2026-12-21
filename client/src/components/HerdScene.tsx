/**
 * Scène animée de l'accueil, à la place du fond uni : le troupeau tel qu'il est enregistré.
 * Au pré, les lots mis au pâturage ; en box, tous les autres ; à l'infirmerie, l'animal avec une observation en cours.
 * Le ciel suit l'heure (lever et coucher du soleil réels de la zone) et la météo. Le grenier montre le stock
 * (bottes de foin, sacs de granulés et de grain, pierre à lécher), le camion arrive le jour d'une livraison confirmée.
 * Purement descriptif : uniquement ce qui est saisi.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state';
import { HerdSheep } from './HerdSheep';
import { seasonOf, sunPos, type Season } from './season';
import { MOON_EMOJI, moonAt, moonLitPath, moonSky, type Moon } from './moon';
import { layout, plural, phaseOf, toMin, skyOf, stockView, type Feed, type Layout, type Pen, type Phase, type SceneData, type Sky, type Sprite, type StockView } from './sceneLayout';

const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const hm = (v: string | null | undefined) => (v ? v.replace(':', ' h ') : '');

/** Graine fixe : étoiles, touffes d'herbe et gouttes toujours au même endroit. */
const SEQ = Array.from({ length: 40 }, (_, i) => ((i * 53) % 97) / 97);

/** Petit tas de crottes (3 à 4 billes). */
const Dung = ({ k }: { k: number }) => (
  <svg viewBox="0 0 20 10" className="sc-dung" style={{ ['--k' as string]: k }}>
    <circle cx="5" cy="7" r="2.6" /><circle cx="10" cy="7.4" r="2.4" /><circle cx="7.6" cy="4.2" r="2.3" />{k % 2 ? <circle cx="14" cy="7.6" r="2.1" /> : null}
  </svg>
);

function SpriteView({ s, W }: { s: Sprite; W: number }) {
  const { t, num } = useApp();
  const rump = s.flip ? 78 : 4; // la croupe : à gauche du dessin, à droite s'il est retourné
  return (
    <div className={`sc-sp${s.move ? ` ${s.move}` : ''}`} style={{ left: s.x, bottom: s.bottom, width: s.w, zIndex: s.z, ['--d' as string]: `-${s.delay}s` }}>
      {!!s.dung && <div className="sc-dungs" style={{ left: `${rump - 6}%` }}>{Array.from({ length: s.dung }, (_, i) => <Dung key={i} k={i} />)}</div>}
      {s.flies && !!s.dung && s.dung >= 2 && <div className="sc-flies" style={{ left: `${rump}%` }}><i /><i /></div>}
      {s.drink && <div className="sc-trough" title={t('sc_drink')}><i /></div>}
      {s.poop && <i className="sc-poo" style={{ left: `${s.flip ? 82 : 14}%` }} />}
      {s.badge && (
        <Link to={`/herd/${s.a.id}`} tabIndex={-1} className={`sc-bdg${s.pose === 'lie' || s.pose === 'sick' ? ' low' : ''}${s.x < 30 ? ' l' : s.x + s.w > W - 30 ? ' r' : ''}`}>
          <span aria-hidden>{{ watch: '🩺', loss: '🪫', lambing: '🤰' }[s.badge]}</span><b>{s.a.label}</b>
          <em>{s.badge === 'watch' ? t('sc_watch') : s.badge === 'loss' ? t('sc_loss', { kg: num(s.a.loss!.kg, 1), n: s.a.loss!.days }) : s.a.lambing_in !== null && s.a.lambing_in > 0 ? t('sc_lambing_in', { n: s.a.lambing_in }) : t('sc_lambing_now')}</em>
        </Link>
      )}
      {s.hungry && <Link to="/stock" tabIndex={-1} className="sc-bub" title={t('sc_hungry')}>😩</Link>}
      <div className={s.flip ? 'sc-fl flip' : 'sc-fl'}>
        <HerdSheep a={s.a} pose={s.pose} uid={`s${s.a.id.replace(/-/g, "")}`} pregnant={!!s.a.lambing_due} />
      </div>
    </div>
  );
}

export interface MoonView { m: Moon; pos: { x: number; h: number } | null }

/** La lune dessinée selon sa phase réelle : disque sombre + partie éclairée. */
export function MoonDisc({ m, size = 34 }: { m: Moon; size?: number }) {
  const r = 16, lit = moonLitPath(m, r);
  return (
    <svg width={size} height={size} viewBox="-17 -17 34 34" className="sc-moon-svg">
      <circle r={r} fill="#3a3550" opacity=".55" />
      {m.illum >= 0.98 ? <circle r={r} fill="#F4EBC6" /> : lit && <path d={lit} fill="#F4EBC6" transform={m.waxing ? undefined : 'scale(-1 1)'} />}
    </svg>
  );
}

function SkyLayer({ phase, sky, rightGap, moon }: { phase: Phase; sky: Sky; rightGap: number; moon: MoonView }) {
  const showMoon = moon.pos && sky !== 'rain' && phase !== 'day' && moon.m.illum >= 0.02;
  const mx = showMoon ? `calc((100% - ${rightGap}px) * ${(0.08 + moon.pos!.x * 0.8).toFixed(3)})` : '';
  return (
    <>
      <div className={`sc-sky ${phase} ${sky}`} />
      {sky !== 'rain' && phase !== 'night' && <div className={`sc-sun ${phase}`} style={phase === 'day' ? { right: rightGap + 30 } : undefined} />}
      {phase === 'night' && <div className="sc-stars">{SEQ.slice(0, 24).map((v, i) => <i key={i} style={{ left: `${v * 100}%`, top: `${8 + ((i * 29) % 40)}%`, animationDelay: `-${i * 0.4}s` }} />)}</div>}
      {showMoon && (
        <div className={`sc-moon${moon.m.illum > 0.5 ? ' bright' : ''}`} data-moon={moon.m.phase}
          data-gap={rightGap} style={{ left: mx, top: Math.round(166 - moon.pos!.h * 52) }}>
          <MoonDisc m={moon.m} />
        </div>
      )}
      {sky === 'rain' ? <><div className="sc-rcloud r1" /><div className="sc-rcloud r2" /><div className="sc-rcloud r3" /></>
        : phase !== 'night' && <><div className="sc-cloud c1" /><div className="sc-cloud c2" /></>}
    </>
  );
}

function Pasture({ L, phase, sky, barnW, sv, moon }: { L: Layout; phase: Phase; sky: Sky; barnW: number; sv: StockView; moon: MoonView }) {
  return (
    <>
      <SkyLayer phase={phase} sky={sky} rightGap={barnW} moon={moon} />
      <svg className="sc-far" viewBox="0 0 360 120" preserveAspectRatio="none"><path d="M0 80 C40 40 70 30 100 52 C130 20 170 18 200 50 C230 34 260 26 290 46 C320 30 345 40 360 50 V120 H0Z" /></svg>
      <svg className="sc-mid" viewBox="0 0 360 120" preserveAspectRatio="none"><path d="M0 70 C60 40 110 56 160 62 C220 46 280 40 360 64 V120 H0Z" /></svg>
      {phase === 'dawn' && <div className="sc-mist" />}
      <svg className="sc-fence" viewBox="0 0 200 40" preserveAspectRatio="none"><path d="M0 16 H200 M0 28 H200" stroke="#8a6a48" strokeWidth="3" />{[6, 44, 82, 120, 158, 196].map((x) => <rect key={x} x={x} y="6" width="5" height="34" rx="1" fill="#7a5a3a" />)}</svg>
      <div className={`sc-grass ${sv.grass}`}>{SEQ.slice(0, 14).map((v, i) => <i key={i} style={{ left: `${2 + i * 7}%`, bottom: 40 + ((i * 7) % 30), transform: `scale(${0.7 + v * 0.5})` }} />)}</div>
      {sv.mineral && <div className="sc-salt" style={{ left: Math.max(8, L.pastureW * 0.62) }} />}
      {sky !== 'clear' && phase !== 'night' && <div className="sc-tree" style={{ width: Math.min(240, L.pastureW * 0.95) }}><div className="crown" /><div className="trunk" /></div>}
    </>
  );
}

/** Unité affichée après la quantité : rien si elle n'est pas un mot (ex. « 25 » saisi comme unité). */
const unitWord = (qty: number, unit: string) => (/\p{L}/u.test(unit ?? '') ? ` ${plural(qty, unit)}` : '');

/** Bottes empilées (4 + 3 + 1), sacs de granulés (G) et de grain (M), pierre à lécher : le stock saisi. */
function Loft({ sv, className, style, alertOnTag }: { sv: StockView; className: string; style?: React.CSSProperties; alertOnTag?: boolean }) {
  const { t, num } = useApp();
  // dans la bergerie, l'alerte de stock s'écrit sur l'étiquette de l'aliment (au lieu d'un bandeau devant la fenêtre)
  const a = alertOnTag ? sv.alert : null;
  const note = (cat: 'hay' | 'feed' | 'grain') => (!a || a.cat !== cat ? '' : a.kind === 'low_none' ? t('sc_tag_to_order') : a.kind === 'none' ? t('sc_tag_no_order') : t('sc_tag_order', { st: a.order ? t(`sc_order_st.${a.order}`) : '' }));
  const pos: [number, number][] = [[3, 34], [26, 34], [49, 34], [72, 34], [14, 22], [37, 22], [60, 22], [37, 10]];
  const bales = sv.hay?.drawn ?? 0;
  const sacks = sv.feed?.drawn ?? 0, grain = sv.grain?.drawn ?? 0;
  const tag = (f: Feed | null, icon: string, cat: 'hay' | 'feed' | 'grain') => {
    if (!f) return null;
    const n = note(cat);
    const lvl = a && a.cat === cat ? a.level : f.status === 'empty' || f.qty <= 0 ? 'err' : f.status === 'order' ? 'warn' : '';
    return (
      <Link to={a && a.cat === cat && (a.kind === 'none' || a.kind === 'low_none') ? '/boutique' : '/stock'} tabIndex={-1} className={`sc-stag${lvl ? ` ${lvl}` : ''}`}>
        {icon} {num(f.qty, f.qty % 1 ? 1 : 0)}{unitWord(f.qty, f.unit)}{n ? <b> · {n}</b> : null}
      </Link>
    );
  };
  return (
    <div className={className} style={style}>
      <svg viewBox="0 0 164 48" preserveAspectRatio="xMinYMax meet">
        <defs><pattern id="sc-hayt" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 4 L4 0" stroke="#b8923a" strokeWidth=".7" /></pattern></defs>
        <rect x="0" y="46" width="164" height="2" fill="#4a2c16" />
        {pos.slice(0, Math.min(8, bales)).map(([x, y], i) => (
          <g key={i} transform={`translate(${x} ${y})`}><rect width="22" height="12" rx="2" fill="#D9B44E" /><rect width="22" height="12" rx="2" fill="url(#sc-hayt)" /><path d="M6 0v12M16 0v12" stroke="#8a6a2a" strokeWidth="1" /><rect width="22" height="3" fill="#E8C866" opacity=".8" /></g>
        ))}
        {[...Array(sacks).keys()].map((i) => <Sack key={`g${i}`} x={100 + i * 15} y={25} fill="#E9DCC0" l="G" />)}
        {[...Array(grain).keys()].map((i) => <Sack key={`m${i}`} x={106 + i * 15} y={sacks ? 4 : 25} fill="#C9D7A8" l="M" />)}
        {sv.mineral && <g transform="translate(148 36)"><rect width="13" height="10" rx="2" fill="#F1D9D9" /><rect width="13" height="3" rx="1" fill="#fbeeee" /></g>}
      </svg>
      {sv.hay && bales === 0 && <span className="sc-empty">{t('sc_loft_empty')}</span>}
      <div className="sc-tags">{tag(sv.hay, '🌾', 'hay')}{tag(sv.feed, '🟫', 'feed')}{tag(sv.grain, '🌽', 'grain')}</div>
    </div>
  );
}
function Sack({ x, y, fill, l }: { x: number; y: number; fill: string; l: string }) {
  return (
    <g transform={`translate(${x} ${y})`}><path d="M2 4 Q2 0 6 1 L14 1 Q18 0 18 4 L19 20 Q10 23 1 20 Z" fill={fill} stroke="rgba(0,0,0,.25)" strokeWidth=".8" />
      <path d="M5 1 Q10 -2 15 1" stroke="#7a6a50" strokeWidth="1.2" fill="none" /><text x="10" y="15" fontSize="7" textAnchor="middle" fontWeight="900" fill="#5a4630">{l}</text></g>
  );
}

function StockAlert({ sv, className }: { sv: StockView; className: string }) {
  const { t, num } = useApp();
  const a = sv.alert; if (!a) return null;
  const cat = t(`sc_cat.${a.cat}`);
  const txt = a.kind === 'none' ? t('sc_alert_none', { cat }) : a.kind === 'empty_ordered' ? t('sc_alert_empty_ordered', { cat, st: t(`sc_order_st.${a.order}`) })
    : t(a.kind === 'low' ? 'sc_alert_low' : 'sc_alert_low_none', { cat: cat.charAt(0).toUpperCase() + cat.slice(1), qty: num(a.qty, a.qty % 1 ? 1 : 0), unit: plural(a.qty, a.unit), st: a.order ? t(`sc_order_st.${a.order}`) : '' });
  return <Link to={a.kind === 'none' || a.kind === 'low_none' ? '/boutique' : '/stock'} tabIndex={-1} className={`${className} ${a.level}`}>{a.level === 'err' ? '⚠️' : '📦'} {txt}</Link>;
}

function Truck({ sv, x }: { sv: StockView; x: number }) {
  const { t, d } = useApp();
  const o = sv.truck; if (!o) return null;
  return (
    <div className="sc-truck" style={{ left: x }}>
      <span className="lab">🚚 {t(o.late ? 'sc_truck_late' : 'sc_truck_today', { qty: o.quantity, unit: plural(o.quantity, o.unit), name: o.name, date: d(o.delivery_date!) })}</span>
      <svg viewBox="0 0 120 60"><rect x="4" y="20" width="62" height="24" rx="3" fill="#2f6aa8" />
        {[0, 1, 2, 3].map((i) => <rect key={i} x={6 + i * 14} y={i % 2 ? 8 : 10} width="13" height="11" rx="1.5" fill={o.category === 'hay' ? '#D9B44E' : '#E9DCC0'} stroke="#8a6a2a" strokeWidth=".8" />)}
        <path d="M66 44 V24 H88 L100 34 V44 Z" fill="#3a7bc0" /><path d="M70 27 H86 L95 34 H70 Z" fill="#cfe6f6" /><rect x="96" y="38" width="6" height="4" fill="#ffd36a" />
        <g className="wheel"><circle cx="22" cy="46" r="8" fill="#222" /><circle cx="22" cy="46" r="3.5" fill="#999" /></g><g className="wheel"><circle cx="84" cy="46" r="8" fill="#222" /><circle cx="84" cy="46" r="3.5" fill="#999" /></g>
      </svg>
    </div>
  );
}

function BarnCutaway({ L, lit, boxLabel, width, nIll, sv }: { L: Layout; lit: boolean; boxLabel: string; width: number; nIll: number; sv: StockView }) {
  const { t } = useApp();
  const bw = (L.split ?? 0) - L.barnX;
  return (
    <div className={`sc-barn${lit ? ' lit' : ''}`} style={{ left: L.barnX, width }}>
      <svg viewBox="0 0 140 200" preserveAspectRatio="none">
        <defs><radialGradient id="sc-bglow" cx="50%" cy="20%" r="70%"><stop offset="0" stopColor="#ffd27a" stopOpacity={lit ? 0.5 : 0.12} /><stop offset="1" stopColor="#000" stopOpacity=".25" /></radialGradient></defs>
        <path d="M-4 40 L70 6 L144 40 L144 50 L-4 50 Z" fill="#7d2f22" /><path d="M-4 40 L70 6 L144 40" stroke="#5a1f16" strokeWidth="3" fill="none" />
        <rect x="0" y="50" width="140" height="150" fill="#6e4528" />
        {Array.from({ length: 11 }, (_, i) => <rect key={i} x={i * 13} y="50" width="1.4" height="150" fill="#583520" />)}
        <rect x="0" y="50" width="140" height="150" fill="url(#sc-bglow)" />
        <rect x="0" y="162" width="140" height="38" fill="#D9B95E" />
        <rect x="6" y="128" width="60" height="16" fill="none" stroke="#4a2c16" strokeWidth="3" />
        {sv.rack !== 'empty' && <path d={sv.rack === 'half' ? 'M8 136 h56' : 'M8 130 h56'} stroke="#C9A64C" strokeWidth={sv.rack === 'half' ? 5 : 10} opacity=".95" />}
      </svg>
      {L.split !== null && bw > 0 && <div className="sc-div" style={{ left: bw }} />}
      <div className="sc-lamp"><i /></div>
      {sv.any && <Loft sv={sv} className="sc-loft" />}
      <div className="sc-blbl">{(L.split === null || bw > 0) && !L.pens.length ? <span>🏠 {L.counts.box - nIll > 0 ? `${boxLabel} · ${L.counts.box - nIll}` : t('sc_barn')}</span> : null}{L.split !== null && <span>🩺 {t('sc_infirmary')} · {nIll}</span>}</div>
      <StockAlert sv={sv} className="sc-alert roof" />
    </div>
  );
}

/** Arbre (flamboyant) selon la saison : vert, sec et clairsemé, en fleurs rouges, ou dense. */
function SeasonTree({ season }: { season: Season }) {
  const crown = { careme_start: '#3f7d35', careme: '#8f8a48', bloom: '#d8382a', hivernage: '#2f6d2a' }[season];
  const under = { careme_start: '#2f6629', careme: '#6f6a38', bloom: '#3b7a31', hivernage: '#25591f' }[season];
  return (
    <svg className="sc-ltree" viewBox="0 0 60 50">
      <path d="M28 50 L29 30 Q24 24 16 22 M29.5 30 Q34 23 44 21 M29 34 Q30 26 30 18" stroke="#5a3c22" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      <path d="M28 50 L28.5 32 L31 32 L31.5 50Z" fill="#5a3c22" />
      {season === 'careme'
        ? <>{[[14, 20, 6], [24, 15, 5], [36, 16, 6], [46, 20, 5], [30, 22, 4]].map(([x, y, r], i) => <ellipse key={i} cx={x} cy={y} rx={r! * 1.3} ry={r! * 0.7} fill={crown} opacity=".85" />)}</>
        : <>
          <ellipse cx="30" cy="20" rx="27" ry="9" fill={under} />
          <ellipse cx="30" cy="16" rx="24" ry="8" fill={crown} />
          {season === 'bloom' && [8, 15, 22, 30, 38, 45, 52].map((x, i) => <circle key={i} cx={x} cy={14 + (i % 3) * 3} r="1.6" fill="#ff7a3a" />)}
        </>}
    </svg>
  );
}

/** Fenêtre de la bergerie : paysage avec l'arbre et le soleil à sa vraie hauteur pour la saison et l'heure. */
function DoorView({ phase, sky, moon, min, sun }: { phase: Phase; sky: Sky; moon: MoonView; min: number; sun: { up?: string | null; down?: string | null } }) {
  const { t } = useApp();
  const now = new Date();
  const season = seasonOf(now);
  const sp = sunPos(now, min, sun.up, sun.down);
  return (
    <div className={`sc-door ${phase} ${sky} ${season}`} data-season={season}>
      <div className="out" />
      {sp && sky !== 'rain' && <div className={`sc-dsun ${phase}`} style={{ left: `${Math.round(8 + sp.x * 84)}%`, top: `${Math.round(54 - (sp.el / 90) * 48)}%` }} />}
      {phase === 'night' && sky !== 'rain' && moon.pos && moon.m.illum >= 0.02 && <div className="sc-dmoon" style={{ left: `${Math.round(12 + moon.pos.x * 76)}%`, top: `${Math.round(48 - moon.pos.h * 34)}%` }}><MoonDisc m={moon.m} size={16} /></div>}
      <svg className="sc-land" viewBox="0 0 100 60" preserveAspectRatio="none">
        <path className="hill" d="M0 22 C15 10 28 9 40 17 C55 6 72 8 84 16 C92 12 97 13 100 15 V60 H0Z" />
        <path className="ground" d="M0 30 C30 26 70 27 100 29 V60 H0Z" />
      </svg>
      <SeasonTree season={season} />
      {sky === 'rain' ? <div className="sc-drops">{SEQ.slice(0, 18).map((v, i) => <i key={i} style={{ left: `${v * 100}%`, animationDelay: `-${(i * 0.37) % 1}s` }} />)}</div> : phase === 'day' && <div className="ray" />}
      <span className="sc-season">{t(`sc_season.${season}`)}</span>
    </div>
  );
}

/** Cloison entre deux cases : planches vues en biais (le fond plus haut que le devant). */
function Gate({ x, h, z }: { x: number; h: number; z: number }) {
  return (
    <svg className="sc-gate" viewBox="0 0 22 120" preserveAspectRatio="none" style={{ left: x - 11, height: h, zIndex: z }}>
      <defs><linearGradient id="sc-wood" x1="0" x2="1"><stop offset="0" stopColor="#7a4a26" /><stop offset=".5" stopColor="#9a6436" /><stop offset="1" stopColor="#6a3e1e" /></linearGradient></defs>
      <path d="M15 2 L19 2 L19 72 L15 74 Z" fill="#5a3418" />
      {[10, 34, 58].map((y) => <path key={y} d={`M4 ${y + 30} L17 ${y} L17 ${y + 7} L4 ${y + 39} Z`} fill="url(#sc-wood)" stroke="#4a2a12" strokeWidth=".6" />)}
      <rect x="2" y="30" width="5" height="90" rx="1.5" fill="url(#sc-wood)" stroke="#4a2a12" strokeWidth=".6" />
      <rect x="1.4" y="28" width="6.2" height="4" rx="1.5" fill="#b07a46" />
    </svg>
  );
}
/** Mangeoires d'une case selon la ration du lot : râtelier de foin, seau de granulés, pierre à lécher, fourrage vert. */
/** Bord gauche de la fenêtre de la bergerie (`.sc-door` : right 16px, largeur clamp(112px, 30 %, 250px) + cadre 2 × 7px). */
const doorLeft = (W: number) => W - 16 - Math.min(250, Math.max(112, W * 0.3)) - 14;
function PenFeeders({ p, rack, barn, door, corner }: { p: Pen; rack: 'full' | 'half' | 'empty' | null; barn: boolean; door: number; corner: number }) {
  const w = p.x1 - p.x0;
  const f = new Set(p.foods);
  const green = ['banana', 'glyricidia', 'bagasse', 'other'].some((k) => f.has(k));
  // râtelier au mur, sans passer devant la fenêtre ; sous la fenêtre, une crèche posée au sol
  const rx0 = p.x0 + Math.max(5, w * 0.1);
  const rx1 = Math.min(rx0 + Math.min(110, w * 0.8), barn ? door - 6 : Infinity);
  const wall = rx1 - rx0 >= 44;
  const cw = Math.min(76, w * 0.62);
  const right = p.x1 - corner;
  return (
    <>
      {f.has('hay') && (wall
        ? <div className={`sc-prack ${rack ?? 'full'}${barn ? '' : ' cut'}`} style={{ left: rx0, width: rx1 - rx0 }}><div className="hay" /></div>
        : barn && <div className={`sc-pcrib ${rack ?? 'full'}`} style={{ left: p.x0 + (w - cw) / 2, width: cw }}><div className="hay" /></div>)}
      {/* devant, dans le coin droit de la case (le coin gauche reste aux étiquettes) */}
      {f.has('pellets') && <div className={`sc-pbucket${barn ? '' : ' cut'}`} style={{ left: right - 24 }} />}
      {f.has('lick') && <div className={`sc-plick${barn ? '' : ' cut'}`} style={{ left: right - (f.has('pellets') ? 42 : 22) }} />}
      {green && <div className={`sc-pgreen${barn ? '' : ' cut'}`} style={{ left: p.x0 + w * 0.5 - 14 }} />}
    </>
  );
}
function Pens({ L, W, rack, onPen, pencil }: { L: Layout; W: number; rack: StockView['rack']; onPen?: (p: Pen) => void; pencil: boolean }) {
  const { t } = useApp();
  if (!L.pens.length) return null;
  const barn = L.mode === 'barn';
  return (
    <>
      {L.pens.map((p, i) => (
        <Fragment key={p.key}>
          {i > 0 && <Gate x={p.x0} h={barn ? 104 : 70} z={barn ? 150 : 140} />}
          {p.empty ? <div className={`sc-penempty${barn ? '' : ' cut'}`} style={{ left: p.x0 + 6, width: p.x1 - p.x0 - 12 }}>{p.label && p.x1 - p.x0 >= 46 && <span>{p.label}</span>}</div> : <PenFeeders p={p} rack={rack} barn={barn} door={doorLeft(W)} corner={pencil && i === L.pens.length - 1 ? 40 : 0} />}
          {!p.empty && (
            <button type="button" tabIndex={-1} className={`sc-penlbl${barn ? '' : ' cut'}`} style={{ left: p.x0 + 4, maxWidth: p.x1 - p.x0 - 6 }} onClick={() => onPen?.(p)} data-pen={p.key}>
              <b>{p.label ?? t('sc_no_lot')}</b><span>{p.n}{p.young > 0 ? ' 🍼' : ''}</span>
            </button>
          )}
        </Fragment>
      ))}
    </>
  );
}

function BarnInside({ L, phase, sky, sv, moon, min, sun }: { L: Layout; phase: Phase; sky: Sky; sv: StockView; moon: MoonView; min: number; sun: { up?: string | null; down?: string | null } }) {
  const { t } = useApp();
  const lit = phase !== 'day' || sky === 'rain';
  return (
    <>
      <div className="sc-wall" />
      <DoorView phase={phase} sky={sky} moon={moon} min={min} sun={sun} />
      <div className="sc-beam" />
      <div className={`sc-ilamp${lit ? ' lit' : ''}`}><i /></div>
      {sv.any && <Loft sv={sv} className="sc-loft in" alertOnTag />}
      {!L.pens.length && <div className={`sc-rack ${sv.rack ?? 'full'}`}><div className="hay" /></div>}
      {L.split !== null && <div className="sc-pen" style={{ left: L.split }}><span>🩺 {t('sc_infirmary')}</span></div>}
      <div className="sc-straw" />
      {phase === 'day' && sky !== 'rain' && <div className="sc-patch" />}
    </>
  );
}

export function HerdScene({ data, w, onLitter, onPasture, onPen, onArrange, cleaned }: { data: SceneData; w: any; onLitter?: () => void; onPasture?: () => void; onPen?: (p: Pen) => void; onArrange?: () => void; cleaned?: boolean }) {
  const { t } = useApp();
  const litter = data.litter ?? null;
  // parcelle la plus chargée (celle qu'on montre sur la pastille)
  const worst = [...(data.pasture ?? [])].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1))[0] ?? null;
  const animals = data.animals;
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(0);
  const [min, setMin] = useState(nowMin);
  const [off, setOff] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const upd = () => setW(el.clientWidth);
    upd();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(upd) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  // L'heure avance : le ciel change sans recharger la page
  useEffect(() => { const id = window.setInterval(() => setMin(nowMin()), 60000); return () => window.clearInterval(id); }, []);
  // Hors de l'écran : animations en pause (batterie)
  useEffect(() => {
    const el = ref.current; if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setOff(!e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const phase = phaseOf(min, w?.today?.sunrise, w?.today?.sunset);
  const sky = skyOf(w, phase);
  const sv = useMemo(() => stockView(data, data.today ?? new Date().toISOString().slice(0, 10)), [data]);
  const L = useMemo(() => (W ? layout(animals, W, phase, sky, { withBarn: sv.any, hungry: sv.hungry, litter: data.litter, pastures: data.pasture, barn: data.barn }) : null), [animals, W, phase, sky, sv, data.litter, data.pasture, data.barn]);
  // disposition déjà enregistrée : un crayon discret dans le coin de la scène suffit pour la retoucher
  const pencil = !!(onArrange && data.barn?.slots && L && L.pens.length);
  const lots = [...new Set(animals.filter((a) => a.place === 'pasture' && !a.watch).map((a) => a.lot_name).filter(Boolean))];
  const boxLots = [...new Set(animals.filter((a) => a.place !== 'pasture' && !a.watch).map((a) => a.lot_name).filter(Boolean))];
  const boxLabel = boxLots.length === 1 ? boxLots[0]! : t('sc_box');
  // Lune : phase réelle du jour et position dans le ciel (lever ~50 min plus tard chaque jour).
  const moon = useMemo<MoonView>(() => {
    const m = moonAt(new Date());
    const up = toMin(w?.today?.sunrise, 360), down = toMin(w?.today?.sunset, 1080);
    return { m, pos: moonSky(m, min, (up + down) / 2) };
  }, [min, w?.today?.sunrise, w?.today?.sunset]);
  // Lever / coucher : « à 06 h 19 » s'il est à venir, « depuis 06 h 19 » s'il vient de passer ;
  // l'étiquette disparaît 5 min après. En journée claire, pas d'étiquette (le soleil se voit).
  const sunAt = phase === 'dawn' ? w?.today?.sunrise : phase === 'dusk' ? w?.today?.sunset : null;
  const rain = sky === 'rain' ? ` · ${t('sc_rain')}` : '';
  let label: string | null = null;
  if (phase === 'dawn' || phase === 'dusk') {
    const at = sunAt ? toMin(sunAt) : null;
    if (at !== null && min < at + 5) label = `${phase === 'dawn' ? '🌅' : '🌇'} ${t(`sc_sun.${phase}.${min < at ? 'next' : 'past'}`, { time: hm(sunAt) })}${rain}`;
    else if (rain) label = `🌧️ ${t('sc_rain_now')}`;
  } else if (phase === 'day') {
    if (sky === 'rain') label = `🌧️ ${t('sc_rain_now')}`;
    else if (sky === 'heat') label = `🥵 ${t('sc_heat')}`;
  } else {
    label = `${MOON_EMOJI[moon.m.phase]} ${t(`sc_moon.${moon.m.phase}`)}${moon.pos ? '' : ` · ${t('sc_moon_down')}`}${rain}`;
  }

  // La lune ne doit pas passer derrière les étiquettes du haut : on la descend juste sous celles qu'elle chevauche.
  useLayoutEffect(() => {
    const root = ref.current; const mEl = root?.querySelector<HTMLElement>('.sc-moon');
    if (!root || !mEl) return;
    mEl.style.marginTop = '0px'; mEl.style.marginLeft = '';
    const mr = mEl.getBoundingClientRect();
    const chips = [root.querySelector('.sc-chip.phase'), root.parentElement?.querySelector(':scope > .sc-locate')].filter(Boolean) as Element[];
    let dx = 0, down = 0;
    const rr = root.getBoundingClientRect(), maxRight = rr.right - Number(mEl.dataset.gap || 0) - 6;
    const hit = (r: DOMRect) => mr.left + dx < r.right + 4 && mr.right + dx > r.left - 4 && mr.top + down < r.bottom + 4 && mr.bottom + down > r.top - 4;
    for (const c of chips) {
      const r = c.getBoundingClientRect();
      if (!hit(r)) continue;
      // D'abord à droite de l'étiquette (le ciel reste dégagé), sinon juste en dessous.
      if (r.right + 6 + mr.width <= maxRight) dx = r.right + 6 - mr.left;
      else down = r.bottom + 4 - mr.top;
    }
    for (const c of chips) { const r = c.getBoundingClientRect(); if (hit(r)) down = Math.max(down, r.bottom + 4 - mr.top); }
    mEl.style.marginLeft = dx ? `${Math.round(dx - 17)}px` : '';
    if (down > 0) mEl.style.marginTop = `${Math.round(down)}px`;
  });

  return (
    <>
      <div ref={ref} className={`sc ${phase} ${sky} ${L?.mode ?? ''}${litter ? ` litter-${litter.level}` : ''}${cleaned ? ' cleaned' : ''}${off ? ' off' : ''}${L?.pens.length ? ' has-pens' : ''}`} aria-hidden="true" data-testid="herd-scene" data-phase={phase} data-sky={sky} data-mode={L?.mode}>
        {L && (L.mode === 'barn' ? <BarnInside L={L} phase={phase} sky={sky} sv={sv} moon={moon} min={min} sun={{ up: w?.today?.sunrise, down: w?.today?.sunset }} /> : <Pasture L={L} phase={phase} sky={sky} barnW={L.mode === 'split' ? W - L.barnX : 0} sv={sv} moon={moon} />)}
        {L?.mode === 'split' && <BarnCutaway L={L} lit={phase !== 'day' || sky === 'rain'} boxLabel={boxLabel} width={W - L.barnX} nIll={animals.filter((a) => a.watch).length} sv={sv} />}
        {L && L.mode !== 'pasture' && <Pens L={L} W={W} rack={sv.rack} onPen={onPen} pencil={pencil} />}
        {L?.sprites.map((s) => <SpriteView key={s.a.id} s={s} W={W} />)}
        {L && <Truck sv={sv} x={L.mode === 'split' ? Math.max(4, L.barnX - 124) : 8} />}
        {L && L.mode === 'pasture' && <StockAlert sv={sv} className="sc-alert float" />}
        {L && sky === 'rain' && L.mode !== 'barn' && <div className="sc-rain" style={{ right: L.mode === 'split' ? W - L.barnX : 0 }}>{SEQ.slice(0, 34).map((v, i) => <i key={i} style={{ left: `${(i * 3 + v * 2) % 100}%`, animationDelay: `-${(i * 0.37) % 1}s`, animationDuration: `${0.55 + (i % 5) / 20}s` }} />)}</div>}
        <div className="sc-tint" />
        <div className="sc-fade" />
        {L && <>
          {label && <span className="sc-chip phase">{label}</span>}
          {L.mode !== 'barn' && <span className="sc-zone z1">🌿 {t('sc_pasture')}{lots.length ? ` · ${lots.join(', ')}` : ''} · {L.counts.pasture}{sv.pastureDays ? ` · ${t('sc_day_n', { n: sv.pastureDays })}` : ''}</span>}
          {L.mode === 'barn' && !L.pens.length && <span className="sc-zone z2 left">🏠 {t('sc_in_box')} · {L.counts.box}</span>}
          {litter && L.mode !== 'pasture' && (
            <button type="button" tabIndex={-1} className={`sc-litter ${litter.level} ${L.mode}`} onClick={onLitter}>
              {litter.level === 'clean' ? '✨' : '🧹'} {t('sc_litter')} {litter.pct === null ? '?' : `${litter.pct} %`}
            </button>
          )}
          {worst && L.mode !== 'barn' && (
            <button type="button" tabIndex={-1} className={`sc-litter past ${worst.level ?? 'unknown'}`} onClick={onPasture}>
              🌿 {worst.parcel_name ?? t('sc_parcel')} {worst.pct === null || worst.pct === undefined ? '?' : `${worst.pct} %`}
            </button>
          )}
          {cleaned && <div className="sc-sparkle">{SEQ.slice(0, 10).map((v, i) => <i key={i} style={{ left: `${8 + v * 84}%`, animationDelay: `${(i % 5) * 0.18}s` }}>✨</i>)}</div>}
          {L.hidden > 0 && <span className="sc-zone more">+ {L.hidden}</span>}
        </>}
      </div>
      {pencil && <button type="button" className="sc-arrange" onClick={onArrange} aria-label={t('arr_open')} title={t('arr_open')}>✏️</button>}
      <p className="sr-only">{t('sc_summary', { p: animals.filter((a) => a.place === 'pasture' && !a.watch).length, b: animals.filter((a) => a.place !== 'pasture' || a.watch).length })}</p>
    </>
  );
}
