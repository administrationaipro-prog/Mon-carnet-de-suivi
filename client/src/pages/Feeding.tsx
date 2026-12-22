import { AddToLot } from '../components/LotPicker';
import { useMemo, useState } from 'react';
import { ProtocolsCard } from './Nutrition';
import { AlimTabs } from '../components/AlimTabs';
import { Link, useSearchParams } from 'react-router-dom';
import { del, post, put, todayIso } from '../api';
import { useApp } from '../state';
import { useUndo } from '../components/Undo';
import { Card, ErrorMsg, Field, Modal, Notice, numOrNull, strOrNull, useLoad, useSubmit, downloadUrl } from '../components/ui';

/**
 * Alimentation : la ration habituelle de chaque lot est réglée une fois ; chaque jour « ✓ Donné » suffit.
 * Ce qui vient du stock en est retiré (facultatif, aliment par aliment) ; au pâturage, rien n'est retiré.
 * Chiffres descriptifs : l'application ne conseille aucune ration.
 */

type Food = 'hay' | 'pellets' | 'lick' | 'banana' | 'glyricidia' | 'bagasse' | 'other';
type Nutri = { ref: string | null; ms: number; ufl: number; mat: number };
type PlanItem = { food: Food; label: string; stock_item_id: string | null; qty: number | null; from_stock: boolean; unit_kg?: number | null;
  split?: 'lot' | 'age'; qty_young?: number | null; nutri?: Nutri | null };
type FeedLabel = { maker: string; kind_fr: string; kind_en: string; facts: { k: string; v: number }[]; extra_fr?: string; extra_en?: string; compo_fr?: string; compo_en?: string; dose_fr?: string; dose_en?: string };
type FeedValue = { code: string; group: 'hay' | 'fresh' | 'conc'; name_fr: string; name_en: string; ms: number; ufl: number; mat: number; dom?: boolean; label?: FeedLabel; est?: ('ms' | 'ufl' | 'mat')[] };
type Shares = { adults: number; young: number; app_adult: number | null; app_young: number | null };
/** Quantité du lot par jour (kg) : « pour tout le lot » = par bête × effectif ; « adultes / jeunes » = chacun sa quantité. */
const itemTotal = (it: PlanItem, l: { heads: number; shares?: Shares }) => it.split === 'age'
  ? (it.qty ?? 0) * (l.shares?.adults ?? l.heads) + (it.qty_young ?? 0) * (l.shares?.young ?? 0)
  : (it.qty ?? 0) * l.heads;
const isFree = (it: PlanItem) => (it.split === 'age' ? it.qty == null && it.qty_young == null : it.qty == null);
type Stock = { id: string; name: string; category: string; catalog_code?: string | null; unit: string; kg_per_unit: number | null; price_per_unit: number | null; estimated: number | null; days_left: number | null; status: string; rate_per_day: number | null };
type Lot = {
  id: string; name: string; heads: number; shares?: Shares;
  plan: { items: PlanItem[]; times: string[]; water: boolean; end_date: string | null; ended: boolean } | null;
  pasture: { since: string | null; day: number | null; parcel_id: string | null; parcel_name: string | null } | null;
  given: { batch_id: string | null; source: string; at: string; items: { feed: string; quantity_kg: number; from_stock: boolean }[] } | null;
};
type Today = { date: string; lots: Lot[]; no_lot: number; stock: Stock[] };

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
  return (it: PlanItem, lot: { heads: number; shares?: Shares }) => {
    if (isFree(it)) return t('fd_free');
    const total = itemTotal(it, lot);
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
      <div className="row between wrap">
        <div className="tabs" role="tablist">
          <button role="tab" className={tab === 'today' ? 'active' : ''} aria-selected={tab === 'today'} onClick={() => setParams({})}>{t('fd_today')}</button>
          <button role="tab" className={tab === 'week' ? 'active' : ''} aria-selected={tab === 'week'} onClick={() => setParams({ tab: 'week' })}>{t('fd_week')}</button>
        </div>
      </div>
      {tab === 'today' && <ProtocolsCard />}
      {tab === 'today' ? <TodayTab /> : <WeekTab />}
    </div>
  );
}

