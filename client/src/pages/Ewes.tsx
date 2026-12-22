import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../state';
import { post, put, del } from '../api';
import { Card, ErrorMsg, Loading, useLoad, useSubmit } from '../components/ui';
import { Icon } from '../components/Icon';

/**
 * Productivité des mères : carrière de chaque brebis, brebis à examiner selon les critères de l'éleveur,
 * indicateurs de reproduction par campagne. Des constats chiffrés tirés des saisies, jamais un conseil.
 */
const isWriter = (role?: string) => role === 'owner' || role === 'collaborator';
const CODES = ['no_weaned', 'light_lambs', 'long_interval', 'famacha', 'mastitis', 'lameness', 'age'] as const;
type Code = (typeof CODES)[number];
const GROUPS: { k: string; codes: Code[] }[] = [
  { k: 'repro', codes: ['no_weaned', 'light_lambs', 'long_interval'] },
  { k: 'health', codes: ['famacha', 'mastitis', 'lameness'] },
  { k: 'age', codes: ['age'] },
];
/** Seuil réglable de chaque critère : champ, bornes, pas. */
const PARAM: Partial<Record<Code, { f: string; min: number; max: number; step: number }>> = {
  no_weaned: { f: 'months', min: 3, max: 36, step: 1 }, light_lambs: { f: 'pct', min: 50, max: 100, step: 5 },
  long_interval: { f: 'months', min: 6, max: 24, step: 1 }, famacha: { f: 'count', min: 1, max: 6, step: 1 },
  lameness: { f: 'count', min: 1, max: 6, step: 1 }, age: { f: 'years', min: 3, max: 15, step: 1 },
};
const nameOf = (x: { name?: string | null; internal_id: string }) => x.name ? `${x.internal_id} · ${x.name}` : x.internal_id;

/** Texte d'une raison (critère rempli) avec ses chiffres. */
export function useReasonText() {
  const { t, num, d } = useApp();
  return (r: any) => {
    switch (r.code as Code) {
      case 'no_weaned': return t('pm_r.no_weaned', { n: r.months });
      case 'light_lambs': return t('pm_r.light_lambs', { v: num(r.value, 1), m: num(r.median, 1) });
      case 'long_interval': return t('pm_r.long_interval', { v: num(r.value, 1) });
      case 'famacha': return t('pm_r.famacha', { n: r.dates.length, dates: r.dates.map((x: string) => d(x)).join(', ') });
      case 'mastitis': return t('pm_r.mastitis', { date: d(r.date) });
      case 'lameness': return t('pm_r.lameness', { n: r.n });
      case 'age': return t('pm_r.age', { n: r.years });
      default: return r.code;
    }
  };
}

