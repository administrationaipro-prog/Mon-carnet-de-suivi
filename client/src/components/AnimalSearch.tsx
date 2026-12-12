import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../state';
import { useLoad } from './ui';
import { AnimalPortrait } from './AnimalPortrait';

const digitsOf = (s?: string | null) => (s ?? '').replace(/\D/g, '');
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Fin de boucle surlignée (« FR 972 0<mark>042</mark> »). */
function Tagged({ id, tail }: { id: string; tail: string }) {
  if (tail.length < 2 || !digitsOf(id).endsWith(tail)) return <>{id}</>;
  let i = id.length, k = tail.length;
  while (i > 0 && k > 0) { i--; if (/\d/.test(id[i])) k--; }
  return <>{id.slice(0, i)}<mark>{id.slice(i)}</mark></>;
}

/** Recherche d'un animal depuis n'importe quelle page : fin de boucle (chiffres) ou nom, avec les actions du parc. */
export function AnimalSearch({ onClose }: { onClose: () => void }) {
  const { t, farm } = useApp();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [digits, setDigits] = useState(true);
  const input = useRef<HTMLInputElement>(null);
  const list = useLoad<any[]>(farm ? `/farms/${farm.id}/animals?status=all` : null);
  const writer = farm?.role === 'owner' || farm?.role === 'collaborator';
  useEffect(() => { input.current?.focus(); }, [digits]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const tail = digitsOf(q).length >= 2 && /^[\d\s.-]+$/.test(q.trim()) ? digitsOf(q) : '';
  const found = useMemo(() => {
    const qs = norm(q.trim());
    if (!qs) return [];
    const xs = (list.data ?? []).filter((a) => (tail && (digitsOf(a.official_id).endsWith(tail) || digitsOf(a.internal_id).endsWith(tail)))
      || [a.name, a.internal_id, a.official_id].some((v) => v && norm(v).includes(qs)));
    return xs.sort((x, y) => Number(x.status !== 'active') - Number(y.status !== 'active')).slice(0, 20);
  }, [list.data, q, tail]);
  const go = (to: string) => { onClose(); nav(to); };
  return <div className="search-layer" role="dialog" aria-modal="true" aria-label={t('se_title')}>
    <div className="search-head">
      <button type="button" className="icon-btn" aria-label={t('close')} onClick={onClose}>←</button>
      <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} inputMode={digits ? 'numeric' : 'search'} placeholder={t('se_ph')} aria-label={t('se_ph')} autoComplete="off"
        onKeyDown={(e) => { if (e.key === 'Enter' && found.length === 1) go(`/herd/${found[0].id}`); }} />
      <button type="button" className="btn small ghost se-kb" onClick={() => setDigits(!digits)} aria-label={digits ? t('se_kb_letters') : t('se_kb_digits')}>{digits ? 'abc' : '123'}</button>
    </div>
    <div className="search-body">
      {!q.trim() && <p className="small muted">{t('se_hint')}</p>}
      {q.trim() && list.data && !found.length && <p className="small muted">{t('se_none')}</p>}
      {found.map((a, i) => {
        const active = a.status === 'active';
        const sub = [a.official_id ? null : a.internal_id, t(`sex.${a.sex}`), a.lot_name, active ? null : t(`astatus.${a.status}`)].filter(Boolean).join(' · ');
        return <div key={a.id} className={`se-res${i === 0 && active ? ' first' : ''}`}>
          <Link to={`/herd/${a.id}`} className="se-top" onClick={onClose}>
            <AnimalPortrait a={a} size={44} round={false} />
            <span><b>{a.name ?? a.internal_id}</b><small>{a.official_id && <span className="tag-id"><Tagged id={a.official_id} tail={tail} /> · </span>}{sub}</small></span>
          </Link>
          {i === 0 && active && writer && <div className="se-acts">
            <button type="button" className="primary" onClick={() => go(`/weigh?animal=${a.id}`)}><i aria-hidden>⚖️</i>{t('se_weigh')}</button>
            <button type="button" onClick={() => go(`/health?animal=${a.id}`)}><i aria-hidden>🩺</i>{t('se_care')}</button>
            <button type="button" onClick={() => go(`/health/observer?animal=${a.id}`)}><i aria-hidden>👁️</i>{t('se_note')}</button>
            <button type="button" onClick={() => go(`/herd/${a.id}`)}><i aria-hidden>📄</i>{t('se_card')}</button>
          </div>}
        </div>;
      })}
      {found.length > 0 && <p className="small muted">{tail ? t('se_n_tail', { n: found.length }) : t('se_n', { n: found.length })}</p>}
    </div>
  </div>;
}
