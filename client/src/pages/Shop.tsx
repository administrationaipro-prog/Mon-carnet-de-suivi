import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { post } from '../api';
import { useApp } from '../state';
import { ErrorMsg, Loading, Modal, Notice, useLoad, useSubmit } from '../components/ui';
import { Icon } from '../components/Icon';
import { PRODUCT_CATEGORIES } from './Stock';
import { AlimTabs } from '../components/AlimTabs';
import { unitWord } from '../lib/units';
import { HayImportCard } from '../components/HayImport';

/** Quantité proposée : de quoi tenir environ 30 jours après la livraison, au rythme des rations (estimation). */
const COVER_DAYS = 30;
const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const words = (x: string) => new Set(fold(x).split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
const iso = (v: any): string | null => (v == null ? null : String(v).slice(0, 10));

export type StockLink = { linked: any | null; candidate: any | null; others: any[] };

/** Article du stock correspondant à un produit : déjà lié, ou même nom (au moins deux mots en commun), ou de la même catégorie. */
export function stockLink(p: any, items: any[], prefId?: string | null): StockLink {
  const linked = items.find((i) => i.product_id === p.id) ?? null;
  if (linked) return { linked, candidate: null, others: [] };
  const free = items.filter((i) => !i.product_id && i.category === p.category);
  const pw = words(p.name);
  // article venu du Stock (« Commander dans la boutique ») : c'est lui qu'on propose de relier
  const candidate = free.find((i) => i.id === prefId) ?? free.find((i) => fold(i.name) === fold(p.name))
    ?? free.find((i) => [...words(i.name)].filter((w) => pw.has(w)).length >= Math.min(2, pw.size)) ?? null;
  return { linked: null, candidate, others: free.filter((i) => i !== candidate) };
}

/** Consommation par jour dans l'unité du produit (seulement si l'article du stock est compté dans la même unité). */
function ratePerDay(p: any, item: any | null): number | null {
  const r = item?.estimate?.rate_per_day;
  if (!item || !r || r <= 0 || fold(item.unit) !== fold(p.unit)) return null;
  return r;
}

function useFmt() {
  const { lang, num } = useApp();
  const loc = lang === 'en' ? 'en-GB' : 'fr-FR';
  const day = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
    new Date(d + 'T12:00:00Z').toLocaleDateString(loc, { ...o, timeZone: 'UTC' });
  const eur = (v: number) => `${v.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
  const qty = (v: number, unit: string) => `${num(v, Number.isInteger(v) ? 0 : 1)} ${unitWord(unit, v)}`;
  // jours de livraison : « le samedi », « mar. et ven. », « tous les jours »
  const weekdays = (ws: number[] | null | undefined) => {
    const xs = [...new Set((ws ?? []).map(Number))].sort();
    const name = (w: number, style: 'long' | 'short') => new Date(Date.UTC(2024, 0, w, 12)).toLocaleDateString(loc, { weekday: style, timeZone: 'UTC' });
    if (!xs.length || xs.length === 7) return lang === 'en' ? 'any day' : 'tous les jours';
    if (xs.length === 1) return lang === 'en' ? `on ${name(xs[0], 'long')}s` : `le ${name(xs[0], 'long')}`;
    const s = xs.map((w) => name(w, 'short'));
    return `${s.slice(0, -1).join(', ')} ${lang === 'en' ? 'and' : 'et'} ${s[s.length - 1]}`;
  };
  return { day, eur, qty, weekdays };
}

function Steps({ o }: { o: any }) {
  const { t } = useApp();
  const { day } = useFmt();
  const conf = o.status === 'confirmed';
  const when = iso(o.planned_date) ?? iso(o.requested_date);
  const cells: [boolean, string][] = [
    [true, t('shop_st_requested', { date: day(iso(o.created_at)!, { day: 'numeric', month: 'short' }) })],
    [conf, conf ? t('ordst.confirmed') : t('shop_st_waiting')],
    [false, when ? t(o.planned_date ? 'shop_st_delivery' : 'shop_st_wished', { date: day(when) }) : t('shop_st_delivery_tbd')],
  ];
  return (
    <ol className="sh-steps" aria-label={t('shop_steps')}>
      {cells.map(([done, label], i) => <li key={i} className={done ? 'done' : ''}><span aria-hidden="true" /><small>{label}</small></li>)}
    </ol>
  );
}

function ProductSheet({ p, link, initialQty, canWrite, onDone }: { p: any; link: StockLink; initialQty?: number; canWrite: boolean; onDone: () => void }) {
  const { t, farm, num } = useApp();
  const { day, eur, qty: fq, weekdays } = useFmt();
  const item = link.linked ?? null;
  const [linkYes, setLinkYes] = useState(true);
  const [sel, setSel] = useState('');
  const chosenItem = item ?? (link.candidate ? (linkYes ? link.candidate : null) : link.others.find((i) => i.id === sel) ?? null);
  const rate = ratePerDay(p, chosenItem);
  const suggested = rate ? Math.max(1, Math.ceil(rate * COVER_DAYS)) : null;
  const max = Math.max(1, Number(p.remaining) || 1);
  const [q, setQ] = useState<number>(Math.min(max, initialQty ?? suggested ?? 1));
  const [typed, setTyped] = useState<string | null>(null);
  const farmerPicks = p.date_mode !== 'supplier' && (p.dates ?? []).length > 0;
  const dates: string[] = (p.dates ?? []).slice(0, 3);
  const [date, setDate] = useState<string | null>(farmerPicks ? dates[0] : null);
  const step = q >= 20 ? 5 : 1;
  const setQty = (v: number) => { setTyped(null); setQ(Math.min(max, Math.max(1, Math.round(v)))); };
  const s = useSubmit(async () => {
    const stock_item_id = item ? undefined : link.candidate ? (linkYes ? link.candidate.id : null) : (sel || undefined);
    await post(`/farms/${farm!.id}/orders`, { product_id: p.id, quantity: q, requested_date: date ?? undefined, ...(stock_item_id !== undefined ? { stock_item_id } : {}) });
    onDone();
  });
  const rupture = chosenItem?.estimate?.rupture_date as string | undefined;
  const gap = date && rupture && !chosenItem?.ordered_on && date > rupture ? daysBetween(rupture, date) : 0;
  const lastPrice = chosenItem?.unit_price != null ? Number(chosenItem.unit_price) : null;
  return (
    <div className="stack sh-sheet">
      <p className="muted" style={{ margin: 0 }}>{p.supplier_name} · {t('shop_delivers', { days: weekdays(p.delivery_weekdays) })}</p>
      <div className="sh-facts">
        <div><small>{t('shop_price')}</small><b>{p.price_eur != null ? eur(Number(p.price_eur)) : '—'}</b> / {p.unit}</div>
        <div><small>{t('shop_per_kg')}</small>{p.price_eur != null && p.unit_weight_kg ? <><b>{eur(Number(p.price_eur) / Number(p.unit_weight_kg))}</b> ({p.unit} {num(Number(p.unit_weight_kg), 0)} kg)</> : '—'}</div>
        <div><small>{t('shop_last_paid')}</small>{lastPrice != null ? <b>{eur(lastPrice)}</b> : '—'}</div>
        <div><small>{t('shop_available')}</small><b>{Number(p.remaining) > 0 ? t('shop_left', { n: p.remaining }) : t('shop_sold_out')}</b></div>
      </div>
      {p.description && <p className="small" style={{ margin: 0 }}>{p.description}</p>}

      {canWrite && Number(p.remaining) > 0 && (<>
        {!item && link.candidate && (
          <fieldset className="sh-box">
            <legend>{t('shop_is_yours', { name: link.candidate.name })}</legend>
            <label className={`sh-choice ${linkYes ? 'on' : ''}`}><input type="radio" name="link" checked={linkYes} onChange={() => setLinkYes(true)} />
              {t('shop_link_yes', { q: fq(Number(link.candidate.estimate?.estimated ?? 0), link.candidate.unit) })}</label>
            <label className={`sh-choice ${!linkYes ? 'on' : ''}`}><input type="radio" name="link" checked={!linkYes} onChange={() => setLinkYes(false)} />{t('shop_link_no')}</label>
            <small className="muted">{t('shop_link_once')}</small>
          </fieldset>
        )}
        {!item && !link.candidate && link.others.length > 0 && (
          <label className="field"><span>{t('shop_link_pick')}</span>
            <select value={sel} onChange={(e) => setSel(e.target.value)}>
              <option value="">{t('shop_link_new')}</option>
              {link.others.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select></label>
        )}

        <div className="sh-box">
          <div className="row between"><b>{t('shop_qty')}</b>{suggested && <small className="muted">{t('shop_suggested', { q: fq(suggested, p.unit) })}</small>}</div>
          <div className="sk-step">
            <button type="button" aria-label={t('shop_less', { n: step })} onClick={() => setQty(q - step)} disabled={q <= 1}>−</button>
            <input type="number" inputMode="numeric" min={1} max={max} aria-label={t('shop_qty')} value={typed ?? String(q)}
              onChange={(e) => setTyped(e.target.value)} onBlur={() => typed !== null && setQty(Number(typed) || 1)} />
            <button type="button" aria-label={t('shop_more', { n: step })} onClick={() => setQty(q + step)} disabled={q >= max}>+</button>
          </div>
          <small className="muted" style={{ textAlign: 'center' }}>{unitWord(p.unit, q)}{p.unit_weight_kg ? ` · ≈ ${num(q * Number(p.unit_weight_kg), 0)} kg` : ''}</small>
          {rate && <p className="sk-line info">{t('shop_lasts', { n: Math.round(q / rate), r: fq(Math.round(rate * 10) / 10, p.unit) })}{gap > 0 ? ` ${t('shop_gap', { date: day(date!), n: gap })}` : ''}</p>}
        </div>

        <div className="sh-box">
          <div className="row between"><b>{t(farmerPicks ? 'shop_wish' : 'shop_delivery_t')}</b><small className="muted">{weekdays(p.delivery_weekdays)}</small></div>
          {farmerPicks ? (
            <div className="sh-dates" role="radiogroup" aria-label={t('shop_wish')}>
              {dates.map((d, i) => (
                <button key={d} type="button" role="radio" aria-checked={date === d} className={date === d ? 'on' : ''} onClick={() => setDate(d)}>
                  <b>{day(d)}</b><small>{i === 0 ? t('shop_earliest') : '\u00a0'}</small>
                </button>
              ))}
            </div>
          ) : null}
          <small className="muted">{t(farmerPicks ? 'shop_wish_hint' : 'shop_supplier_sets', { n: p.delivery_days })}</small>
        </div>

        <ErrorMsg error={s.error} />
        <button className="btn primary sh-cta" disabled={s.busy} onClick={() => s.run()}>
          <span>{t('shop_reserve', { q: fq(q, p.unit), total: p.price_eur != null ? ` · ${eur(q * Number(p.price_eur))}` : '' })}</span>
          {date && <small>{t('shop_reserve_date', { date: day(date) })}</small>}
        </button>
        <p className="small muted" style={{ margin: 0, textAlign: 'center' }}>{t('shop_no_payment')}</p>
      </>)}
    </div>
  );
}

export function Shop() {
  const { t, farm, d } = useApp();
  const { day, eur, qty: fq, weekdays } = useFmt();
  const [params, setParams] = useSearchParams();
  const [cat, setCat] = useState(params.get('category') ?? '');
  const [open, setOpen] = useState<{ id: string; qty?: number } | null>(params.get('product') ? { id: params.get('product')! } : null);
  const [showHist, setShowHist] = useState(false);
  const [prefItem] = useState(params.get('item'));
  const [done, setDone] = useState<string | null>(null);
  const products = useLoad<any[]>(farm ? `/shop/products?farm=${farm.id}` : null);
  const orders = useLoad<any[]>(farm ? `/farms/${farm.id}/orders` : null);
  const stock = useLoad<any[]>(farm && farm.role !== 'vet' ? `/farms/${farm.id}/stock` : null);
  const cancel = useSubmit(async (id: string) => { await post(`/farms/${farm!.id}/orders/${id}/cancel`); reload(); });
  useEffect(() => { if (params.get('product') || params.get('item')) { params.delete('product'); params.delete('item'); setParams(params, { replace: true }); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!farm) return null;
  const reload = () => { orders.reload(); products.reload(); stock.reload(); };
  const canWrite = farm.role !== 'referent' && farm.role !== 'vet';
  const all = products.data ?? [];
  const items = stock.data ?? [];
  const cats = PRODUCT_CATEGORIES.filter((c) => all.some((p) => p.category === c));
  const shown = all.filter((p) => !cat || p.category === cat);
  const ongoing = (orders.data ?? []).filter((o) => o.status === 'requested' || o.status === 'confirmed');
  const past = (orders.data ?? []).filter((o) => o.status === 'delivered' || o.status === 'cancelled');
  const alerts = items.filter((i) => i.estimate?.status === 'order' || i.estimate?.status === 'empty').length;
  // « À commander pour vous » : articles à commander (pas déjà en commande) qui ont un produit dans la boutique
  const forYou = items.filter((i) => !i.ordered_on && (i.estimate?.status === 'order' || i.estimate?.status === 'empty'))
    .map((i) => ({ i, p: all.find((p) => Number(p.remaining) > 0 && (p.id === i.product_id || (!i.product_id && stockLink(p, items, prefItem).candidate?.id === i.id))) }))
    .filter((x): x is { i: any; p: any } => !!x.p);
  const opened = open ? all.find((p) => p.id === open.id) : null;
  const restUntil = items.filter((i) => !forYou.some((x) => x.i.id === i.id) && i.estimate?.rupture_date).map((i) => i.estimate.rupture_date as string).sort()[0];
  return (
    <div className="stack">
      <AlimTabs alerts={stock.data ? alerts : undefined} />
      {done && <Notice kind="ok">{done}</Notice>}
      <ErrorMsg error={products.error || orders.error} />

      {forYou.length > 0 && (
        <section className="sk-hero sh-foryou" aria-labelledby="sh-fy">
          <small id="sh-fy">{t('shop_for_you')}</small>
          <strong className="sk-hero-t">{t('shop_for_you_t')}</strong>
          {forYou.map(({ i, p }) => {
            const rate = ratePerDay(p, i);
            const sug = rate ? Math.min(Number(p.remaining), Math.max(1, Math.ceil(rate * COVER_DAYS))) : null;
            return (
              <div key={i.id} className="sh-fy-card">
                <div className="row between" style={{ alignItems: 'baseline' }}><b>{i.name}</b>
                  <span className="sh-fy-days">{i.estimate.status === 'empty' ? t('sk_empty') : t('sk_days', { n: i.estimate.days_left })}</span></div>
                <small>{fold(p.name) !== fold(i.name) ? `${p.name} · ` : ''}{p.supplier_name} · {p.unit}{p.unit_weight_kg ? ` ${Number(p.unit_weight_kg)} kg` : ''}{p.price_eur != null ? ` · ${eur(Number(p.price_eur))}` : ''} · {weekdays(p.delivery_weekdays)}</small>
                {sug && <small>{t('shop_fy_sug', { q: fq(sug, p.unit), n: COVER_DAYS, r: fq(Math.round(rate! * 10) / 10, p.unit) })}</small>}
                <button className="btn sh-fy-btn" onClick={() => setOpen({ id: p.id, qty: sug ?? undefined })}>
                  {t('shop_fy_go')}{sug && p.price_eur != null ? ` · ${eur(sug * Number(p.price_eur))}` : ''}</button>
              </div>
            );
          })}
          <small>{t('shop_fy_note')}{restUntil ? ` ${t('shop_fy_rest', { date: day(restUntil, { day: 'numeric', month: 'short' }) })}` : ''}</small>
        </section>
      )}

      {ongoing.length > 0 && (
        <section className="stack-sm" aria-labelledby="sh-on">
          <h2 id="sh-on" className="sk-group">{t('shop_ongoing')}</h2>
          {ongoing.map((o) => (
            <article key={o.id} className="sh-order" data-testid="order-card">
              <div className="row between" style={{ alignItems: 'baseline' }}>
                <b>{fq(o.quantity, o.unit)} · {o.product_name}</b>
                {o.unit_price_eur != null && <b>{eur(o.quantity * Number(o.unit_price_eur))}</b>}
              </div>
              <small className="muted">{o.supplier_name}</small>
              <Steps o={o} />
              {o.decision_note && <p className="sk-last">« {o.decision_note} »</p>}
              {canWrite && o.status === 'requested' && (
                <button className="btn small ghost sh-cancel" disabled={cancel.busy}
                  onClick={() => window.confirm(t('shop_cancel_confirm', { what: `${fq(o.quantity, o.unit)} · ${o.product_name}` })) && cancel.run(o.id)}>{t('shop_cancel')}</button>
              )}
            </article>
          ))}
          <ErrorMsg error={cancel.error} />
        </section>
      )}

      <section className="stack-sm" aria-labelledby="sh-cat">
        <h2 id="sh-cat" className="sk-group">{t('shop_catalog')}</h2>
        {cats.length > 1 && (
          <div className="sh-chips" role="group" aria-label={t('category')}>
            <button type="button" aria-pressed={!cat} className={!cat ? 'on' : ''} onClick={() => setCat('')}>{t('all')}</button>
            {cats.map((c) => <button key={c} type="button" aria-pressed={cat === c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{t(`pcat.${c}`)}</button>)}
          </div>
        )}
        {products.loading && !products.data ? <Loading /> : !shown.length ? <Notice kind="warn">{t('shop_empty')}</Notice> : shown.map((p) => {
          const l = stockLink(p, items, prefItem);
          const it = l.linked;
          const tag = Number(p.remaining) <= 0 ? [t('shop_sold_out'), 'muted']
            : it?.ordered_on ? [t('shop_tag_ordered'), 'info']
            : it ? [it.estimate?.days_left != null ? t('shop_tag_stock_days', { days: it.estimate.days_left > 60 ? t('sk_about_months', { n: Math.round(it.estimate.days_left / 30) }) : t('sk_days', { n: it.estimate.days_left }) }) : t('shop_tag_stock'), it.estimate?.status === 'order' || it.estimate?.status === 'empty' ? 'warn' : 'ok']
            : Number(p.remaining) <= 10 ? [t('shop_left', { n: p.remaining }), 'muted'] : null;
          return (
            <button key={p.id} type="button" className={`sh-row ${tag?.[1] === 'warn' ? 'warn' : ''}`} data-testid="shop-row" onClick={() => setOpen({ id: p.id })}>
              <span className="sh-row-tx">
                <b>{p.name}</b>
                <small>{p.supplier_name} · {p.unit}{p.unit_weight_kg ? ` ${Number(p.unit_weight_kg)} kg` : ''} · {weekdays(p.delivery_weekdays)}</small>
                {tag && <small className={`sh-tag ${tag[1]}`}>{tag[0]}</small>}
              </span>
              <span className="sh-row-q">
                <b>{p.price_eur != null ? eur(Number(p.price_eur)) : '—'}</b>
                {p.price_eur != null && p.unit_weight_kg ? <small>{eur(Number(p.price_eur) / Number(p.unit_weight_kg))}/kg</small> : null}
              </span>
            </button>
          );
        })}
      </section>

      {past.length > 0 && (
        <section className="stack-sm">
          <button type="button" className="btn sk-dashed" aria-expanded={showHist} onClick={() => setShowHist(!showHist)}>{t('shop_history', { n: past.length })}</button>
          {showHist && past.map((o) => (
            <div key={o.id} className="sh-past">
              <span className="sh-row-tx"><b>{fq(o.quantity, o.unit)} · {o.product_name}</b>
                <small>{o.status === 'delivered' ? t('shop_delivered_on', { date: d(o.delivery_date ?? o.updated_at) }) : t('shop_cancelled_on', { date: d(o.updated_at) })}
                  {o.status === 'delivered' && o.unit_price_eur != null ? ` · ${eur(o.quantity * Number(o.unit_price_eur))}` : ''}</small></span>
              {canWrite && o.status === 'delivered' && o.product_active && all.some((p) => p.id === o.product_id && Number(p.remaining) > 0) && (
                <button type="button" className="btn small sk-outline" onClick={() => setOpen({ id: o.product_id, qty: o.quantity })}>{t('shop_reorder')}</button>
              )}
            </div>
          ))}
        </section>
      )}

      <HayImportCard />

      <p className="sk-last small">{t('shop_payment_note')}</p>

      {opened && (
        <Modal title={opened.name} onClose={() => setOpen(null)}>
          <ProductSheet p={opened} link={stockLink(opened, items, prefItem)} initialQty={open?.qty} canWrite={canWrite}
            onDone={() => { setOpen(null); setDone(t('shop_ordered')); reload(); }} />
        </Modal>
      )}
    </div>
  );
}
