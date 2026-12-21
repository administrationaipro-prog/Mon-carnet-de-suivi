import { useEffect, useState } from 'react';
import { post } from '../api';
import { shrink } from '../photo';
import { useApp } from '../state';
import { ErrorMsg, Field, Loading, Modal, Notice, numOrNull, useLoad, useSubmit } from './ui';

const EXP = ['feed', 'health', 'animals', 'equipment', 'fuel', 'utilities', 'labour', 'insurance', 'other'] as const;
const STOCK_KINDS = ['hay', 'grain', 'feed', 'mineral', 'bedding', 'health', 'other'] as const;
const CAT_EMOJI: Record<string, string> = { feed: '🌾', health: '💉', animals: '🐑', equipment: '🔧', fuel: '⛽', utilities: '💡', labour: '👷', insurance: '🛡️', other: '📦' };

type StockItem = { id: string; name: string; unit: string; category: string };
type ReadLine = { label: string; quantity: number | null; unit: string | null; amount_ht: number | null; vat_rate: number | null; vat: number | null; amount_ttc: number | null;
  category: string; stock_kind: string | null; matched_stock_item_id: string | null; confidence: 'high' | 'medium' | 'low' };
type ReadResult = { id: string; source_entry_id: string | null; stock: StockItem[]; duplicates: { type: 'invoice' | 'entry'; id: string; date: string; amount: number | null; label: string | null; party: string | null }[];
  extraction: { supplier: string | null; invoice_number: string | null; date: string | null; date_confidence: string; lines: ReadLine[]; total_ttc: number | null; total_vat: number | null; warnings: string[] } };
type Line = { label: string; category: string; ttc: string; vat: string; rate: string; unsure: boolean;
  stock: boolean; item_id: string; new_name: string; new_unit: string; new_cat: string; qty: string; stockable: boolean };

const r2 = (v: number) => Math.round(v * 100) / 100;
let dec = ',';
const s = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v).replace('.', dec));

function toLine(l: ReadLine): Line {
  const stockable = !!l.matched_stock_item_id || !!l.stock_kind;
  return {
    label: l.label, category: l.category, ttc: s(l.amount_ttc), vat: s(l.vat), rate: s(l.vat_rate), unsure: l.confidence !== 'high' || l.amount_ttc === null,
    stock: !!l.matched_stock_item_id, item_id: l.matched_stock_item_id ?? '', new_name: l.label, new_unit: l.unit ?? 'unité', new_cat: l.stock_kind ?? 'feed',
    qty: s(l.quantity ?? (l.matched_stock_item_id ? 1 : null)), stockable,
  };
}

async function fileToPayload(f: File) {
  if (f.type === 'application/pdf') {
    const b64 = await new Promise<string>((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = ko; fr.readAsDataURL(f); });
    return { mime: 'application/pdf', data_base64: b64 };
  }
  const r = await shrink(f, 2200);
  return { mime: r.mime, data_base64: r.data_base64 };
}

