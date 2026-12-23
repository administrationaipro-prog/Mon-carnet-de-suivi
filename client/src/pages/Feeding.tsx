import { AddToLot } from '../components/LotPicker';
import { useEffect, useMemo, useState } from 'react';
import { PurchaseSheet, lsGet, lsSet } from './Stock';
import { ProtocolsCard } from './Nutrition';
import { AlimTabs } from '../components/AlimTabs';
import { Link, useSearchParams } from 'react-router-dom';
import { del, post, put, todayIso } from '../api';
import { useApp } from '../state';
import { unitWord } from '../lib/units';
import { useUndo } from '../components/Undo';
import { Card, ErrorMsg, Field, Modal, Notice, numOrNull, strOrNull, useLoad, useSubmit, downloadUrl } from '../components/ui';

/**
 * Alimentation : la ration habituelle de chaque lot est réglée une fois ; chaque jour « ✓ Donné » suffit.
 * Ce qui vient du stock en est retiré (facultatif, aliment par aliment) ; au pâturage, rien n'est retiré.
 * Chiffres descriptifs : l'application ne conseille aucune ration.
 */

type Food = 'hay' | 'pellets' | 'lick' | 'banana' | 'glyricidia' | 'bagasse' | 'other';
type Nutri = { ref: string | null; ms: number; ufl: number; mat: number; age_w?: number | null };
type PlanItem = { food: Food; label: string; stock_item_id: string | null; qty: number | null; from_stock: boolean; unit_kg?: number | null;
  split?: 'lot' | 'age'; qty_young?: number | null; nutri?: Nutri | null };
type FeedLabel = { maker: string; kind_fr: string; kind_en: string; facts: { k: string; v: number }[]; extra_fr?: string; extra_en?: string; compo_fr?: string; compo_en?: string; dose_fr?: string; dose_en?: string };
type FeedValue = { code: string; group: 'hay' | 'fresh' | 'conc'; name_fr: string; name_en: string; ms: number; ufl: number; mat: number; dom?: boolean; label?: FeedLabel; est?: ('ms' | 'ufl' | 'mat')[]; ages?: { w: number; ufl: number; mat: number }[]; src?: 'antilles' };
type Shares = { adults: number; young: number; app_adult: number | null; app_young: number | null };
/** Quantité du lot par jour (kg) : « pour tout le lot » = par bête × effectif ; « adultes / jeunes » = chacun sa quantité. */
const itemTotal = (it: PlanItem, l: { heads: number; shares?: Shares }) => it.split === 'age'
  ? (it.qty ?? 0) * (l.shares?.adults ?? l.heads) + (it.qty_young ?? 0) * (l.shares?.young ?? 0)
  : (it.qty ?? 0) * l.heads;
const isFree = (it: PlanItem) => (it.split === 'age' ? it.qty == null && it.qty_young == null : it.qty == null);
type Stock = { id: string; name: string; category: string; catalog_code?: string | null; unit: string; kg_per_unit: number | null; price_per_unit: number | null; estimated: number | null; days_left: number | null; status: string; rate_per_day: number | null };
type Lot = {
  id: string; name: string; heads: number; shares?: Shares;
  plan: { items: PlanItem[]; times: string[]; water: boolean; end_date: string | null; ended: boolean; every_days: number; anchor_date: string | null; auto: boolean; updated_at?: string } | null;
  day: { state: 'given' | 'partial' | 'covered' | 'waiting' | 'todo'; next: string | null; last: string | null; meals: string[]; last_source: string | null; last_batch: string | null } | null;
  pasture: { since: string | null; day: number | null; parcel_id: string | null; parcel_name: string | null } | null;
  given: { batch_id: string | null; source: string; at: string; items: { feed: string; quantity_kg: number; from_stock: boolean }[]; batches: { batch_id: string; meal: string | null; source: string; at: string }[] } | null;
};
type Today = { date: string; lots: Lot[]; no_lot: number; stock: Stock[]; auto_given: number };

export const FOODS: Food[] = ['hay', 'pellets', 'lick', 'banana', 'glyricidia', 'bagasse', 'other'];
const CAT_FOOD: Record<string, Food> = { hay: 'hay', grain: 'pellets', feed: 'pellets', mineral: 'lick', other: 'other' };
const STEPS = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 8, 10];
const canWrite = (role?: string) => role === 'owner' || role === 'collaborator';

/** Banane verte (plantain, à cuire) : dessinée en vert, l'émoji 🍌 est une banane mûre jaune. */
function GreenBanana({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d="M8 5C3 14 7 25 17 27.5c4.5 1.1 9 .1 11-2 .5-.7 0-1.5-1-1.5-6 0-11-3-13.5-7.5-1.5-3-2-6.5-1.7-10 .1-1.2-2.8-2.1-3.8-1.5z" fill="#4e8a2e" />
      <path d="M10.4 8c-.4 5.4 1.4 10.2 5 13.6 3 2.8 6.6 4.2 10 4.2-2.2 1.2-5.6 1.3-8.8-.2C11.8 23.2 8.8 15.6 10.4 8z" fill="#8cc85e" />
      <path d="M6.6 3.4l2.8-1 1.2 3.4-2.8 1z" fill="#33561d" />
    </svg>
  );
}
export function FoodIcon({ food, size = 26 }: { food: Food | 'pasture'; size?: number }) {
  if (food === 'banana') return <GreenBanana size={size} />;
  const e = { hay: '🌾', pellets: '🌽', lick: '🧂', glyricidia: '🌱', bagasse: '🎋', other: '➕', pasture: '🌿' }[food];
  return <span className="fd-emoji" style={{ fontSize: size * 0.85 }} aria-hidden>{e}</span>;
}

function useFmt() {
  const { num } = useApp();
  const kg = (v: number) => (v < 1 ? `${Math.round(v * 1000)} g` : `${num(v, Number.isInteger(v) ? 0 : v < 10 ? 2 : 1)} kg`);
  return { kg };
}

/** Quantité du lot pour un aliment : « 24 kg (≈ 1,2 botte) ». */
function useLotQty(stock: Stock[]) {
  const { num, t } = useApp();
  const { kg } = useFmt();
  return (it: PlanItem, lot: { heads: number; shares?: Shares; plan?: Lot['plan'] }) => {
    if (isFree(it)) return t('fd_free');
    const total = itemTotal(it, lot) * (lot.plan?.every_days ?? 1);
    const s = it.stock_item_id ? stock.find((x) => x.id === it.stock_item_id) : null;
    const per = it.unit_kg || s?.kg_per_unit;
    return s && per && per !== 1 ? `${num(total / per, total / per < 10 ? 1 : 0)} ${s.unit}` : kg(total);
  };
}

export function Feeding() {
  const { t, farm } = useApp();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'week' ? 'week' : 'today';
  if (!farm) return null;
  return (
    <div className="stack fd-page">
      <AlimTabs />
      {tab === 'week' && <button type="button" className="btn link fd-week-back" onClick={() => setParams({})}>← {t('fd_back_today')}</button>}
      {tab === 'today' && <ProtocolsCard />}
      {tab === 'today' ? <TodayTab /> : <WeekTab />}
    </div>
  );
}

// ---------------- Aujourd'hui ----------------
const addDaysIso = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
/** Matière sèche par défaut (%) quand la valeur nutritive n'est pas renseignée. */
const DM_DEF: Record<Food, number> = { hay: 88, pellets: 88, lick: 0, banana: 20, glyricidia: 25, bagasse: 50, other: 50 };
/**
 * Constat (pas un conseil) : la ration du lot comparée à l'appétit estimé de ses animaux.
 * Signale une quantité très loin de l'appétit (souvent une erreur de saisie : 100 g au lieu de 1 kg).
 */
export function rationCheck(items: PlanItem[], l: { heads: number; shares?: Shares }) {
  const sh = l.shares;
  if (!l.heads || !sh) return null;
  const app = sh.adults + sh.young ? (sh.adults * (sh.app_adult ?? 0) + sh.young * (sh.app_young ?? 0)) / (sh.adults + sh.young) : 0;
  const eaten = items.filter((it) => it.food !== 'lick');
  if (!app || !eaten.length || eaten.some(isFree)) return null;
  let fresh = 0, dm = 0;
  for (const it of eaten) { const k = itemTotal(it, l) / l.heads; fresh += k; dm += (k * (it.nutri?.ms ?? DM_DEF[it.food])) / 100; }
  const ratio = dm / app;
  return { fresh, dm, app, level: ratio < 0.4 ? 'low' : ratio > 2.2 ? 'high' : ratio < 0.8 ? 'under' : 'ok' } as const;
}

/** Quantité pour le lot et la période : « 1 botte », « ½ seau », « 12 kg ». */
function useQty() {
  const { num } = useApp();
  const { kg } = useFmt();
  const frac = (v: number) => {
    const w = Math.floor(v + 1e-9), r = v - w;
    const f = Math.abs(r - 0.5) < 0.01 ? '½' : Math.abs(r - 0.25) < 0.01 ? '¼' : Math.abs(r - 0.75) < 0.01 ? '¾' : null;
    if (f) return w ? `${w}${f}` : f;
    return num(v, v < 10 ? (Number.isInteger(Math.round(v * 10) / 10) ? 0 : 1) : 0);
  };
  const units = (v: number, unit: string) => `${frac(v)} ${unitWord(unit, v)}`;
  return { kg, frac, units };
}
const perUnit = (it: PlanItem, stock: Stock[]) => {
  const s = it.stock_item_id ? stock.find((x) => x.id === it.stock_item_id) : null;
  const per = it.unit_kg || s?.kg_per_unit || null;
  return { s, per: per && per !== 1 ? per : null };
};

