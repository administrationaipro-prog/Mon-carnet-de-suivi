import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApp } from '../state';
import { put } from '../api';
import { Card, ErrorMsg, Loading, Notice, useLoad, useSubmit } from '../components/ui';
import { Icon } from '../components/Icon';

/**
 * L'argent par lot : marge de chaque lot, ce qu'a rapporté chaque animal vendu, objectifs de l'élevage.
 * Des constats chiffrés tirés des saisies, jamais un conseil.
 */
function useEur() {
  const { num } = useApp();
  return (v: number | null | undefined, dg = 0, sign = false) => {
    if (v === null || v === undefined) return '—';
    const s = `${num(Math.abs(v), dg)} €`;
    return v < 0 ? `−${s}` : sign && v > 0 ? `+${s}` : s;
  };
}
const SHARE_KEY = 'mg_share';
function useShare(): [boolean, (v: boolean) => void] {
  const [v, setV] = useState<boolean>(() => { try { return localStorage.getItem(SHARE_KEY) === '1'; } catch { return false; } });
  return [v, (x) => { setV(x); try { localStorage.setItem(SHARE_KEY, x ? '1' : '0'); } catch { /* sans stockage */ } }];
}
const isOwnerOnly = (e: unknown) => (e as any)?.code === 'finance_owner_only';

function ShareSwitch({ on, set, sub }: { on: boolean; set: (v: boolean) => void; sub?: string }) {
  const { t } = useApp();
  return (
    <label className="mg-share">
      <input type="checkbox" role="switch" className="pm-switch" checked={on} onChange={(e) => set(e.target.checked)} />
      <span className="grow">{t('mg_share')}<small>{sub ?? t('mg_share_sub')}</small></span>
    </label>
  );
}

function Missing({ m }: { m: { sales_no_price: number; feed_no_cost: number } }) {
  const { t } = useApp();
  const n = m.sales_no_price + m.feed_no_cost;
  if (!n) return null;
  return (
    <section className="mg-missing">
      <b>{t('mg_missing', { n })}</b>
      <span className="small">{t('mg_missing_sub')}</span>
      {m.sales_no_price > 0 && <Link to="/registre">{t('mg_missing_sales', { n: m.sales_no_price })}<Icon name="chev" size={16} /></Link>}
      {m.feed_no_cost > 0 && <Link to="/stock">{t('mg_missing_feed', { n: m.feed_no_cost })}<Icon name="chev" size={16} /></Link>}
    </section>
  );
}

