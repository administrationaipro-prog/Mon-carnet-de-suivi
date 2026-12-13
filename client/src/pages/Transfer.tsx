import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { ApiError, del, get, post } from '../api';
import { useApp } from '../state';
import { Card, ErrorMsg, Field, Loading, Notice, useLoad, useSubmit } from '../components/ui';
import { shrink } from '../photo';

// ---------- Documents de l'animal ----------
export const DOC_KINDS = ['cession', 'pedigree', 'invoice', 'sanitary', 'other'] as const;
type DocKind = (typeof DOC_KINDS)[number];
const DOC_ICON: Record<string, string> = { cession: '📄', pedigree: '🧬', invoice: '🧾', sanitary: '💉', other: '📎' };
type Doc = { id: string; kind: DocKind; name: string; mime: string; size: number; source: 'upload' | 'transfer'; created_at: string };

const readBase64 = (f: File) => new Promise<string>((ok, ko) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] ?? '');
  r.onerror = () => ko(r.error);
  r.readAsDataURL(f);
});

/** Fiche de cession, généalogie, facture, certificat… gardés avec la fiche de l'animal. */
export function AnimalDocuments({ animalId, canWrite }: { animalId: string; canWrite: boolean }) {
  const { t, farm, d } = useApp();
  const base = `/farms/${farm!.id}/animals/${animalId}/documents`;
  const docs = useLoad<Doc[]>(base, [animalId]);
  const [kind, setKind] = useState<DocKind>('cession');
  const up = useSubmit(async (f: File) => {
    let body: { name: string; mime: string; data_base64: string };
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
      if (f.size > 10 * 1024 * 1024) throw new ApiError(400, 'file_too_large');
      body = { name: f.name, mime: 'application/pdf', data_base64: await readBase64(f) };
    } else body = await shrink(f, 2000);
    const name = body.name && !/^image\.jpg$/i.test(body.name) ? body.name : `${t(`td_kind.${kind}`)}.${body.mime === 'application/pdf' ? 'pdf' : 'jpg'}`;
    await post(base, { kind, ...body, name: name.slice(0, 150) });
    docs.reload();
  });
  const remove = useSubmit(async (id: string) => {
    if (!window.confirm(t('td_delete_confirm'))) return;
    await del(`${base}/${id}`); docs.reload();
  });
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) up.run(f); };
  const list = docs.data ?? [];
  return (
    <Card title={<>📎 {t('td_title')}</>} actions={<span className="small muted">{t('td_kept')}</span>} className="td-card">
      {docs.loading && !docs.data ? <Loading /> : list.length ? <ul className="td-list">
        {list.map((x) => (
          <li key={x.id} className="td-item">
            <a className="td-open" href={`/api${base}/${x.id}`} target="_blank" rel="noopener noreferrer">
              <span className="td-ic" aria-hidden>{DOC_ICON[x.kind]}</span>
              <span className="td-main"><b>{t(`td_kind.${x.kind}`)}</b>
                <small className="muted">{x.mime === 'application/pdf' ? 'PDF' : t('td_photo')} · {d(x.created_at.slice(0, 10))}
                  {x.source === 'transfer' && <span className="td-tag ok">{t('td_from_transfer')}</span>}
                  {x.kind === 'invoice' && <span className="td-tag info">{t('td_in_finance')}</span>}</small></span>
            </a>
            {canWrite && <button type="button" className="icon-btn td-del" aria-label={`${t('delete')} — ${t(`td_kind.${x.kind}`)}`} onClick={() => remove.run(x.id)}>🗑️</button>}
          </li>
        ))}
      </ul> : <p className="muted" style={{ margin: 0 }}>{t('td_empty')}</p>}
      {canWrite && <div className="td-add">
        <div className="fi-lbl">{t('td_add')}</div>
        <div className="chips">
          {DOC_KINDS.map((k) => <button key={k} type="button" className={`chip-btn${kind === k ? ' on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{t(`td_kind.${k}`)}</button>)}
        </div>
        <div className="td-btns">
          <label className="btn small">📷 {t('td_btn_photo')}<input type="file" accept="image/*" capture="environment" hidden onChange={pick} disabled={up.busy} /></label>
          <label className="btn small">🖼️ {t('td_btn_gallery')}<input type="file" accept="image/*" hidden onChange={pick} disabled={up.busy} /></label>
          <label className="btn small">📄 {t('td_btn_pdf')}<input type="file" accept="application/pdf,.pdf" hidden onChange={pick} disabled={up.busy} /></label>
        </div>
        {up.busy && <p className="small muted" role="status" style={{ margin: 0 }}>{t('td_sending')}</p>}
      </div>}
      <ErrorMsg error={up.error ?? remove.error} />
    </Card>
  );
}

// ---------- Transfert : côté vendeur ----------
export type Include = { price: boolean; notes: boolean; docs: boolean };
export const DEFAULT_INCLUDE: Include = { price: false, notes: false, docs: true };
export type Transfer = { id: string; code: string; status: 'pending' | 'accepted' | 'refused' | 'cancelled' | 'expired'; buyer_name: string | null; sale_date: string | null; expires_at: string; decided_at: string | null; n?: number };
const fmtCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;

/** Ce qui part avec l'animal : l'historique toujours ; documents, prix et notes au choix du vendeur. */
export function IncludeOptions({ value, onChange }: { value: Include; onChange: (v: Include) => void }) {
  const { t } = useApp();
  const fixed = ['tr_inc_identity', 'tr_inc_weighings', 'tr_inc_health', 'tr_inc_repro'];
  return (
    <ul className="tr-inc">
      {fixed.map((k) => <li key={k}><label><input type="checkbox" checked disabled /> {t(k)}</label></li>)}
      {(['docs', 'price', 'notes'] as const).map((k) => (
        <li key={k}><label><input type="checkbox" checked={value[k]} onChange={(e) => onChange({ ...value, [k]: e.target.checked })} /> {t(`tr_inc_${k}`)}</label></li>
      ))}
    </ul>
  );
}

/** Code à remettre à l'acheteur, QR code et partage. */
export function TransferShare({ tr, onCancel }: { tr: Transfer; onCancel?: () => void }) {
  const { t, d } = useApp();
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/transfert/${tr.code}`;
  useEffect(() => { QRCode.toDataURL(url, { margin: 1, width: 220, color: { dark: '#2b0f2a', light: '#ffffff' } }).then(setQr).catch(() => setQr(null)); }, [url]);
  const text = t('tr_share_text', { code: fmtCode(tr.code) });
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: t('tr_share_title'), text, url }); } catch { /* partage annulé */ } return; }
    try { await navigator.clipboard.writeText(`${text}\n${url}`); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* presse-papiers indisponible */ }
  };
  return (
    <div className="tr-share">
      <div className="small muted">{t('tr_code_label')}</div>
      <div className="tr-code" aria-label={tr.code.split('').join(' ')}>{fmtCode(tr.code)}</div>
      {qr && <img className="tr-qr" src={qr} alt={t('tr_qr_alt')} width={180} height={180} />}
      <p className="small muted" style={{ margin: 0 }}>{t('tr_code_hint', { date: d(tr.expires_at.slice(0, 10)) })}</p>
      <button type="button" className="btn tr-share-btn block" onClick={share}>{copied ? `✓ ${t('tr_copied')}` : `📤 ${t('tr_share')}`}</button>
      {onCancel && <button type="button" className="btn ghost small" onClick={onCancel}>{t('tr_cancel')}</button>}
    </div>
  );
}