/** Ligne d'un aliment sur la carte du lot : « Foin · 1 botte pour le lot » + « ≈ 20 kg · 1,7 kg par bête ». */
function ItemLine({ it, lot, stock }: { it: PlanItem; lot: Lot; stock: Stock[] }) {
  const { t } = useApp();
  const { kg, units } = useQty();
  const every = lot.plan?.every_days ?? 1;
  if (isFree(it)) return <div className="fd-item"><FoodIcon food={it.food} size={20} /><span><b>{it.label}</b> · {t('fd_free')}</span></div>;
  const total = itemTotal(it, lot) * every;
  const { s, per } = perUnit(it, stock);
  const inUnits = !!(s && per) && total / per! >= 0.1;
  const main = inUnits ? units(total / per!, s!.unit) : kg(total);
  const perHead = lot.heads ? itemTotal(it, lot) / lot.heads : 0;
  return (
    <div className="fd-item">
      <FoodIcon food={it.food} size={20} />
      <span className="fd-item-tx">
        <span><b>{it.label}</b> · {every > 1 ? t('fd_q_for_days', { q: main, n: every }) : t('fd_q_for_lot', { q: main })}</span>
        <small>{[inUnits ? `≈ ${kg(total)}` : null, perHead ? (every > 1 ? t('fd_q_head_day', { q: kg(perHead) }) : t('fd_q_head', { q: kg(perHead) })) : null].filter(Boolean).join(' · ')}</small>
      </span>
    </div>
  );
}

function TodayTab() {
  const { t, farm, d, num, lang } = useApp();
  const undo = useUndo();
  const day = useLoad<Today>(`/farms/${farm!.id}/feeding/today`);
  const [edit, setEdit] = useState<Lot | null>(null);
  const [change, setChange] = useState<Lot | null>(null);
  const [menu, setMenu] = useState<Lot | null>(null);
  const [manual, setManual] = useState(false);
  const [moveFor, setMoveFor] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const [adding, setAdding] = useState<Lot | 'nolot' | null>(null);
  const [buy, setBuy] = useState<Stock | null>(null);
  const [okSeen, setOkSeen] = useState(0);
  const parcels = useLoad<any[]>(`/farms/${farm!.id}/parcels`);
  const write = canWrite(farm!.role);
  const stock = day.data?.stock ?? [];
  const { units: fmtUnits, kg: fmtKg } = useQty();
  const withdrawnText = (w: any[]) => (w.length ? t('fd_withdrawn', { list: w.map((x: any) => `${fmtUnits(x.units, x.unit)} ${x.name.toLowerCase()}`).join(', ') }) : t('fd_no_withdraw'));
  const give = useSubmit(async (lot: Lot, items?: (PlanItem & { given: boolean })[], meal?: 'morning' | 'evening') => {
    const r = await post(`/farms/${farm!.id}/feeding/give`, { lot_id: lot.id, items, meal: meal ?? null });
    undo({ title: meal ? t('fd_given_meal_toast', { lot: lot.name, meal: t(`fd_${meal}`).toLowerCase() }) : t('fd_given_toast', { lot: lot.name }), sub: withdrawnText(r.withdrawn),
      undo: async () => { await del(`/farms/${farm!.id}/feeding/give/${r.batch_id}`); day.reload(); } });
    setChange(null); day.reload();
  });
  const giveAll = useSubmit(async () => {
    const r = await post(`/farms/${farm!.id}/feeding/give-all`, {});
    const list = r.given as { lot: string; batch_id: string; withdrawn: any[] }[];
    undo({ title: t('fd_all_toast', { n: list.length }), sub: withdrawnText(list.flatMap((x) => x.withdrawn)),
      undo: async () => { for (const x of list) await del(`/farms/${farm!.id}/feeding/give/${x.batch_id}`); day.reload(); } });
    day.reload();
  });
  const pasture = useSubmit(async (lot: Lot, on: boolean, parcel?: string | null) => { await post(`/farms/${farm!.id}/feeding/plans/${lot.id}/pasture`, { pasture: on, parcel_id: parcel ?? null }); setMenu(null); day.reload(); parcels.reload(); });
  const cancel = useSubmit(async (batch: string) => { await del(`/farms/${farm!.id}/feeding/give/${batch}`); setMenu(null); day.reload(); });
  const move = useSubmit(async (lot: Lot) => { await post(`/farms/${farm!.id}/feeding/plans/${lot.id}/move`, { parcel_id: moveTo }); setMoveFor(null); day.reload(); parcels.reload(); });
  // parcelles où le lot peut aller : libres ou au repos (les plus reposées d'abord)
  const targets = (l: Lot) => (parcels.data ?? []).filter((p) => p.id !== l.pasture?.parcel_id && !(p.occupation === 'occupied' && p.lot_id && p.lot_id !== l.id))
    .sort((a, b) => (Number(b.rest_days ?? (b.occupation === 'free' ? 9999 : -1))) - (Number(a.rest_days ?? (a.occupation === 'free' ? 9999 : -1))));
  if (!day.data) return <ErrorMsg error={day.error} />;
  const lots = day.data.lots;
  const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const wday = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(lang === 'en' ? 'en' : 'fr', { weekday: 'long', day: 'numeric', month: 'long' });
  const statusOf = (l: Lot) => (l.pasture ? 'pasture' : !l.plan?.items.length ? 'noplan' : l.plan.ended ? 'ended' : !l.heads ? 'empty' : l.day?.state ?? 'todo');
  const waiting = lots.filter((l) => ['todo', 'partial'].includes(statusOf(l)));
  const fed = lots.filter((l) => ['given', 'covered'].includes(statusOf(l)));
  const shown = stock.filter((s) => s.rate_per_day || lots.some((l) => l.plan?.items.some((i) => i.stock_item_id === s.id)));
  const okKey = (l: Lot) => `fd_ok_${l.id}_${l.plan?.updated_at ?? ''}`;
  void okSeen;
  return (
    <>
      <section className="fd-hero" aria-label={t('fd_today')}>
        <div className="row between nowrap">
          <div>
            <small>{d(day.data.date)}</small>
            <b>{waiting.length ? t(waiting.length > 1 ? 'fd_to_feed_n' : 'fd_to_feed_1', { n: waiting.length }) : fed.length ? t('fd_all_done') : t('fd_nothing_today')}</b>
          </div>
          {(waiting.length + fed.length) > 0 && <span className="fd-dots" aria-hidden>{[...fed, ...waiting].map((l) => <i key={l.id} className={fed.includes(l) ? 'on' : ''} />)}</span>}
        </div>
        {write && waiting.length > 0 && <>
          <button type="button" className="btn fd-all big" disabled={giveAll.busy} onClick={() => giveAll.run()}>✓ {t('fd_all_btn')}</button>
          <small className="fd-all-sub">{t('fd_all_sub', { list: waiting.map((l) => l.name).join(', ') })}</small>
        </>}
      </section>
      <ErrorMsg error={give.error || giveAll.error || pasture.error || cancel.error || move.error} />
      {day.data.auto_given > 0 && <Notice kind="ok">{t(day.data.auto_given > 1 ? 'fd_auto_noted_n' : 'fd_auto_noted_1', { n: day.data.auto_given })}</Notice>}
      {!lots.length && <Notice>{t('fd_no_lots')} <Link to="/herd">{t('fd_make_lots')} →</Link></Notice>}
      {day.data.no_lot > 0 && (
        <div className="fd-nolot" role="status">
          <span>📁 {t('lp_nolot_banner', { n: day.data.no_lot })}</span>
          {write && <button type="button" className="btn small" onClick={() => setAdding('nolot')}>{t('lp_assign')}</button>}
        </div>
      )}
      {adding && <AddToLot lot={adding === 'nolot' ? null : adding} noLotOnly={adding === 'nolot'} onClose={() => setAdding(null)} onDone={() => { setAdding(null); day.reload(); parcels.reload(); }} />}
      {lots.map((l) => {
        const status = statusOf(l);
        const every = l.plan?.every_days ?? 1;
        const meals = every === 1 && (l.plan?.times.length ?? 0) > 1 ? (l.plan!.times as ('morning' | 'evening')[]) : [];
        const batchOf = (m: string) => l.given?.batches.find((b) => b.meal === m || !b.meal);
        const check = l.plan && !l.pasture ? rationCheck(l.plan.items, l) : null;
        const alert = check && (check.level === 'low' || check.level === 'high') && !lsGet(okKey(l));
        const auto = !!l.plan?.auto && l.day?.last_source === 'auto' && ['given', 'covered'].includes(status);
        return (
          <section key={l.id} className={`card fd-lot fd-${status}${alert ? ' fd-alert' : ''}`} aria-label={l.name}>
            <header className="fd-lot-head">
              <span className={`fd-place${l.pasture ? ' out' : ''}`} aria-hidden>{l.pasture ? '🌿' : '🏠'}</span>
              <div className="fd-lot-name">
                <h2>{l.name}</h2>
                <small>{[l.heads === 1 ? t('fd_head_1') : t('fd_heads', { n: l.heads }), l.pasture ? (l.pasture.parcel_name ? t('fd_at_pasture_in', { p: l.pasture.parcel_name }) : t('fd_at_pasture')) : t('fd_in_barn')].join(' · ')}</small>
              </div>
              {write && <button type="button" className="icon-btn fd-more" aria-label={t('fd_more', { lot: l.name })} onClick={() => setMenu(l)}>⋯</button>}
            </header>
            {status === 'pasture' ? (
              <p className="fd-note out">{t('fd_on_pasture_since', { n: l.pasture!.day ?? 1 })}</p>
            ) : status === 'noplan' ? (
              <p className="muted small" style={{ margin: 0 }}>{t('fd_no_plan')}</p>
            ) : (
              <div className="fd-ration">
                {l.plan!.items.map((it, i) => <ItemLine key={i} it={it} lot={l} stock={stock} />)}
                <small className="muted">{every > 1 ? t('fd_rhythm_days', { n: every }) : meals.length ? t('fd_rhythm_two') : t(`fd_rhythm_${l.plan!.times[0] ?? 'morning'}`)}{l.plan!.auto ? ` · ${t('fd_auto_short')}` : ''}</small>
              </div>
            )}
            {alert && (
              <div className="fd-warn" role="note">
                <span>{t(check!.level === 'low' ? 'fd_check_low' : 'fd_check_high', { q: fmtKg(check!.fresh), app: num(check!.app, 1) })}</span>
                {write && <span className="row wrap" style={{ gap: '.4rem' }}>
                  <button type="button" className="btn small" onClick={() => setEdit(l)}>{t('fd_check_fix')}</button>
                  <button type="button" className="btn ghost small" onClick={() => { lsSet(okKey(l), '1'); setOkSeen((x) => x + 1); }}>{t('fd_check_ok')}</button>
                </span>}
              </div>
            )}
            {status === 'ended' && <p className="muted small" style={{ margin: 0 }}>{t('fd_plan_ended')}</p>}
            {auto && <p className="fd-note ok">✓ <b>{t('fd_auto')}</b> · {t('fd_auto_line', { d: wday(l.day!.last!), next: l.day!.next ? wday(l.day!.next) : '—' })}</p>}
            {write && !auto && (
              <div className="fd-actions">
                {status === 'noplan' && <button className="btn primary" onClick={() => setEdit(l)}>{t('fd_set_plan')}</button>}
                {meals.length > 0 && ['todo', 'partial', 'given'].includes(status) && meals.map((m) => {
                  const done = status === 'given' || !!l.day?.meals.includes(m);
                  const b = done ? batchOf(m) : null;
                  return <button key={m} type="button" className={`btn big fd-meal${done ? ' done' : ''}`} aria-pressed={done} disabled={give.busy || (done && !b)}
                    onClick={() => (done ? b && cancel.run(b.batch_id) : give.run(l, undefined, m))}
                    title={done ? t('fd_cancel_given') : undefined}>
                    {done ? `✓ ${t('fd_meal_done', { meal: t(`fd_${m}`) })}${b ? ` · ${time(b.at)}` : ''}` : t('fd_meal_give', { meal: t(`fd_${m}`) })}
                  </button>;
                })}
                {!meals.length && status === 'todo' && <button className="btn primary big fd-give" disabled={give.busy} onClick={() => give.run(l)}>✓ {every > 1 ? t('fd_given_days', { n: every }) : t('fd_given')}</button>}
                {!meals.length && status === 'given' && <>
                  <p className="fd-note ok">✓ {every > 1 ? t('fd_given_today_next', { next: wday(l.day!.next!) }) : t('fd_given_at', { h: time(l.given?.at ?? new Date().toISOString()) })}</p>
                  {l.given?.batch_id && <button className="btn ghost small" disabled={cancel.busy} onClick={() => cancel.run(l.given!.batch_id!)}>↶ {t('fd_cancel_given')}</button>}
                </>}
                {status === 'covered' && <p className="fd-note ok">✓ {t('fd_covered', { d: wday(l.day!.last!), next: wday(l.day!.next!) })}</p>}
                {status === 'waiting' && <>
                  <p className="fd-note">{t('fd_waiting', { next: wday(l.day!.next!) })}</p>
                  <button className="btn small" disabled={give.busy} onClick={() => give.run(l)}>{t('fd_give_now')}</button>
                </>}
                {status === 'pasture' && <button className="btn" disabled={pasture.busy} onClick={() => pasture.run(l, false)}>{t('fd_back_in')}</button>}
                {status === 'pasture' && targets(l).length > 0 && moveFor !== l.id && (
                  <button className="btn" onClick={() => { setMoveFor(l.id); setMoveTo(targets(l)[0].id); }}>🔄 {t('pz_move')}</button>
                )}
                {status === 'pasture' && moveFor === l.id && (
                  <span className="row nowrap">
                    <select aria-label={t('pz_to')} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                      {targets(l).map((p) => <option key={p.id} value={p.id}>{p.name}{p.rest_days !== null && p.rest_days !== undefined ? ` · ${t('pz_rest_days', { n: p.rest_days })}` : ''}</option>)}
                    </select>
                    <button className="btn primary" disabled={move.busy || !moveTo} onClick={() => move.run(l)}>{t('confirm')}</button>
                    <button className="btn ghost small" onClick={() => setMoveFor(null)}>{t('cancel')}</button>
                  </span>
                )}
              </div>
            )}
          </section>
        );
      })}
      {shown.length > 0 && (
        <div className="fd-stock">
          {shown.map((s) => (
            <button type="button" key={s.id} className={`fd-stock-tile ${s.status}`} disabled={!write} onClick={() => setBuy(s)} aria-label={`${s.name} — ${t('al_buy')}`}>
              <span><FoodIcon food={CAT_FOOD[s.category] ?? 'other'} size={18} /> {s.name}</span>
              <b>{s.days_left !== null ? (Math.floor(s.days_left) === 1 ? t('fd_day_left_1') : t('fd_days_left', { n: Math.floor(s.days_left) })) : s.estimated !== null ? `${num(s.estimated, 1)} ${unitWord(s.unit, s.estimated)}` : '—'}</b>
              <small>{s.estimated !== null ? `${num(s.estimated, 1)} ${unitWord(s.unit, s.estimated)}` : ''}{s.status === 'order' || s.status === 'empty' ? ` · ${t('fd_order')}` : ''}{write ? ` · ${t('al_buy')}` : ''}</small>
            </button>
          ))}
        </div>
      )}
      <Link to="/feeding?tab=week" className="fd-week-link">{t('fd_see_week')} →</Link>
      {write && <button className="btn link fd-manual-link" onClick={() => setManual((v) => !v)}>+ {t('fd_manual')}</button>}
      {manual && <ManualForm onSaved={() => { setManual(false); day.reload(); }} />}
      {menu && (
        <LotMenu lot={menu} status={statusOf(menu)} parcels={(parcels.data ?? []).filter((p) => !(p.occupation === 'occupied' && p.lot_id && p.lot_id !== menu.id))} busy={pasture.busy || cancel.busy}
          onClose={() => setMenu(null)}
          onChange={() => { setChange(menu); setMenu(null); }}
          onEdit={() => { setEdit(menu); setMenu(null); }}
          onAdd={() => { setAdding(menu); setMenu(null); }}
          onPasture={(p) => pasture.run(menu, true, p)}
          onCancel={menu.given?.batches.length ? () => cancel.run(menu.given!.batches[menu.given!.batches.length - 1].batch_id) : null} />
      )}
      {buy && <Modal title={`${t('al_buy')} — ${buy.name}`} onClose={() => setBuy(null)}><PurchaseSheet items={stock} initial={buy} onDone={() => { setBuy(null); day.reload(); }} /></Modal>}
      {edit && <PlanEditor lot={edit} stock={stock} day={day.data.date} onStock={() => day.reload()} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); day.reload(); }} />}
      {change && <ChangeSheet lot={change} stock={stock} busy={give.busy} error={give.error} onClose={() => setChange(null)} onGive={(items) => give.run(change, items)} />}
    </>
  );
}