// ---------------- Mes comptes : vue « Par lot » ----------------
export function LotsView({ from, to }: { from: string; to: string }) {
  const { t, farm } = useApp();
  const eur = useEur();
  const [share, setShare] = useShare();
  const r = useLoad<any>(farm ? `/farms/${farm.id}/finance/lots?from=${from}&to=${to}${share ? '&share=1' : ''}` : null, [from, to, share]);
  if (r.error) return <ErrorMsg error={r.error} />;
  if (!r.data) return <Loading />;
  const x = r.data;
  const maxV = Math.max(1, ...x.lots.map((l: any) => Math.max(l.sales, l.cost_total + l.common)));
  const q = `from=${from}&to=${to}`;
  return (
    <div className="stack-sm mg">
      <section className="mg-hero">
        <span className="mg-hero-k">{t('mg_lots_margin')}</span>
        <b className="mg-hero-v">{eur(share ? x.totals.after_common : x.totals.margin, 0, true)}</b>
        <div className="mg-hero-two">
          <div><b>{eur(x.totals.sales)}</b><span>{t('mg_sales_animals')}</span></div>
          <div><b>{eur(x.totals.costs + (share ? x.totals.common : 0))}</b><span>{t(share ? 'mg_costs_all' : 'mg_costs_lots')}</span></div>
        </div>
        <span className="small">{share ? t('mg_common_shared', { v: eur(x.totals.common) }) : t('mg_common_apart', { v: eur(x.totals.common) })}</span>
      </section>
      <ShareSwitch on={share} set={setShare} />
      {x.lots.length === 0 ? <Card><p className="muted" style={{ margin: 0 }}>{t('mg_no_lots')}</p></Card> : <>
        <span className="small muted">{t('mg_n_lots', { n: x.lots.length })}</span>
        {x.lots.map((l: any) => (
          <Link key={l.id ?? 'none'} to={`/comptes/lot/${l.id ?? 'none'}?${q}`} className="mg-lot">
            <div className="mg-lot-top">
              <div className="grow"><b className="mg-lot-name">{l.name ?? t('mg_no_lot')}</b>
                <small>{l.no_sale ? t('mg_lot_sub_nosale', { n: l.animals }) : t('mg_lot_sub', { n: l.animals, s: l.sold })}</small></div>
              <div className="mg-lot-val"><b className={l.margin > 0 ? 'pos' : ''}>{eur(l.margin, 0, true)}</b>
                <small>{l.per_sold !== null ? t('mg_per_sold', { v: eur(l.per_sold) }) : l.per_head !== null ? t('mg_per_head', { v: eur(Math.abs(l.per_head)) }) : ''}</small></div>
            </div>
            <div className="mg-bars" aria-hidden>
              {l.sales > 0 && <i className="in" style={{ width: `${(l.sales / maxV) * 100}%` }} />}
              {l.cost_total + l.common > 0 && <i className="out" style={{ width: `${((l.cost_total + l.common) / maxV) * 100}%` }} />}
            </div>
            <div className="mg-legend"><span><i className="in" />{t('mg_sales_v', { v: eur(l.sales) })}</span><span><i className="out" />{t('mg_costs_v', { v: eur(l.cost_total + l.common) })}</span></div>
            {l.no_sale && l.cost_total > 0 && <small className="muted">{t('mg_keep_lot')}</small>}
          </Link>
        ))}
      </>}
      <Missing m={x.missing} />
      <details className="mg-how"><summary>{t('mg_how')}</summary><p>{t('mg_how_lots')}</p></details>
      <p className="small muted" style={{ margin: 0 }}>{t('pm_kpi_foot')}</p>
    </div>
  );
}

