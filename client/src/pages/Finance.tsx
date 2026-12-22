import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { LotsView } from './Money';
import { del, post, put, todayIso } from '../api';
import { shrink } from '../photo';
import { useApp } from '../state';
import { InvoiceReader, ReceiptsToRead } from '../components/InvoiceReader';
import { Card, ErrorMsg, Field, Loading, Modal, Notice, downloadUrl, numOrNull, strOrNull, useLoad, useSubmit } from '../components/ui';

const EXP = ['feed', 'health', 'animals', 'equipment', 'fuel', 'utilities', 'labour', 'insurance', 'other'] as const;
const INC = ['sales', 'aid', 'products', 'other'] as const;
export const FI_EMOJI: Record<string, string> = {
  'expense.feed': '🌾', 'expense.health': '💉', 'expense.animals': '🐑', 'expense.equipment': '🔧', 'expense.fuel': '⛽', 'expense.utilities': '💡',
  'expense.labour': '👷', 'expense.insurance': '🛡️', 'expense.other': '📦', 'income.sales': '🤝', 'income.aid': '🏛️', 'income.products': '🥩', 'income.other': '🌱',
};

type Period = 'month' | 'year' | 'campaign' | 'custom';
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export function campaignOf(day: string, startMonth: number) {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  const y0 = m >= startMonth ? y : y - 1;
  const endM = startMonth === 1 ? 12 : startMonth - 1, endY = startMonth === 1 ? y0 : y0 + 1;
  return { from: `${y0}-${pad(startMonth)}-01`, to: `${endY}-${pad(endM)}-${pad(lastDay(endY, endM))}` };
}
function periodOf(p: Period, start: number, custom: { from: string; to: string }) {
  const d = todayIso(), y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  if (p === 'month') return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}` };
  if (p === 'year') return { from: `${y}-01-01`, to: `${y}-12-31` };
  if (p === 'campaign') return campaignOf(d, start);
  return custom;
}

type Op = { id: string; source: 'manual' | 'sale' | 'stock' | 'purchase'; kind: 'expense' | 'income'; category: string; date: string; amount: number; vat: number | null; label: string; party: string | null; has_receipt?: boolean; invoice_id?: string; docs?: { animal_id: string; id: string; name: string }[] };

function useMoney() {
  const { num } = useApp();
  return (v: number | null | undefined, dg = 0) => (v === null || v === undefined ? '—' : `${num(v, dg)} €`);
}

function OpRow({ o, onEdit }: { o: Op; onEdit: (id: string) => void }) {
  const { t, d, farm } = useApp();
  const eur = useMoney();
  const inner = (
    <>
      <span className="fi-op-ic" aria-hidden>{FI_EMOJI[`${o.kind}.${o.category}`] ?? '•'}</span>
      <span className="fi-op-main"><b>{o.label || t(`fi_cat.${o.kind}.${o.category}`)}</b>
        <small className="muted">{d(o.date)}{o.party ? ` · ${o.party}` : ''} · {o.source === 'manual' ? t(`fi_cat.${o.kind}.${o.category}`) : <span className="fi-auto">{t(`fi_src.${o.source}`)}</span>}{o.invoice_id && <> · <span className="fi-auto">{t('invr_read_tag')}</span></>}</small></span>
      <b className={`fi-op-amt ${o.kind}`}>{o.kind === 'income' ? '+' : '−'} {eur(o.amount, 2)}</b>
    </>
  );
  return (
    <li className="fi-op">
      {o.source === 'manual' ? <button type="button" className="fi-op-btn" onClick={() => onEdit(o.id)}>{inner}</button> : <div className="fi-op-btn">{inner}</div>}
      {(o.docs ?? []).map((x) => <a key={x.id} className="fi-receipt" href={`/api/farms/${farm!.id}/animals/${x.animal_id}/documents/${x.id}`} target="_blank" rel="noopener noreferrer" aria-label={`${t('fi_receipt_open')} — ${x.name}`}>📎</a>)}
      {o.has_receipt && <a className="fi-receipt" href={o.source === 'manual' ? `/api/farms/${farm!.id}/finance/entries/${o.id}/receipt` : `/api/farms/${farm!.id}/finance/invoices/${o.invoice_id}/file`} target="_blank" rel="noopener noreferrer" aria-label={t('fi_receipt_open')}>📎</a>}
    </li>
  );
}

function CatList({ kind, cats, total, per, onEdit }: { kind: 'expense' | 'income'; cats: { category: string; amount: number; auto: boolean }[]; total: number; per: { from: string; to: string }; onEdit: (id: string) => void }) {
  const { t, farm } = useApp();
  const eur = useMoney();
  const [open, setOpen] = useState<string | null>(null);
  const ops = useLoad<Op[]>(open ? `/farms/${farm!.id}/finance/operations?from=${per.from}&to=${per.to}&kind=${kind}&category=${open}` : null, [open, per.from, per.to]);
  const max = Math.max(1, ...cats.map((c) => c.amount));
  if (!cats.length) return <p className="muted" style={{ margin: 0 }}>{t('fi_none')}</p>;
  return (
    <ul className="fi-cats">
      {cats.map((c) => (
        <li key={c.category}>
          <button type="button" className="fi-cat" aria-expanded={open === c.category} onClick={() => setOpen(open === c.category ? null : c.category)}>
            <span className="fi-cat-ic" aria-hidden>{FI_EMOJI[`${kind}.${c.category}`]}</span>
            <span className="fi-cat-name">{t(`fi_cat.${kind}.${c.category}`)}{c.auto && <span className="fi-auto">{t('fi_auto')}</span>}</span>
            <b className="num">{eur(c.amount)}</b>
            <span className="fi-cat-bar"><i style={{ width: `${(c.amount / max) * 100}%` }} className={kind} /></span>
            <small className="muted fi-cat-pct">{total > 0 ? `${Math.round((c.amount / total) * 100)} %` : ''}</small>
          </button>
          {open === c.category && (ops.data ? <ul className="fi-ops">{ops.data.map((o) => <OpRow key={o.id} o={o} onEdit={onEdit} />)}</ul> : <Loading />)}
        </li>
      ))}
    </ul>
  );
}

function MonthChart({ months }: { months: { month: string; income: number; expense: number }[] }) {
  const { t, lang } = useApp();
  const eur = useMoney();
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.expense]));
  const w = 300, h = 110, slot = w / months.length, bw = Math.min(10, slot / 2 - 2);
  const label = (m: string) => new Date(m + '-15T12:00:00Z').toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'narrow' });
  return (
    <figure className="fi-chart" aria-label={t('fi_chart_title')}>
      <div className="row between"><b>{t('fi_chart_title')}</b><span className="fi-leg"><i className="income" />{t('fi_income')}<i className="expense" />{t('fi_expense')}</span></div>
      <svg viewBox={`0 0 ${w} ${h + 14}`} width="100%" role="img">
        <line x1="0" x2={w} y1={h} y2={h} className="fi-axis" />
        {months.map((m, i) => {
          const x = i * slot + slot / 2;
          const hi = (m.income / max) * (h - 6), he = (m.expense / max) * (h - 6);
          return (
            <g key={m.month}>
              <title>{`${m.month} · ${t('fi_income')} ${eur(m.income)} · ${t('fi_expense')} ${eur(m.expense)}`}</title>
              {hi > 0 && <rect x={x - bw - 1} y={h - hi} width={bw} height={hi} rx="2" className="income" />}
              {he > 0 && <rect x={x + 1} y={h - he} width={bw} height={he} rx="2" className="expense" />}
              {months.length <= 24 && <text x={x} y={h + 11} textAnchor="middle" className="fi-mlabel">{label(m.month)}</text>}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

function EntryForm({ id, onClose, onSaved }: { id: string | null; onClose: () => void; onSaved: () => void }) {
  const { t, farm } = useApp();
  const lots = useLoad<any[]>(`/farms/${farm!.id}/lots`);
  const existing = useLoad<any>(id ? `/farms/${farm!.id}/finance/entries/${id}` : null, [id]);
  const [v, setV] = useState<any>(null);
  const [receipt, setReceipt] = useState<{ mime: string; data_base64: string } | null | undefined>(undefined);
  const base = v ?? (id ? existing.data && { kind: existing.data.kind, category: existing.data.category, amount: String(existing.data.amount), vat: existing.data.vat === null ? '' : String(existing.data.vat),
    date: existing.data.date, label: existing.data.label ?? '', party: existing.data.party ?? '', lot_id: existing.data.lot_id ?? '', note: existing.data.note ?? '' }
    : { kind: 'expense', category: '', amount: '', vat: '', date: todayIso(), label: '', party: '', lot_id: '', note: '' });
  const set = (p: any) => setV({ ...base, ...p });
  const s = useSubmit(async () => {
    const body: any = { kind: base.kind, category: base.category, amount: numOrNull(base.amount), vat: base.kind === 'expense' ? numOrNull(base.vat) : null, date: base.date,
      label: strOrNull(base.label), party: strOrNull(base.party), lot_id: base.lot_id || null, note: strOrNull(base.note) };
    if (receipt !== undefined) body.receipt = receipt;
    if (id) await put(`/farms/${farm!.id}/finance/entries/${id}`, body); else await post(`/farms/${farm!.id}/finance/entries`, body);
    onSaved();
  });
  const rm = useSubmit(async () => { await del(`/farms/${farm!.id}/finance/entries/${id}`); onSaved(); });
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { const r = await shrink(f, 1600); setReceipt({ mime: r.mime, data_base64: r.data_base64 }); } };
  if (!base) return <Modal title={t('fi_edit')} onClose={onClose}><ErrorMsg error={existing.error} /><Loading /></Modal>;
  const cats = base.kind === 'expense' ? EXP : INC;
  const hadReceipt = id && existing.data?.has_receipt && receipt === undefined;
  return (
    <Modal title={id ? t('fi_edit') : t('fi_new')} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!base.category) { s.setError(new Error('category')); return; } s.run(); }}>
        <div className="fi-seg" role="radiogroup" aria-label={t('fi_type')}>
          {(['expense', 'income'] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={base.kind === k} className={base.kind === k ? `on ${k}` : ''} onClick={() => set({ kind: k, category: '' })}>{t(`fi_kind.${k}`)}</button>)}
        </div>
        <Field label={t('fi_amount')} required>
          <div className="fi-amount"><input required autoFocus={!id} type="number" min={0.01} step="0.01" inputMode="decimal" value={base.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="0,00" /><span>€</span></div>
        </Field>
        <div>
          <div className="fi-lbl">{t('fi_category')}</div>
          <div className="fi-grid">
            {cats.map((k) => <button key={k} type="button" aria-pressed={base.category === k} className={base.category === k ? 'on' : ''} onClick={() => set({ category: k })}><i aria-hidden>{FI_EMOJI[`${base.kind}.${k}`]}</i>{t(`fi_cat.${base.kind}.${k}`)}</button>)}
          </div>
          {s.error instanceof Error && s.error.message === 'category' && <div className="alert alert-error" role="alert">{t('fi_pick_category')}</div>}
        </div>
        <div className="grid2">
          <Field label={t('date')} required><input type="date" required max={todayIso()} value={base.date} onChange={(e) => set({ date: e.target.value })} /></Field>
          <Field label={base.kind === 'expense' ? t('fi_supplier') : t('fi_payer')}><input maxLength={150} value={base.party} onChange={(e) => set({ party: e.target.value })} /></Field>
        </div>
        <Field label={t('fi_label')}><input maxLength={150} value={base.label} onChange={(e) => set({ label: e.target.value })} placeholder={t('fi_label_ph')} /></Field>
        <div className="grid2">
          {base.kind === 'expense' && <Field label={t('fi_vat')} hint={t('fi_vat_hint')}><input type="number" min={0} step="0.01" inputMode="decimal" value={base.vat} onChange={(e) => set({ vat: e.target.value })} /></Field>}
          <Field label={t('fi_lot')}>
            <select value={base.lot_id} onChange={(e) => set({ lot_id: e.target.value })}>
              <option value="">{t('fi_whole_herd')}</option>
              {(lots.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
        </div>
        <div>
        <div className="fi-lbl">{t('fi_receipt_add')}</div>
        <div className="row">
          <label className="btn small fi-photo">📷 {t('fi_receipt_camera')}
            <input type="file" accept="image/*" capture="environment" hidden onChange={pick} /></label>
          <label className="btn small fi-photo">🖼️ {t('fi_receipt_gallery')}
            <input type="file" accept="image/*" hidden onChange={pick} /></label>
          {(receipt || hadReceipt) && <><span className="small">✓ {t('fi_receipt_ok')}</span><button type="button" className="btn ghost small" onClick={() => setReceipt(null)}>{t('tk_remove_logo')}</button></>}
        </div>
        </div>
        <Field label={`${t('note')} (${t('optional')})`}><input maxLength={1000} value={base.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        {!(s.error instanceof Error && s.error.message === 'category') && <ErrorMsg error={s.error} />}
        <ErrorMsg error={rm.error} />
        <button className="btn primary block" disabled={s.busy}>{t('save')}</button>
        {id && <button type="button" className="btn ghost block danger-text" onClick={() => { if (confirm(t('tk_confirm_delete'))) rm.run(); }}>{t('delete')}</button>}
      </form>
    </Modal>
  );
}

function Settings({ s, onSaved }: { s: { campaign_start_month: number; finance_collaborators: boolean }; onSaved: () => void }) {
  const { t, farm, lang } = useApp();
  const save = useSubmit(async (b: any) => { await put(`/farms/${farm!.id}/finance/settings`, b); onSaved(); });
  const month = (m: number) => new Date(Date.UTC(2027, m - 1, 15)).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long' });
  return (
    <Card title={t('fi_settings')}>
      <div className="stack-sm">
        <Field label={t('fi_campaign_start')} hint={t('fi_campaign_hint')}>
          <select value={s.campaign_start_month} onChange={(e) => save.run({ campaign_start_month: Number(e.target.value) })}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m === 1 ? t('fi_campaign_civil') : month(m)}</option>)}
          </select>
        </Field>
        <label className="row nowrap"><input type="checkbox" className="switch" checked={s.finance_collaborators} onChange={(e) => save.run({ finance_collaborators: e.target.checked })} />{t('fi_collab')}</label>
        <ErrorMsg error={save.error} />
      </div>
    </Card>
  );
}

export function FinancePage() {
  const { t, farm, d, num } = useApp();
  const eur = useMoney();
  const [p, setP] = useState<Period>('year');
  const [sp, setSp] = useSearchParams();
  const view = sp.get('vue') === 'lots' ? 'lots' : 'result';
  const [custom, setCustom] = useState({ from: `${todayIso().slice(0, 4)}-01-01`, to: todayIso() });
  const [start, setStart] = useState(1);
  const per = periodOf(p, start, custom);
  const s = useLoad<any>(farm ? `/farms/${farm.id}/finance/summary?from=${per.from}&to=${per.to}` : null, [per.from, per.to]);
  const [edit, setEdit] = useState<string | null | false>(false);
  const inv = useLoad<{ available: boolean; receipts_to_read: number }>(farm ? `/farms/${farm.id}/finance/invoices/status` : null, [farm?.id]);
  const [reader, setReader] = useState<{ entry?: string } | null>(null);
  const [reread, setReread] = useState(false);
  if (s.data && s.data.settings.campaign_start_month !== start) setStart(s.data.settings.campaign_start_month);
  if (!farm) return null;
  if ((s.error as any)?.code === 'finance_owner_only') return <div className="stack"><h1>💶 {t('fi_title')}</h1><Notice>{t('fi_owner_only')}</Notice></div>;
  const x = s.data;
  const q = `from=${per.from}&to=${per.to}`;
  const periods: Period[] = start === 1 ? ['month', 'year', 'custom'] : ['month', 'year', 'campaign', 'custom'];
  return (
    <div className="stack">
      <div className="row between wrap"><h1>💶 {t('fi_title')}</h1><button className="btn primary" onClick={() => setEdit(null)}>＋ {t('fi_new_short')}</button></div>
      <div className="seg-tabs nt-seg" role="tablist" aria-label={t('fi_title')}>
        {(['result', 'lots'] as const).map((k) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setSp(k === 'lots' ? { vue: 'lots' } : {}, { replace: true })}>{t(`mg_view.${k}`)}</button>)}
      </div>
      <div className="fi-periods" role="tablist" aria-label={t('fi_period')}>
        {periods.map((k) => <button key={k} role="tab" aria-selected={p === k} className={p === k ? 'on' : ''} onClick={() => setP(k)}>{t(`fi_period.${k}`, { y: todayIso().slice(0, 4) })}</button>)}
      </div>
      {p === 'custom' && (
        <div className="grid2">
          <Field label={t('fi_from')}><input type="date" value={custom.from} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} /></Field>
          <Field label={t('fi_to')}><input type="date" value={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} /></Field>
        </div>
      )}
      {view === 'lots' && <LotsView from={per.from} to={per.to} />}
      {view === 'result' && x && (
        <div className="inv-entry">
          <button type="button" className="inv-cta" onClick={() => setReader({})}>
            <span className="inv-cta-ic" aria-hidden>📸</span>
            <span><b>{t('invr_title')}</b><small>{t('invr_cta_sub')}</small></span>
          </button>
          {(inv.data?.receipts_to_read ?? 0) > 0 && <button type="button" className="btn" onClick={() => setReread(true)}>{t('invr_reread', { n: inv.data!.receipts_to_read })}</button>}
        </div>
      )}
      <ErrorMsg error={s.error} />
      {view === 'result' && !x && !s.error && <Loading />}
      {view === 'result' && x && (
        <div className="home-grid">
          <div className="home-col">
            <section className="hero fi-hero" aria-label={t('fi_result')}>
              <small className="fi-hero-l">{t('fi_result_of', { from: d(per.from), to: d(per.to) })}</small>
              <div className={`fi-big ${x.totals.result >= 0 ? 'pos' : 'neg'}`}>{x.totals.result >= 0 ? '+' : '−'} {eur(Math.abs(x.totals.result))}</div>
              <div className="fi-two">
                <div><small>{t('fi_income')}</small><b>{eur(x.totals.income)}</b><div className="fi-bar"><i className="income" style={{ width: `${(x.totals.income / Math.max(1, x.totals.income, x.totals.expense)) * 100}%` }} /></div></div>
                <div><small>{t('fi_expense')}</small><b>{eur(x.totals.expense)}</b><div className="fi-bar"><i className="expense" style={{ width: `${(x.totals.expense / Math.max(1, x.totals.income, x.totals.expense)) * 100}%` }} /></div></div>
              </div>
            </section>
            <div className="fi-tiles">
              <div className="fi-tile"><small>{t('fi_cost_kg')}</small><b>{x.indicators.cost_per_kg === null ? '—' : `${num(x.indicators.cost_per_kg, 2)} €`}</b><em>{t('fi_cost_kg_sub')}</em></div>
              <div className="fi-tile"><small>{t('fi_price_kg')}</small><b>{x.indicators.price_per_kg === null ? '—' : `${num(x.indicators.price_per_kg, 2)} €`}</b><em>{t('fi_price_kg_sub', { kg: num(x.sales.kg, 0), n: x.sales.kg_known, total: x.sales.animals })}</em></div>
              <div className="fi-tile"><small>{t('fi_per_female')}</small><b>{eur(x.indicators.cost_per_female)}</b><em>{t('fi_females', { n: x.indicators.females })}</em></div>
              <div className="fi-tile"><small>{t('fi_per_sold')}</small><b>{x.indicators.margin_per_sold === null ? '—' : `${x.indicators.margin_per_sold >= 0 ? '+' : '−'} ${eur(Math.abs(x.indicators.margin_per_sold))}`}</b><em>{t('fi_sold', { n: x.sales.animals })}</em></div>
            </div>
            {x.indicators.cost_per_kg !== null && <div className="fi-note"><small>{t('fi_breakeven')}</small><b>{t('fi_breakeven_txt', { v: num(x.indicators.cost_per_kg, 2) })}</b></div>}
            {x.sales.animals > x.sales.kg_known && <p className="small muted" style={{ margin: 0 }}>{t('fi_kg_unknown', { n: x.sales.animals - x.sales.kg_known })}</p>}
            {x.unpriced_stock > 0 && <Notice kind="warn">{t('fi_unpriced', { n: x.unpriced_stock })} <Link to="/stock">{t('nav_stock')} →</Link></Notice>}
            {x.months.length > 1 && <MonthChart months={x.months} />}
            {x.totals.vat_recoverable > 0 && <p className="small muted" style={{ margin: 0 }}>{t('fi_vat_total', { v: eur(x.totals.vat_recoverable, 2) })}</p>}
          </div>
          <div className="home-col">
            <Card title={<span className="row between nowrap" style={{ width: '100%' }}><span>{t('fi_expense')}</span><span className="fi-neg">{eur(x.totals.expense)}</span></span>}>
              <CatList kind="expense" cats={x.expense_categories} total={x.totals.expense} per={per} onEdit={(id) => setEdit(id)} />
            </Card>
            <Card title={<span className="row between nowrap" style={{ width: '100%' }}><span>{t('fi_income')}</span><span className="fi-pos">{eur(x.totals.income)}</span></span>}>
              <CatList kind="income" cats={x.income_categories} total={x.totals.income} per={per} onEdit={(id) => setEdit(id)} />
            </Card>
            <Card title={t('fi_recent')}>
              {x.recent.length ? <ul className="fi-ops">{x.recent.map((o: Op) => <OpRow key={o.id} o={o} onEdit={(id) => setEdit(id)} />)}</ul> : <p className="muted" style={{ margin: 0 }}>{t('fi_empty')}</p>}
            </Card>
            <div className="row">
              <button className="btn" onClick={() => downloadUrl(`/api/farms/${farm.id}/finance/export.csv?${q}`)}>⬇ {t('fi_export_csv')}</button>
              <button className="btn" onClick={() => downloadUrl(`/api/farms/${farm.id}/finance/export.pdf?${q}`)}>⬇ {t('fi_export_pdf')}</button>
            </div>
            <p className="small muted" style={{ margin: 0 }}>{t('fi_auto_hint')}</p>
            {x.settings.can_manage && <Settings s={x.settings} onSaved={() => s.reload()} />}
          </div>
        </div>
      )}
      {reread && <ReceiptsToRead onClose={() => setReread(false)} onPick={(id) => { setReread(false); setReader({ entry: id }); }} />}
      {reader && <InvoiceReader entryId={reader.entry} available={inv.data?.available ?? true} onClose={() => setReader(null)} onSaved={() => { setReader(null); s.reload(); inv.reload(); }} />}
      {edit !== false && <EntryForm id={edit} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); s.reload(); }} />}
    </div>
  );
}