/** Menu ⋯ d'un lot : les actions plus rares, hors de la carte. */
function LotMenu({ lot, status, parcels, busy, onClose, onChange, onEdit, onAdd, onPasture, onCancel }: {
  lot: Lot; status: string; parcels: any[]; busy: boolean; onClose: () => void; onChange: () => void; onEdit: () => void; onAdd: () => void;
  onPasture: (parcel: string | null) => void; onCancel: (() => void) | null;
}) {
  const { t } = useApp();
  const [out, setOut] = useState(false);
  const [parcel, setParcel] = useState('');
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const act = (glyph: string, cls: string, title: string, sub: string, run: () => void) => (
    <button type="button" className="fd-act" onClick={run} disabled={busy}><span className={`ic ${cls}`} aria-hidden>{glyph}</span><span><b>{title}</b><small>{sub}</small></span></button>
  );
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet fd-menu" role="dialog" aria-modal="true" aria-labelledby="fd-menu-title" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div className="row between nowrap"><h2 id="fd-menu-title">{lot.name}</h2><button className="icon-btn small" onClick={onClose} aria-label={t('close')}>✕</button></div>
        <div className="fd-acts">
          {(status === 'todo' || status === 'partial' || status === 'waiting') && act('±', 'plum', t('fd_m_change'), t('fd_m_change_sub'), onChange)}
          {act('✎', 'plum', t('fd_m_edit'), t('fd_m_edit_sub'), onEdit)}
          {act('＋', 'blue', t('lp_add_btn'), t('fd_m_add_sub'), onAdd)}
          {status !== 'pasture' && act('🌿', 'green', t('fd_put_out'), t('fd_m_out_sub'), () => setOut((v) => !v))}
          {out && (
            <div className="fd-pasture">
              <Field label={t('fd_parcel')}>
                <select value={parcel} onChange={(e) => setParcel(e.target.value)}>
                  <option value="">—</option>
                  {parcels.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Field>
              <button type="button" className="btn primary" disabled={busy} onClick={() => onPasture(parcel || null)}>🌿 {t('fd_put_out')}</button>
            </div>
          )}
          {onCancel && act('↶', 'grey', t('fd_m_cancel'), t('fd_m_cancel_sub'), onCancel)}
        </div>
      </div>
    </div>
  );
}

