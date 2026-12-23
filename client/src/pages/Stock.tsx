import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { del, post, put, todayIso } from '../api';
import { useApp } from '../state';
import { Card, ErrorMsg, Field, Loading, Modal, Notice, numOrNull, strOrNull, useLoad, useSubmit } from '../components/ui';
import { Icon } from '../components/Icon';
import { AlimTabs } from '../components/AlimTabs';
import { useUndo } from '../components/Undo';

export const PRODUCT_CATEGORIES = ['hay', 'grain', 'feed', 'mineral', 'bedding', 'health', 'other'] as const;
const STATUS_CHIP: Record<string, string> = { ok: 'ok', order: 'warn', empty: 'err', unknown: '' };

/** Formulaire d'article de stock (création ou modification). */
function ItemForm({ initial, products, onDone, onCancel }: { initial?: any; products: any[]; onDone: () => void; onCancel: () => void }) {
  const { t, farm } = useApp();
  const editing = !!initial;
  const s0 = (v: any) => (v === null || v === undefined ? '' : String(v));
  const [f, setF] = useState({
    name: s0(initial?.name), category: initial?.category ?? 'hay', unit: s0(initial?.unit), quantity: '', date: todayIso(),
    consumption_qty: s0(initial?.consumption_qty), consumption_days: s0(initial?.consumption_days),
    alert_units: s0(initial?.alert_units ?? 1), lead_days: s0(initial?.lead_days ?? 7), product_id: s0(initial?.product_id),
    unit_kg: initial?.unit_kg != null ? String(Number(initial.unit_kg)) : '',
  });
  const perKg = /^(kg|kilos?|kilogrammes?)$/i.test(f.unit.trim());
  const s = useSubmit(async () => {
    const body: any = {
      name: f.name.trim(), category: f.category, unit: f.unit.trim(), consumption_qty: numOrNull(f.consumption_qty), consumption_days: numOrNull(f.consumption_days),
      alert_units: numOrNull(f.alert_units) ?? 1, lead_days: Math.round(numOrNull(f.lead_days) ?? 7), product_id: strOrNull(f.product_id),
      // en kg, le poids d'une unité n'a pas de sens : on l'efface
      unit_kg: perKg ? null : numOrNull(f.unit_kg),
    };
    if (editing) await put(`/farms/${farm!.id}/stock/${initial.id}`, body);
    else await post(`/farms/${farm!.id}/stock`, { ...body, quantity: numOrNull(f.quantity) ?? 0, date: f.date });
    onDone();
  });
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const pickProduct = (id: string) => {
    const p = products.find((x) => x.id === id);
    setF({ ...f, product_id: id, ...(p ? { unit: f.unit || p.unit, category: p.category, name: f.name || p.name, lead_days: String(p.delivery_days) } : {}) });
  };
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
      <div className="grid2">
        <Field label={t('stock_name')} required><input required maxLength={120} value={f.name} onChange={up('name')} list="stock-names" /></Field>
        <Field label={t('category')}><select value={f.category} onChange={up('category')}>{PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{t(`pcat.${c}`)}</option>)}</select></Field>
        <Field label={t('stock_unit')} required><input required maxLength={30} value={f.unit} onChange={up('unit')} list="stock-units" /></Field>
        {!perKg && (
          <Field label={t('stock_unit_kg', { unit: f.unit.trim() || t('stock_unit_one') })} hint={t('stock_unit_kg_hint')}>
            <input type="number" min={0} max={10000} step="0.1" inputMode="decimal" value={f.unit_kg} onChange={up('unit_kg')} />
          </Field>
        )}
        {!editing && <Field label={t('stock_quantity')} required><input required type="number" min={0} step="0.5" inputMode="decimal" value={f.quantity} onChange={up('quantity')} /></Field>}
        {!editing && <Field label={t('stock_count_date')}><input type="date" max={todayIso()} value={f.date} onChange={up('date')} /></Field>}
      </div>
      <fieldset>
        <legend>{t('stock_consumption')}</legend>
        <div className="grid2">
          <Field label={t('stock_cons_qty')}><input type="number" min={0} step="0.5" inputMode="decimal" value={f.consumption_qty} onChange={up('consumption_qty')} /></Field>
          <Field label={t('stock_cons_days')}><input type="number" min={0} step="1" inputMode="numeric" value={f.consumption_days} onChange={up('consumption_days')} /></Field>
        </div>
        <p className="small muted" style={{ margin: '.4rem 0 0' }}>{t('stock_consumption_hint')}</p>
      </fieldset>
      <div className="grid2">
        <Field label={t('stock_alert_units')}><input type="number" min={0} step="0.5" value={f.alert_units} onChange={up('alert_units')} /></Field>
        <Field label={t('stock_lead_days')}><input type="number" min={0} max={120} value={f.lead_days} onChange={up('lead_days')} /></Field>
      </div>
      {products.length > 0 && (
        <Field label={t('stock_product')}>
          <select value={f.product_id} onChange={(e) => pickProduct(e.target.value)}>
            <option value="">—</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.supplier_name}</option>)}
          </select>
        </Field>
      )}
      <datalist id="stock-names">{['Foin', 'Grains', 'Granulés', 'Maïs', 'Tourteau', 'Pierre à lécher', 'Litière'].map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="stock-units">{['botte', 'sac', 'kg', 'balle ronde', 'bloc'].map((x) => <option key={x} value={x} />)}</datalist>
      <ErrorMsg error={s.error} />
      <div className="row"><button className="btn primary" disabled={s.busy}>{t('save')}</button><button type="button" className="btn" onClick={onCancel}>{t('cancel')}</button></div>
    </form>
  );
}