/** Carte « Transfert » sur la fiche d'un animal vendu. */
export function TransferCard({ animal }: { animal: any }) {
  const { t, farm, d } = useApp();
  const list = useLoad<Transfer[]>(`/farms/${farm!.id}/transfers?animal_id=${animal.id}`, [animal.id]);
  const [open, setOpen] = useState(false);
  const [inc, setInc] = useState<Include>(DEFAULT_INCLUDE);
  const create = useSubmit(async () => { await post(`/farms/${farm!.id}/transfers`, { animal_ids: [animal.id], include: inc }); setOpen(false); list.reload(); });
  const cancel = useSubmit(async (id: string) => { if (!window.confirm(t('tr_cancel_confirm'))) return; await del(`/farms/${farm!.id}/transfers/${id}`); list.reload(); });
  if (list.loading && !list.data) return null;
  const last = list.data?.[0];
  const canNew = !last || ['refused', 'cancelled', 'expired'].includes(last.status);
  return (
    <Card title={<>📲 {t('tr_card_title')}</>} className="tr-card">
      {last && last.status === 'pending' && <TransferShare tr={last} onCancel={() => cancel.run(last.id)} />}
      {last && last.status === 'accepted' && <Notice kind="ok">✓ {t('tr_accepted_on', { date: d((last.decided_at ?? '').slice(0, 10)) })}</Notice>}
      {last && ['refused', 'cancelled', 'expired'].includes(last.status) && <p className="small muted" style={{ margin: 0 }}>{t(`tr_status.${last.status}`)} · {fmtCode(last.code)}</p>}
      {canNew && !open && <>
        <p className="small" style={{ margin: '.2rem 0 .5rem' }}>{t('tr_card_intro')}</p>
        <button type="button" className="btn primary" onClick={() => setOpen(true)}>📲 {t('tr_create')}</button>
      </>}
      {canNew && open && <div className="stack-sm">
        <IncludeOptions value={inc} onChange={setInc} />
        <div className="row"><button type="button" className="btn primary" disabled={create.busy} onClick={() => create.run()}>{t('tr_create_go')}</button>
          <button type="button" className="btn ghost" onClick={() => setOpen(false)}>{t('cancel')}</button></div>
      </div>}
      <ErrorMsg error={create.error ?? cancel.error} />
    </Card>
  );
}