// ---------------- Fiche brebis : onglet Carrière ----------------
const FATE_CLS: Record<string, string> = { weaned: 'ok', nursing: 'info', dead: 'warn', exited: 'muted' };
export function CareerTab({ eweId }: { eweId: string }) {
  const { t, farm, num, d, pct } = useApp();
  const r = useLoad<any>(farm ? `/farms/${farm.id}/repro/ewes/${eweId}/career` : null, [eweId]);
  const reason = useReasonText();
  if (r.error) return <ErrorMsg error={r.error} />;
  if (!r.data) return <Loading />;
  const { career: c, lambings, health: h, medians: m, reasons, keep } = r.data;
  const n1 = (v: number | null, dg = 1) => (v === null ? '—' : num(v, dg));
  // réglette : place de la brebis entre la moins et la plus productive de l'élevage
  const lo = m.wpy_min, hi = m.wpy_max;
  const at = (v: number | null) => (v === null || lo === null || hi === null || hi === lo ? 50 : Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100)));
  return (
    <div className="stack-sm pm">
      {reasons.length > 0 ? (
        <Link to="/repro/brebis" className="pm-banner warn">
          <Icon name="info" size={22} />
          <span className="grow"><b>{t('pm_banner_flag', { n: reasons.length })}</b>{reasons.map((x: any, i: number) => <small key={i}>{reason(x)}</small>)}</span>
          <Icon name="chev" size={18} />
        </Link>
      ) : (
        <Link to="/repro/criteres" className="pm-banner ok">
          <Icon name="check" size={22} />
          <span className="grow"><b>{keep ? t('pm_banner_kept', { date: d(keep.until) }) : t('pm_banner_none')}</b></span>
          <Icon name="chev" size={18} />
        </Link>
      )}
      {c.n_lambings === 0 ? (
        <Card title={t('pm_essential')}><p className="muted" style={{ margin: 0 }}>{c.matings ? t('pm_no_lambing_mated', { n: c.matings }) : t('pm_no_lambing')}</p></Card>
      ) : <>
        <Card title={t('pm_essential')} actions={c.career_months !== null && <span className="small muted">{t('pm_career_months', { n: c.career_months })}</span>}>
          <div className="pm-big"><b>{n1(c.weaned_per_year, 1)}</b><span>{t('pm_wpy')}</span></div>
          {m.n > 1 && c.weaned_per_year !== null && lo !== null && hi !== null && hi > lo && <div className="pm-ruler" role="img" aria-label={t('pm_ruler_aria', { v: num(c.weaned_per_year, 1), lo: num(lo, 1), hi: num(hi, 1), m: num(m.weaned_per_year, 1) })}>
            <div className="pm-ruler-bar"><i className="pm-ruler-med" style={{ left: `${at(m.weaned_per_year)}%` }} /><i className="pm-ruler-dot" style={{ left: `${at(c.weaned_per_year)}%` }} /></div>
            <div className="pm-ruler-labels"><span>{num(lo, 1)}</span><span>{t('pm_median', { v: num(m.weaned_per_year, 1) })}</span><span>{num(hi, 1)}</span></div>
          </div>}
          <p className="small muted" style={{ margin: 0 }}>{t('pm_position', { n: m.n })}</p>
          <div className="pm-tiles">
            <div><b>{c.n_lambings}</b><span>{c.age_first_months !== null ? t('pm_t_lambings_age', { n: c.age_first_months }) : t('pm_t_lambings')}</span></div>
            <div><b>{c.born_total}</b><span>{t('pm_t_born', { v: n1(c.litter_mean, 2) })}</span></div>
            <div><b>{c.weaned}{c.nursing > 0 && <small> {t('pm_t_nursing', { n: c.nursing })}</small>}</b><span>{t('pm_t_weaned', { dead: c.dead_young, n: c.born_total })}</span></div>
            <div><b>{c.interval_months !== null ? <>{num(c.interval_months, 1)} <small>{t('pm_months')}</small></> : '—'}</b><span>{t('pm_t_interval')}</span></div>
          </div>
          <dl className="pm-compare">
            <dt>{t('pm_c_j30')}</dt><dd><b>{c.j30_mean !== null ? `${num(c.j30_mean, 1)} kg` : '—'}</b> <small>{m.j30 !== null ? t('pm_median', { v: num(m.j30, 1) }) : ''}</small></dd>
            <dt>{t('pm_c_interval')}</dt><dd><b>{c.interval_months !== null ? `${num(c.interval_months, 1)} ${t('pm_months')}` : '—'}</b> <small>{m.interval !== null ? t('pm_median', { v: num(m.interval, 1) }) : ''}</small></dd>
            {c.weaned_pct !== null && <><dt>{t('pm_c_weaned_pct')}</dt><dd><b>{pct(c.weaned_pct)}</b></dd></>}
          </dl>
        </Card>
        <Card title={t('pm_lambings')}>
          <ol className="pm-timeline">
            {lambings.map((l: any) => (
              <li key={l.date}>
                <div className="pm-tl-head"><b>{d(l.date)}</b><small className="muted">{l.gap_months !== null ? t('pm_gap', { n: num(l.gap_months, 1) }) : t('pm_first')}</small></div>
                {l.lambs.length > 0 && <div className="pm-lambs">{l.lambs.map((x: any) => (
                  <Link key={x.id} to={`/herd/${x.id}`} className={`pm-lamb ${FATE_CLS[x.fate]}`}>
                    <b>{x.internal_id}</b><span>{t(`sex.${x.sex}`).toLowerCase()}{x.birth_weight_kg ? ` ${num(x.birth_weight_kg, 1)} kg` : ''} · {t(`pm_fate.${x.fate}`)}</span>
                  </Link>
                ))}</div>}
                <div className="pm-chips">
                  <span className={`pm-chip ${l.nursing ? 'info' : l.dead_young ? 'warn' : 'ok'}`}>{l.nursing ? t('pm_chip_nursing', { n: l.nursing }) : t('pm_chip_weaned', { a: l.weaned, b: l.born_alive + l.born_dead })}</span>
                  {l.born_dead > 0 && <span className="pm-chip warn">{t('pm_chip_stillborn', { n: l.born_dead })}</span>}
                  {l.j30_mean !== null && <span className="pm-chip">{t('pm_chip_j30', { v: num(l.j30_mean, 1) })}</span>}
                  {l.unknown > 0 && <span className="pm-chip muted">{t('pm_chip_unknown', { n: l.unknown })}</span>}
                </div>
              </li>
            ))}
          </ol>
          <p className="small muted" style={{ margin: 0 }}>{t('pm_lambings_note')}</p>
        </Card>
      </>}
      <Card title={t('pm_health')}>
        {h.tours.length > 0 ? <>
          <div className="pm-grid" style={{ gridTemplateColumns: `6.5rem repeat(${h.tours.length}, minmax(0,1fr))` }}>
            <span />{h.tours.map((x: any) => <small key={x.date} className="muted">{d(x.date).slice(0, 5)}</small>)}
            <b>FAMACHA</b>{h.tours.map((x: any) => <span key={x.date} className={`pm-cell ${x.famacha === null ? '' : x.famacha >= 4 ? 'bad' : x.famacha === 3 ? 'warn' : 'ok'}`}>{x.famacha ?? '—'}</span>)}
            <b>{t('pm_bcs')}</b>{h.tours.map((x: any) => <span key={x.date} className="pm-cell">{x.bcs !== null ? num(x.bcs, 1) : '—'}</span>)}
          </div>
          <p className="small muted" style={{ margin: 0 }}>{t('pm_health_legend')}</p>
        </> : <p className="muted" style={{ margin: 0 }}>{t('pm_no_tour')}</p>}
        <ul className="small" style={{ margin: 0, paddingLeft: '1.1rem' }}>
          <li>{t('pm_dewormers', { n: h.dewormers_12m })}{m.dewormers !== null ? ` ${t('pm_median_paren', { v: num(m.dewormers, 0) })}` : ''}</li>
          <li>{h.mastitis.length || h.lameness.length ? t('pm_udder_legs', { a: h.mastitis.length, b: h.lameness.length }) : t('pm_no_udder_legs')}</li>
        </ul>
      </Card>
      <Link to="/analytics?tab=repro" className="btn">{t('pm_herd_kpis')} <Icon name="chev" size={16} /></Link>
      <p className="small muted" style={{ margin: 0 }}>{t('pm_disclaimer')}</p>
    </div>
  );
}