/** Saisie d'un mouvement : inventaire, entrée ou sortie. */
function MovementForm({ item, type, onDone }: { item: any; type: 'count' | 'in' | 'out'; onDone: () => void }) {
  const { t, farm } = useApp();
  const [f, setF] = useState({ quantity: '', date: todayIso(), note: '', price: item.unit_price !== null && item.unit_price !== undefined ? String(item.unit_price) : '' });
  const s = useSubmit(async () => {
    await post(`/farms/${farm!.id}/stock/${item.id}/movements`, { type, quantity: numOrNull(f.quantity) ?? 0, date: f.date, note: strOrNull(f.note),
      ...(type === 'in' ? { unit_price: numOrNull(f.price) } : {}) });
    onDone();
  });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
      <p className="small muted" style={{ margin: 0 }}>{t(`mvt_hint.${type}`)}</p>
      <div className="grid2">
        <Field label={`${t('shop_qty')} (${item.unit})`} required><input required autoFocus type="number" min={0} step="0.5" inputMode="decimal" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></Field>
        <Field label={t('date')}><input type="date" max={todayIso()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      </div>
      {type === 'in' && (
        <Field label={t('stock_unit_price', { unit: item.unit })} hint={t('stock_unit_price_hint')}>
          <input type="number" min={0} step="0.01" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
        </Field>
      )}
      <Field label={`${t('note')} (${t('optional')})`}><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <ErrorMsg error={s.error} />
      <button className="btn primary block" disabled={s.busy}>{t('save')}</button>
    </form>
  );
}

function History({ item }: { item: any }) {
  const { t, farm, d, num } = useApp();
  const h = useLoad<any[]>(`/farms/${farm!.id}/stock/${item.id}/movements`);
  if (!h.data) return <Loading />;
  return (
    <ul className="list small">{h.data.map((m) => (
      <li key={m.id} className="row between"><span>{d(m.date)} · <b>{t(`mvt.${m.type}`)}</b>{m.note ? ` · ${m.note}` : ''}<span className="muted"> · {m.author_name ?? '—'}</span>
        {m.type === 'in' && m.unit_price != null && <span className="muted" style={{ display: 'block' }}>{m.unit_price_ht != null
          ? t('hist_price_ht', { ht: num(Number(m.unit_price_ht), 2), rate: num(Number(m.vat_rate), 1), ttc: num(Number(m.unit_price), 2), unit: item.unit })
          : t('hist_price', { ttc: num(Number(m.unit_price), 2), unit: item.unit })}</span>}</span><b className="num">{m.type === 'out' ? '−' : m.type === 'in' ? '+' : '='}{num(m.quantity, 2)}</b></li>
    ))}</ul>
  );
}