// ---------- Transfert : côté acheteur ----------
type Preview = {
  code: string; from_farm_name: string; buyer_name: string | null; sale_date: string | null; expires_at: string; include: Include;
  items: { id: string; internal_id: string; official_id: string | null; name: string | null; sex: 'M' | 'F'; species: string; breed_code: string | null; birth_date: string | null;
    price: number | null; counts: { weighings: number; health: number; repro: number; birth: boolean }; documents: { kind: string; name: string }[]; has_photo: boolean;
    last_weight: { date: string; kg: number } | null }[];
};

/** Recevoir un animal acheté : code ou QR code remis par le vendeur. */
export function TransferReceive() {
  const { t, farm, d, num } = useApp();
  const nav = useNavigate();
  const { code: param } = useParams();
  const [code, setCode] = useState(param ?? '');
  const [pv, setPv] = useState<Preview | null>(null);
  const [lot, setLot] = useState('');
  const [ids, setIds] = useState<Record<string, string>>({});
  const lots = useLoad<any[]>(farm ? `/farms/${farm.id}/lots` : null);
  const writer = farm?.role === 'owner' || farm?.role === 'collaborator';
  const look = useSubmit(async (c: string) => { setPv(null); setIds({}); setPv(await get<Preview>(`/transfers/preview?code=${encodeURIComponent(c)}`)); });
  useEffect(() => { if (param) look.run(param); }, [param]); // eslint-disable-line react-hooks/exhaustive-deps
  const accept = useSubmit(async () => {
    const r = await post<{ ids: string[] }>(`/farms/${farm!.id}/transfers/accept`, { code: pv!.code, lot_id: lot || null, internal_ids: Object.fromEntries(Object.entries(ids).filter(([, v]) => v.trim())) });
    nav(r.ids.length === 1 ? `/herd/${r.ids[0]}` : '/herd', { replace: true });
  });
  const refuse = useSubmit(async () => {
    if (!window.confirm(t('tr_refuse_confirm'))) return;
    await post('/transfers/refuse', { code: pv!.code }); setPv(null); setCode('');
  });
  const conflictItems: string[] = accept.error instanceof ApiError && accept.error.code === 'transfer_id_conflict' ? ((accept.error.details as any)?.items ?? []).map((i: any) => i.id) : [];
  const offConflict: string[] = accept.error instanceof ApiError && accept.error.code === 'transfer_id_conflict' ? (accept.error.details as any)?.official_ids ?? [] : [];
  if (!farm) return null;
  return (
    <div className="stack tr-receive">
      <h1>📲 {t('tr_receive_title')}</h1>
      {!writer && <Notice kind="warn">{t('tr_receive_role')}</Notice>}
      <Card>
        <form className="tr-code-form" onSubmit={(e) => { e.preventDefault(); if (code.trim()) look.run(code.trim()); }}>
          <Field label={t('tr_code_input')} hint={t('tr_code_input_hint')}>
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={12} placeholder="K7Q4-9PXM" className="tr-code-in" />
          </Field>
          <button type="submit" className="btn primary" disabled={look.busy || code.replace(/[^A-Za-z0-9]/g, '').length !== 8}>{t('tr_look')}</button>
        </form>
        <ErrorMsg error={look.error} />
      </Card>
      {pv && <>
        <div className="tr-banner">🔔 <b>{pv.from_farm_name}</b> {t('tr_banner', { n: pv.items.length })}{pv.sale_date ? ` · ${t('tr_sale_on', { date: d(pv.sale_date) })}` : ''}</div>
        {pv.items.map((it) => (
          <Card key={it.id} className="tr-item">
            <b>{[it.name, it.official_id ?? it.internal_id].filter(Boolean).join(' · ')} <span className="muted small">({t(`sex.${it.sex}`)})</span></b>
            <div className="small muted">{[it.internal_id, it.birth_date ? t('born_on', { date: d(it.birth_date) }) : null, it.last_weight ? `${num(it.last_weight.kg, 1)} kg` : null].filter(Boolean).join(' · ')}</div>
            <div className="small">{t('tr_counts', { w: it.counts.weighings, h: it.counts.health, d: it.documents.length })}{it.price != null ? ` · ${t('tr_price', { p: num(it.price, 2) })}` : ''}</div>
            {it.documents.length > 0 && <div className="chips" style={{ marginTop: '.3rem' }}>{it.documents.map((x, i) => <span key={i} className="chip-btn">{DOC_ICON[x.kind] ?? '📎'} {t(`td_kind.${x.kind}`)}</span>)}</div>}
            {(conflictItems.includes(it.id) || ids[it.id] !== undefined) && <Field label={t('tr_new_id')} hint={t('tr_new_id_hint', { id: it.internal_id })}>
              <input value={ids[it.id] ?? ''} onChange={(e) => setIds({ ...ids, [it.id]: e.target.value })} maxLength={50} />
            </Field>}
          </Card>
        ))}
        {offConflict.length > 0 && <Notice kind="error">{t('tr_official_conflict', { ids: offConflict.join(', ') })}</Notice>}
        {writer && <Card>
          <Field label={t('tr_lot')}><select value={lot} onChange={(e) => setLot(e.target.value)}><option value="">{t('no_lot')}</option>{(lots.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
          <p className="small muted" style={{ margin: '.2rem 0 .6rem' }}>{t('tr_accept_note')}</p>
          <div className="row tr-actions">
            <button type="button" className="btn primary" disabled={accept.busy} onClick={() => accept.run()}>✓ {t('tr_accept')}</button>
            <button type="button" className="btn" disabled={refuse.busy} onClick={() => refuse.run()}>{t('tr_refuse')}</button>
          </div>
          {!(accept.error instanceof ApiError && accept.error.code === 'transfer_id_conflict') && <ErrorMsg error={accept.error} />}
          {conflictItems.length > 0 && <Notice kind="warn">{t('err.transfer_id_conflict')}</Notice>}
          <ErrorMsg error={refuse.error} />
        </Card>}
      </>}
      <Link className="btn ghost" to="/herd">← {t('herd_title')}</Link>
    </div>
  );
}
