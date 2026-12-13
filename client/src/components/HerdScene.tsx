/**
 * Scène animée de l'accueil, à la place du fond uni : le troupeau tel qu'il est enregistré.
 * Au pré, les lots mis au pâturage ; en box, tous les autres ; à l'infirmerie, l'animal avec une observation en cours.
 * Le ciel suit l'heure (lever et coucher du soleil réels de la zone) et la météo. Purement descriptif.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state';
import { HerdSheep } from './HerdSheep';
import { layout, phaseOf, skyOf, type Layout, type Phase, type SceneAnimal, type Sky, type Sprite } from './sceneLayout';

const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const hm = (v: string | null | undefined) => (v ? v.replace(':', ' h ') : '');

/** Graine fixe : étoiles, touffes d'herbe et gouttes toujours au même endroit. */
const SEQ = Array.from({ length: 40 }, (_, i) => ((i * 53) % 97) / 97);

function SpriteView({ s, W }: { s: Sprite; W: number }) {
  const { t } = useApp();
  return (
    <div className={`sc-sp${s.move ? ` ${s.move}` : ''}`} style={{ left: s.x, bottom: s.bottom, width: s.w, zIndex: s.z, ['--d' as string]: `-${s.delay}s` }}>
      {s.badge && (
        <Link to={`/herd/${s.a.id}`} tabIndex={-1} className={`sc-bdg${s.pose === 'lie' || s.pose === 'sick' ? ' low' : ''}${s.x < 30 ? ' l' : s.x + s.w > W - 30 ? ' r' : ''}`}>
          <span aria-hidden>{s.badge === 'watch' ? '🩺' : '🤰'}</span><b>{s.a.label}</b>
          <em>{s.badge === 'watch' ? t('sc_watch') : s.a.lambing_in !== null && s.a.lambing_in > 0 ? t('sc_lambing_in', { n: s.a.lambing_in }) : t('sc_lambing_now')}</em>
        </Link>
      )}
      <div className={s.flip ? 'sc-fl flip' : 'sc-fl'}>
        <HerdSheep a={s.a} pose={s.pose} uid={`s${s.a.id.replace(/-/g, "")}`} pregnant={!!s.a.lambing_due} />
      </div>
    </div>
  );
}

function SkyLayer({ phase, sky, rightGap }: { phase: Phase; sky: Sky; rightGap: number }) {
  return (
    <>
      <div className={`sc-sky ${phase} ${sky}`} />
      {sky !== 'rain' && phase !== 'night' && <div className={`sc-sun ${phase}`} style={phase === 'day' ? { right: rightGap + 30 } : undefined} />}
      {phase === 'night' && <><div className="sc-stars">{SEQ.slice(0, 24).map((v, i) => <i key={i} style={{ left: `${v * 100}%`, top: `${8 + ((i * 29) % 40)}%`, animationDelay: `-${i * 0.4}s` }} />)}</div><div className="sc-moon" style={{ right: rightGap + 24 }} /></>}
      {sky === 'rain' ? <><div className="sc-rcloud r1" /><div className="sc-rcloud r2" /><div className="sc-rcloud r3" /></>
        : phase !== 'night' && <><div className="sc-cloud c1" /><div className="sc-cloud c2" /></>}
    </>
  );
}

function Pasture({ L, phase, sky, barnW }: { L: Layout; phase: Phase; sky: Sky; barnW: number }) {
  return (
    <>
      <SkyLayer phase={phase} sky={sky} rightGap={barnW} />
      <svg className="sc-far" viewBox="0 0 360 120" preserveAspectRatio="none"><path d="M0 80 C40 40 70 30 100 52 C130 20 170 18 200 50 C230 34 260 26 290 46 C320 30 345 40 360 50 V120 H0Z" /></svg>
      <svg className="sc-mid" viewBox="0 0 360 120" preserveAspectRatio="none"><path d="M0 70 C60 40 110 56 160 62 C220 46 280 40 360 64 V120 H0Z" /></svg>
      {phase === 'dawn' && <div className="sc-mist" />}
      <svg className="sc-fence" viewBox="0 0 200 40" preserveAspectRatio="none"><path d="M0 16 H200 M0 28 H200" stroke="#8a6a48" strokeWidth="3" />{[6, 44, 82, 120, 158, 196].map((x) => <rect key={x} x={x} y="6" width="5" height="34" rx="1" fill="#7a5a3a" />)}</svg>
      <div className="sc-grass">{SEQ.slice(0, 14).map((v, i) => <i key={i} style={{ left: `${2 + i * 7}%`, bottom: 40 + ((i * 7) % 30), transform: `scale(${0.7 + v * 0.5})` }} />)}</div>
      {sky !== 'clear' && phase !== 'night' && <div className="sc-tree" style={{ width: Math.min(240, L.pastureW * 0.95) }}><div className="crown" /><div className="trunk" /></div>}
    </>
  );
}