export const CAT_EMOJI: Record<string, string> = { hay: '🌾', grain: '🌽', feed: '🫘', mineral: '🧂', bedding: '🛖', health: '💊', other: '📦' };
const BUY_CATS = ['hay', 'feed', 'grain', 'mineral', 'bedding'] as const;
const UNIT_EN: Record<string, string> = { 'petite botte': 'small bale', 'balle ronde': 'round bale', 'balle carrée': 'square bale', balle: 'bale', sac: 'bag', 'big bag': 'big bag', kg: 'kg', pierre: 'block', 'pièce': 'piece', bloc: 'block', seau: 'bucket' };
const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const SUPPLIERS_KEY = 'carnet.suppliers';
function lastSuppliers(): string[] { try { const v = JSON.parse(localStorage.getItem(SUPPLIERS_KEY) ?? '[]'); return Array.isArray(v) ? v.slice(0, 6) : []; } catch { return []; } }
function rememberSupplier(name: string) { if (!name) return; try { localStorage.setItem(SUPPLIERS_KEY, JSON.stringify([name, ...lastSuppliers().filter((x) => x !== name)].slice(0, 6))); } catch { /* */ } }

const PRICE_KEY = 'carnet.priceMode';
const VAT_KEY = 'carnet.vatRate';
export const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
export const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* */ } };
/** Taux de TVA proposés selon le territoire (simple raccourci de saisie : le taux reste choisi par l'éleveur, comme sur sa facture). */
export function vatChoices(territory?: string | null): number[] {
  const tc = (territory ?? '').toUpperCase();
  if (['MQ', 'GP', 'RE'].includes(tc)) return [2.1, 8.5];
  if (['GF', 'YT'].includes(tc)) return [0];
  if (!tc || tc === 'FR' || /^\d/.test(tc)) return [5.5, 10, 20];
  return [];
}
const r2 = (x: number) => Math.round(x * 100) / 100;

type Feed = { code: string; category: string; name_fr: string; name_en: string; units: { unit: string; kg: number }[]; region: string | null };
type Pick = { kind: 'item'; item: any } | { kind: 'feed'; feed: Feed } | { kind: 'free'; name: string };