// ---------------- Marge d'un lot ----------------
export function LotMarginPage() {
  const { t, farm, d, num } = useApp();
  const eur = useEur();
  const { lotId } = useParams();
  const [sp] = useSearchParams();
  const today = new Date().toISOString().slice(0, 10);
  const from = sp.get('from') ?? `${today.slice(0, 4)}-01-01`, to = sp.get('to') ?? today;
  const [share, setShare] = useShare();
  const [view, setView] = useState<'sold' | 'all'>('sold');
  const [all, setAll] = useState(false);
  const r = useLoad<any>(farm ? `/farms/${farm.id}/finance/lots/${lotId}?from=${from}&to=${to}${share ? '&share=1' : ''}` : null, [lotId, from, to, share]);
  if (!farm) return null;
  const back = <Link to="/comptes?vue=lots" className="back-link"><Icon name="back" size={18} />{t('mg_back_lots')}</Link>;
  if (isOwnerOnly(r.error)) return <div className="stack">{back}<Notice>{t('fi_owner_only')}</Notice></div>;
  if (r.error) return <div className="stack">{back}<ErrorMsg error={r.error} /></div>;
  if (!r.data) return <Loading />;
  const x = r.data, s = x.sold, a = x.all;
  const name = x.lot.name ?? t('mg_no_lot');
  const rows = view === 'sold'
    ? { title: t('mg_sold_brought', { n: s.n }), sales: s.sales, feed: s.feed, health: s.health, other: s.other, purchase: s.purchase, common: s.common, margin: s.margin }
    : a && { title: t('mg_all_brought', { from: d(from), to: d(to) }), sales: a.sales, feed: a.costs.feed, health: a.costs.health, other: a.costs.other, purchase: a.costs.purchase, common: a.common, margin: a.margin };
  const maxR = rows ? Math.max(1, rows.sales, rows.feed + rows.health + rows.other + rows.purchase + rows.common) : 1;
  const bar = (v: number, cls: string) => v > 0 && <div className={`mg-wf-bar ${cls}`} style={{ width: `${Math.max(2, (v / maxR) * 100)}%` }} aria-hidden />;
  const list = all ? s.animals : s.animals.slice(0, 5);
  return (
    <div className="stack mg">
      {back}
      <div><h1 style={{ margin: 0 }}>{name}</h1><p className="muted" style={{ margin: '.25rem 0 0' }}>{t('mg_lot_head', { from: d(from), to: d(to), s: s.n, p: x.present.n })}</p></div>
      <div className="seg-tabs nt-seg" role="tablist" aria-label={t('mg_counted')}>
        <button role="tab" aria-selected={view === 'sold'} className={view === 'sold' ? 'on' : ''} onClick={() => setView('sold')}>{t('mg_tab_sold', { n: s.n })}</button>
        <button role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'on' : ''} onClick={() => setView('all')}>{t('mg_tab_all')}</button>
      </div>
      {rows && (view === 'all' || s.n > 0) ? (
        <section className="mg-wf">
          <h2>{rows.title}</h2>
          <div className="mg-wf-row"><span>{t('mg_sales')}</span><b className="pos">{eur(rows.sales)}</b></div>{bar(rows.sales, 'in')}
          {rows.feed > 0 && <><div className="mg-wf-row"><span>{t('mg_feed')}</span><b>{eur(-rows.feed)}</b></div>{bar(rows.feed, 'out')}</>}
          {rows.health > 0 && <><div className="mg-wf-row"><span>{t('mg_health')}</span><b>{eur(-rows.health)}</b></div>{bar(rows.health, 'out')}</>}
          {rows.purchase > 0 && <><div className="mg-wf-row"><span>{t('mg_purchase')}</span><b>{eur(-rows.purchase)}</b></div>{bar(rows.purchase, 'out')}</>}
          {rows.other > 0 && <><div className="mg-wf-row"><span>{t('mg_other')}<small>{t('mg_other_sub')}</small></span><b>{eur(-rows.other)}</b></div>{bar(rows.other, 'out')}</>}
          {rows.common > 0 && <><div className="mg-wf-row"><span>{t('mg_common')}</span><b>{eur(-rows.common)}</b></div>{bar(rows.common, 'out')}</>}
          <div className="mg-wf-total"><span>{t('mg_margin')}</span><b className={rows.margin > 0 ? 'pos' : ''}>{eur(rows.margin, 0, true)}</b></div>
          <ShareSwitch on={share} set={setShare} sub={t('mg_share_lot')} />
        </section>
      ) : <Card><p className="muted" style={{ margin: 0 }}>{t('mg_no_sold')}</p></Card>}
      {view === 'sold' && s.n > 0 && <>
        <div className="mg-tiles">
          <div><b>{eur(s.per_sold)}</b><span>{t('mg_t_per_sold')}</span></div>
          <div><b>{eur(s.avg_price)}</b><span>{s.avg_weight !== null ? t('mg_t_price_w', { w: num(s.avg_weight, 1) }) : t('mg_t_price')}</span></div>
          <div><b>{s.price_per_kg !== null ? `${num(s.price_per_kg, 2)} €` : '—'}</b><span>{t('mg_t_ppk')}</span></div>
          <div><b>{s.feed_per_kg !== null ? `${num(s.feed_per_kg, 2)} €` : '—'}</b><span>{t('mg_t_fpk')}</span></div>
          <div><b>{eur(s.feed_per_head)}</b><span>{t('mg_t_feed_head')}</span></div>
          <div><b>{s.avg_days !== null ? `${s.avg_days} ${t('mg_days')}` : '—'}</b><span>{t('mg_t_days')}</span></div>
        </div>
        <section className="mg-list">
          <div className="mg-list-head"><h2>{t('mg_one_by_one')}</h2><small>{t('mg_sorted')}</small></div>
          {list.map((x: any) => (
            <Link key={x.id} to={`/herd/${x.id}?tab=report`} className="mg-row">
              <span className="grow"><b>{x.name ?? x.internal_id}</b><small>{[t('mg_sold_on', { d: d(x.exit_date) }), x.weight !== null ? `${num(x.weight, 1)} kg` : null, x.price !== null ? eur(x.price) : t('mg_no_price')].filter(Boolean).join(' · ')}</small></span>
              {x.long && <span className="mg-chip" title={t('mg_long_help')}>{x.days} {t('mg_days')}</span>}
              <b className="mg-row-v">{x.margin !== null ? eur(x.margin, 0, true) : '—'}</b>
            </Link>
          ))}
          {s.animals.length > 5 && <button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? t('mg_less') : t('mg_see_all', { n: s.animals.length })}</button>}
          {s.animals.some((x: any) => x.long) && <small className="muted">{t('mg_long_help')}</small>}
        </section>
      </>}
      {x.present.n > 0 && <section className="mg-present"><b>{t('mg_present', { n: x.present.n })}</b><span className="small">{t('mg_present_sub', { v: eur(x.present.costs), h: eur(x.present.per_head) })}</span></section>}
      <Missing m={x.missing} />
      <details className="mg-how"><summary>{t('mg_how')}</summary><p>{t('mg_how_lot')}</p></details>
    </div>
  );
}