// ---------------- Aujourd'hui ----------------
function TodayTab() {
  const { t, farm, d, num } = useApp();
  const undo = useUndo();
  const day = useLoad<Today>(`/farms/${farm!.id}/feeding/today`);
  const [edit, setEdit] = useState<Lot | null>(null);
  const [change, setChange] = useState<Lot | null>(null);
  const [manual, setManual] = useState(false);
  const [moveFor, setMoveFor] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const [adding, setAdding] = useState<Lot | 'nolot' | null>(null);
  const parcels = useLoad<any[]>(`/farms/${farm!.id}/parcels`);
  const write = canWrite(farm!.role);
  const stock = day.data?.stock ?? [];
  const lotQty = useLotQty(stock);
  const give = useSubmit(async (lot: Lot, items?: (PlanItem & { given: boolean })[]) => {
    const r = await post(`/farms/${farm!.id}/feeding/give`, { lot_id: lot.id, items });
    const sub = r.withdrawn.length ? t('fd_withdrawn', { list: r.withdrawn.map((w: any) => `${num(w.units, 1)} ${w.unit} ${w.name.toLowerCase()}`).join(', ') }) : t('fd_no_withdraw');
    undo({ title: t('fd_given_toast', { lot: lot.name }), sub, undo: async () => { await del(`/farms/${farm!.id}/feeding/give/${r.batch_id}`); day.reload(); } });
    setChange(null); day.reload();
  });
  const pasture = useSubmit(async (lot: Lot, on: boolean) => { await post(`/farms/${farm!.id}/feeding/plans/${lot.id}/pasture`, { pasture: on }); day.reload(); });
  const cancel = useSubmit(async (batch: string) => { await del(`/farms/${farm!.id}/feeding/give/${batch}`); day.reload(); });
  const move = useSubmit(async (lot: Lot) => { await post(`/farms/${farm!.id}/feeding/plans/${lot.id}/move`, { parcel_id: moveTo }); setMoveFor(null); day.reload(); parcels.reload(); });
  // parcelles où le lot peut aller : libres ou au repos (les plus reposées d'abord)
  const targets = (l: Lot) => (parcels.data ?? []).filter((p) => p.id !== l.pasture?.parcel_id && !(p.occupation === 'occupied' && p.lot_id && p.lot_id !== l.id))
    .sort((a, b) => (Number(b.rest_days ?? (b.occupation === 'free' ? 9999 : -1))) - (Number(a.rest_days ?? (a.occupation === 'free' ? 9999 : -1))));
  if (!day.data) return <ErrorMsg error={day.error} />;
  const lots = day.data.lots;
  const toFeed = lots.filter((l) => !l.pasture && l.heads > 0);
  const fed = toFeed.filter((l) => l.given).length;
  const shown = stock.filter((s) => s.rate_per_day || lots.some((l) => l.plan?.items.some((i) => i.stock_item_id === s.id)));
  return (
    <>
      <div className="fd-sum">
        <b>{t('fd_progress', { n: fed, total: toFeed.length })}</b>
        <span className="fd-bar"><i style={{ width: `${toFeed.length ? (fed / toFeed.length) * 100 : 0}%` }} /></span>
        <span className="muted small">{d(day.data.date)}</span>
      </div>
      <ErrorMsg error={give.error || pasture.error || cancel.error || move.error} />
      {!lots.length && <Notice>{t('fd_no_lots')} <Link to="/herd">{t('fd_make_lots')} →</Link></Notice>}
      {day.data.no_lot > 0 && (
        <div className="fd-nolot" role="status">
          <span>📁 {t('lp_nolot_banner', { n: day.data.no_lot })}</span>
          {write && <button type="button" className="btn small" onClick={() => setAdding('nolot')}>{t('lp_assign')}</button>}
        </div>
      )}
      {adding && <AddToLot lot={adding === 'nolot' ? null : adding} noLotOnly={adding === 'nolot'} onClose={() => setAdding(null)} onDone={() => { setAdding(null); day.reload(); parcels.reload(); }} />}
      {lots.map((l) => {
        const status = l.pasture ? 'pasture' : l.given ? 'given' : !l.plan?.items.length ? 'noplan' : 'todo';
        return (
          <section key={l.id} className={`card fd-lot fd-${status}`} aria-label={l.name}>
            <header className="row between wrap">
              <h2>{l.name} <span className="muted small">{t('fd_heads', { n: l.heads })}</span></h2>
              {status === 'todo' && <span className="chip warn">{t('fd_to_give')}</span>}
              {status === 'given' && <span className="chip ok">✓ {new Date(l.given!.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
              {status === 'pasture' && <span className="chip info">🌿 {t('fd_on_pasture', { n: l.pasture!.day ?? 1 })}</span>}
            </header>
            {status === 'pasture' ? (
              <div className="fd-chips"><span className="fd-chip pasture"><FoodIcon food="pasture" size={20} /> {l.pasture!.parcel_name ?? t('fd_pasture')}{l.pasture!.since && <small>{t('fd_since', { d: d(l.pasture!.since) })}</small>}</span></div>
            ) : status === 'given' ? (
              <div className="fd-chips">{l.given!.items.map((g, i) => <span key={i} className="fd-chip done">{g.feed}<small>{g.quantity_kg ? `${num(g.quantity_kg, 1)} kg` : t('fd_free')}</small></span>)}</div>
            ) : l.plan?.items.length ? (
              <div className="fd-chips">{l.plan.items.map((it, i) => <span key={i} className="fd-chip"><FoodIcon food={it.food} size={20} /> {it.label}<small>{lotQty(it, l)}</small></span>)}</div>
            ) : <p className="muted small">{t('fd_no_plan')}</p>}
            {write && (
              <div className="fd-actions">
                {status === 'todo' && <>
                  <button className="btn primary big" disabled={give.busy || !l.heads} onClick={() => give.run(l)}>✓ {t('fd_given')}</button>
                  <button className="btn big" onClick={() => setChange(l)}>± {t('fd_change')}</button>
                </>}
                {status === 'noplan' && <button className="btn primary" onClick={() => setEdit(l)}>{t('fd_set_plan')}</button>}
                {status === 'given' && l.given!.batch_id && <button className="btn ghost small" disabled={cancel.busy} onClick={() => cancel.run(l.given!.batch_id!)}>↶ {t('fd_cancel_given')}</button>}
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
                {status !== 'noplan' && <button className="btn fd-edit-plan" onClick={() => setEdit(l)}>✏️ {t('fd_plan_link')}</button>}
                <button className="btn ghost small" onClick={() => setAdding(l)} aria-label={t('lp_add_to', { lot: l.name })}>＋ {t('lp_add_btn')}</button>
              </div>
            )}
          </section>
        );
      })}
      {shown.length > 0 && (
        <div className="fd-stock">
          {shown.map((s) => (
            <Link key={s.id} to="/stock" className={`fd-stock-tile ${s.status}`}>
              <span><FoodIcon food={CAT_FOOD[s.category] ?? 'other'} size={18} /> {s.name}</span>
              <b>{s.days_left !== null ? t('fd_days_left', { n: Math.floor(s.days_left) }) : s.estimated !== null ? `${num(s.estimated, 1)} ${s.unit}` : '—'}</b>
              <small>{s.estimated !== null ? `${num(s.estimated, 1)} ${s.unit}` : ''}{s.status === 'order' || s.status === 'empty' ? ` · ${t('fd_order')}` : ''}</small>
            </Link>
          ))}
        </div>
      )}
      {write && <button className="btn link fd-manual-link" onClick={() => setManual((v) => !v)}>+ {t('fd_manual')}</button>}
      {manual && <ManualForm onSaved={() => { setManual(false); day.reload(); }} />}
      {edit && <PlanEditor lot={edit} stock={stock} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); day.reload(); }} />}
      {change && <ChangeSheet lot={change} stock={stock} busy={give.busy} error={give.error} onClose={() => setChange(null)} onGive={(items) => give.run(change, items)} />}
    </>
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
function PlanEditor({ lot, stock, onClose, onSaved }: { lot: Lot; stock: Stock[]; onClose: () => void; onSaved: () => void }) {
  const { t, farm, num, lang } = useApp();
  const parcels = useLoad<any[]>(`/farms/${farm!.id}/parcels`);
  const [items, setItems] = useState<PlanItem[]>(lot.plan?.items ?? []);
  const [times, setTimes] = useState<string[]>(lot.plan?.times ?? ['morning']);
  const [water, setWater] = useState(lot.plan?.water ?? false);
  const [end, setEnd] = useState(lot.plan?.end_date ?? '');
  const [showEnd, setShowEnd] = useState(!!lot.plan?.end_date);
  const [pastureOpen, setPastureOpen] = useState(false);
  const [parcel, setParcel] = useState('');
  const feedStock = stock.filter((s) => CAT_FOOD[s.category]);
  const idx = (key: string) => items.findIndex((i) => (i.stock_item_id ?? i.food + ':' + i.label) === key);
  const toggle = (it: PlanItem) => {
    const k = it.stock_item_id ?? it.food + ':' + it.label;
    const i = idx(k);
    setItems(i >= 0 ? items.filter((_, j) => j !== i) : [...items, it]);
  };
  const set = (i: number, patch: Partial<PlanItem>) => setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const save = useSubmit(async () => {
    await put(`/farms/${farm!.id}/feeding/plans/${lot.id}`, { items, times, water, end_date: showEnd && end ? end : null });
    onSaved();
  });
  const goPasture = useSubmit(async () => {
    await post(`/farms/${farm!.id}/feeding/plans/${lot.id}/pasture`, { pasture: true, parcel_id: parcel || null });
    onSaved();
  });
  const summary = useMemo(() => {
    const parts: string[] = []; let last: { name: string; days: number } | null = null;
    for (const it of items) {
      const total = itemTotal(it, lot);
      if (!total) continue;
      const s = it.stock_item_id ? stock.find((x) => x.id === it.stock_item_id) : null;
      const per = it.unit_kg || s?.kg_per_unit;
      parts.push(s && per && per !== 1 ? t('fd_sum_part_units', { kg: num(total, 1), food: it.label.toLowerCase(), u: num(total / per, 1), unit: s.unit }) : t('fd_sum_part', { kg: num(total, 1), food: it.label.toLowerCase() }));
      if (s && per && it.from_stock && s.estimated) { const days = (s.estimated * per) / total; if (!last || days < last.days) last = { name: it.label.toLowerCase(), days }; }
    }
    return { parts, last };
  }, [items, lot, stock, t, num]);
  const catalog = FOODS.filter((f) => f !== 'other');
  const [other, setOther] = useState('');
  const [calcFor, setCalcFor] = useState<number | null>(null);
  const [nutriFor, setNutriFor] = useState<number | null>(null);
  const [youngAll, setYoungAll] = useState<Record<number, boolean>>({});
  const values = useLoad<FeedValue[]>('/ref/feed-values');
  const sh = lot.shares;
  const hasYoung = !!sh && sh.young > 0 && sh.adults > 0;
  /** Part estimée d'un adulte et d'un jeune quand l'aliment est donné pour tout le lot. */
  const perAnimal = (it: PlanItem) => {
    if (!sh || !hasYoung || it.qty == null || !it.qty) return null;
    const den = sh.adults * (sh.app_adult ?? 0) + sh.young * (sh.app_young ?? 0);
    if (!den) return null;
    const total = it.qty * lot.heads;
    return { adult: (total * (sh.app_adult ?? 0)) / den, young: (total * (sh.app_young ?? 0)) / den };
  };
  const { kg: fmtKg } = useFmt();
  return (
    <Modal title={`${t('fd_plan_title')} — ${lot.name}`} onClose={onClose}>
      <div className="stack fd-editor">
        <h3>1. {t('fd_step_foods')}</h3>
        <div className="fd-tiles">
          {feedStock.map((s) => {
            const on = idx(s.id) >= 0;
            // produit du commerce (étiquette connue) : sa valeur nutritive est reprise d'office
            const brand = (values.data ?? []).find((v) => v.label && v.code === s.catalog_code);
            return <button type="button" key={s.id} className={`fd-tile${on ? ' on' : ''}`} aria-pressed={on}
              onClick={() => toggle({ food: CAT_FOOD[s.category], label: s.name, stock_item_id: s.id, qty: s.category === 'mineral' ? null : 0.5, from_stock: true,
                ...(brand ? { nutri: { ref: brand.code, ms: brand.ms, ufl: brand.ufl, mat: brand.mat } } : {}) })}>
              <FoodIcon food={CAT_FOOD[s.category]} /><b>{s.name}</b><small>{s.estimated !== null ? `${num(s.estimated, 1)} ${s.unit}` : t('fd_in_stock')}</small>
            </button>;
          })}
          {catalog.map((f) => {
            const label = t(`fd_food.${f}`);
            if (feedStock.some((s) => s.name.toLowerCase() === label.toLowerCase())) return null;
            const on = idx(f + ':' + label) >= 0;
            return <button type="button" key={f} className={`fd-tile${on ? ' on' : ''}`} aria-pressed={on}
              onClick={() => toggle({ food: f, label, stock_item_id: null, qty: f === 'lick' ? null : 0.5, from_stock: false })}>
              <FoodIcon food={f} /><b>{label}</b><small>{t(`fd_food_sub.${f}`)}</small>
            </button>;
          })}
          <button type="button" className={`fd-tile${pastureOpen ? ' on' : ''}`} aria-pressed={pastureOpen} onClick={() => setPastureOpen((v) => !v)}>
            <FoodIcon food="pasture" /><b>{t('fd_pasture')}</b><small>{t('fd_parcel')}</small>
          </button>
        </div>
        <div className="row wrap fd-other">
          <input placeholder={t('fd_other_ph')} value={other} onChange={(e) => setOther(e.target.value)} aria-label={t('fd_food.other')} />
          <button type="button" className="btn small" disabled={!other.trim()} onClick={() => { toggle({ food: 'other', label: other.trim(), stock_item_id: null, qty: 0.5, from_stock: false }); setOther(''); }}>+ {t('fd_food.other')}</button>
        </div>
        {pastureOpen && (
          <div className="fd-pasture">
            <p className="small">{t('fd_pasture_hint')}</p>
            <Field label={t('fd_parcel')}>
              <select value={parcel} onChange={(e) => setParcel(e.target.value)}>
                <option value="">—</option>
                {(parcels.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <ErrorMsg error={goPasture.error} />
            <button type="button" className="btn" disabled={goPasture.busy} onClick={() => goPasture.run()}>🌿 {t('fd_put_out')}</button>
          </div>
        )}
        {items.length > 0 && <>
          <h3>2. {t('fd_step_qty')}</h3>
          {items.map((it, i) => {
            const s = it.stock_item_id ? stock.find((x) => x.id === it.stock_item_id) : null;
            const per = it.unit_kg ?? s?.kg_per_unit ?? null;
            return (
              <div key={i} className="fd-row">
                <div className="fd-row-name">
                  <b><FoodIcon food={it.food} size={18} /> {it.label}</b>
                  {s && per && per !== 1 && <small>{t('fd_unit_is', { unit: s.unit, kg: num(per, 1) })}</small>}
                  {s && !per && <label className="small fd-unitkg">{t('fd_unit_weight', { unit: s.unit })}
                    <input inputMode="decimal" onChange={(e) => set(i, { unit_kg: numOrNull(e.target.value) })} aria-label={t('fd_unit_weight', { unit: s.unit })} /> kg</label>}
                  {s && <label className="small fd-check"><input type="checkbox" checked={it.from_stock} onChange={(e) => set(i, { from_stock: e.target.checked })} /> {t('fd_take_stock')}</label>}
                </div>
                {hasYoung && it.food !== 'lick' && (
                  <span className="segmented fd-split" role="group" aria-label={t('fd_split', { food: it.label })}>
                    <button type="button" className={it.split !== 'age' ? 'on' : ''} aria-pressed={it.split !== 'age'} onClick={() => set(i, { split: 'lot', qty_young: undefined })}>{t('fd_split_lot')}</button>
                    <button type="button" className={it.split === 'age' ? 'on' : ''} aria-pressed={it.split === 'age'}
                      onClick={() => set(i, { split: 'age', qty_young: it.qty == null ? null : Math.round((perAnimal(it)?.young ?? it.qty / 2) * 1000) / 1000, qty: it.qty == null ? null : Math.round((perAnimal(it)?.adult ?? it.qty) * 1000) / 1000 })}>{t('fd_split_age')}</button>
                  </span>
                )}
                {it.split === 'age' && hasYoung ? (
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
                  </div>
                ) : it.qty === null
                  ? <button type="button" className="btn small primary" onClick={() => set(i, { qty: 0.5 })} title={t('fd_set_qty')}>{t('fd_free')}</button>
                  : <span className="fd-qty"><Stepper label={t('fd_per_head', { food: it.label })} value={it.qty} onChange={(v) => set(i, { qty: v })} />
                    <button type="button" className="btn ghost small" onClick={() => set(i, { qty: null })}>{t('fd_free')}</button></span>}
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
                  <DurationCalc unit={s && !/^\d/.test(s.unit) ? s.unit : t(`fd_calc_unit.${it.food}`)} unitKg={per} heads={lot.heads}
                    onClose={() => setCalcFor(null)}
                    onUse={(q, ukg) => { set(i, { qty: q, ...(s && !per ? { unit_kg: ukg } : {}) }); setCalcFor(null); }} />
                )}
              </div>
            );
          })}
          <h3>3. {t('fd_step_when')}</h3>
          <div className="fd-pills">
            {(['morning', 'evening'] as const).map((k) => {
              const on = times.includes(k);
              return <button type="button" key={k} className={`fd-pill${on ? ' on' : ''}`} aria-pressed={on}
                onClick={() => setTimes(on ? (times.length > 1 ? times.filter((x) => x !== k) : times) : [...times, k])}>{k === 'morning' ? '☀️' : '🌙'} {t(`fd_${k}`)}</button>;
            })}
            <button type="button" className={`fd-pill${water ? ' on' : ''}`} aria-pressed={water} onClick={() => setWater(!water)}>💧 {t('fd_water')}</button>
            <button type="button" className={`fd-pill${showEnd ? ' on' : ''}`} aria-pressed={showEnd} onClick={() => setShowEnd(!showEnd)}>{t('fd_until')}</button>
            {showEnd && <input type="date" value={end} min={todayIso()} onChange={(e) => setEnd(e.target.value)} aria-label={t('fd_until')} />}
          </div>
          {summary.parts.length > 0 && (
            <div className="fd-total">
              {t('fd_sum_for', { n: lot.heads })} <b>{summary.parts.join(t('fd_and'))}</b> {t('fd_per_day')}
              {times.length > 1 ? ` ${t('fd_in_meals', { n: times.length })}` : ''}.
              {summary.last && <> {t('fd_lasts', { food: summary.last.name })} <b>≈ {t('fd_days_n', { n: Math.floor(summary.last.days) })}</b>.</>}
            </div>
          )}
        </>}
        <ErrorMsg error={save.error} />
        <button type="button" className="btn primary big" disabled={save.busy} onClick={() => save.run()}>{t('fd_save_plan')}</button>
        <p className="small muted">{t('fd_descriptive')}</p>
      </div>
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
const nutriName = (n: Nutri, values: FeedValue[], t: (k: string) => string, lang: string) => {
  const v = n.ref ? values.find((x) => x.code === n.ref) : null;
  return v ? (lang === 'en' ? v.name_en : v.name_fr) : t('fd_nutri_mine');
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
  const v = values.find((x) => x.code === code);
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
      {v && <p className="fd-nutri-val">{t('fd_nutri_line', { ufl: num(v.ufl, 2), mat: num(v.mat / 10, 1), ms: num(v.ms, 0) })}</p>}
      {v?.est?.length ? <small className="muted">≈ {t('fd_nutri_est', { what: v.est.map((k) => t(`fd_nutri_${k}`)).join(', ') })}</small> : null}
      {v?.label && <BagLabel label={v.label} />}
      {code === 'mine' && <div className="fd-calc-grid">
        {inp('ms', t('fd_nutri_ms'), '%')}
        {inp('ufl', t('fd_nutri_ufl'), t('fd_nutri_per_dm'))}
        {inp('mat', t('fd_nutri_mat'), t('fd_nutri_g_dm'))}
      </div>}
      <button type="button" className="btn primary small" disabled={!(v || (code === 'mine' && mineOk))}
        onClick={() => onUse(v ? { ref: v.code, ms: v.ms, ufl: v.ufl, mat: v.mat } : { ref: null, ms: m.ms!, ufl: m.ufl!, mat: m.mat! })}>{t('fd_nutri_use')}</button>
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
              ...l.days.map((s: string, i: number) => <span key={l.id + i} className={`fd-cell ${s}`} title={`${l.name} · ${d(w.days[i])} · ${t(`fd_cell.${s}`)}`}>{{ given: '✓', pasture: '🌿', none: '✕', future: '·', before: '·' }[s]}</span>),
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