/** Fiche « J'ai acheté » : achat fait hors boutique (coopérative, voisin, négoce…), choisi dans mes articles ou le catalogue des aliments. */
export function PurchaseSheet({ items, initial, onDone }: { items: any[]; initial?: any; onDone: () => void }) {
  const { t, farm, lang, num } = useApp();
  const feeds = useLoad<Feed[]>('/ref/feeds');
  const [pick, setPick] = useState<Pick | null>(initial ? { kind: 'item', item: initial } : null);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>(items.length ? 'mine' : 'hay');
  const [unitIx, setUnitIx] = useState(0);
  const [f, setF] = useState({ qty: '1', price: '', supplier: '', date: todayIso(), category: 'hay', unit: '', kg: '' });
  const [mode, setMode] = useState<'ht' | 'ttc'>(lsGet(PRICE_KEY) === 'ttc' ? 'ttc' : 'ht');
  const lastRate = (it?: any) => (it?.vat_rate != null ? String(Number(it.vat_rate)) : lsGet(VAT_KEY) ?? '');
  const [rate, setRate] = useState(lastRate(initial));
  const rates = vatChoices(farm?.territory_code);
  const feedName = (x: Feed) => (lang === 'en' ? x.name_en : x.name_fr);
  const unitLabel = (u: string) => (lang === 'en' ? UNIT_EN[u] ?? u : u);
  const dom = /^(9[78]|MQ|GP|GF|RE|YT)/i.test(farm?.territory_code ?? '') ;
  const all = (feeds.data ?? []).slice().sort((a, b) => (dom ? Number(b.region === 'dom') - Number(a.region === 'dom') : Number(a.region === 'dom') - Number(b.region === 'dom')));
  const ownByCode = new Map(items.filter((i) => i.catalog_code).map((i) => [i.catalog_code, i]));
  const choose = (p: Pick) => {
    if (p.kind === 'feed' && ownByCode.has(p.feed.code)) p = { kind: 'item', item: ownByCode.get(p.feed.code) };
    setPick(p); setUnitIx(0);
    setF((x) => ({ ...x, price: '', category: p.kind === 'feed' ? p.feed.category : x.category }));
    if (p.kind === 'item') setRate(lastRate(p.item));
  };
  const s = useSubmit(async () => {
    const qty = numOrNull(f.qty) ?? 0;
    const price = numOrNull(f.price);
    const vat = numOrNull(rate);
    // facture HT : le serveur calcule le TTC (prix payé) à partir du HT et du taux
    const priceBody = price === null ? { unit_price: null } : mode === 'ht' ? { unit_price_ht: price, vat_rate: vat } : { unit_price: price };
    const supplier = f.supplier.trim();
    if (pick!.kind === 'item') {
      await post(`/farms/${farm!.id}/stock/${pick!.item.id}/movements`, { type: 'in', quantity: qty, date: f.date, ...priceBody, note: supplier ? `Achat · ${supplier}` : 'Achat' });
    } else {
      const u = pick!.kind === 'feed' ? pick!.feed.units[unitIx] : null;
      await post(`/farms/${farm!.id}/stock`, {
        name: pick!.kind === 'feed' ? feedName(pick!.feed) : pick!.name, category: pick!.kind === 'feed' ? pick!.feed.category : f.category,
        unit: u ? unitLabel(u.unit) : f.unit.trim(), unit_kg: u ? u.kg : numOrNull(f.kg), ...priceBody, catalog_code: pick!.kind === 'feed' ? pick!.feed.code : null,
        quantity: qty, date: f.date, alert_units: 1, lead_days: 7, purchase: { supplier: supplier || null },
      });
    }
    rememberSupplier(supplier);
    lsSet(PRICE_KEY, mode);
    if (mode === 'ht' && vat !== null) lsSet(VAT_KEY, String(vat));
    onDone();
  });

  if (!pick) {
    const nq = fold(q.trim());
    const mine = items.filter((i) => !nq || fold(i.name).includes(nq));
    const cat2 = all.filter((x) => !ownByCode.has(x.code) && (nq ? fold(`${x.name_fr} ${x.name_en}`).includes(nq) : x.category === cat));
    const showMine = nq ? mine : cat === 'mine' ? mine : [];
    return (
      <div className="stack">
        <input className="buy-search" type="search" autoFocus placeholder={t('al_buy_search')} aria-label={t('al_buy_search')} value={q} onChange={(e) => setQ(e.target.value)} />
        {!nq && (
          <div className="segmented buy-chips" role="group" aria-label={t('category')}>
            {items.length > 0 && <button type="button" className={cat === 'mine' ? 'on' : ''} onClick={() => setCat('mine')}>{t('al_mine')}</button>}
            {BUY_CATS.map((c) => <button key={c} type="button" className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{CAT_EMOJI[c]} {t(`al_cat.${c}`)}</button>)}
          </div>
        )}
        <ErrorMsg error={feeds.error} />
        <ul className="buy-list">
          {showMine.map((i) => (
            <li key={i.id}><button type="button" onClick={() => choose({ kind: 'item', item: i })}><span className="st-ic" aria-hidden>{CAT_EMOJI[i.category]}</span><span style={{ flex: 1, minWidth: 0 }}><b>{i.name}</b><small>{t('al_in_stock', { qty: i.estimate?.estimated == null ? '—' : num(i.estimate.estimated, 1), unit: i.unit })}</small></span><Icon name="chev" size={18} /></button></li>
          ))}
          {(nq || cat !== 'mine') && cat2.map((x) => (
            <li key={x.code}><button type="button" onClick={() => choose({ kind: 'feed', feed: x })}><span className="st-ic" aria-hidden>{CAT_EMOJI[x.category]}</span><span style={{ flex: 1, minWidth: 0 }}><b>{feedName(x)}</b><small>{x.units.filter((u) => u.unit !== 'kg').map((u) => `${unitLabel(u.unit)} ≈ ${num(u.kg, 0)} kg`).join(' · ') || 'kg'}{x.region === 'dom' ? ` · ${t('al_dom')}` : ''}</small></span><Icon name="plus" size={18} /></button></li>
          ))}
          {nq && <li><button type="button" onClick={() => choose({ kind: 'free', name: q.trim() })}><span className="st-ic" aria-hidden>✏️</span><span style={{ flex: 1 }}><b>{t('al_other', { name: q.trim() })}</b><small>{t('al_other_hint')}</small></span></button></li>}
          {!nq && cat === 'mine' && !mine.length && <li className="muted small">{t('stock_empty_list')}</li>}
        </ul>
        <p className="small muted" style={{ margin: 0 }}>{t('al_catalog_note')}</p>
      </div>
    );
  }

  const isItem = pick.kind === 'item';
  const units = pick.kind === 'feed' ? pick.feed.units : [];
  const unitName = isItem ? pick.item.unit : pick.kind === 'feed' ? unitLabel(units[unitIx]?.unit ?? 'kg') : f.unit || '…';
  const qty = numOrNull(f.qty) ?? 0;
  const price = numOrNull(f.price);
  const step = (d: number) => setF({ ...f, qty: String(Math.max(0, Math.round((qty + d) * 10) / 10)) });
  const kgPer = isItem ? Number(pick.item.unit_kg) || null : pick.kind === 'feed' ? units[unitIx]?.kg : numOrNull(f.kg);
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
      <div className="buy-pick">
        <span className="st-ic" aria-hidden style={{ fontSize: '1.4rem' }}>{CAT_EMOJI[isItem ? pick.item.category : pick.kind === 'feed' ? pick.feed.category : f.category]}</span>
        <b>{isItem ? pick.item.name : pick.kind === 'feed' ? feedName(pick.feed) : pick.name}{!isItem && <small className="muted" style={{ display: 'block', fontWeight: 500 }}>{t('al_new_item')}</small>}</b>
        {!initial && <button type="button" className="btn small ghost" onClick={() => setPick(null)}>{t('al_change')}</button>}
      </div>
      {pick.kind === 'feed' && units.length > 1 && (
        <div className="field"><span className="field-label">{t('al_packaging')}</span>
          <div className="segmented" role="group">{units.map((u, i) => <button key={u.unit} type="button" className={unitIx === i ? 'on' : ''} onClick={() => setUnitIx(i)}>{unitLabel(u.unit)}{u.unit !== 'kg' ? ` · ${num(u.kg, 0)} kg` : ''}</button>)}</div>
        </div>
      )}
      {pick.kind === 'free' && (
        <div className="grid2">
          <Field label={t('category')}><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{PRODUCT_CATEGORIES.map((c) => <option key={c} value={c}>{t(`pcat.${c}`)}</option>)}</select></Field>
          <Field label={t('stock_unit')} required><input required maxLength={30} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} list="stock-units" /></Field>
          <Field label={t('al_unit_kg')}><input type="number" min={0} step="0.1" inputMode="decimal" value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} /></Field>
          <datalist id="stock-units">{['botte', 'sac', 'kg', 'balle ronde', 'bloc', 'seau'].map((x) => <option key={x} value={x} />)}</datalist>
        </div>
      )}
      <div className="field"><span className="field-label">{t('al_how_many', { unit: unitName })}<span className="req" aria-hidden> *</span></span>
        <div className="stepper">
          <button type="button" aria-label="−1" onClick={() => step(-1)}>−</button>
          <input required type="number" min={0.1} step="any" inputMode="decimal" aria-label={t('shop_qty')} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />
          <button type="button" aria-label="+1" onClick={() => step(1)}>+</button>
        </div>
        {kgPer && kgPer !== 1 && qty > 0 ? <span className="small muted">≈ {num(qty * kgPer, 0)} kg</span> : null}
      </div>
      <div className="grid2">
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <span className="field-label">{t('al_invoice_price')}</span>
          <div className="segmented" role="group" aria-label={t('al_invoice_price')}>
            {(['ht', 'ttc'] as const).map((m) => <button key={m} type="button" className={mode === m ? 'on' : ''} aria-pressed={mode === m} onClick={() => setMode(m)}>{t(`al_mode.${m}`)}</button>)}
          </div>
        </div>
        <Field label={t(mode === 'ht' ? 'al_price_ht' : 'al_price_ttc', { unit: unitName })} hint={t('al_price_hint')}><input type="number" min={0} step="0.01" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
        {mode === 'ht' && (
          <div className="field">
            <span className="field-label">{t('al_vat')}{price !== null && <span className="req" aria-hidden> *</span>}</span>
            <div className="row" style={{ gap: '.35rem', flexWrap: 'wrap' }}>
              {rates.length > 0 && <div className="segmented" role="group" aria-label={t('al_vat')}>{rates.map((r) => <button key={r} type="button" className={numOrNull(rate) === r ? 'on' : ''} aria-pressed={numOrNull(rate) === r} onClick={() => setRate(String(r))}>{num(r, 1)} %</button>)}</div>}
              <label className="vat-other"><span className="sr-only">{t('al_vat_other')}</span>
                <input type="number" min={0} max={30} step="0.1" inputMode="decimal" placeholder={t('al_vat_other')} aria-label={t('al_vat_other')} required={price !== null && numOrNull(rate) === null} value={rates.includes(numOrNull(rate) ?? -1) ? '' : rate} onChange={(e) => setRate(e.target.value)} /> %</label>
            </div>
          </div>
        )}
        <Field label={`${t('al_bought_at')} (${t('optional')})`}><input maxLength={100} value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} list="buy-suppliers" placeholder={t('al_bought_at_ph')} /></Field>
        <Field label={t('date')}><input type="date" max={todayIso()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      </div>
      <datalist id="buy-suppliers">{lastSuppliers().map((x) => <option key={x} value={x} />)}</datalist>
      {price !== null && qty > 0 && (mode === 'ht' ? (
        <div className="buy-total vat">
          <span>{t('al_total_ht')}</span><span className="num">{num(r2(qty * price), 2)} €</span>
          <span>{t('al_vat_amount', { rate: numOrNull(rate) === null ? '…' : num(numOrNull(rate)!, 1) })}</span><span className="num">{numOrNull(rate) === null ? '—' : `${num(r2(qty * price * numOrNull(rate)! / 100), 2)} €`}</span>
          <b>{t('al_total_ttc')}</b><b className="num">{numOrNull(rate) === null ? '—' : `${num(r2(qty * price) + r2(qty * price * numOrNull(rate)! / 100), 2)} €`}</b>
        </div>
      ) : <div className="buy-total"><span>{t('al_total_ttc')}</span><b className="num">{num(qty * price, 2)} €</b></div>)}
      <ErrorMsg error={s.error} />
      <button className="btn primary block" disabled={s.busy || qty <= 0}><Icon name="check" size={18} />{t('al_buy_save', { qty: num(qty, 1), unit: unitName })}</button>
    </form>
  );
}