// ---------------- Fiche animal : onglet « Rapport » ----------------
export function SaleReport({ animalId }: { animalId: string }) {
  const { t, farm, num } = useApp();
  const eur = useEur();
  const r = useLoad<any>(farm ? `/farms/${farm.id}/finance/animals/${animalId}/report` : null, [animalId]);
  if (isOwnerOnly(r.error)) return <Notice>{t('fi_owner_only')}</Notice>;
  if (r.error) return <ErrorMsg error={r.error} />;
  if (!r.data) return <Loading />;
  const x = r.data;
  if (!x.sold) return null;
  const me = x.me, p = x.peers;
  const pos = (v: number | null) => (v === null || p.min === null || p.max === null || p.max === p.min ? null : Math.min(100, Math.max(0, ((v - p.min) / (p.max - p.min)) * 100)));
  const stays = me.stays.map((s: any) => t('mg_stay', { n: s.days, lot: s.lot_name ?? t('mg_no_lot') })).join(' · ');
  return (
    <div className="stack-sm mg">
      <section className="mg-wf">
        <div className="mg-list-head"><h2>{t('mg_brought')}</h2><small>{t('mg_life', { n: me.life_days })}</small></div>
        <div className="mg-wf-row"><span>{t('mg_sold_for')}<small>{[me.weight !== null ? `${num(me.weight, 1)} kg` : null, me.price_per_kg !== null ? t('mg_ppk', { v: num(me.price_per_kg, 2) }) : null, me.buyer].filter(Boolean).join(' · ')}</small></span><b className="pos">{eur(me.price)}</b></div>
        {me.costs.purchase > 0 && <div className="mg-wf-row"><span>{t('mg_purchase')}</span><b>{eur(-me.costs.purchase)}</b></div>}
        <div className="mg-wf-row"><span>{t('mg_feed')}<small>{stays}</small></span><b>{eur(-me.costs.feed)}</b></div>
        {me.costs.health > 0 && <div className="mg-wf-row"><span>{t('mg_health')}</span><b>{eur(-me.costs.health)}</b></div>}
        {me.costs.other > 0 && <div className="mg-wf-row"><span>{t('mg_other')}</span><b>{eur(-me.costs.other)}</b></div>}
        <div className="mg-wf-total"><span>{t('mg_margin')}</span><b className={me.margin > 0 ? 'pos' : ''}>{me.margin !== null ? eur(me.margin, 0, true) : '—'}</b></div>
        {x.missing_price && <small className="muted">{t('mg_no_price_help')}</small>}
      </section>
      {p.n > 1 && me.margin !== null && <section className="mg-wf">
        <h2>{t('mg_vs_lot', { n: p.n, lot: x.lot.name ?? t('mg_no_lot') })}</h2>
        {pos(me.margin) !== null && <div className="pm-ruler-bar" aria-hidden>{pos(p.mean) !== null && <i className="pm-ruler-med" style={{ left: `${pos(p.mean)}%` }} />}<i className="pm-ruler-dot" style={{ left: `${pos(me.margin)}%` }} /></div>}
        <div className="pm-ruler-labels"><span>{eur(p.min, 0, true)}</span><span>{t('mg_mean', { v: eur(p.mean, 0, true) })}</span><span>{eur(p.max, 0, true)}</span></div>
        <div className="mg-cmp">
          <span /><small>{t('mg_her')}</small><small>{t('mg_the_lot')}</small>
          <span>{t('mg_gmq')}</span><b>{me.gmq !== null ? `${me.gmq} g/j` : '—'}</b><span>{p.gmq !== null ? `${p.gmq} g/j` : '—'}</span>
          <span>{t('mg_t_fpk')}</span><b>{me.feed_per_kg !== null ? `${num(me.feed_per_kg, 2)} €` : '—'}</b><span>{p.feed_per_kg !== null ? `${num(p.feed_per_kg, 2)} €` : '—'}</span>
          <span>{t('mg_t_ppk')}</span><b>{me.price_per_kg !== null ? `${num(me.price_per_kg, 2)} €` : '—'}</b><span>{p.price_per_kg !== null ? `${num(p.price_per_kg, 2)} €` : '—'}</span>
        </div>
      </section>}
      <p className="small muted" style={{ margin: 0 }}>{t('mg_report_foot')}</p>
    </div>
  );
}