/** « Lire une facture » : photo ou PDF → lecture → vérification → lignes de comptes et entrées de stock. */
export function InvoiceReader({ onClose, onSaved, entryId, available }: { onClose: () => void; onSaved: () => void; entryId?: string; available: boolean }) {
  const { t, farm, num, d, lang } = useApp();
  dec = lang === 'en' ? '.' : ',';
  const [r, setR] = useState<ReadResult | null>(null);
  const [head, setHead] = useState({ supplier: '', number: '', date: '', dateUnsure: false });
  const [lines, setLines] = useState<Line[]>([]);
  const [dupAsk, setDupAsk] = useState(false);
  const [done, setDone] = useState<any>(null);
  const eur = (v: number | null) => (v === null ? '—' : `${num(v, 2)} €`);

  const read = useSubmit(async (body: any) => {
    const res = await post<ReadResult>(`/farms/${farm!.id}/finance/invoices/read`, body);
    const x = res.extraction;
    setR(res);
    setHead({ supplier: x.supplier ?? '', number: x.invoice_number ?? '', date: x.date ?? '', dateUnsure: x.date_confidence !== 'high' || !x.date });
    setLines(x.lines.length ? x.lines.map(toLine) : [{ ...toLine({ label: '', quantity: null, unit: null, amount_ht: null, vat_rate: null, vat: null, amount_ttc: null, category: 'other', stock_kind: null, matched_stock_item_id: null, confidence: 'low' }) }]);
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (entryId) read.run({ entry_id: entryId }); }, [entryId]);
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) read.run({ file: await fileToPayload(f) }); };

  const set = (i: number, p: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const sumTtc = r2(lines.reduce((a, l) => a + (numOrNull(l.ttc) ?? 0), 0));
  const sumVat = r2(lines.reduce((a, l) => a + (numOrNull(l.vat) ?? 0), 0));
  const total = r?.extraction.total_ttc ?? null;
  const matches = total !== null && Math.abs(total - sumTtc) < 0.02;

  const save = useSubmit(async (replace: string | null) => {
    const body = {
      supplier: head.supplier || null, number: head.number || null, date: head.date, replace_entry_id: replace,
      lines: lines.map((l) => ({
        label: l.label || t(`fi_cat.expense.${l.category}`), category: l.category, amount_ttc: numOrNull(l.ttc), vat: numOrNull(l.vat), vat_rate: numOrNull(l.rate),
        to_stock: l.stock ? { item_id: l.item_id || null, new_item: l.item_id ? null : { name: l.new_name || l.label, unit: l.new_unit || 'unité', category: l.new_cat }, quantity: numOrNull(l.qty) } : null,
      })),
    };
    setDone(await post(`/farms/${farm!.id}/finance/invoices/${r!.id}/save`, body));
    setDupAsk(false);
  });
  const trySave = () => { if (r?.duplicates.length && !dupAsk) { setDupAsk(true); return; } save.run(null); };
  const entryDup = r?.duplicates.find((x) => x.type === 'entry');

  // ----- Résultat -----
  if (done) {
    const name = (k: string) => `${CAT_EMOJI[k] ?? ''} ${t(`fi_cat.expense.${k}`)}`;
    return (
      <Modal title={t('invr_saved_title')} onClose={onSaved}>
        <div className="stack inv">
          <p className="muted" style={{ margin: 0 }}>{[head.supplier, d(head.date), `${eur(done.total_ttc)} ${t('invr_ttc')}`].filter(Boolean).join(' · ')}</p>
          <ul className="inv-sum">
            {done.stock.map((x: any, i: number) => <li key={`s${i}`}><span>📦 {t('invr_stock_of', { name: x.name })}</span><b>+ {num(x.quantity, 2)} {x.unit}</b></li>)}
            {Object.entries(done.by_category as Record<string, number>).map(([k, v]) => <li key={k}><span>{name(k)}</span><b>{eur(v)}</b></li>)}
            {done.total_vat !== null && <li><span>{t('invr_vat_incl')}</span><b>{eur(done.total_vat)}</b></li>}
          </ul>
          {done.stock.length > 0 && <p className="small muted" style={{ margin: 0 }}>{t('invr_stock_note')}</p>}
          <div className="row"><button className="btn primary" onClick={onSaved}>{t('invr_see_accounts')}</button></div>
        </div>
      </Modal>
    );
  }

  // ----- Choix du fichier / lecture -----
  if (!r) {
    return (
      <Modal title={t('invr_title')} onClose={onClose}>
        <div className="stack inv">
          {!available && <Notice kind="warn">{t('invr_unavailable')}</Notice>}
          {read.busy ? (
            <div className="inv-reading" role="status"><Loading /><span><b>{t('invr_reading')}</b><small>{t('invr_reading_hint')}</small></span></div>
          ) : !entryId && (
            <div className="grid2">
              <label className="btn primary inv-pick">📷 {t('photo_take')}<input type="file" accept="image/*" capture="environment" hidden onChange={pick} /></label>
              <label className="btn inv-pick">🖼️ {t('invr_gallery_pdf')}<input type="file" accept="image/*,application/pdf" hidden onChange={pick} /></label>
            </div>
          )}
          <ErrorMsg error={read.error} />
          <div className="inv-privacy"><b>{t('invr_before')}</b><small>{t('invr_privacy')}</small></div>
        </div>
      </Modal>
    );
  }

  // ----- Vérification -----
  const valid = !!head.date && lines.every((l) => (numOrNull(l.ttc) ?? 0) > 0 && (!l.stock || ((numOrNull(l.qty) ?? 0) > 0 && (l.item_id || l.new_name))));
  return (
    <Modal title={t('invr_check_title')} onClose={onClose}>
      <form className="stack inv" onSubmit={(e) => { e.preventDefault(); if (valid) trySave(); }}>
        <p className="small muted" style={{ margin: 0 }}>{t('invr_check_hint')}</p>
        {r.extraction.warnings.length > 0 && <Notice kind="warn">{r.extraction.warnings.join(' · ')}</Notice>}
        <Field label={t('invr_supplier')}><input value={head.supplier} maxLength={150} onChange={(e) => setHead({ ...head, supplier: e.target.value })} /></Field>
        <div className="grid2">
          <Field label={t('invr_number')}><input value={head.number} maxLength={60} onChange={(e) => setHead({ ...head, number: e.target.value })} /></Field>
          <Field label={head.dateUnsure ? `${t('date')} · ${t('invr_to_check')}` : t('date')}>
            <input type="date" className={head.dateUnsure ? 'inv-unsure' : ''} value={head.date} max={new Date().toISOString().slice(0, 10)} required onChange={(e) => setHead({ ...head, date: e.target.value, dateUnsure: false })} /></Field>
        </div>
        <h3 style={{ margin: '.3rem 0 0' }}>{t('invr_lines', { n: lines.length })}</h3>
        {lines.map((l, i) => {
          const ttc = numOrNull(l.ttc), vat = numOrNull(l.vat);
          const item = r.stock.find((x) => x.id === l.item_id);
          return (
            <fieldset key={i} className={`inv-line${l.unsure ? ' unsure' : ''}`}>
              <legend className="inv-legend">{t('invr_line_n', { n: i + 1 })}</legend>
              <div className="row between nowrap">
                <input aria-label={t('fi_label')} className="inv-label" value={l.label} maxLength={150} onChange={(e) => set(i, { label: e.target.value, unsure: false })} />
                {lines.length > 1 && <button type="button" className="btn ghost small" aria-label={t('delete')} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>}
              </div>
              <div className="inv-amounts">
                <Field label={t('invr_ttc_eur')}><input inputMode="decimal" value={l.ttc} onChange={(e) => set(i, { ttc: e.target.value, unsure: false })} /></Field>
                <Field label={t('invr_vat_eur')}><input inputMode="decimal" value={l.vat} onChange={(e) => set(i, { vat: e.target.value })} /></Field>
                <Field label={t('invr_rate')}><input inputMode="decimal" value={l.rate} onChange={(e) => set(i, { rate: e.target.value })} /></Field>
              </div>
              {ttc !== null && <small className="muted">{t('invr_ht_line', { ht: eur(vat !== null ? r2(ttc - vat) : null), vat: eur(vat), ttc: eur(ttc) })}</small>}
              <div className="inv-chips">
                <select aria-label={t('fi_category')} value={l.category} onChange={(e) => set(i, { category: e.target.value })}>
                  {EXP.map((k) => <option key={k} value={k}>{CAT_EMOJI[k]} {t(`fi_cat.expense.${k}`)}</option>)}
                </select>
                {(l.stockable || l.stock) && (
                  <button type="button" className={`inv-stock-btn${l.stock ? ' on' : ''}`} aria-pressed={l.stock} onClick={() => set(i, { stock: !l.stock, qty: l.qty || '1' })}>
                    {l.stock ? `✓ ${t('invr_to_stock')}${item ? ` : ${item.name}` : ''}` : `+ ${t('invr_to_stock_q')}`}
                  </button>
                )}
                {!l.stockable && !l.stock && <button type="button" className="inv-stock-btn ghost" onClick={() => set(i, { stock: true, stockable: true, qty: l.qty || '1' })}>+ {t('invr_to_stock_q')}</button>}
              </div>
              {l.stock && (
                <div className="inv-stock">
                  <div className="grid2">
                    <Field label={t('invr_stock_item')}>
                      <select value={l.item_id} onChange={(e) => set(i, { item_id: e.target.value })}>
                        <option value="">{t('invr_new_item')}</option>
                        {r.stock.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.unit})</option>)}
                      </select>
                    </Field>
                    <Field label={t('invr_qty', { unit: item?.unit ?? l.new_unit })}><input inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} /></Field>
                  </div>
                  {!l.item_id && (
                    <div className="inv-amounts">
                      <Field label={t('invr_new_name')}><input value={l.new_name} maxLength={120} onChange={(e) => set(i, { new_name: e.target.value })} /></Field>
                      <Field label={t('invr_new_unit')}><input value={l.new_unit} maxLength={30} onChange={(e) => set(i, { new_unit: e.target.value })} /></Field>
                      <Field label={t('fi_category')}>
                        <select value={l.new_cat} onChange={(e) => set(i, { new_cat: e.target.value })}>{STOCK_KINDS.map((k) => <option key={k} value={k}>{t(`pcat.${k}`)}</option>)}</select>
                      </Field>
                    </div>
                  )}
                </div>
              )}
            </fieldset>
          );
        })}
        <button type="button" className="btn ghost small" onClick={() => setLines([...lines, { ...toLine({ label: '', quantity: null, unit: null, amount_ht: null, vat_rate: null, vat: null, amount_ttc: null, category: 'other', stock_kind: null, matched_stock_item_id: null, confidence: 'high' }), unsure: false }])}>+ {t('invr_add_line')}</button>
        <div className={`inv-total ${total === null ? '' : matches ? 'ok' : 'warn'}`} role="status">
          <b>{total === null ? t('invr_total_lines', { ttc: eur(sumTtc) }) : matches ? `✓ ${t('invr_total_ok')}` : t('invr_total_ko', { lines: eur(sumTtc), total: eur(total) })}</b>
          <small>{t('invr_total_detail', { ht: eur(r2(sumTtc - sumVat)), vat: eur(sumVat), ttc: eur(sumTtc) })}</small>
        </div>
        <p className="small muted" style={{ margin: 0 }}>{t('invr_once_note')}</p>
        {dupAsk && r.duplicates.length > 0 && (
          <div className="inv-dup" role="alert">
            <b>{t('invr_dup_title')}</b>
            {r.duplicates.map((x) => <small key={x.id}>{x.type === 'invoice' ? t('invr_dup_invoice', { number: x.label ?? '', party: x.party ?? '', date: d(x.date), amount: eur(x.amount) }) : t('invr_dup_entry', { label: x.label ?? '', date: d(x.date), amount: eur(x.amount) })}</small>)}
            {entryDup && <button type="button" className="btn primary" disabled={save.busy} onClick={() => save.run(entryDup.id)}>{t('invr_dup_complete')}</button>}
            <button type="button" className="btn" disabled={save.busy} onClick={() => save.run(null)}>{t('invr_dup_anyway')}</button>
            <button type="button" className="btn ghost" onClick={() => setDupAsk(false)}>{t('cancel')}</button>
          </div>
        )}
        <ErrorMsg error={save.error} />
        {!dupAsk && <button className="btn primary inv-save" disabled={!valid || save.busy}>{t('invr_save', { n: lines.length })}</button>}
      </form>
    </Modal>
  );
}

/** Justificatifs déjà joints à des saisies, à relire pour compléter HT, TVA et fournisseur. */
export function ReceiptsToRead({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) {
  const { t, farm, d, num } = useApp();
  const list = useLoad<any[]>(`/farms/${farm!.id}/finance/invoices/receipts`);
  return (
    <Modal title={t('invr_reread_title')} onClose={onClose}>
      <div className="stack-sm">
        <p className="small muted" style={{ margin: 0 }}>{t('invr_reread_hint')}</p>
        <ErrorMsg error={list.error} />
        {!list.data ? <Loading /> : list.data.length === 0 ? <p className="muted">{t('invr_reread_none')}</p> : (
          <ul className="fi-ops">
            {list.data.map((x) => (
              <li key={x.id} className="fi-op">
                <button type="button" className="fi-op-btn" onClick={() => onPick(x.id)}>
                  <span className="fi-op-ic" aria-hidden>📎</span>
                  <span className="fi-op-main"><b>{x.label || t(`fi_cat.expense.${x.category}`)}</b><small className="muted">{d(x.date)}{x.party ? ` · ${x.party}` : ''}</small></span>
                  <b className="fi-op-amt expense">− {num(x.amount, 2)} €</b>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