// ---------------- Brebis à examiner ----------------
export function ReviewPage() {
  const { t, farm, num, d } = useApp();
  const nav = useNavigate();
  const r = useLoad<any>(farm ? `/farms/${farm.id}/repro/review` : null);
  const reason = useReasonText();
  const [filter, setFilter] = useState<Code | 'all' | 'kept'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [months, setMonths] = useState<3 | 6 | 12>(6);
  const [why, setWhy] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const writer = isWriter(farm?.role);
  const keep = useSubmit(async (id: string) => { await post(`/farms/${farm!.id}/repro/keeps`, { ewe_id: id, months, reason: why || null }); setOpen(null); setWhy(''); r.reload(); });
  const unkeep = useSubmit(async (id: string) => { await del(`/farms/${farm!.id}/repro/keeps/${id}`); r.reload(); });
  if (!farm) return null;
  if (r.error) return <ErrorMsg error={r.error} />;
  if (!r.data) return <Loading />;
  const x = r.data;
  const active = CODES.filter((k) => x.criteria[k].on);
  const byCode = (k: Code) => x.items.filter((e: any) => e.reasons.some((rr: any) => rr.code === k)).length;
  const list = filter === 'kept' ? x.kept : filter === 'all' ? x.items : x.items.filter((e: any) => e.reasons.some((rr: any) => rr.code === filter));
  const exit = (ids: string[]) => nav(`/herd/sortie?ids=${ids.join(',')}&kind=culled`);
  return (
    <div className="stack pm">
      <Link to="/repro" className="back-link"><Icon name="back" size={18} />{t('nav_repro')}</Link>
      <div className="pm-head">
        <div className="grow"><h1 style={{ margin: 0 }}>{t('pm_review_title')}</h1>
          <p className="muted" style={{ margin: '.25rem 0 0' }}>{t('pm_review_sub', { n: x.items.length, total: x.adults })}</p></div>
        <Link to="/repro/criteres" className="icon-btn" aria-label={t('pm_criteria_btn')} title={t('pm_criteria_btn')}><Icon name="gear" /></Link>
      </div>
      {active.length === 0 ? <Card><p style={{ margin: 0 }}>{t('pm_no_criteria')}</p><Link to="/repro/criteres" className="btn primary" style={{ marginTop: '.6rem' }}>{t('pm_criteria_btn')}</Link></Card> : <>
        <div className="pm-filters" role="group" aria-label={t('pm_filter')}>
          <button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>{t('pm_all', { n: x.items.length })}</button>
          {active.map((k) => byCode(k) > 0 && <button key={k} type="button" aria-pressed={filter === k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{t(`pm_f.${k}`)} · {byCode(k)}</button>)}
          {x.kept.length > 0 && <button type="button" aria-pressed={filter === 'kept'} className={`kept ${filter === 'kept' ? 'on' : ''}`} onClick={() => setFilter('kept')}>{t('pm_kept', { n: x.kept.length })}</button>}
        </div>
        {writer && filter !== 'kept' && list.length > 0 && <div className="row between small">
          <span className="muted">{t('pm_sorted')}</span>
          <button type="button" className="link-btn" onClick={() => { setSelecting(!selecting); setSel([]); }}>{selecting ? t('cancel') : t('pm_select')}</button>
        </div>}
        {list.length === 0 && <Card><p className="muted" style={{ margin: 0 }}>{filter === 'kept' ? t('pm_none_kept') : t('pm_none')}</p></Card>}
        {list.map((e: any) => (
          <article key={e.id} className={`pm-card ${sel.includes(e.id) ? 'sel' : ''}`}>
            <div className="pm-card-head">
              {selecting && <input type="checkbox" aria-label={nameOf(e)} checked={sel.includes(e.id)} onChange={() => setSel(sel.includes(e.id) ? sel.filter((i) => i !== e.id) : [...sel, e.id])} />}
              <Link to={`/herd/${e.id}`} className="grow pm-card-link">
                <span><b>{nameOf(e)}</b><small className="muted">{[e.lot_name, e.birth_date ? t('rh_age', { n: Math.floor((Date.now() - Date.parse(e.birth_date)) / (365.25 * 86400000)) }) : null].filter(Boolean).join(' · ')}</small></span>
                <span className="pm-count">{t('pm_n_criteria', { n: e.reasons.length })}</span>
                <Icon name="chev" size={18} />
              </Link>
            </div>
            <ul className="pm-reasons">{e.reasons.map((rr: any, i: number) => <li key={i}><Icon name="info" size={18} />{reason(rr)}</li>)}</ul>
            <p className="pm-summary">{e.n_lambings ? t('pm_summary', { l: e.n_lambings, w: e.weaned, y: e.weaned_per_year !== null ? num(e.weaned_per_year, 1) : '—' }) : t('pm_summary_none', { m: e.matings })}</p>
            {e.keep && <p className="small muted" style={{ margin: 0 }}>{t('pm_kept_until', { date: d(e.keep.until) })}{e.keep.reason ? ` · « ${e.keep.reason} »` : ''}</p>}
            {writer && !selecting && open === e.id && <div className="pm-keep">
              <b>{t('pm_keep_title', { name: e.internal_id })}</b>
              <div className="pm-seg" role="group" aria-label={t('pm_keep_for')}>{([3, 6, 12] as const).map((n) => <button key={n} type="button" aria-pressed={months === n} className={months === n ? 'on' : ''} onClick={() => setMonths(n)}>{t('pm_n_months', { n })}</button>)}</div>
              <label className="field"><span className="field-label">{t('pm_keep_why')}</span><input value={why} maxLength={300} onChange={(ev) => setWhy(ev.target.value)} placeholder={t('pm_keep_ph')} /></label>
              <small className="muted">{t('pm_keep_note')}</small>
              <ErrorMsg error={keep.error} />
            </div>}
            {writer && !selecting && <div className="pm-actions">
              {filter === 'kept' ? <button type="button" className="btn" disabled={unkeep.busy} onClick={() => unkeep.run(e.id)}>{t('pm_unkeep')}</button>
                : open === e.id ? <button type="button" className="btn soft" disabled={keep.busy} onClick={() => keep.run(e.id)}>{t('pm_confirm')}</button>
                : <button type="button" className="btn" onClick={() => { setOpen(e.id); setMonths(6); setWhy(''); }}>{t('pm_keep')}</button>}
              <button type="button" className="btn primary" onClick={() => exit([e.id])}>{t('pm_exit')}</button>
            </div>}
          </article>
        ))}
        {selecting && sel.length > 0 && <div className="pm-sticky"><button type="button" className="btn primary" onClick={() => exit(sel)}>{t('pm_exit_n', { n: sel.length })}</button></div>}
      </>}
      <details className="more"><summary>{t('pm_how')}</summary>
        <ul className="small">{['pm_how1', 'pm_how2', 'pm_how3', 'pm_how4'].map((k) => <li key={k}>{t(k)}</li>)}</ul>
      </details>
      <p className="small muted" style={{ margin: 0 }}>{t('pm_review_disclaimer')}</p>
    </div>
  );
}

// ---------------- Mes critères ----------------
export function CriteriaPage() {
  const { t, farm } = useApp();
  const nav = useNavigate();
  const r = useLoad<any>(farm ? `/farms/${farm.id}/repro/review` : null);
  const [cr, setCr] = useState<any>(null);
  const [prev, setPrev] = useState<{ counts: Record<string, number>; flagged: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const writer = isWriter(farm?.role);
  useEffect(() => { if (r.data && !cr) { setCr(r.data.criteria); setPrev({ counts: r.data.counts, flagged: r.data.items.length + r.data.kept.length }); } }, [r.data, cr]);
  useEffect(() => {
    if (!cr || !farm) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { post(`/farms/${farm.id}/repro/review/preview`, cr).then(setPrev).catch(() => {}); }, 300);
    return () => window.clearTimeout(timer.current);
  }, [cr, farm]);
  const save = useSubmit(async () => { await put(`/farms/${farm!.id}/repro/criteria`, cr); nav('/repro/brebis'); });
  if (!farm) return null;
  if (r.error) return <ErrorMsg error={r.error} />;
  if (!cr) return <Loading />;
  const set = (k: Code, patch: any) => setCr({ ...cr, [k]: { ...cr[k], ...patch } });
  const DEF = { no_weaned: { on: true, months: 12 }, light_lambs: { on: true, pct: 85 }, long_interval: { on: false, months: 12 }, famacha: { on: true, count: 2 }, mastitis: { on: true }, lameness: { on: false, count: 2 }, age: { on: false, years: 7 } };
  return (
    <form className="stack pm" onSubmit={(e) => { e.preventDefault(); save.run(); }}>
      <Link to="/repro/brebis" className="back-link"><Icon name="back" size={18} />{t('pm_review_title')}</Link>
      <h1 style={{ margin: 0 }}>{t('pm_criteria_title')}</h1>
      <p className="muted" style={{ margin: 0 }}>{t('pm_criteria_sub')}</p>
      {GROUPS.map((g) => (
        <section key={g.k} className="stack-sm">
          <h2 className="pm-group">{t(`pm_g.${g.k}`)}</h2>
          {g.codes.map((k) => {
            const p = PARAM[k];
            const n = prev?.counts[k] ?? 0;
            return (
              <div key={k} className={`pm-crit ${cr[k].on ? 'on' : ''}`}>
                <label className="pm-crit-head">
                  <input type="checkbox" role="switch" className="pm-switch" checked={cr[k].on} disabled={!writer} onChange={(e) => set(k, { on: e.target.checked })} />
                  <span className="grow">{t(`pm_c.${k}`)}</span>
                  <span className={`pm-count ${cr[k].on ? '' : 'off'}`}>{t('pm_n_ewes', { n })}</span>
                </label>
                {p && <div className="pm-crit-val">
                  <span>{t(`pm_cb.${k}`)}</span>
                  <span className="pm-stepper">
                    <button type="button" aria-label={t('pm_less')} disabled={!writer || cr[k][p.f] <= p.min} onClick={() => set(k, { [p.f]: Math.max(p.min, cr[k][p.f] - p.step) })}>−</button>
                    <output aria-live="polite">{cr[k][p.f]}</output>
                    <button type="button" aria-label={t('pm_more')} disabled={!writer || cr[k][p.f] >= p.max} onClick={() => set(k, { [p.f]: Math.min(p.max, cr[k][p.f] + p.step) })}>+</button>
                  </span>
                  <span>{t(`pm_ca.${k}`)}</span>
                </div>}
                <small className="muted">{t(`pm_cs.${k}`)}</small>
              </div>
            );
          })}
        </section>
      ))}
      <ErrorMsg error={save.error} />
      {writer && <>
        <button className="btn primary big" disabled={save.busy}>{t('pm_save', { n: prev?.flagged ?? 0 })}</button>
        <button type="button" className="link-btn" onClick={() => setCr(DEF)}>{t('pm_reset')}</button>
      </>}
    </form>
  );
}

// ---------------- Analyses : onglet Reproduction ----------------
export function ReproKpis() {
  const { t, farm, num, pct } = useApp();
  const [year, setYear] = useState<number | null>(null);
  const r = useLoad<any>(farm ? `/farms/${farm.id}/repro/kpis${year ? `?campaign=${year}` : ''}` : null, [year]);
  const [show, setShow] = useState<string | null>(null);
  if (r.error) return <ErrorMsg error={r.error} />;
  if (!r.data) return <Loading />;
  const x = r.data;
  if (!x.current) return <Card><p className="muted" style={{ margin: 0 }}>{t('pm_kpi_empty')}</p></Card>;
  const k = x.current, p = x.previous;
  const camp = (y: number) => `${y}–${y + 1}`;
  const prevTxt = (v: string | null) => (p && v ? t('pm_prev', { c: camp(p.year), v }) : '');
  const missing = k.missing.lambings_without_count + k.missing.without_mating_date;
  const maxM = Math.max(1, ...k.per_month);
  const MONTHS = t('pm_months_letters').split('');
  const lists: Record<string, { id: string; label: string }[]> = {
    fertility: k.not_lambed.map((e: any) => ({ id: e.id, label: nameOf(e) })),
    mortality: k.dead_lambs.map((e: any) => ({ id: e.id, label: `${e.internal_id} (${e.dam})` })),
  };
  const kpis = [
    { key: 'fertility', v: k.fertility.value !== null ? pct(k.fertility.value) : '—', plain: t('pm_k_fert_plain'), prev: prevTxt(p?.fertility.value != null ? pct(p.fertility.value) : null),
      calc: t('pm_k_fert_calc', { a: k.fertility.num, b: k.fertility.den }) + (k.fertility.ci ? ` · ${t('pm_k_ci', { lo: pct(k.fertility.ci.low), hi: pct(k.fertility.ci.high) })}` : ''), more: k.not_lambed.length ? t('pm_k_fert_more', { n: k.not_lambed.length }) : null },
    { key: 'prolificacy', v: k.prolificacy.value !== null ? num(k.prolificacy.value, 2) : '—', plain: t('pm_k_prol_plain'), prev: prevTxt(p?.prolificacy.value != null ? num(p.prolificacy.value, 2) : null),
      calc: t('pm_k_prol_calc', { a: k.prolificacy.num, b: k.prolificacy.den, d: k.prolificacy.doubles, s: k.prolificacy.singles }), more: null },
    { key: 'mortality', v: k.mortality.value !== null ? pct(k.mortality.value) : '—', plain: t('pm_k_mort_plain'), prev: prevTxt(p?.mortality.value != null ? pct(p.mortality.value) : null),
      calc: t('pm_k_mort_calc', { a: k.mortality.num, b: k.mortality.den, s: k.mortality.first_week }), more: k.dead_lambs.length ? t('pm_k_mort_more', { n: k.dead_lambs.length }) : null },
    { key: 'interval', v: k.interval.median !== null ? `${num(k.interval.median, 1)} ${t('pm_months')}` : '—', plain: t('pm_k_int_plain', { n: k.interval.n }), prev: prevTxt(p?.interval.median != null ? num(p.interval.median, 1) : null),
      calc: k.interval.n ? t('pm_k_range', { a: num(k.interval.min, 1), b: num(k.interval.max, 1) }) : t('pm_k_int_none'), more: null },
    { key: 'first_age', v: k.first_age.median !== null ? `${num(k.first_age.median, 0)} ${t('pm_months')}` : '—', plain: t('pm_k_age_plain', { n: k.first_age.n }), prev: prevTxt(p?.first_age.median != null ? num(p.first_age.median, 0) : null),
      calc: k.first_age.n ? t('pm_k_range', { a: num(k.first_age.min, 0), b: num(k.first_age.max, 0) }) : t('pm_k_age_none'), more: null },
  ];
  return (
    <div className="stack-sm pm">
      <label className="field"><span className="field-label">{t('pm_campaign')}</span>
        <select value={k.year} onChange={(e) => setYear(Number(e.target.value))}>
          {x.campaigns.map((y: number) => <option key={y} value={y}>{camp(y)}{x.campaigns.includes(y - 1) ? ` · ${t('pm_vs', { c: camp(y - 1) })}` : ''}</option>)}
        </select>
      </label>
      {missing > 0 && <details className="pm-banner warn as-details">
        <summary><Icon name="info" size={20} /><span className="grow"><b>{t('pm_missing', { n: missing })}</b><small>{[k.missing.lambings_without_count ? t('pm_missing_count', { n: k.missing.lambings_without_count }) : '', k.missing.without_mating_date ? t('pm_missing_mating', { n: k.missing.without_mating_date }) : ''].filter(Boolean).join(', ')}</small></span><Icon name="chev" size={18} /></summary>
        <p className="small" style={{ margin: '.5rem 0 0' }}>{t('pm_missing_help')}</p>
        <Link to="/repro/journal" className="btn small" style={{ marginTop: '.5rem' }}>{t('rh_journal')}</Link>
      </details>}
      <section className="pm-hero">
        <span className="pm-hero-k">{t('pm_k_prod')}</span>
        <div className="pm-hero-v"><b>{k.productivity.value !== null ? num(k.productivity.value, 2) : '—'}</b>
          {p?.productivity.value != null && <span className="pm-hero-prev">{k.productivity.value !== null && k.productivity.value > p.productivity.value ? '↑' : k.productivity.value !== null && k.productivity.value < p.productivity.value ? '↓' : '='} {camp(p.year)} : {num(p.productivity.value, 2)}</span>}</div>
        <span>{t('pm_k_prod_calc', { a: k.productivity.num, b: k.productivity.den })}{k.productivity.nursing ? ` · ${t('pm_k_prod_nursing', { n: k.productivity.nursing })}` : ''}</span>
        <b className="small" style={{ marginTop: '.5rem' }}>{t('pm_k_steps')}</b>
        <div className="pm-hero-steps">
          <div><b>{k.fertility.value !== null ? pct(k.fertility.value) : '—'}</b>{t('pm_k_s1')}</div>
          <div><b>{k.prolificacy.value !== null ? num(k.prolificacy.value, 2) : '—'}</b>{t('pm_k_s2')}</div>
          <div><b>{k.survival.value !== null ? pct(k.survival.value) : '—'}</b>{t('pm_k_s3')}</div>
        </div>
      </section>
      {kpis.map((q) => (
        <section key={q.key} className="pm-kpi">
          <div className="pm-kpi-head"><h3>{t(`pm_k.${q.key}`)}</h3><b>{q.v}</b></div>
          <div className="pm-kpi-sub"><span>{q.plain}</span><span>{q.prev}</span></div>
          <span className="small">{q.calc}</span>
          {q.more && <button type="button" className="link-btn" aria-expanded={show === q.key} onClick={() => setShow(show === q.key ? null : q.key)}>{q.more} <Icon name="chev" size={14} /></button>}
          {show === q.key && lists[q.key] && <ul className="pm-mini">{lists[q.key].map((e) => <li key={e.id}><Link to={`/herd/${e.id}`}>{e.label}</Link></li>)}</ul>}
        </section>
      ))}
      <section className="pm-kpi">
        <div className="pm-kpi-head"><h3>{t('pm_k_months')}</h3></div>
        <div className="pm-bars" role="img" aria-label={k.per_month.map((n: number, i: number) => (n ? `${MONTHS[i]} ${n}` : '')).filter(Boolean).join(', ')}>
          {k.per_month.map((n: number, i: number) => <div key={i}><small>{n || ''}</small><i style={{ height: `${(n / maxM) * 70}px` }} /><span>{MONTHS[i]}</span></div>)}
        </div>
      </section>
      <p className="small muted" style={{ margin: 0 }}>{t('pm_kpi_disclaimer', { n: k.mated })}</p>
    </div>
  );
}