/** Stepper « − 2 kg + » ; le champ central se tape aussi, en grammes ou en kilos. */
function Stepper({ value, onChange, label }: { value: number | null; onChange: (v: number) => void; label: string }) {
  const { t } = useApp();
  const { kg } = useFmt();
  const [typing, setTyping] = useState<string | null>(null);
  const [unit, setUnit] = useState<'g' | 'kg'>('kg');
  const v = value ?? 0;
  const down = [...STEPS].reverse().find((s) => s < v - 1e-9) ?? 0;
  const up = STEPS.find((s) => s > v + 1e-9) ?? v + 1;
  const open = () => { const g = v > 0 && v < 1; setUnit(g ? 'g' : 'kg'); setTyping(g ? String(Math.round(v * 1000)) : String(v).replace('.', ',')); };
  const commit = () => {
    const n = numOrNull(typing ?? '');
    const k = n === null ? null : unit === 'g' ? n / 1000 : n;
    if (k !== null && k >= 0 && k <= 100) onChange(Math.round(k * 1000) / 1000);
    setTyping(null);
  };
  return (
    <span className="fd-step-wrap">
      <span className="fd-step" role="group" aria-label={label}>
        <button type="button" aria-label="−" onClick={() => onChange(down)} disabled={v <= 0}>−</button>
        {typing !== null
          ? <input autoFocus inputMode="decimal" value={typing} aria-label={label} onChange={(e) => setTyping(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
              onBlur={(e) => { if (!(e.relatedTarget as HTMLElement | null)?.closest?.('.fd-unit-pick')) commit(); }} />
          : <output onClick={open}>{v ? kg(v) : '0'}</output>}
        <button type="button" aria-label="+" onClick={() => onChange(up)}>+</button>
      </span>
      {typing !== null && (
        <span className="segmented fd-unit-pick" role="group" aria-label={t('fd_unit_pick')}>
          {(['g', 'kg'] as const).map((u) => <button key={u} type="button" className={unit === u ? 'on' : ''} aria-pressed={unit === u}
            onClick={() => { setUnit(u); const n = numOrNull(typing); if (n !== null && u !== unit) setTyping(String(u === 'g' ? Math.round(n * 1000) : n / 1000).replace('.', ',')); }}>{u}</button>)}
          <button type="button" className="on" onClick={commit}>OK</button>
        </span>
      )}
    </span>
  );
}

/**
 * « Je sais combien de temps dure un ballot » : 1 ballot de 25 kg dure 7 jours pour 2 bêtes
 * → 25 ÷ 7 ÷ 2 ≈ 1,79 kg par bête et par jour. Estimation de l'éleveur, reprise telle quelle.
 */
function DurationCalc({ unit, unitKg, heads, onUse, onClose }: { unit: string; unitKg: number | null; heads: number; onUse: (perHead: number, unitKg: number) => void; onClose: () => void }) {
  const { t, num } = useApp();
  const [wu, setWu] = useState<'kg' | 'g'>(unitKg && unitKg < 1 ? 'g' : 'kg');
  const [f, setF] = useState({ n: '1', kg: unitKg ? String(unitKg < 1 ? Math.round(unitKg * 1000) : unitKg).replace('.', ',') : '', days: '', heads: String(heads || 1) });
  const raw = numOrNull(f.kg);
  const n = numOrNull(f.n), kgu = raw === null ? null : wu === 'g' ? raw / 1000 : raw, days = numOrNull(f.days), h = numOrNull(f.heads);
  const ok = !!(n && kgu && days && h && n > 0 && kgu > 0 && days > 0 && h > 0);
  const per = ok ? (n! * kgu!) / days! / h! : null;
  const inp = (k: keyof typeof f, label: string, w = '4.2rem') => (
    <input inputMode="decimal" aria-label={label} style={{ width: w }} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
  );
  return (
    <div className="fd-calc" role="group" aria-label={t('fd_calc_title')}>
      <p className="small" style={{ margin: 0 }}><b>{t('fd_calc_title')}</b></p>
      <div className="fd-calc-line">
        {inp('n', t('fd_calc_n'), '3.2rem')} <span>{unit}</span> <span>{t('fd_calc_of')}</span> {inp('kg', t('fd_calc_kg'))}
        <span className="segmented fd-unit-pick" role="group" aria-label={t('fd_unit_pick')}>{(['g', 'kg'] as const).map((u) => <button key={u} type="button" className={wu === u ? 'on' : ''} aria-pressed={wu === u} onClick={() => setWu(u)}>{u}</button>)}</span>
      </div>
      <div className="fd-calc-line">
        <span>{t('fd_calc_lasts')}</span> {inp('days', t('fd_calc_days'), '3.6rem')} <span>{t('fd_calc_days_w')}</span>
        <span>{t('fd_calc_for')}</span> {inp('heads', t('fd_calc_heads'), '3.6rem')} <span>{t('fd_calc_heads_w')}</span>
      </div>
      {per !== null && <p className="small" style={{ margin: 0 }}>{t('fd_calc_res', { n: num(n! * kgu!, n! * kgu! < 1 ? 3 : 1), days: num(days!, 0), heads: num(h!, 0) })} <b>{per < 1 ? t('fd_calc_res_g', { g: num(per * 1000, 0) }) : t('fd_calc_res_b', { kg: num(per, 2) })}</b></p>}
      <div className="row" style={{ gap: '.4rem' }}>
        <button type="button" className="btn small primary" disabled={!ok} onClick={() => onUse(Math.round(per! * 1000) / 1000, (n! * kgu!) / n!)}>{t('fd_calc_use')}</button>
        <button type="button" className="btn small ghost" onClick={onClose}>{t('cancel')}</button>
      </div>
    </div>
  );
}

// ---------------- Ration habituelle ----------------
const NICE = [0.05, 0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500];
const stepsFor = (unit: 'u' | 'kg') => (unit === 'u' ? [0.25, 0.5, 0.75, ...Array.from({ length: 39 }, (_, i) => 1 + i * 0.5), ...Array.from({ length: 80 }, (_, i) => 21 + i)] : NICE);

/** « − 1 botte + » : quantité pour tout le lot et la période ; le chiffre se tape aussi. */
function LotStepper({ value, unit, unitName, label, onChange }: { value: number; unit: 'u' | 'kg'; unitName: string; label: string; onChange: (v: number) => void }) {
  const { units, kg } = useQty();
  const [typing, setTyping] = useState<string | null>(null);
  const steps = stepsFor(unit);
  const down = [...steps].reverse().find((s) => s < value - 1e-9) ?? 0;
  const up = steps.find((s) => s > value + 1e-9) ?? value * 1.25;
  const commit = () => { const n = numOrNull(typing ?? ''); if (n !== null && n >= 0 && n <= 100000) onChange(n); setTyping(null); };
  return (
    <div className="fd-lstep" role="group" aria-label={label}>
      <button type="button" aria-label="−" onClick={() => onChange(down)} disabled={value <= 0}>−</button>
      {typing !== null
        ? <input autoFocus inputMode="decimal" value={typing} aria-label={label} onChange={(e) => setTyping(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
        : <output onClick={() => setTyping(String(Math.round(value * 1000) / 1000).replace('.', ','))}>{value ? (unit === 'u' ? units(value, unitName) : kg(value)) : '0'}</output>}
      <button type="button" aria-label="+" onClick={() => onChange(up)}>+</button>
    </div>
  );
}

function PlanEditor({ lot, stock, day, onStock, onClose, onSaved }: { lot: Lot; stock: Stock[]; day?: string; onStock: () => void; onClose: () => void; onSaved: () => void }) {
  const { t, farm, num, lang } = useApp();
  // le jour du serveur (le rythme et l'automatique sont calculés par lui)
  const today = day ?? todayIso();
  const [items, setItems] = useState<PlanItem[]>(lot.plan?.items ?? []);
  const [times, setTimes] = useState<string[]>(lot.plan?.times ?? ['morning']);
  const [water, setWater] = useState(lot.plan?.water ?? false);
  const [end, setEnd] = useState(lot.plan?.end_date ?? '');
  const [showEnd, setShowEnd] = useState(!!lot.plan?.end_date);
  const [every, setEvery] = useState(lot.plan?.every_days ?? 1);
  const [anchor, setAnchor] = useState(lot.plan?.anchor_date ?? today);
  const [auto, setAuto] = useState(lot.plan?.auto ?? false);
  const [unitOf, setUnitOf] = useState<Record<string, 'u' | 'kg'>>({});
  // « Plus de précision » ouvert d'office pour un aliment réglé par adultes / jeunes
  const [moreOpen, setMoreOpen] = useState<Record<string, boolean>>(() => Object.fromEntries((lot.plan?.items ?? []).filter((i) => i.split === 'age').map((i) => [i.stock_item_id ?? i.food + ':' + i.label, true])));
  const [otherOpen, setOtherOpen] = useState(false);
  const [buying, setBuying] = useState(false);
  const [known, setKnown] = useState<string[] | null>(null);
  const feedStock = stock.filter((s) => CAT_FOOD[s.category]);
  const keyOf = (i: PlanItem) => i.stock_item_id ?? i.food + ':' + i.label;
  const idx = (key: string) => items.findIndex((i) => keyOf(i) === key);
  const toggle = (it: PlanItem) => { const i = idx(keyOf(it)); setItems(i >= 0 ? items.filter((_, j) => j !== i) : [...items, it]); };
  const set = (i: number, patch: Partial<PlanItem>) => setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const values = useLoad<FeedValue[]>('/ref/feed-values');
  const fromStock = (s: Stock): PlanItem => {
    const brand = (values.data ?? []).find((v) => v.label && v.code === s.catalog_code);
    return { food: CAT_FOOD[s.category], label: s.name, stock_item_id: s.id, qty: s.category === 'mineral' ? null : 0.5, from_stock: true,
      ...(brand ? { nutri: { ref: brand.code, ms: brand.ms, ufl: brand.ufl, mat: brand.mat } } : {}) };
  };
  // un aliment acheté depuis l'éditeur est coché dès qu'il apparaît dans le stock
  useEffect(() => {
    if (!known) return;
    const fresh = feedStock.find((s) => !known.includes(s.id));
    if (fresh) { setItems((xs) => (xs.some((x) => x.stock_item_id === fresh.id) ? xs : [...xs, fromStock(fresh)])); setKnown(null); }
  }, [stock]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useSubmit(async () => {
    await put(`/farms/${farm!.id}/feeding/plans/${lot.id}`, { items, times: every > 1 ? ['morning'] : times, water, end_date: showEnd && end ? end : null,
      every_days: every, anchor_date: every > 1 ? anchor : null, auto });
    onSaved();
  });
  const [other, setOther] = useState('');
  const [calcFor, setCalcFor] = useState<number | null>(null);
  const [nutriFor, setNutriFor] = useState<number | null>(null);
  const [youngAll, setYoungAll] = useState<Record<number, boolean>>({});
  const sh = lot.shares;
  const hasYoung = !!sh && sh.young > 0 && sh.adults > 0;
  const heads = lot.heads;
  /** Part estimée d'un adulte et d'un jeune quand l'aliment est donné pour tout le lot. */
  const perAnimal = (it: PlanItem) => {
    if (!sh || !hasYoung || it.qty == null || !it.qty) return null;
    const den = sh.adults * (sh.app_adult ?? 0) + sh.young * (sh.app_young ?? 0);
    if (!den) return null;
    const total = it.qty * heads;
    return { adult: (total * (sh.app_adult ?? 0)) / den, young: (total * (sh.app_young ?? 0)) / den };
  };
  const { kg: fmtKg } = useFmt();
  const { units: fmtUnits } = useQty();
  const loc = lang === 'en' ? 'en' : 'fr';
  const wdName = (iso: string, style: 'short' | 'long' = 'long') => new Date(iso + 'T12:00:00').toLocaleDateString(loc, { weekday: style });
  // « chaque dimanche » pour une semaine, sinon « tous les 3 jours » (le jour de la semaine change)
  const when = every === 7 ? t('fd_when_week', { day: wdName(anchor) }) : t('fd_when_days', { n: every });
  // les 7 derniers jours jusqu'à aujourd'hui : choisir un jour de la semaine = la dernière fois qu'il est passé
  const week = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i - 6)).sort((a, b) => new Date(a + 'T12:00:00').getDay() - new Date(b + 'T12:00:00').getDay());
  const nextFrom = (() => { let x = anchor; while (x < today) x = addDaysIso(x, every); return x; })();
  const periodKg = (it: PlanItem) => itemTotal(it, lot) * every;
  // aliments sans article de stock (produits sur place, ou suivis sans stock)
  const farmFoods = FOODS.filter((f) => f !== 'other' && !feedStock.some((s) => s.name.toLowerCase() === t(`fd_food.${f}`).toLowerCase()));
  const check = rationCheck(items, lot);
  const summary = useMemo(() => {
    const parts: string[] = []; let last: { name: string; days: number } | null = null;
    for (const it of items) {
      if (isFree(it)) { parts.push(t('fd_sum_free', { food: it.label.toLowerCase() })); continue; }
      const total = periodKg(it);
      if (!total) continue;
      const { s, per } = perUnit(it, stock);
      parts.push(`${s && per ? fmtUnits(total / per, s.unit) : fmtKg(total)} ${t('fd_of')} ${it.label.toLowerCase()}`);
      const daily = itemTotal(it, lot);
      if (s && it.from_stock && s.estimated) { const kgu = per ?? s.kg_per_unit ?? 1; const days = (s.estimated * kgu) / daily; if (!last || days < last.days) last = { name: it.label.toLowerCase(), days }; }
    }
    return { parts, last };
  }, [items, lot, stock, every, t]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal title={`${t('fd_plan_title')} — ${lot.name}`} onClose={onClose}>
      <div className="stack fd-editor">
        <section className="fd-ed-block">
          <h3>{t('fd_q_what')}</h3>
          <div className="fd-picks">
            {feedStock.map((s) => {
              const on = idx(s.id) >= 0;
              return <button type="button" key={s.id} className={`fd-pick${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(fromStock(s))}>
                <FoodIcon food={CAT_FOOD[s.category]} size={18} /> {s.name}{s.estimated !== null && <small>{num(s.estimated, 1)} {unitWord(s.unit, s.estimated)}</small>}
              </button>;
            })}
            {items.filter((i) => !i.stock_item_id).map((it) => (
              <button type="button" key={keyOf(it)} className="fd-pick on" aria-pressed onClick={() => toggle(it)}><FoodIcon food={it.food} size={18} /> {it.label}</button>
            ))}
            <button type="button" className={`fd-pick add${otherOpen ? ' on' : ''}`} aria-expanded={otherOpen} onClick={() => setOtherOpen((v) => !v)}>＋ {t('fd_other_food')}</button>
          </div>
          {!feedStock.length && <p className="small muted" style={{ margin: 0 }}>{t('fd_no_stock_yet')}</p>}
          {otherOpen && (
            <div className="fd-other-box">
              <button type="button" className="btn small primary" onClick={() => { setKnown(feedStock.map((s) => s.id)); setBuying(true); }}>🛒 {t('fd_other_bought')}</button>
              <p className="small muted" style={{ margin: 0 }}>{t('fd_other_farm')}</p>
              <div className="fd-picks">
                {farmFoods.map((f) => {
                  const label = t(`fd_food.${f}`);
                  const on = idx(f + ':' + label) >= 0;
                  return <button type="button" key={f} className={`fd-pick${on ? ' on' : ''}`} aria-pressed={on}
                    onClick={() => toggle({ food: f, label, stock_item_id: null, qty: f === 'lick' ? null : 0.5, from_stock: false })}><FoodIcon food={f} size={18} /> {label}</button>;
                })}
              </div>
              <div className="row wrap fd-other">
                <input placeholder={t('fd_other_ph')} value={other} onChange={(e) => setOther(e.target.value)} aria-label={t('fd_food.other')} />
                <button type="button" className="btn small" disabled={!other.trim()} onClick={() => { toggle({ food: 'other', label: other.trim(), stock_item_id: null, qty: 0.5, from_stock: false }); setOther(''); }}>+ {t('add')}</button>
              </div>
            </div>
          )}
        </section>

        <section className="fd-ed-block">
          <h3>{t('fd_q_rhythm')}</h3>
          <div className="segmented fd-rhythm" role="group" aria-label={t('fd_q_rhythm')}>
            <button type="button" className={every === 1 ? 'on' : ''} aria-pressed={every === 1} onClick={() => setEvery(1)}>{t('fd_every_day')}</button>
            <button type="button" className={every > 1 ? 'on' : ''} aria-pressed={every > 1} onClick={() => setEvery(every > 1 ? every : 7)}>{t('fd_several_days')}</button>
          </div>
          {every === 1 ? <>
            <div className="fd-pills">
              {(['morning', 'evening'] as const).map((k) => {
                const on = times.includes(k);
                return <button type="button" key={k} className={`fd-pill${on ? ' on' : ''}`} aria-pressed={on}
                  onClick={() => setTimes(on ? (times.length > 1 ? times.filter((x) => x !== k) : times) : [...times, k])}>{k === 'morning' ? '☀️' : '🌙'} {t(`fd_${k}`)}</button>;
              })}
            </div>
            <small className="muted">{times.length > 1 ? t('fd_two_meals_note') : t('fd_one_meal_note')}</small>
          </> : <>
            <span className="small"><b>{t('fd_q_days')}</b></span>
            <div className="fd-days" role="group" aria-label={t('fd_q_days')}>
              {[2, 3, 4, 5, 6, 7].map((n) => <button type="button" key={n} className={every === n ? 'on' : ''} aria-pressed={every === n} aria-label={t('fd_n_days', { n })} onClick={() => setEvery(n)}>{n}</button>)}
            </div>
            <span className="small"><b>{t('fd_q_weekday')}</b></span>
            <div className="fd-wdays" role="group" aria-label={t('fd_q_weekday')}>
              {week.map((x) => { const on = new Date(x + 'T12:00:00').getDay() === new Date(anchor + 'T12:00:00').getDay();
                return <button type="button" key={x} className={on ? 'on' : ''} aria-pressed={on} aria-label={wdName(x)} onClick={() => setAnchor(x)}>{wdName(x, 'short').replace('.', '')}</button>; })}
            </div>
            <small className="muted">{nextFrom === today ? t('fd_next_today', { n: every }) : t('fd_next_on', { d: new Date(nextFrom + 'T12:00:00').toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' }), n: every })}</small>
          </>}
        </section>

        {items.map((it, i) => {
          const { s, per } = perUnit(it, stock);
          const rawPer = it.unit_kg ?? s?.kg_per_unit ?? null;
          const unit: 'u' | 'kg' = per ? unitOf[keyOf(it)] ?? 'u' : 'kg';
          const total = periodKg(it);
          const shown = unit === 'u' ? total / per! : total;
          const perHead = heads ? itemTotal(it, lot) / heads : 0;
          const setTotal = (v: number) => { const k = unit === 'u' ? v * per! : v; set(i, { qty: heads ? Math.round((k / every / heads) * 1e6) / 1e6 : k }); };
          const free = isFree(it);
          return (
            <section key={keyOf(it)} className="fd-ed-block fd-row">
              <h3><FoodIcon food={it.food} size={18} /> {heads ? t(every > 1 ? 'fd_q_how_much_days' : 'fd_q_how_much', { food: it.label, n: every }) : t('fd_per_head', { food: it.label })}</h3>
              {s && !rawPer && <label className="small fd-unitkg">{t('fd_unit_weight', { unit: s.unit })}
                <input inputMode="decimal" onChange={(e) => set(i, { unit_kg: numOrNull(e.target.value) })} aria-label={t('fd_unit_weight', { unit: s.unit })} /> kg</label>}
              {free ? (
                <div className="row wrap" style={{ gap: '.5rem' }}>
                  <span className="chip">{t('fd_free')}</span>
                  {it.food !== 'lick' && <button type="button" className="btn small" onClick={() => set(i, it.split === 'age' ? { qty: 0.5, qty_young: 0.25 } : { qty: 0.5 })}>{t('fd_set_qty')}</button>}
                </div>
              ) : it.split === 'age' && hasYoung ? (
                <p className="small muted" style={{ margin: 0 }}>{t('fd_age_set_below')} · {t('fd_q_for_lot', { q: unit === 'u' ? fmtUnits(shown, s!.unit) : fmtKg(total) })}</p>
              ) : heads ? <>
                <LotStepper value={Math.round(shown * 1000) / 1000} unit={unit} unitName={s?.unit ?? 'kg'} label={t('fd_lot_qty', { food: it.label })} onChange={setTotal} />
                <small className="fd-conv">{[unit === 'u' ? `≈ ${fmtKg(total)}` : null, perHead ? (every > 1 ? t('fd_q_head_day', { q: fmtKg(perHead) }) : t('fd_q_head', { q: fmtKg(perHead) })) : null].filter(Boolean).join(' · ')}</small>
              </> : <Stepper label={t('fd_per_head', { food: it.label })} value={it.qty} onChange={(v) => set(i, { qty: v })} />}
              <div className="row wrap" style={{ gap: '.4rem' }}>
                {per && !free && it.split !== 'age' && <span className="segmented fd-units" role="group" aria-label={t('fd_unit_pick')}>
                  <button type="button" className={unit === 'u' ? 'on' : ''} aria-pressed={unit === 'u'} onClick={() => setUnitOf({ ...unitOf, [keyOf(it)]: 'u' })}>{t('fd_in_units', { unit: unitWord(s!.unit, 2) })}</button>
                  <button type="button" className={unit === 'kg' ? 'on' : ''} aria-pressed={unit === 'kg'} onClick={() => setUnitOf({ ...unitOf, [keyOf(it)]: 'kg' })}>{t('fd_in_kg')}</button>
                </span>}
                {!free && <button type="button" className="btn ghost small" onClick={() => set(i, it.split === 'age' ? { qty: null, qty_young: null } : { qty: null })}>{t('fd_free')}</button>}
              </div>
              <details className="fd-more-box" open={!!moreOpen[keyOf(it)]} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; if (o !== !!moreOpen[keyOf(it)]) setMoreOpen((m) => ({ ...m, [keyOf(it)]: o })); }}>
                <summary>{t('fd_more_precise')}</summary>
                <div className="stack" style={{ gap: '.55rem', marginTop: '.5rem' }}>
                  {s && <label className="small fd-check"><input type="checkbox" checked={it.from_stock} onChange={(e) => set(i, { from_stock: e.target.checked })} /> {t('fd_take_stock')}</label>}
                  {hasYoung && it.food !== 'lick' && (
                    <span className="segmented fd-split" role="group" aria-label={t('fd_split', { food: it.label })}>
                      <button type="button" className={it.split !== 'age' ? 'on' : ''} aria-pressed={it.split !== 'age'} onClick={() => set(i, { split: 'lot', qty_young: undefined })}>{t('fd_split_lot')}</button>
                      <button type="button" className={it.split === 'age' ? 'on' : ''} aria-pressed={it.split === 'age'}
                        onClick={() => set(i, { split: 'age', qty_young: it.qty == null ? null : Math.round((perAnimal(it)?.young ?? it.qty / 2) * 1000) / 1000, qty: it.qty == null ? null : Math.round((perAnimal(it)?.adult ?? it.qty) * 1000) / 1000 })}>{t('fd_split_age')}</button>
                    </span>
                  )}
                  {it.split === 'age' && hasYoung && (
                    <div className="fd-age">
                      <div className="fd-age-line">
                        <span>{t('fd_each_adult')} <small className="muted">({sh!.adults})</small></span>
                        {it.qty === null
                          ? <button type="button" className="btn small primary" onClick={() => set(i, { qty: 0.5 })}>{t('fd_free')}</button>
                          : <span className="fd-qty"><Stepper label={t('fd_adult_qty', { food: it.label })} value={it.qty} onChange={(v) => set(i, { qty: v })} />
                            <button type="button" className="btn ghost small" onClick={() => set(i, { qty: null })}>{t('fd_free')}</button></span>}
                      </div>
                      <div className="fd-age-line">
                        <span>{t('fd_young_label')} <small className="muted">({sh!.young})</small></span>
                        {it.qty_young == null
                          ? <button type="button" className="btn small primary" onClick={() => set(i, { qty_young: 0.25 })}>{t('fd_free')}</button>
                          : <span className="fd-qty">
                            <Stepper label={t('fd_young_qty', { food: it.label })} value={youngAll[i] ? Math.round(it.qty_young * sh!.young * 1000) / 1000 : it.qty_young}
                              onChange={(v) => set(i, { qty_young: youngAll[i] ? Math.round((v / sh!.young) * 1000) / 1000 : v })} />
                            <button type="button" className="btn ghost small" onClick={() => set(i, { qty_young: null })}>{t('fd_free')}</button></span>}
                      </div>
                      {it.qty_young != null && sh!.young > 1 && (
                        <span className="segmented fd-young-mode" role="group" aria-label={t('fd_young_label')}>
                          <button type="button" className={!youngAll[i] ? 'on' : ''} aria-pressed={!youngAll[i]} onClick={() => setYoungAll({ ...youngAll, [i]: false })}>{t('fd_per_young')}</button>
                          <button type="button" className={youngAll[i] ? 'on' : ''} aria-pressed={!!youngAll[i]} onClick={() => setYoungAll({ ...youngAll, [i]: true })}>{t('fd_for_all_young', { n: sh!.young })}</button>
                        </span>
                      )}
                      {youngAll[i] && it.qty_young != null && <small className="muted">{t('fd_young_each_is', { q: fmtKg(it.qty_young) })}</small>}
                      <small className="muted">{t('fd_age_per_day')}</small>
                    </div>
                  )}
                  {it.split !== 'age' && perAnimal(it) && (
                    <div className="fd-share">
                      <span>{t('fd_each_adult')}</span><b>≈ {fmtKg(perAnimal(it)!.adult)} {t('fd_per_day_short')}</b>
                      <span>{t('fd_each_young')}</span><b>≈ {fmtKg(perAnimal(it)!.young)} {t('fd_per_day_short')}</b>
                      <small className="muted">{t('fd_share_hint')}</small>
                    </div>
                  )}
                  {it.food !== 'lick' && (it.nutri
                    ? <div className="fd-nutri-on">
                        <span>🔬 {nutriName(it.nutri, values.data ?? [], t, lang)} · {t('fd_nutri_line', { ufl: num(it.nutri.ufl, 2), mat: num(it.nutri.mat / 10, 1), ms: num(it.nutri.ms, 0) })}</span>
                        <button type="button" className="btn ghost small" onClick={() => setNutriFor(i)}>{t('edit')}</button>
                        <button type="button" className="btn ghost small" aria-label={t('fd_nutri_remove')} onClick={() => set(i, { nutri: null })}>✕</button>
                      </div>
                    : nutriFor !== i && <button type="button" className="fd-calc-open" onClick={() => setNutriFor(i)}>🔬 {t('fd_nutri_open')}</button>)}
                  {nutriFor === i && <NutriPicker item={it} values={values.data ?? []} suggest={s?.catalog_code ?? null} onClose={() => setNutriFor(null)} onUse={(n) => { set(i, { nutri: n }); setNutriFor(null); }} />}
                  {it.food !== 'lick' && it.split !== 'age' && calcFor !== i && <button type="button" className="fd-calc-open" onClick={() => setCalcFor(i)}>🧮 {t('fd_calc_open', { unit: s && !/^\d/.test(s.unit) ? s.unit : t(`fd_calc_unit.${it.food}`) })}</button>}
                  {calcFor === i && (
                    <DurationCalc unit={s && !/^\d/.test(s.unit) ? s.unit : t(`fd_calc_unit.${it.food}`)} unitKg={rawPer} heads={heads}
                      onClose={() => setCalcFor(null)}
                      onUse={(q, ukg) => { set(i, { qty: q, ...(s && !rawPer ? { unit_kg: ukg } : {}) }); setCalcFor(null); }} />
                  )}
                </div>
              </details>
            </section>
          );
        })}

        {check && <p className={`fd-check-line ${check.level}`}>{t(`fd_check_line.${check.level}`, { dm: num(check.dm, 2), app: num(check.app, 1) })}</p>}

        {items.length > 0 && (
          <section className="fd-ed-block fd-auto">
            <label className="row between nowrap" style={{ gap: '.8rem' }}>
              <span><b>{t('fd_auto')}</b><small className="muted" style={{ display: 'block' }}>{auto ? (every > 1 ? t('fd_auto_on_days', { d: when }) : t('fd_auto_on_daily')) : t('fd_auto_off')}</small></span>
              <input type="checkbox" className="switch" role="switch" checked={auto} onChange={(e) => setAuto(e.target.checked)} aria-label={t('fd_auto')} />
            </label>
          </section>
        )}

        <details className="fd-ed-block fd-more-box">
          <summary>{t('fd_more_options')}</summary>
          <div className="fd-pills" style={{ marginTop: '.5rem' }}>
            <button type="button" className={`fd-pill${water ? ' on' : ''}`} aria-pressed={water} onClick={() => setWater(!water)}>💧 {t('fd_water')}</button>
            <button type="button" className={`fd-pill${showEnd ? ' on' : ''}`} aria-pressed={showEnd} onClick={() => setShowEnd(!showEnd)}>{t('fd_until')}</button>
            {showEnd && <input type="date" value={end} min={today} onChange={(e) => setEnd(e.target.value)} aria-label={t('fd_until')} />}
          </div>
        </details>

        {summary.parts.length > 0 && (
          <div className="fd-total">
            <b>{t('fd_sum_title')}</b>
            <span>
              {every > 1
                ? t('fd_sum_days', { day: when.charAt(0).toUpperCase() + when.slice(1), list: summary.parts.join(t('fd_and')), n: heads, days: every })
                : t('fd_sum_daily', { list: summary.parts.join(t('fd_and')), n: heads }) + (times.length > 1 ? ` ${t('fd_in_meals', { n: times.length })}` : '') + '.'}
              {summary.last && <> {t('fd_lasts', { food: summary.last.name })} <b>≈ {(Math.floor(summary.last.days) === 1 ? t('fd_day_n_1') : t('fd_days_n', { n: Math.floor(summary.last.days) }))}</b>.</>}
              {auto && <> {every > 1 ? t('fd_sum_auto_days', { day: when }) : t('fd_sum_auto_daily')}</>}
            </span>
          </div>
        )}
        <ErrorMsg error={save.error} />
        <button type="button" className="btn primary big" disabled={save.busy} onClick={() => save.run()}>{t('fd_save_plan')}</button>
        <p className="small muted">{t('fd_descriptive')}</p>
      </div>
      {buying && <Modal title={t('al_buy')} onClose={() => { setBuying(false); setKnown(null); }}><PurchaseSheet items={stock} onDone={() => { setBuying(false); setOtherOpen(false); onStock(); }} /></Modal>}
    </Modal>
  );
}

/** « Étiquette du sac » : ce que le fabricant a écrit, recopié tel quel (aucune quantité conseillée par l'application). */
function BagLabel({ label: l }: { label: FeedLabel }) {
  const { t, num, lang } = useApp();
  const en = lang === 'en';
  return (
    <details className="fd-bag" open>
      <summary>🏷️ {t('fd_label_title')} · {l.maker}</summary>
      <p className="small" style={{ margin: '4px 0' }}><b>{en ? l.kind_en : l.kind_fr}</b></p>
      <dl className="fd-bag-facts">
        {l.facts.map((f) => <div key={f.k}><dt>{t(`fd_label_fact.${f.k}`)}</dt><dd>{num(f.v, f.v < 0.1 ? 3 : f.v < 1 ? 2 : 1)} %</dd></div>)}
      </dl>
      {(en ? l.extra_en : l.extra_fr) && <p className="small" style={{ margin: '4px 0' }}>{en ? l.extra_en : l.extra_fr}</p>}
      {(en ? l.compo_en : l.compo_fr) && <p className="small" style={{ margin: '4px 0' }}><b>{t('fd_label_compo')} :</b> {en ? l.compo_en : l.compo_fr}</p>}
      {(en ? l.dose_en : l.dose_fr) && <p className="small" style={{ margin: '4px 0' }}><b>{t('fd_label_dose')} :</b> {en ? l.dose_en : l.dose_fr}</p>}
      <small className="muted">{t('fd_label_note')}</small>
    </details>
  );
}
const nutriName = (n: Nutri, values: FeedValue[], t: (k: string, p?: Record<string, string | number>) => string, lang: string) => {
  const v = n.ref ? values.find((x) => x.code === n.ref) : null;
  return v ? (lang === 'en' ? v.name_en : v.name_fr) + (n.age_w ? ` · ${t('fd_cut_at', { n: n.age_w })}` : '') : t('fd_nutri_mine');
};
/** Suggestion de valeur nutritive d'après l'article de stock (catalogue) ou le type d'aliment. */
const FOOD_VALUE: Partial<Record<Food, string>> = { banana: 'F_BANANE', glyricidia: 'F_GLYR', bagasse: 'F_BAGASSE' };

/**
 * Valeur nutritive (facultative) : repère des tables (foins dont la luzerne, herbes tropicales, concentrés)
 * ou valeurs de l'analyse de l'éleveur. Sert à estimer l'énergie apportée sur la fiche de chaque animal.
 */
function NutriPicker({ item, values, suggest, onUse, onClose }: { item: PlanItem; values: FeedValue[]; suggest: string | null; onUse: (n: Nutri) => void; onClose: () => void }) {
  const { t, num, lang } = useApp();
  const name = (v: FeedValue) => (lang === 'en' ? v.name_en : v.name_fr);
  const sug = suggest ?? FOOD_VALUE[item.food] ?? null;
  const [code, setCode] = useState<string>(item.nutri ? item.nutri.ref ?? 'mine' : sug && values.some((v) => v.code === sug) ? sug : '');
  const [mine, setMine] = useState({ ms: item.nutri && !item.nutri.ref ? String(item.nutri.ms) : '', ufl: item.nutri && !item.nutri.ref ? String(item.nutri.ufl).replace('.', ',') : '', mat: item.nutri && !item.nutri.ref ? String(item.nutri.mat) : '' });
  const v0 = values.find((x) => x.code === code);
  // herbe des Antilles : valeurs selon l'âge de coupe (6 semaines par défaut)
  const [age, setAge] = useState<number>(item.nutri?.age_w ?? 6);
  const ageRow = v0?.ages ? v0.ages.find((a) => a.w === age) ?? v0.ages.find((a) => a.w === 6) ?? v0.ages[Math.min(1, v0.ages.length - 1)] : null;
  const v = v0 && ageRow ? { ...v0, ufl: ageRow.ufl, mat: ageRow.mat } : v0;
  const m = { ms: numOrNull(mine.ms), ufl: numOrNull(mine.ufl), mat: numOrNull(mine.mat) };
  const mineOk = m.ms !== null && m.ms >= 5 && m.ms <= 100 && m.ufl !== null && m.ufl >= 0 && m.ufl <= 2 && m.mat !== null && m.mat >= 0 && m.mat <= 700;
  const groups: FeedValue['group'][] = item.food === 'hay' ? ['hay', 'fresh', 'conc'] : item.food === 'pellets' ? ['conc', 'hay', 'fresh'] : ['fresh', 'hay', 'conc'];
  const inp = (k: keyof typeof mine, label: string, unit: string) => (
    <label className="fd-calc-f">{label}<span className="row nowrap"><input inputMode="decimal" value={mine[k]} aria-label={label} onChange={(e) => setMine({ ...mine, [k]: e.target.value })} /> <small>{unit}</small></span></label>
  );
  return (
    <div className="fd-calc fd-nutri" role="group" aria-label={t('fd_nutri_title')}>
      <div className="row between"><b>🔬 {t('fd_nutri_title')}</b><button type="button" className="btn ghost small" aria-label={t('close')} onClick={onClose}>✕</button></div>
      <p className="small muted" style={{ margin: 0 }}>{t('fd_nutri_hint')}</p>
      <select value={code} aria-label={t('fd_nutri_title')} onChange={(e) => setCode(e.target.value)}>
        <option value="">—</option>
        {groups.map((g) => (
          <optgroup key={g} label={t(`fd_nutri_group.${g}`)}>
            {values.filter((x) => x.group === g).map((x) => <option key={x.code} value={x.code}>{name(x)}{x.code === sug ? ' ★' : ''}</option>)}
          </optgroup>
        ))}
        <option value="mine">{t('fd_nutri_mine')}</option>
      </select>
      {v0?.ages && <div className="segmented fd-cut" role="radiogroup" aria-label={t('fd_cut_age')}>
        {v0.ages.map((a, i) => <button type="button" key={a.w} role="radio" aria-checked={ageRow?.w === a.w} className={ageRow?.w === a.w ? 'on' : ''} onClick={() => setAge(a.w)}>
          {t(i === v0.ages!.length - 1 && a.w >= 12 ? 'fd_cut_w_more' : 'fd_cut_w', { n: a.w })}</button>)}
      </div>}
      {v && <p className="fd-nutri-val">{t('fd_nutri_line', { ufl: num(v.ufl, 2), mat: num(v.mat / 10, 1), ms: num(v.ms, 0) })}</p>}
      {v0?.src === 'antilles' && <small className="muted">{t('fd_nutri_antilles')}</small>}
      {v?.est?.length ? <small className="muted">≈ {t('fd_nutri_est', { what: v.est.map((k) => t(`fd_nutri_${k}`)).join(', ') })}</small> : null}
      {v?.label && <BagLabel label={v.label} />}
      {code === 'mine' && <div className="fd-calc-grid">
        {inp('ms', t('fd_nutri_ms'), '%')}
        {inp('ufl', t('fd_nutri_ufl'), t('fd_nutri_per_dm'))}
        {inp('mat', t('fd_nutri_mat'), t('fd_nutri_g_dm'))}
      </div>}
      <button type="button" className="btn primary small" disabled={!(v || (code === 'mine' && mineOk))}
        onClick={() => onUse(v ? { ref: v.code, ms: v.ms, ufl: v.ufl, mat: v.mat, ...(ageRow ? { age_w: ageRow.w } : {}) } : { ref: null, ms: m.ms!, ufl: m.ufl!, mat: m.mat! })}>{t('fd_nutri_use')}</button>
      <small className="muted">{t('fd_nutri_src')}</small>
    </div>
  );
}

// ---------------- « ± Changer » : la ration de ce jour seulement ----------------
function ChangeSheet({ lot, stock, busy, error, onClose, onGive }: {
  lot: Lot; stock: Stock[]; busy: boolean; error: unknown; onClose: () => void; onGive: (items: (PlanItem & { given: boolean })[]) => void;
}) {
  const { t } = useApp();
  const lotQty = useLotQty(stock);
  const [items, setItems] = useState((lot.plan?.items ?? []).map((i) => ({ ...i, given: true })));
  const set = (i: number, p: Partial<PlanItem & { given: boolean }>) => setItems(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <Modal title={`${t('fd_change_title')} — ${lot.name}`} onClose={onClose}>
      <div className="stack fd-editor">
        <p className="small muted">{t('fd_change_hint')}</p>
        {items.map((it, i) => (
          <div key={i} className={`fd-row${it.given ? '' : ' off'}`}>
            <div className="fd-row-name">
              <label className="fd-check"><input type="checkbox" checked={it.given} onChange={(e) => set(i, { given: e.target.checked })} /> <b><FoodIcon food={it.food} size={18} /> {it.label}</b></label>
              <small>{t('fd_for_lot', { q: lotQty(it, lot) })}</small>
              {it.stock_item_id && it.given && <label className="small fd-check"><input type="checkbox" checked={it.from_stock} onChange={(e) => set(i, { from_stock: e.target.checked })} /> {t('fd_take_stock')}</label>}
            </div>
            {it.given && it.split !== 'age' && it.qty !== null && <Stepper label={t('fd_per_head', { food: it.label })} value={it.qty} onChange={(v) => set(i, { qty: v })} />}
            {it.given && it.split === 'age' && <span className="fd-age-steps">
              {it.qty !== null && <span><small>{t('fd_each_adult')}</small><Stepper label={t('fd_adult_qty', { food: it.label })} value={it.qty} onChange={(v) => set(i, { qty: v })} /></span>}
              {it.qty_young != null && <span><small>{t('fd_each_young')}</small><Stepper label={t('fd_young_qty', { food: it.label })} value={it.qty_young} onChange={(v) => set(i, { qty_young: v })} /></span>}
            </span>}
          </div>
        ))}
        <ErrorMsg error={error} />
        <button type="button" className="btn primary big" disabled={busy || !items.some((i) => i.given)} onClick={() => onGive(items)}>✓ {t('fd_given')}</button>
      </div>
    </Modal>
  );
}

// ---------------- Distribution ponctuelle (ancien formulaire, replié) ----------------
function ManualForm({ onSaved }: { onSaved: () => void }) {
  const { t, farm } = useApp();
  const lots = useLoad<any[]>(`/farms/${farm!.id}/lots`);
  const animals = useLoad<any[]>(`/farms/${farm!.id}/animals`);
  const init = { target: 'lot', animal_id: '', lot_id: '', feed: '', quantity_kg: '', basis: 'fresh', kind: 'distributed', start_date: todayIso(), end_date: '', cost_eur: '', note: '' };
  const [f, setF] = useState(init);
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const s = useSubmit(async () => {
    await post(`/farms/${farm!.id}/feeding`, {
      animal_id: f.target === 'animal' ? f.animal_id || null : null, lot_id: f.target === 'lot' ? f.lot_id || null : null, feed: f.feed, quantity_kg: numOrNull(f.quantity_kg),
      basis: f.basis, kind: f.kind, start_date: f.start_date, end_date: strOrNull(f.end_date), cost_eur: numOrNull(f.cost_eur), note: strOrNull(f.note),
    });
    onSaved();
  });
  return (
    <Card title={t('fd_manual')}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
        <div className="grid3">
          <Field label={t('target')}><select value={f.target} onChange={up('target')}><option value="lot">{t('target_lot')}</option><option value="animal">{t('target_animal')}</option></select></Field>
          {f.target === 'lot'
            ? <Field label={t('lot')} required><select required value={f.lot_id} onChange={up('lot_id')}><option value="">—</option>{(lots.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
            : <Field label={t('select_animal')} required><select required value={f.animal_id} onChange={up('animal_id')}><option value="">—</option>{(animals.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.internal_id}{a.name ? ` — ${a.name}` : ''}</option>)}</select></Field>}
          <Field label={t('feed')} required><input required value={f.feed} onChange={up('feed')} list="feeds" /></Field>
          <Field label={t('quantity_kg')} required><input required type="number" step="0.001" min="0" inputMode="decimal" value={f.quantity_kg} onChange={up('quantity_kg')} /></Field>
          <Field label={t('basis')}><select value={f.basis} onChange={up('basis')}><option value="fresh">{t('basis.fresh')}</option><option value="dm">{t('basis.dm')}</option></select></Field>
          <Field label={t('feeding_kind')}><select value={f.kind} onChange={up('kind')}><option value="distributed">{t('fkind.distributed')}</option><option value="consumed">{t('fkind.consumed')}</option></select></Field>
          <Field label={t('cost_eur')}><input type="number" step="0.01" min="0" inputMode="decimal" value={f.cost_eur} onChange={up('cost_eur')} /></Field>
          <Field label={t('start_date')} required><input type="date" required value={f.start_date} onChange={up('start_date')} /></Field>
          <Field label={t('end_date')}><input type="date" min={f.start_date} value={f.end_date} onChange={up('end_date')} /></Field>
          <Field label={t('note')}><input value={f.note} onChange={up('note')} /></Field>
        </div>
        <datalist id="feeds">{['Foin', 'Granulé', 'Bananes vertes', 'Bagasse', 'Feuilles de glyricidia', 'Pierre à lécher', 'Maïs', 'Tourteau de soja'].map((x) => <option key={x} value={x} />)}</datalist>
        <p className="small muted">{t('fd_manual_hint')}</p>
        <ErrorMsg error={s.error} />
        <button className="btn primary" disabled={s.busy}>{t('add')}</button>
      </form>
    </Card>
  );
}

// ---------------- Semaine ----------------
function WeekTab() {
  const { t, farm, d, num, lang } = useApp();
  const undo = useUndo();
  const week = useLoad<any>(`/farms/${farm!.id}/feeding/week`);
  const list = useLoad<any[]>(`/farms/${farm!.id}/feeding`);
  const write = canWrite(farm!.role);
  const rm = useSubmit(async (x: any) => {
    if (x.batch_id) await del(`/farms/${farm!.id}/feeding/give/${x.batch_id}`);
    else await del(`/farms/${farm!.id}/feeding/${x.id}`);
    undo({ title: t('fd_deleted') }); list.reload(); week.reload();
  });
  const w = week.data;
  const letter = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(lang === 'en' ? 'en' : 'fr', { weekday: 'narrow' });
  const missed = w?.lots.flatMap((l: any) => l.days.map((s: string, i: number) => (s === 'none' ? { lot: l.name, day: w.days[i] } : null)).filter(Boolean)) ?? [];
  // les distributions d'un même « Donné » sont regroupées sur une ligne
  const rows = useMemo(() => {
    const out: any[] = []; const seen = new Map<string, any>();
    for (const x of list.data ?? []) {
      if (x.batch_id && seen.has(x.batch_id)) { seen.get(x.batch_id).feeds.push(x); continue; }
      const r = { ...x, feeds: [x] }; out.push(r); if (x.batch_id) seen.set(x.batch_id, r);
    }
    return out.slice(0, 30);
  }, [list.data]);
  return (
    <>
      <ErrorMsg error={week.error || list.error || rm.error} />
      {w && (
        <Card title={`${d(w.start)} → ${d(w.end)}`}>
          <div className="fd-grid" style={{ gridTemplateColumns: `minmax(4.2rem, 1fr) repeat(7, minmax(1.55rem, 2.2rem))` }}>
            <span />{w.days.map((x: string) => <span key={x} className="fd-dh" title={d(x)}>{letter(x)}</span>)}
            {w.lots.map((l: any) => [
              <span key={l.id} className="fd-ln">{l.name}</span>,
              ...l.days.map((s: string, i: number) => <span key={l.id + i} className={`fd-cell ${s}`} title={`${l.name} · ${d(w.days[i])} · ${t(`fd_cell.${s}`)}`}>{{ given: '✓', covered: '✓', pasture: '🌿', none: '✕', future: '·', before: '·' }[s]}</span>),
            ])}
          </div>
          {missed.length > 0 && <p className="small muted">✕ {missed.slice(0, 3).map((m: any) => `${d(m.day)} : ${m.lot}`).join(' · ')} — {t('fd_missed_hint')}</p>}
          <p className="small muted">{t('fd_legend')}</p>
        </Card>
      )}
      {w && (
        <div className="fd-kpis">
          {w.month.stock.map((s: any) => <div key={s.id} className="fd-kpi"><b>{num(s.units, s.units < 10 ? 1 : 0)}</b><span>{s.unit} {s.name.toLowerCase()}</span><small>{t('fd_this_month')}</small></div>)}
          <div className="fd-kpi"><b>{num(w.month.kg, 0)} kg</b><span>{t('fd_distributed')}</span><small>{t('fd_this_month')}</small></div>
          <div className="fd-kpi"><b>{w.month.cost_per_head_day !== null ? `≈ ${num(w.month.cost_per_head_day, 2)} €` : '—'}</b><span>{t('fd_per_head_day')}</span><small>{w.month.cost !== null ? t('fd_month_cost', { c: num(w.month.cost, 2) }) : t('fd_no_price')}</small></div>
        </div>
      )}
      <Card title={t('fd_recent')} actions={<button className="btn small" onClick={() => downloadUrl(`/api/farms/${farm!.id}/export/feeding.csv`)}>{t('export_csv')}</button>}>
        {!rows.length && <p className="muted">{t('fd_nothing_yet')}</p>}
        <ul className="fd-recent">
          {rows.map((x) => (
            <li key={x.id}>
              <span className="ic" aria-hidden>{x.source === 'pasture' ? '🌿' : x.source === 'change' ? '±' : x.source === 'plan' ? '✓' : '+'}</span>
              <span className="tx">
                <b>{x.lot_name ?? x.internal_id} · {x.source === 'pasture' ? t('fd_pasture') : x.source === 'plan' ? t('fd_src.plan') : x.source === 'change' ? t('fd_src.change') : x.feed}</b>
                <small>{d(x.start_date)}{x.end_date ? ` → ${d(x.end_date)}` : ''} · {x.source === 'pasture' ? (x.note ?? '') : x.feeds.map((f: any) => `${f.feed} ${f.quantity_kg ? `${num(f.quantity_kg, 1)} kg` : t('fd_free')}`).join(', ')}{!x.source ? ` · ${t('fd_src.manual')}` : ''}</small>
              </span>
              {write && x.source !== 'pasture' && <button className="btn ghost small" aria-label={t('delete')} disabled={rm.busy} onClick={() => window.confirm(t('delete') + ' ?') && rm.run(x)}>✕</button>}
            </li>
          ))}
        </ul>
        <p className="small muted">{t('fd_cost_note')}</p>
      </Card>
    </>
  );
}