export function Stock() {
  const { t, farm, d, num } = useApp();
  const [params] = useSearchParams();
  const list = useLoad<any[]>(farm ? `/farms/${farm.id}/stock` : null);
  const products = useLoad<any[]>(farm ? `/shop/products?farm=${farm.id}` : null);
  const [adding, setAdding] = useState(false);
  const [buy, setBuy] = useState<{ item?: any } | null>(null);
  const [openId, setOpenId] = useState<string | null | undefined>(params.get('item') ?? undefined);
  const [edit, setEdit] = useState<any | null>(null);
  const [mv, setMv] = useState<{ item: any; type: 'count' | 'in' | 'out' } | null>(null);
  const [hist, setHist] = useState<any | null>(null);
  const [done, setDone] = useState(false);
  const undo = useUndo();
  // « Je n'en utilise plus » : retiré de la liste (plus de rappel de commande), « Annuler » le remet
  const archive = useSubmit(async (it: any) => {
    const fid = farm!.id;
    await del(`/farms/${fid}/stock/${it.id}`);
    list.reload();
    undo({ title: t('al_retired', { name: it.name }), sub: t('al_retired_sub'), undo: async () => { await post(`/farms/${fid}/stock/${it.id}/restore`); list.reload(); } });
  });
  if (!farm) return null;
  const canWrite = farm.role !== 'referent' && farm.role !== 'vet';
  const prods = products.data ?? [];
  const items = list.data ?? [];
  const alerts = items.filter((i) => i.estimate.status === 'order' || i.estimate.status === 'empty');
  // ouvert par défaut : l'article demandé (lien d'alerte) sinon le premier à commander
  const open = openId === undefined ? alerts[0]?.id ?? null : openId;
  const summary = (it: any) => {
    const e = it.estimate;
    const qty = e.estimated === null ? '—' : `${num(e.estimated, 1)} ${it.unit}`;
    return e.days_left !== null ? `${qty} · ${t('stock_days_left', { n: num(e.days_left, 0) })}` : qty;
  };
  return (
    <div className="stack">
      <AlimTabs alerts={list.data ? alerts.length : undefined} />
      {canWrite && <button className="btn primary buy-cta" onClick={() => { setDone(false); setBuy({}); }}><Icon name="plus" size={20} />{t('al_buy')}</button>}
      {done && <Notice kind="ok">{t('al_buy_done')}</Notice>}
      <div className="row between wrap" style={{ gap: '.4rem' }}>
        <span className="small muted">{t('al_n_items', { n: items.length })}</span>
        {canWrite && !adding && <button className="btn small ghost" onClick={() => setAdding(true)}><Icon name="box" size={16} />{t('al_add_existing')}</button>}
      </div>
      {adding && <Card title={t('al_add_existing')}><ItemForm products={prods} onDone={() => { setAdding(false); list.reload(); }} onCancel={() => setAdding(false)} /></Card>}
      <ErrorMsg error={list.error || archive.error} />
      {list.loading && !list.data ? <Loading /> : !items.length ? (!adding && <Notice>{t('al_empty')}</Notice>) : (
        <div className="st-list">
          {items.map((it) => {
            const e = it.estimate;
            const horizon = Math.max(30, it.lead_days * 3);
            const isOpen = open === it.id;
            const rate = it.consumption_qty ? t('stock_consumption_line', { qty: num(it.consumption_qty, 2), unit: it.unit, days: num(it.consumption_days, 0) })
              : it.plan_rate_per_day ? t('al_rate_plan', { qty: num(Number(it.plan_rate_per_day), 2), unit: it.unit }) : null;
            return (
              <div key={it.id} className={`st-row ${STATUS_CHIP[e.status]}`} data-testid="stock-row">
                <button type="button" className="st-sum" aria-expanded={isOpen} onClick={() => setOpenId(isOpen ? null : it.id)}>
                  <span className="st-ic" aria-hidden>{CAT_EMOJI[it.category] ?? '📦'}</span>
                  <span className="st-main"><b>{it.name}</b><small>{summary(it)}</small></span>
                  <span className={`chip ${STATUS_CHIP[e.status]}`}>{t(`al_st.${e.status}`)}</span>
                </button>
                {isOpen && (
                  <div className="st-body">
                    {e.days_left !== null ? (
                      <>
                        <div className="meter" style={{ background: 'var(--primary-softer)' }}><span style={{ width: `${Math.min(100, (e.days_left / horizon) * 100)}%`, background: e.status === 'ok' ? 'var(--primary-bright)' : e.status === 'order' ? 'var(--mango)' : 'var(--danger)' }} /></div>
                        <p className="small" style={{ margin: 0 }}>{t('stock_rupture', { date: d(e.rupture_date) })}{e.status !== 'empty' ? ` · ${t('stock_order_by', { date: d(e.order_by) }).toLowerCase()}` : ''}</p>
                      </>
                    ) : <p className="small muted" style={{ margin: 0 }}>{t('stock_no_rate')}</p>}
                    <div className="row between" style={{ gap: '.4rem', flexWrap: 'nowrap', alignItems: 'center' }}>
                      <p className="small muted" style={{ margin: 0, minWidth: 0 }}>{[t(`pcat.${it.category}`), it.product?.supplier, rate, it.unit_price != null ? t('hist_price', { ttc: num(Number(it.unit_price), 2), unit: it.unit }) : null].filter(Boolean).join(' · ')}</p>
                      <span className="row" style={{ gap: '.3rem', flexWrap: 'nowrap' }}>
                        {canWrite && <button className="icon-btn small" aria-label={t('edit')} onClick={() => setEdit(it)}><Icon name="edit" size={16} /></button>}
                        <button className="icon-btn small" aria-label={t('stock_history')} onClick={() => setHist(it)}><Icon name="list" size={16} /></button>
                      </span>
                    </div>
                    {canWrite && (
                      <div className="st-actions">
                        <button className="btn small primary" onClick={() => { setDone(false); setBuy({ item: it }); }}><Icon name="plus" size={16} />{t('al_buy')}</button>
                        <button className="btn small" onClick={() => setMv({ item: it, type: 'count' })}>{t('al_count')}</button>
                        <button className="btn small" onClick={() => setMv({ item: it, type: 'out' })}>{t('al_out')}</button>
                        <Link className="btn small" to={it.product_id ? `/boutique?product=${it.product_id}` : `/boutique?category=${it.category}`}><Icon name="cart" size={16} />{t('stock_order_btn')}</Link>
                      </div>
                    )}
                    {canWrite && (e.status === 'empty'
                      ? <div className="st-retire">
                          <span className="small">{t('al_retire_q')}</span>
                          <button type="button" className="btn small" disabled={archive.busy} onClick={() => archive.run(it)}><Icon name="trash" size={16} />{t('al_retire')}</button>
                        </div>
                      : <button type="button" className="btn ghost small st-retire-link" disabled={archive.busy} onClick={() => { if (window.confirm(t('al_retire_confirm', { name: it.name }))) archive.run(it); }}><Icon name="trash" size={16} />{t('al_retire')}</button>)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>{t('stock_intro')}</p>
      {buy && <Modal title={buy.item ? `${t('al_buy')} — ${buy.item.name}` : t('al_buy')} onClose={() => setBuy(null)}><PurchaseSheet items={items} initial={buy.item} onDone={() => { setBuy(null); setDone(true); list.reload(); }} /></Modal>}
      {mv && <Modal title={`${t(`mvt.${mv.type}`)} — ${mv.item.name}`} onClose={() => setMv(null)}><MovementForm item={mv.item} type={mv.type} onDone={() => { setMv(null); list.reload(); }} /></Modal>}
      {edit && (
        <Modal title={`${t('edit')} — ${edit.name}`} onClose={() => setEdit(null)}>
          <ItemForm initial={edit} products={prods} onDone={() => { setEdit(null); list.reload(); }} onCancel={() => setEdit(null)} />
          <button className="btn danger small" style={{ marginTop: '1rem' }} onClick={() => { if (window.confirm(`${t('stock_archive')} ?`)) { archive.run(edit); setEdit(null); } }}><Icon name="trash" size={16} />{t('stock_archive')}</button>
        </Modal>
      )}
      {hist && <Modal title={`${t('stock_history')} — ${hist.name}`} onClose={() => setHist(null)}><History item={hist} /></Modal>}
    </div>
  );
}