function BarnCutaway({ L, lit, boxLabel, width, nIll }: { L: Layout; lit: boolean; boxLabel: string; width: number; nIll: number }) {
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
        <rect x="6" y="104" width="60" height="16" fill="none" stroke="#4a2c16" strokeWidth="3" /><path d="M8 106 h56" stroke="#C9A64C" strokeWidth="10" opacity=".9" />
      </svg>
      {L.split !== null && bw > 0 && <div className="sc-div" style={{ left: bw }} />}
      <div className="sc-lamp"><i /></div>
      <div className="sc-blbl">{L.split === null || bw > 0 ? <span>🏠 {boxLabel} · {L.counts.box - nIll}</span> : null}{L.split !== null && <span>🩺 {t('sc_infirmary')} · {nIll}</span>}</div>
    </div>
  );
}

function BarnInside({ L, phase, sky }: { L: Layout; phase: Phase; sky: Sky }) {
  const { t } = useApp();
  const lit = phase !== 'day' || sky === 'rain';
  return (
    <>
      <div className="sc-wall" />
      <div className={`sc-door ${phase} ${sky}`}>
        <div className="out" />
        {sky === 'rain' ? <div className="sc-drops">{SEQ.slice(0, 18).map((v, i) => <i key={i} style={{ left: `${v * 100}%`, animationDelay: `-${(i * 0.37) % 1}s` }} />)}</div> : phase === 'day' && <div className="ray" />}
      </div>
      <div className="sc-beam" />
      <div className={`sc-ilamp${lit ? ' lit' : ''}`}><i /></div>
      <div className="sc-rack"><div className="hay" /></div>
      {L.split !== null && <div className="sc-pen" style={{ left: L.split }}><span>🩺 {t('sc_infirmary')}</span></div>}
      <div className="sc-straw" />
      {phase === 'day' && sky !== 'rain' && <div className="sc-patch" />}
    </>
  );
}

export function HerdScene({ animals, w }: { animals: SceneAnimal[]; w: any }) {
  const { t } = useApp();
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
  const L = useMemo(() => (W ? layout(animals, W, phase, sky) : null), [animals, W, phase, sky]);
  const lots = [...new Set(animals.filter((a) => a.place === 'pasture' && !a.watch).map((a) => a.lot_name).filter(Boolean))];
  const boxLots = [...new Set(animals.filter((a) => a.place !== 'pasture' && !a.watch).map((a) => a.lot_name).filter(Boolean))];
  const boxLabel = boxLots.length === 1 ? boxLots[0]! : t('sc_box');
  const sun = phase === 'dawn' && w?.today?.sunrise ? ` · ${hm(w.today.sunrise)}` : phase === 'dusk' && w?.today?.sunset ? ` · ${hm(w.today.sunset)}` : '';
  const label = `${{ dawn: '🌅', day: sky === 'rain' ? '🌧️' : sky === 'heat' ? '🥵' : '☀️', dusk: '🌇', night: '🌙' }[phase]} ${t(`sc_phase.${phase}`)}${sun}${sky === 'rain' && phase !== 'day' ? ` · ${t('sc_rain')}` : ''}`;

  return (
    <>
      <div ref={ref} className={`sc ${phase} ${sky} ${L?.mode ?? ''}${off ? ' off' : ''}`} aria-hidden="true" data-testid="herd-scene" data-phase={phase} data-sky={sky} data-mode={L?.mode}>
        {L && (L.mode === 'barn' ? <BarnInside L={L} phase={phase} sky={sky} /> : <Pasture L={L} phase={phase} sky={sky} barnW={L.mode === 'split' ? W - L.barnX : 0} />)}
        {L?.mode === 'split' && <BarnCutaway L={L} lit={phase !== 'day' || sky === 'rain'} boxLabel={boxLabel} width={W - L.barnX} nIll={animals.filter((a) => a.watch).length} />}
        {L?.sprites.map((s) => <SpriteView key={s.a.id} s={s} W={W} />)}
        {L && sky === 'rain' && L.mode !== 'barn' && <div className="sc-rain" style={{ right: L.mode === 'split' ? W - L.barnX : 0 }}>{SEQ.slice(0, 34).map((v, i) => <i key={i} style={{ left: `${(i * 3 + v * 2) % 100}%`, animationDelay: `-${(i * 0.37) % 1}s`, animationDuration: `${0.55 + (i % 5) / 20}s` }} />)}</div>}
        <div className="sc-tint" />
        <div className="sc-fade" />
        {L && <>
          <span className="sc-chip phase">{label}</span>
          {L.mode !== 'barn' && <span className="sc-zone z1">🌿 {t('sc_pasture')}{lots.length ? ` · ${lots.join(', ')}` : ''} · {L.counts.pasture}</span>}
          {L.mode === 'barn' && <span className="sc-zone z2 left">🏠 {t('sc_in_box')} · {L.counts.box}</span>}
          {L.hidden > 0 && <span className="sc-zone more">+ {L.hidden}</span>}
        </>}
      </div>
      <p className="sr-only">{t('sc_summary', { p: animals.filter((a) => a.place === 'pasture' && !a.watch).length, b: animals.filter((a) => a.place !== 'pasture' || a.watch).length })}</p>
    </>
  );
}
