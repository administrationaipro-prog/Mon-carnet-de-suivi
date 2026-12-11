import { useMemo, useState } from 'react';
import { useApp } from '../state';
import { useBreeds } from '../pages/Herd';
import { SheepArt } from './SheepArt';

/** Croisements déjà connus et les races qui les composent (comme côté serveur). */
export const CROSS_PARTS: Record<string, string[]> = { BB_X_IDF: ['BLACKBELLY', 'ILE_DE_FRANCE'], SM_X_IDF: ['SAINT_MARTIN', 'ILE_DE_FRANCE'] };
const SPECIAL = ['UNKNOWN', 'CROSS_OTHER'];
export const MAX_MIX = 4;
const GROUPS: Record<string, string[]> = { ovine: ['local', 'hair', 'wool'], caprine: ['local', 'fr', 'world'] };

/** Sélection = races choisies, dans l'ordre (1 = race pure, 2 à 4 = croisement). */
export function selFrom(code?: string | null, mix?: string[] | null): string[] {
  if (mix && mix.length > 1) return mix;
  if (!code) return [];
  return CROSS_PARTS[code] ?? [code];
}
export function breedBody(sel: string[]) {
  return { breed_code: sel.length === 1 ? sel[0] : null, breed_mix: sel.length > 1 ? sel : null };
}
/** Race proposée pour un petit d'après ses parents (races du père puis de la mère). */
export function childSel(sire?: { breed_code?: string | null; breed_mix?: string[] | null } | null, dam?: { breed_code?: string | null; breed_mix?: string[] | null } | null): string[] {
  const s = selFrom(sire?.breed_code, sire?.breed_mix).filter((x) => !SPECIAL.includes(x));
  const d = selFrom(dam?.breed_code, dam?.breed_mix).filter((x) => !SPECIAL.includes(x));
  if (!s.length || !d.length) return [];
  const all = [...new Set([...s, ...d])];
  return all.length > MAX_MIX ? ['CROSS_OTHER'] : all;
}
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Choix de la race : un toucher = race pure ; toucher d'autres races (jusqu'à 4) = croisement.
 * Un nouveau toucher sur une race choisie la retire. Recherche par le nom (accents ignorés).
 */
export function BreedPicker({ species, sex, sel, onChange, declared, onDeclared }: {
  species: string; sex: string; sel: string[]; onChange: (s: string[]) => void; declared?: string; onDeclared?: (v: string) => void;
}) {
  const { t } = useApp();
  const { breeds, label } = useBreeds();
  const [q, setQ] = useState('');
  const [write, setWrite] = useState(!!declared);
  const list = useMemo(() => breeds.filter((b) => b.species === species && !b.is_cross && !SPECIAL.includes(b.code))
    .sort((x, y) => label(x.code).localeCompare(label(y.code), 'fr')), [breeds, species, label]);
  const found = q.trim() ? list.filter((b) => [b.label_fr, b.label_en, ...(b.synonyms ?? [])].some((x: string) => norm(x).includes(norm(q.trim())))) : null;
  const full = sel.length >= MAX_MIX;
  const tap = (code: string) => {
    if (sel.includes(code)) onChange(sel.filter((x) => x !== code));
    else if (sel.some((x) => SPECIAL.includes(x))) onChange([code]);
    else if (!full) onChange([...sel, code]);
  };
  const tile = (b: any) => {
    const i = sel.indexOf(b.code);
    return <button key={b.code} type="button" className={`pick-card breed-tile${i >= 0 ? ' on' : ''}`} aria-pressed={i >= 0} disabled={i < 0 && full} onClick={() => tap(b.code)}>
      {i >= 0 && <i className="num" aria-hidden>{i + 1}</i>}
      <span className="breed-art"><SheepArt a={{ species, breed_code: b.code, sex, age_days: 900 }} /></span>{label(b.code)}
    </button>;
  };
  const grid = (xs: any[]) => <div className="breed-grid">{xs.map(tile)}</div>;
  return <div className="stack-sm breed-picker">
    {sel.length > 1 && <div className="mix-banner">
      <span className="breed-art big"><SheepArt a={{ species, breed_mix: sel, sex, age_days: 900 }} /></span>
      <span className="grow"><small>{t('bp_cross')}</small><b>{label(null, sel)}</b></span>
      <button type="button" className="link-btn small" onClick={() => onChange(sel.slice(0, 1))}>{t('bp_single')}</button>
    </div>}
    <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('bp_search')} aria-label={t('bp_search')} />
    <p className="br-hint small">👆 {t('bp_hint', { n: MAX_MIX })}</p>
    {full && <p className="small muted" style={{ margin: 0 }}>{t('bp_full', { n: MAX_MIX })}</p>}
    {found ? <>{grid(found)}<p className="small muted" style={{ margin: 0 }}>{found.length ? t('bp_found', { n: found.length, total: list.length }) : t('bp_none')}</p></>
      : GROUPS[species]?.map((g) => { const xs = list.filter((b) => b.grp === g); return xs.length ? <div key={g} className="stack-sm"><b className="br-grp">{t(`bp_grp.${species}.${g}`)}</b>{grid(xs)}</div> : null; })}
    <div className="chips">
      {SPECIAL.map((c) => <button key={c} type="button" className={`chip-btn${sel.length === 1 && sel[0] === c ? ' on' : ''}`} aria-pressed={sel[0] === c} onClick={() => onChange(sel[0] === c ? [] : [c])}>{t(`bp_special.${c}`)}</button>)}
      {onDeclared && <button type="button" className={`chip-btn${write ? ' on' : ''}`} aria-pressed={write} onClick={() => { setWrite(!write); if (write) onDeclared(''); }}>{t('bp_write')}</button>}
    </div>
    {onDeclared && write && <input value={declared ?? ''} onChange={(e) => onDeclared(e.target.value)} maxLength={150} placeholder={t('bp_write_ph')} aria-label={t('breed_declared')} />}
  </div>;
}