// ---------------- Analyses : onglet « Objectifs » ----------------
type GoalItem = { code: string; on: boolean; target: number; age?: number; dir: 'min' | 'max'; min: number; max: number; step: number; group: string;
  current: { value: number | null; num?: number; den?: number; n?: number; above?: number }; reached: boolean | null; ratio: number | null; previous: number | null };

function useGoalFmt() {
  const { num } = useApp();
  return (code: string, v: number | null) => {
    if (v === null || v === undefined) return '—';
    switch (code) {
      case 'weaned_per_ewe': return num(v, 2);
      case 'fertility': case 'lamb_mortality': return `${num(v, 0)} %`;
      case 'weight_at': return `${num(v, 1)} kg`;
      case 'feed_per_kg': return `${num(v, 2)} €`;
      default: return `${v < 0 ? '−' : ''}${num(Math.abs(v), 0)} €`;
    }
  };
}

export function GoalsView() {
  const { t, farm } = useApp();
  const fmt = useGoalFmt();
  const r = useLoad<any>(farm ? `/farms/${farm.id}/goals` : null, [farm?.id]);
  if (r.error) return <ErrorMsg error={r.error} />;
  if (!r.data) return <Loading />;
  const x = r.data;
  const on: GoalItem[] = x.goals.filter((g: GoalItem) => g.on);
  const todo = on.filter((g) => g.reached === false).sort((a, b) => (a.ratio ?? 0) - (b.ratio ?? 0));
  const done = on.filter((g) => g.reached === true);
  const none = on.filter((g) => g.reached === null);
  const camp = x.campaign !== null ? `${x.campaign}–${x.campaign + 1}` : '—';
  const label = (g: GoalItem) => t(`mg_g.${g.code}`, { a: g.age ? Math.round(g.age / 30) : '' });
  const target = (g: GoalItem) => t(g.dir === 'min' ? 'mg_target_min' : 'mg_target_max', { v: fmt(g.code, g.target) });
  const gap = (g: GoalItem) => {
    const c = g.current;
    if (g.code === 'weaned_per_ewe' && c.den) return t('mg_gap_weaned', { need: Math.ceil(g.target * c.den - 1e-9), have: c.num, ewes: c.den });
    if (g.code === 'fertility' && c.den) { const need = Math.ceil((g.target / 100) * c.den - 1e-9) - (c.num ?? 0); return t('mg_gap_fert', { a: c.num, b: c.den, n: Math.max(1, need) }); }
    if (g.code === 'lamb_mortality' && c.den) return t('mg_gap_mort', { a: c.num, b: c.den });
    if (g.code === 'weight_at' && c.n) return t('mg_gap_weight', { n: c.n, a: c.above, v: fmt(g.code, g.target) });
    if (g.code === 'margin_per_sold' && c.n) return t('mg_gap_sold', { n: c.n });
    return t(`mg_period.${g.group}`, { c: camp });
  };
  return (
    <div className="stack-sm mg">
      <div className="row between nowrap" style={{ gap: '.6rem' }}>
        <p className="muted" style={{ margin: 0 }}>{t('mg_goals_sub', { c: camp })}</p>
        {x.can_edit && <Link to="/analytics/objectifs" className="btn"><Icon name="gear" size={18} />{t('mg_adjust')}</Link>}
      </div>
      <section className="mg-hero mg-hero-row">
        <b className="mg-hero-v">{x.reached}<span> / {x.total}</span></b>
        <span>{t('mg_reached')}<small>{todo.length ? t('mg_reached_sub', { n: todo.length }) : t('mg_reached_all')}</small></span>
      </section>
      {todo.length > 0 && <h2 className="pm-group">{t('mg_not_yet')}</h2>}
      {todo.map((g) => (
        <article key={g.code} className="mg-goal">
          <div className="mg-goal-head"><b className="grow">{label(g)}</b><span className="mg-chip">{Math.round((g.ratio ?? 0) * 100)} %</span></div>
          <div className="mg-goal-v"><b>{fmt(g.code, g.current.value)}</b><span>{target(g)}</span></div>
          <div className="mg-goal-bar" aria-hidden><i style={{ width: `${Math.round((g.ratio ?? 0) * 100)}%` }} /></div>
          <small className="muted">{gap(g)}</small>
          {g.group === 'repro' && <Link to="/analytics?tab=repro" className="link-btn">{t('mg_see_repro')} <Icon name="chev" size={14} /></Link>}
        </article>
      ))}
      {done.length > 0 && <>
        <h2 className="pm-group">{t('mg_done')}</h2>
        <section className="mg-done">
          {done.map((g) => (
            <div key={g.code} className="mg-done-row">
              <Icon name="check" size={20} />
              <span className="grow">{label(g)}<small>{target(g)}</small></span>
              <b>{fmt(g.code, g.current.value)}</b>
            </div>
          ))}
        </section>
      </>}
      {none.length > 0 && <>
        <h2 className="pm-group">{t('mg_unknown')}</h2>
        <section className="mg-done">
          {none.map((g) => <div key={g.code} className="mg-done-row"><span className="grow">{label(g)}<small>{t(`mg_none.${g.group}`)}</small></span><b>—</b></div>)}
        </section>
      </>}
      {on.length === 0 && <Card><p className="muted" style={{ margin: 0 }}>{t('mg_no_goal')}</p></Card>}
      {on.some((g) => g.previous !== null) && (
        <section className="mg-present">
          <b>{t('mg_before')}</b>
          <span className="small">{t('mg_before_sub', { a: x.previous_reached, b: x.total, c: x.reached })}</span>
        </section>
      )}
      <p className="small muted" style={{ margin: 0 }}>{t('mg_goals_foot')}</p>
    </div>
  );
}

