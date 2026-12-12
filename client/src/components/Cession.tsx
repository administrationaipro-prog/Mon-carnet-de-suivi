import { useState } from 'react';
import { useApp } from '../state';
import { Field, Modal, downloadUrl } from './ui';

/**
 * « Fiche pour l'acheteur » : on choisit ce qu'on transmet (prix et notes restent privés par défaut),
 * puis on télécharge le PDF ou on le partage (WhatsApp, courriel… via le téléphone).
 */
const SECTIONS = ['identity', 'origin', 'growth', 'repro', 'health', 'price', 'notes'] as const;
const PRIVATE = new Set(['price', 'notes']);

export function CessionSheet({ ids, title, buyer, onClose }: { ids: string[]; title: string; buyer?: string | null; onClose: () => void }) {
  const { t, farm } = useApp();
  const [on, setOn] = useState<Set<string>>(new Set(SECTIONS.filter((s) => !PRIVATE.has(s))));
  const [who, setWho] = useState(buyer ?? '');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const url = () => {
    const q = new URLSearchParams({ ids: ids.join(','), s: SECTIONS.filter((s) => on.has(s)).join(',') });
    if (who.trim()) q.set('buyer', who.trim());
    if (msg.trim()) q.set('msg', msg.trim());
    return `/api/farms/${farm!.id}/register/cession.pdf?${q}`;
  };
  const share = async () => {
    setBusy(true); setErr(false);
    try {
      const r = await fetch(url(), { credentials: 'same-origin' });
      if (!r.ok) throw new Error(String(r.status));
      const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'fiche-cession.pdf';
      const file = new File([await r.blob()], name, { type: 'application/pdf' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: t('cs_title') });
      else downloadUrl(url());
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setErr(true);
    } finally { setBusy(false); }
  };
  const toggle = (s: string) => { const n = new Set(on); if (n.has(s)) n.delete(s); else n.add(s); setOn(n); };
  return (
    <Modal title={`${t('cs_title')} — ${title}`} onClose={onClose}>
      <div className="stack cs-sheet">
        {ids.length > 1 && <p className="small muted">{t('cs_group', { n: ids.length })}</p>}
        <div className="cs-opts">
          {SECTIONS.map((s) => (
            <label key={s} className="cs-opt">
              <input type="checkbox" checked={on.has(s)} onChange={() => toggle(s)} />
              <span><b>{t(`cs_s.${s}`)}</b><small>{t(`cs_sub.${s}`)}</small></span>
              {PRIVATE.has(s) && <span className="chip warn">{t('cs_private')}</span>}
            </label>
          ))}
        </div>
        <Field label={t('cs_buyer')}><input value={who} maxLength={150} onChange={(e) => setWho(e.target.value)} /></Field>
        <Field label={t('cs_msg')}><textarea rows={2} maxLength={400} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={t('cs_msg_ph')} /></Field>
        {err && <div className="alert alert-error" role="alert">{t('err.generic')}</div>}
        <div className="row cs-btns">
          <button type="button" className="btn primary" onClick={() => downloadUrl(url())}>⬇ PDF</button>
          <button type="button" className="btn" disabled={busy} onClick={share}>↗ {t('cs_share')}</button>
        </div>
        <p className="small muted">{t('cs_note')}</p>
      </div>
    </Modal>
  );
}