const GROUP_ORDER = ['repro', 'growth', 'money'] as const;
export function GoalsPage() {
  const { t, farm } = useApp();
  const fmt = useGoalFmt();
  const nav = useNavigate();
  const r = useLoad<any>(farm ? `/farms/${farm.id}/goals` : null, [farm?.id]);
  const [g, setG] = useState<Record<string, { on: boolean; target: number; age?: number }> | null>(null);
  useEffect(() => { if (r.data && !g) setG(Object.fromEntries(r.data.goals.map((x: GoalItem) => [x.code, { on: x.on, target: x.target, ...(x.age ? { age: x.age } : {}) }]))); }, [r.data, g]);
  const save = useSubmit(async () => { await put(`/farms/${farm!.id}/goals`, g); nav('/analytics?tab=goals'); });
  if (!farm) return null;
  if (r.error) return <ErrorMsg error={r.error} />;
  if (!g || !r.data) return <Loading />;
  const items: GoalItem[] = r.data.goals;
  const writer = r.data.can_edit;
  const set = (k: string, p: any) => setG({ ...g, [k]: { ...g[k], ...p } });
  const round = (v: number, step: number) => Math.round(v / step) * step;
  const DEF: Record<string, { on: boolean; target: number; age?: number }> = {
    weaned_per_ewe: { on: true, target: 1.4 }, fertility: { on: true, target: 90 }, lamb_mortality: { on: true, target: 10 },
    weight_at: { on: true, target: 25, age: 120 }, feed_per_kg: { on: true, target: 2.5 }, margin_per_sold: { on: true, target: 150 }, farm_margin: { on: false, target: 0 },
  };
  const n = Object.values(g).filter((x) => x.on).length;
  return (
    <form className="stack pm mg" onSubmit={(e) => { e.preventDefault(); save.run(); }}>
      <Link to="/analytics?tab=goals" className="back-link"><Icon name="back" size={18} />{t('mg_goals_title')}</Link>
      <h1 style={{ margin: 0 }}>{t('mg_adjust_title')}</h1>
      <p className="muted" style={{ margin: 0 }}>{t('mg_adjust_sub')}</p>
      {GROUP_ORDER.map((grp) => {
        const list = items.filter((x) => x.group === grp);
        if (!list.length) return null;
        return (
          <section key={grp} className="stack-sm">
            <h2 className="pm-group">{t(`mg_grp.${grp}`)}</h2>
            {list.map((x) => {
              const v = g[x.code];
              const big = x.step >= 5;
              return (
                <div key={x.code} className={`pm-crit ${v.on ? 'on' : ''}`}>
                  <label className="pm-crit-head">
                    <input type="checkbox" role="switch" className="pm-switch" checked={v.on} disabled={!writer} onChange={(e) => set(x.code, { on: e.target.checked })} />
                    <span className="grow">{x.code === 'weight_at' ? t('mg_weight_title') : t(`mg_g.${x.code}`)}</span>
                  </label>
                  {v.on ? <div className="pm-crit-val">
                    {x.code === 'weight_at' && <select aria-label={t('mg_age')} value={v.age} disabled={!writer} onChange={(e) => set(x.code, { age: Number(e.target.value) })}>
                      {r.data.ages.map((a: number) => <option key={a} value={a}>{t('mg_at_months', { n: Math.round(a / 30) })}</option>)}
                    </select>}
                    <span>{t(x.dir === 'min' ? 'mg_at_least' : 'mg_at_most')}</span>
                    <span className="pm-stepper">
                      <button type="button" aria-label={t('pm_less')} disabled={!writer || v.target <= x.min} onClick={() => set(x.code, { target: Math.max(x.min, Number(round(v.target - x.step * (big ? 2 : 1), x.step).toFixed(2))) })}>−</button>
                      <output aria-live="polite">{fmt(x.code, v.target)}</output>
                      <button type="button" aria-label={t('pm_more')} disabled={!writer || v.target >= x.max} onClick={() => set(x.code, { target: Math.min(x.max, Number(round(v.target + x.step * (big ? 2 : 1), x.step).toFixed(2))) })}>+</button>
                    </span>
                  </div> : null}
                  <small className="muted">{x.current.value !== null ? t('mg_today', { v: fmt(x.code, x.current.value) }) : t(`mg_none.${x.group}`)}</small>
                </div>
              );
            })}
          </section>
        );
      })}
      {!r.data.money && <p className="small muted" style={{ margin: 0 }}>{t('mg_money_hidden')}</p>}
      <ErrorMsg error={save.error} />
      {writer && <>
        <button className="btn primary big" disabled={save.busy}>{t('mg_save', { n })}</button>
        <button type="button" className="link-btn" onClick={() => setG(Object.fromEntries(Object.keys(g).map((k) => [k, DEF[k]])))}>{t('mg_reset')}</button>
      </>}
    </form>
  );
}
