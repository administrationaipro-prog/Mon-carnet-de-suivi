import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApp } from '../state';
import { post, put, del, todayIso } from '../api';
import { Card, ErrorMsg, Field, Loading, Modal, Notice, numOrNull, useLoad, useSubmit } from '../components/ui';
import { Icon } from '../components/Icon';

/**
 * Poids, race et protocole du vétérinaire.
 * L'application rapproche la ration et les pesées et les compare au repère de la race : c'est une estimation, jamais un conseil.
 * Le protocole d'alimentation est rédigé et signé par le vétérinaire ; l'éleveur le suit.
 */
const OBJ = ['fattening', 'production', 'maintenance'] as const;
const FOODS = ['hay', 'pellets', 'lick', 'banana', 'glyricidia', 'bagasse', 'other'] as const;
const isWriter = (role?: string) => role === 'owner' || role === 'collaborator';

type Pt = { x: number; y: number };
/** Petit graphique en SVG : échelles linéaires, graduations du poids. */
function scale(xs: [number, number], ys: [number, number], w: number, h: number, pad = { l: 30, r: 10, t: 12, b: 22 }) {
  const sx = (v: number) => pad.l + ((v - xs[0]) / (xs[1] - xs[0] || 1)) * (w - pad.l - pad.r);
  const sy = (v: number) => pad.t + (1 - (v - ys[0]) / (ys[1] - ys[0] || 1)) * (h - pad.t - pad.b);
  return { sx, sy };
}
function ticks(min: number, max: number) {
  const step = max - min > 12 ? 5 : max - min > 5 ? 2 : 1;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v);
  return out;
}
const dayNum = (iso: string) => Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000);

// ---------------- Fiche animal : tendance de poids ----------------
export function WeightTrendCard({ animalId }: { animalId: string }) {
  const { t, farm, num, d, lang } = useApp();
  const r = useLoad<any>(farm ? `/farms/${farm.id}/animals/${animalId}/weight-trend` : null, [animalId]);
  const [ask, setAsk] = useState(false);
  const x = r.data;
  if (!x || x.status !== 'ok') return null;
  const tr = x.trend;
  const vet = farm!.role === 'vet';
  const tone = ['slow', 'loss', 'ration_under'].includes(tr.verdict) ? 'warn' : ['fast', 'gain', 'ration_over'].includes(tr.verdict) ? 'info' : tr.verdict === 'unknown' ? 'muted' : 'ok';
  const breeds = x.ref.breeds.map((b: any) => (lang === 'en' ? b.label_en : b.label_fr)).join(' × ');
  const range = `${x.ref.gain[0]}–${x.ref.gain[1]} g/j`;
  return (
    <Card title={t('wt_title')} actions={<span className="chip">{t('wt_estimate')}</span>} className="wt">
      <div className={`wt-verdict ${tone}`}>
        <Icon name={tone === 'ok' ? 'check' : tone === 'muted' ? 'chart' : 'trend'} size={26} />
        <div>
          <b>{t(`wt_v.${tr.verdict}`)}</b>
          {tr.confidence && <span className="small">{t(`wt_conf.${tr.confidence}`)}</span>}
        </div>
      </div>
      <div className="wt-tiles">
        <div>
          <span className="wt-k">{t('wt_ration_says')}</span>
          {x.ration?.coverage_pct != null ? <>
            <b>≈ {x.ration.coverage_pct} %</b>
            <span className="small muted">{t('wt_of_need', { a: num(x.ration.ufl, 2), b: num(x.profile.need_ufl, 2) })}</span>
          </> : <span className="small muted">{x.pasture ? t('wt_ration_pasture') : ['milk', 'starting', 'suckling'].includes(x.profile.stage) ? t('wt_ration_milk') : t('wt_ration_none')}</span>}
        </div>
        <div>
          <span className="wt-k">{t('wt_weighings_say')}</span>
          {tr.gain ? <>
            <b>{tr.gain.gain_g} g/j</b>
            <span className="small muted">{t('wt_over_days', { n: tr.gain.days })}{x.growing ? <><br />{t('wt_ref_range', { r: range })}</> : null}</span>
          </> : <span className="small muted">{t('wt_need_weighings')}</span>}
        </div>
      </div>
      {x.weighings.length > 0 && <TrendChart x={x} />}
      <details className="wt-why">
        <summary>{t('wt_why')}</summary>
        <ul className="small">
          {x.ration && <li>{t('wt_why_ration', { list: x.ration.items.map((i: any) => `${i.label.toLowerCase()} ${i.free ? (i.free_est_kg ? `≈ ${num(i.free_est_kg, 2)} kg` : t('fd_free')) : `${num(i.kg, 2)} kg`}`).join(' + ') })}</li>}
          <li>{t('wt_why_need', { w: num(x.profile.weight, 1), breed: breeds || t('wt_breed_unknown'), adult: num(x.ref.adult_kg, 0) })}{x.profile.weight_estimated ? ` ${t('rc_w_est')}` : ''}</li>
          {x.growing && <li>{x.ref.gain_known ? t('wt_why_ref', { r: range }) : t('wt_why_ref_generic', { r: range })}{x.ref.custom ? ` ${t('wt_ref_custom')}` : ''}</li>}
          {x.activity_pct ? <li>{t('wt_why_grazing', { p: x.activity_pct })}</li> : null}
          <li>{t('wt_why_weighings', { n: x.weighings.length, date: x.weighings.length ? d(x.weighings[x.weighings.length - 1].date) : '—' })}</li>
        </ul>
      </details>
      <p className="small muted" style={{ margin: 0 }}>{t('wt_disclaimer')}</p>
      <div className="wt-actions">
        <Link className="btn" to="/feeding/races">{t('wt_breed_refs')}</Link>
        {x.protocol ? <Link className="btn primary" to={`/feeding/protocoles/${x.protocol.id}`}>{t('wt_open_protocol', { w: x.protocol.week })}</Link>
          : vet ? <Link className="btn primary" to={`/feeding/protocoles/nouveau?animal=${animalId}`}>{t('pr_write')}</Link>
          : isWriter(farm!.role) ? <button className="btn primary" onClick={() => setAsk(true)}>{t('pr_ask')}</button> : null}
      </div>
      {ask && <RequestModal animalId={animalId} onClose={() => setAsk(false)} />}
    </Card>
  );
}

function TrendChart({ x }: { x: any }) {
  const { t, num } = useApp();
  const tr = x.trend;
  const today = dayNum(x.today);
  const ws: Pt[] = x.weighings.map((w: any) => ({ x: dayNum(w.date) - today, y: w.kg }));
  const xs: [number, number] = [Math.min(-30, ws[0].x), 30];
  const vals = [...ws.map((p) => p.y), ...(tr.projection ? [tr.projection.kg] : []), ...(tr.ref_zone ?? [])];
  const ys: [number, number] = [Math.floor(Math.min(...vals) - 1), Math.ceil(Math.max(...vals) + 1)];
  const W = 340, H = 150;
  const { sx, sy } = scale(xs, ys, W, H);
  const last = ws[ws.length - 1];
  const label = t('wt_chart_label', { list: x.weighings.map((w: any) => `${num(w.kg, 1)} kg`).join(', '), proj: tr.projection ? num(tr.projection.kg, 1) : '—', zone: tr.ref_zone ? `${num(tr.ref_zone[0], 1)}–${num(tr.ref_zone[1], 1)}` : '—' });
  return (
    <figure className="wt-chart">
      <svg role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} width="100%">
        {ticks(ys[0], ys[1]).map((v) => <g key={v}><line x1={30} x2={W - 10} y1={sy(v)} y2={sy(v)} className="g" /><text x={2} y={sy(v) + 4}>{v}</text></g>)}
        <text x={sx(xs[0])} y={H - 4}>J{xs[0]}</text><text x={sx(0) - 20} y={H - 4}>{t('wt_today')}</text><text x={sx(30) - 26} y={H - 4}>J+30</text>
        {tr.ref_zone && <path className="zone" d={`M${sx(last.x)} ${sy(last.y)} L${sx(last.x + 30)} ${sy(tr.ref_zone[1])} L${sx(last.x + 30)} ${sy(tr.ref_zone[0])} Z`} />}
        <polyline className="line" points={ws.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')} />
        {ws.map((p, i) => <circle key={i} className="dot" cx={sx(p.x)} cy={sy(p.y)} r={i === ws.length - 1 ? 4.5 : 3.5} />)}
        {tr.projection && <>
          <line className="proj" x1={sx(last.x)} y1={sy(last.y)} x2={sx(last.x + 30)} y2={sy(tr.projection.kg)} />
          <circle className="projdot" cx={sx(last.x + 30)} cy={sy(tr.projection.kg)} r={4} />
          <text className="projtxt" x={sx(last.x + 30) - 52} y={sy(tr.projection.kg) + 16}>≈ {num(tr.projection.kg, 1)} kg</text>
        </>}
      </svg>
      <figcaption className="small muted">
        <span><i className="k-dot" /> {t('wt_k_weighings')}</span>
        {tr.projection && <span><i className="k-proj" /> {t('wt_k_proj')}</span>}
        {tr.ref_zone && <span><i className="k-zone" /> {t('wt_k_zone')}</span>}
      </figcaption>
    </figure>
  );
}

// ---------------- Demande de protocole (éleveur) ----------------
export function RequestModal({ animalId, lotId, onClose }: { animalId?: string; lotId?: string; onClose: () => void }) {
  const { t, farm } = useApp();
  const lots = useLoad<any[]>(`/farms/${farm!.id}/lots`);
  const [lot, setLot] = useState(lotId ?? '');
  const [who, setWho] = useState<'animal' | 'lot'>(animalId ? 'animal' : 'lot');
  const [objective, setObjective] = useState<typeof OBJ[number]>('fattening');
  const [note, setNote] = useState('');
  const [done, setDone] = useState(false);
  const send = useSubmit(async () => {
    await post(`/farms/${farm!.id}/feeding/protocol-requests`, who === 'animal' ? { animal_ids: [animalId], objective, note } : { lot_id: lot, objective, note });
    setDone(true);
  });
  return (
    <Modal title={t('pr_ask')} onClose={onClose}>
      {done ? <div className="stack-sm"><Notice kind="ok">{t('pr_asked')}</Notice><button className="btn primary" onClick={onClose}>{t('close')}</button></div> : (
        <form className="stack-sm" onSubmit={(e) => { e.preventDefault(); send.run(); }}>
          <p className="small muted" style={{ margin: 0 }}>{t('pr_ask_intro')}</p>
          {animalId && (
            <div className="seg-tabs nt-seg" role="group" aria-label={t('pr_for')}>
              <button type="button" className={who === 'animal' ? 'on' : ''} aria-pressed={who === 'animal'} onClick={() => setWho('animal')}>{t('pr_for_animal')}</button>
              <button type="button" className={who === 'lot' ? 'on' : ''} aria-pressed={who === 'lot'} onClick={() => setWho('lot')}>{t('pr_for_lot')}</button>
            </div>
          )}
          {who === 'lot' && (
            <Field label={t('lot')} required>
              <select required value={lot} onChange={(e) => setLot(e.target.value)}>
                <option value="">—</option>
                {(lots.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
          )}
          <Field label={t('pr_objective')} required>
            <select value={objective} onChange={(e) => setObjective(e.target.value as any)}>{OBJ.map((o) => <option key={o} value={o}>{t(`pr_obj.${o}`)}</option>)}</select>
          </Field>
          <Field label={t('pr_note')}><textarea rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></Field>
          <ErrorMsg error={send.error} />
          <button className="btn primary" disabled={send.busy || (who === 'lot' && !lot)}>{t('pr_send')}</button>
        </form>
      )}
    </Modal>
  );
}

// ---------------- Repères selon la race ----------------
export function BreedRefsPage() {
  const { t, farm, num, lang } = useApp();
  const r = useLoad<any>(`/farms/${farm!.id}/feeding/breed-refs`);
  const [cat, setCat] = useState<'ewe' | 'lamb' | 'ram'>('ewe');
  const [edit, setEdit] = useState<any>(null);
  const [graze, setGraze] = useState(false);
  if (!r.data) return <ErrorMsg error={r.error} />;
  const x = r.data;
  const label = (b: any) => (lang === 'en' ? b.label_en : b.label_fr);
  const range = (g: [number, number] | null) => (g ? (g[0] === g[1] ? `≈ ${g[0]} g/j` : `${g[0]}–${g[1]} g/j`) : t('rb_unknown'));
  return (
    <div className="stack br-page">
      <div className="row" style={{ gap: '.5rem' }}>
        <Link to="/feeding" className="btn ghost small" aria-label={t('back')}>←</Link>
        <h1 style={{ margin: 0 }}>{t('rb_title')}</h1>
      </div>
      <p className="muted" style={{ margin: 0 }}>{t('rb_intro')}</p>
      <div className="seg-tabs nt-seg" role="group" aria-label={t('rb_category')}>
        {(['ewe', 'lamb', 'ram'] as const).map((k) => <button key={k} className={cat === k ? 'on' : ''} aria-pressed={cat === k} onClick={() => setCat(k)}>{t(`rb_cat.${k}`)}</button>)}
      </div>
      <Card>
        <table className="br-table">
          <thead><tr><th scope="col">{t('rb_breed')}</th>{cat === 'lamb' ? <><th scope="col">{t('rb_pre')}</th><th scope="col">{t('rb_post')}</th></> : <><th scope="col">{t('rb_adult')}</th><th scope="col">{t('rb_maint')}</th></>}{x.can_edit && <th />}</tr></thead>
          <tbody>
            {x.breeds.map((b: any) => {
              const kg = cat === 'ram' ? b.adult_m : b.adult_f;
              return (
                <tr key={b.code} className={b.heads ? 'mine' : ''}>
                  <th scope="row"><b>{label(b)}</b>{b.heads ? <span className="small muted"> · {t('rb_heads', { n: b.heads })}</span> : null}{b.custom && <span className="chip info small">{t('rb_custom')}</span>}</th>
                  {cat === 'lamb' ? <><td>{range(b.gain_pre)}</td><td>{range(b.gain_post)}</td></>
                    : <><td>{kg ? `≈ ${num(kg, 0)} kg` : t('rb_unknown')}</td><td>{kg ? `${num(0.0345 * kg ** 0.75, 2)} UFL/j` : '—'}</td></>}
                  {x.can_edit && <td><button className="btn small" onClick={() => setEdit(b)}>{t('edit')}</button></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="small muted">{t('rb_generic', { kg: x.generic.adult_f, g: `${x.generic.gain[0]}–${x.generic.gain[1]}` })}</p>
      </Card>
      <Notice>{t('rb_cross')}</Notice>
      <Card title={t('rb_grazing')} actions={x.can_edit && <button className="btn small" onClick={() => setGraze(true)}>{t('edit')}</button>}>
        <p style={{ margin: 0 }}>{x.grazing_pct ? t('rb_grazing_set', { p: x.grazing_pct }) : t('rb_grazing_none')}</p>
        <p className="small muted" style={{ margin: '.4rem 0 0' }}>{t('rb_grazing_note')}</p>
      </Card>
      <p className="small muted">{t('rb_sources')}</p>
      {edit && <BreedEdit b={edit} label={label(edit)} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); r.reload(); }} />}
      {graze && <GrazingEdit value={x.grazing_pct} onClose={() => setGraze(false)} onSaved={() => { setGraze(false); r.reload(); }} />}
    </div>
  );
}

function BreedEdit({ b, label, onClose, onSaved }: { b: any; label: string; onClose: () => void; onSaved: () => void }) {
  const { t, farm } = useApp();
  const o = b.override;
  const [f, setF] = useState({ adult_kg_f: String(o?.adult_kg_f ?? ''), adult_kg_m: String(o?.adult_kg_m ?? ''), gain_min: String(o?.gain_min ?? ''), gain_max: String(o?.gain_max ?? '') });
  const save = useSubmit(async () => {
    await put(`/farms/${farm!.id}/feeding/breed-refs/${b.code}`, { adult_kg_f: numOrNull(f.adult_kg_f), adult_kg_m: numOrNull(f.adult_kg_m), gain_min: numOrNull(f.gain_min), gain_max: numOrNull(f.gain_max) });
    onSaved();
  });
  const reset = useSubmit(async () => { await del(`/farms/${farm!.id}/feeding/breed-refs/${b.code}`); onSaved(); });
  const ph = (v: number | null | undefined) => (v == null ? '' : String(v));
  return (
    <Modal title={t('rb_edit_title', { breed: label })} onClose={onClose}>
      <form className="stack-sm" onSubmit={(e) => { e.preventDefault(); save.run(); }}>
        <p className="small muted" style={{ margin: 0 }}>{t('rb_edit_intro')}</p>
        <div className="grid2">
          <Field label={t('rb_adult_f')}><input inputMode="decimal" value={f.adult_kg_f} placeholder={ph(b.published?.adult_f)} onChange={(e) => setF({ ...f, adult_kg_f: e.target.value })} /></Field>
          <Field label={t('rb_adult_m')}><input inputMode="decimal" value={f.adult_kg_m} placeholder={ph(b.published?.adult_m)} onChange={(e) => setF({ ...f, adult_kg_m: e.target.value })} /></Field>
          <Field label={t('rb_gain_min')}><input inputMode="numeric" value={f.gain_min} placeholder={ph(b.published?.gain_post?.[0])} onChange={(e) => setF({ ...f, gain_min: e.target.value })} /></Field>
          <Field label={t('rb_gain_max')}><input inputMode="numeric" value={f.gain_max} placeholder={ph(b.published?.gain_post?.[1])} onChange={(e) => setF({ ...f, gain_max: e.target.value })} /></Field>
        </div>
        <ErrorMsg error={save.error || reset.error} />
        <div className="row between wrap">
          {o ? <button type="button" className="btn" onClick={() => reset.run()} disabled={reset.busy}>{t('rb_reset')}</button> : <span />}
          <button className="btn primary" disabled={save.busy}>{t('save')}</button>
        </div>
      </form>
    </Modal>
  );
}

function GrazingEdit({ value, onClose, onSaved }: { value: number | null; onClose: () => void; onSaved: () => void }) {
  const { t, farm } = useApp();
  const [v, setV] = useState(value == null ? '' : String(value));
  const save = useSubmit(async () => { await put(`/farms/${farm!.id}/feeding/settings`, { grazing_pct: numOrNull(v) }); onSaved(); });
  return (
    <Modal title={t('rb_grazing')} onClose={onClose}>
      <form className="stack-sm" onSubmit={(e) => { e.preventDefault(); save.run(); }}>
        <Field label={t('rb_grazing_pct')} hint={t('rb_grazing_hint')}><input inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} /></Field>
        <ErrorMsg error={save.error} />
        <button className="btn primary" disabled={save.busy}>{t('save')}</button>
      </form>
    </Modal>
  );
}

// ---------------- Vétérinaire : rédiger le protocole ----------------
type SItem = { food: string; label: string; qty: string; qty_to: string };
type SStep = { week_from: string; week_to: string; title: string; items: SItem[] };
const emptyItem = (): SItem => ({ food: 'hay', label: '', qty: '', qty_to: '' });

export function ProtocolFormPage() {
  const { t, farm, num, d } = useApp();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const reqs = useLoad<any[]>(`/farms/${farm!.id}/feeding/protocol-requests`);
  const lots = useLoad<any[]>(`/farms/${farm!.id}/lots`);
  const herd = useLoad<any[]>(`/farms/${farm!.id}/animals`);
  const req = (reqs.data ?? []).find((r) => r.id === params.get('request')) ?? null;
  const animalParam = params.get('animal');
  const [objective, setObjective] = useState<string>('');
  const [lot, setLot] = useState<string | null>(null);
  const [weeks, setWeeks] = useState('8');
  const [start, setStart] = useState(todayIso());
  const [target, setTarget] = useState('');
  const [weighs, setWeighs] = useState('0, 14, 28, 42, 56');
  const [note, setNote] = useState('');
  const [steps, setSteps] = useState<SStep[]>([{ week_from: '1', week_to: '8', title: '', items: [emptyItem()] }]);
  const animals: any[] = herd.data ?? [];
  const lotId = lot ?? req?.lot_id ?? (animalParam ? animals.find((a) => a.id === animalParam)?.lot_id ?? '' : '');
  const ids: string[] = req && lot === null ? req.animal_ids : animalParam && lot === null ? [animalParam] : animals.filter((a) => lotId && a.lot_id === lotId && a.status === 'active').map((a) => a.id);
  const chosen = animals.filter((a) => ids.includes(a.id));
  const ws = chosen.map((a) => a.last_weight).filter((w) => w != null).map(Number);
  const obj = objective || req?.objective || 'fattening';
  const upd = (i: number, s: Partial<SStep>) => setSteps(steps.map((x, k) => (k === i ? { ...x, ...s } : x)));
  const updItem = (i: number, j: number, s: Partial<SItem>) => upd(i, { items: steps[i].items.map((x, k) => (k === j ? { ...x, ...s } : x)) });
  const sign = useSubmit(async () => {
    const body = {
      request_id: req && lot === null ? req.id : null, lot_id: lotId || null, animal_ids: ids, objective: obj, start_date: start, weeks: Number(weeks),
      target_kg: numOrNull(target), note: note || null,
      weigh_days: weighs.split(/[^0-9]+/).filter(Boolean).map(Number),
      steps: steps.map((s) => ({ week_from: Number(s.week_from), week_to: Number(s.week_to), title: s.title || t('pr_step_n', { n: steps.indexOf(s) + 1 }),
        items: s.items.filter((it) => it.label.trim() || it.food).map((it) => ({ food: it.food, label: it.label.trim() || t(`fd_food.${it.food}`), qty: numOrNull(it.qty), qty_to: numOrNull(it.qty_to) })) })),
    };
    const r = await post(`/farms/${farm!.id}/feeding/protocols`, body);
    nav(`/feeding/protocoles/${r.id}`, { replace: true });
  });
  if (farm!.role !== 'vet') return <Notice kind="warn">{t('pr_vet_only')}</Notice>;
  if (!reqs.data || !lots.data || !herd.data) return <Loading />;
  return (
    <div className="stack pr-form">
      <div className="row" style={{ gap: '.5rem', alignItems: 'center' }}>
        <span className="chip info">{t('pr_vet_space')}</span>
      </div>
      <h1 style={{ margin: 0 }}>{t('pr_form_title')}</h1>
      {req && <p className="muted" style={{ margin: 0 }}>{t('pr_requested_by', { who: req.by_name, date: d(req.created_at.slice(0, 10)) })}{req.note ? ` — « ${req.note} »` : ''}</p>}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); sign.run(); }}>
        <div className="grid2">
          <Field label={t('pr_objective')} required><select value={obj} onChange={(e) => setObjective(e.target.value)}>{OBJ.map((o) => <option key={o} value={o}>{t(`pr_obj.${o}`)}</option>)}</select></Field>
          <Field label={t('pr_weeks')} required><input inputMode="numeric" required value={weeks} onChange={(e) => setWeeks(e.target.value)} /></Field>
        </div>
        <div className="grid2">
          <Field label={t('lot')}><select value={lotId} onChange={(e) => setLot(e.target.value)}><option value="">—</option>{(lots.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
          <Field label={t('pr_start')} required><input type="date" required value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        </div>
        <div className="pr-who">
          <b>{t('pr_heads', { n: chosen.length })}</b>
          <span className="small muted">{ws.length ? t('pr_weights', { a: num(Math.min(...ws), 1), b: num(Math.max(...ws), 1) }) : t('pr_no_weights')}</span>
        </div>
        <section className="stack-sm">
          <h2 style={{ margin: 0, fontSize: '1rem' }}>{t('pr_steps')}</h2>
          {steps.map((s, i) => (
            <div key={i} className="pr-step">
              <span className="pr-num">{i + 1}</span>
              <div className="stack-sm" style={{ flex: 1 }}>
                <div className="pr-step-head">
                  <label>{t('pr_week_from')}<input inputMode="numeric" value={s.week_from} onChange={(e) => upd(i, { week_from: e.target.value })} /></label>
                  <label>{t('pr_week_to')}<input inputMode="numeric" value={s.week_to} onChange={(e) => upd(i, { week_to: e.target.value })} /></label>
                  <label className="pr-title">{t('pr_step_title')}<input value={s.title} placeholder={t('pr_step_ph')} onChange={(e) => upd(i, { title: e.target.value })} /></label>
                </div>
                {s.items.map((it, j) => (
                  <div key={j} className="pr-item">
                    <select aria-label={t('pr_food')} value={it.food} onChange={(e) => updItem(i, j, { food: e.target.value })}>{FOODS.map((f) => <option key={f} value={f}>{t(`fd_food.${f}`)}</option>)}</select>
                    <input aria-label={t('pr_item_label')} placeholder={t(`fd_food.${it.food}`)} value={it.label} onChange={(e) => updItem(i, j, { label: e.target.value })} />
                    <input aria-label={t('pr_qty')} inputMode="decimal" placeholder={t('pr_qty_free')} value={it.qty} onChange={(e) => updItem(i, j, { qty: e.target.value })} />
                    <input aria-label={t('pr_qty_to')} inputMode="decimal" placeholder={t('pr_qty_to_ph')} value={it.qty_to} onChange={(e) => updItem(i, j, { qty_to: e.target.value })} />
                    {s.items.length > 1 && <button type="button" className="btn small pr-del" aria-label={t('delete')} onClick={() => upd(i, { items: s.items.filter((_, k) => k !== j) })}>✕</button>}
                  </div>
                ))}
                <div className="row between">
                  <button type="button" className="btn small" onClick={() => upd(i, { items: [...s.items, emptyItem()] })}>+ {t('pr_add_food')}</button>
                  {steps.length > 1 && <button type="button" className="btn ghost small" onClick={() => setSteps(steps.filter((_, k) => k !== i))}>{t('pr_remove_step')}</button>}
                </div>
              </div>
            </div>
          ))}
          <p className="small muted" style={{ margin: 0 }}>{t('pr_qty_hint')}</p>
          <button type="button" className="btn pr-add" onClick={() => {
            const lastTo = Number(steps[steps.length - 1]?.week_to) || 0;
            setSteps([...steps, { week_from: String(Math.min(lastTo + 1, Number(weeks) || 52)), week_to: weeks, title: '', items: [emptyItem()] }]);
          }}>+ {t('pr_add_step')}</button>
        </section>
        <div className="grid2">
          <Field label={t('pr_target')}><input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
          <Field label={t('pr_weigh_days')} hint={t('pr_weigh_hint')}><input value={weighs} onChange={(e) => setWeighs(e.target.value)} /></Field>
        </div>
        <Field label={t('pr_note_vet')}><textarea rows={2} value={note} maxLength={1500} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorMsg error={sign.error} />
        <button className="btn primary block" disabled={sign.busy || !ids.length}>{t('pr_sign')}</button>
        <p className="small muted" style={{ margin: 0, textAlign: 'center' }}>{t('pr_sign_note')}</p>
      </form>
    </div>
  );
}

// ---------------- Éleveur : suivre le protocole ----------------
export function ProtocolPage() {
  const { id } = useParams();
  const { t, farm, num, d } = useApp();
  const r = useLoad<any>(`/farms/${farm!.id}/feeding/protocols/${id}`, [id]);
  const apply = useSubmit(async () => { await post(`/farms/${farm!.id}/feeding/protocols/${id}/apply`); r.reload(); });
  const close = useSubmit(async (status: 'done' | 'cancelled') => { await post(`/farms/${farm!.id}/feeding/protocols/${id}/status`, { status }); r.reload(); });
  if (!r.data) return <ErrorMsg error={r.error} />;
  const p = r.data;
  const g = p.progress;
  const step = p.step_index >= 0 ? p.steps[p.step_index] : null;
  const write = isWriter(farm!.role);
  const itemTxt = (it: any) => `${it.label} ${it.qty == null ? t('fd_free').toLowerCase() : `${num(it.qty, 2)} kg`}`;
  return (
    <div className="stack pr-page">
      <div className="row" style={{ gap: '.5rem', alignItems: 'center' }}>
        <Link to="/feeding" className="btn ghost small" aria-label={t('back')}>←</Link>
        <div>
          <h1 style={{ margin: 0 }}>{t(`pr_obj.${p.objective}`)}{p.lot ? ` · ${p.lot.name}` : ''}</h1>
          <p className="small muted" style={{ margin: 0 }}>{t('pr_signed_by', { vet: p.vet_name, ord: p.vet_ordinal ?? '—' })} · {t('pr_heads', { n: p.heads })}</p>
        </div>
      </div>
      {p.status !== 'active' && <Notice>{t(`pr_closed.${p.status}`)}</Notice>}
      <Card>
        <div className="stack-sm">
          <div className="row between">
            <span className="pr-week">{g.week > 0 ? t('pr_week_of', { n: g.week, total: p.weeks }) : t('pr_starts', { date: d(p.start_date) })}</span>
            {step && <span className="small muted">{t('pr_step_of', { n: p.step_index + 1 })} · {step.title}</span>}
          </div>
          <span className="pr-bar"><i style={{ width: `${Math.max(0, Math.min(100, (g.day / g.total_days) * 100))}%` }} /></span>
          {p.today_items && (
            <div className="pr-ration">
              <b>{t('pr_ration_today')}</b><br />{p.today_items.map(itemTxt).join(' · ')}{t('pr_per_head')}
            </div>
          )}
          {p.lot && p.status === 'active' && step && (
            p.needs_apply
              ? write && <button className="btn primary" onClick={() => apply.run()} disabled={apply.busy}>{t('pr_apply', { lot: p.lot.name })}</button>
              : <p className="pr-applied small"><Icon name="check" size={18} /> {t('pr_applied')}</p>
          )}
          <ErrorMsg error={apply.error} />
        </div>
      </Card>
      <Card title={t('pr_mean_weight')} actions={g.status && <span className={`chip ${g.status === 'below' ? 'warn' : g.status === 'above' ? 'info' : 'ok'}`}>{t(`pr_status.${g.status}`)}</span>}>
        {g.start_kg !== null ? <ProtocolChart p={p} /> : <p className="muted" style={{ margin: 0 }}>{t('pr_need_start')}</p>}
        <div className="pr-stats">
          <div><b>{g.points.length ? `${num(g.points[g.points.length - 1].kg, 1)} kg` : '—'}</b><span>{g.points.length ? t('pr_mean_at', { d: g.points[g.points.length - 1].day }) : t('pr_mean')}</span></div>
          <div><b>{g.gmq_g !== null ? `${g.gmq_g} g/j` : '—'}</b><span>{t('pr_gmq')}</span></div>
          <div><b>{g.projection_kg !== null ? `≈ ${num(g.projection_kg, 1)} kg` : '—'}</b><span>{t('pr_at_pace')}</span></div>
        </div>
        {g.target_kg !== null && <p className="small muted" style={{ margin: '.5rem 0 0' }}>{t('pr_target_line', { kg: num(g.target_kg, 1), d: g.total_days })}{g.gap_kg !== null ? ` · ${t('pr_gap', { kg: `${g.gap_kg > 0 ? '+' : ''}${num(g.gap_kg, 1)}` })}` : ''}</p>}
      </Card>
      {g.flagged.map((f: any) => (
        <Notice key={f.id} kind="warn"><Link to={`/herd/${f.id}`}><b>{f.internal_id}</b></Link> : {t('pr_flagged', { kg: `${f.gain_kg > 0 ? '+' : ''}${num(f.gain_kg, 1)}`, n: f.days })}</Notice>
      ))}
      {g.next_weighing && p.status === 'active' && <p className="muted" style={{ margin: 0 }}>{g.next_weighing.in_days === 0 ? t('pr_weigh_today', { d: g.next_weighing.day }) : t('pr_weigh_next', { d: g.next_weighing.day, n: g.next_weighing.in_days, date: d(g.next_weighing.date) })}</p>}
      <Card title={t('pr_steps')}>
        <ol className="pr-steps">
          {p.steps.map((s: any, i: number) => (
            <li key={i} className={i === p.step_index ? 'on' : ''}>
              <b>{t('pr_weeks_range', { a: s.week_from, b: s.week_to })} · {s.title}</b>
              <span className="small">{s.items.map((it: any) => `${it.label} ${it.qty == null ? t('fd_free').toLowerCase() : it.qty_to != null ? t('pr_qty_range', { a: num(it.qty, 2), b: num(it.qty_to, 2) }) : `${num(it.qty, 2)} kg`}`).join(' · ')}</span>
            </li>
          ))}
        </ol>
        {p.note && <p className="small" style={{ margin: '.5rem 0 0' }}><b>{t('pr_vet_note')}</b> {p.note}</p>}
      </Card>
      <ErrorMsg error={close.error} />
      <div className="pr-actions">
        {write && p.status === 'active' && <Link className="btn primary" to="/weigh">{t('pr_weigh_lot')}</Link>}
        {p.status === 'active' && (r.data.is_vet ? <button className="btn" onClick={() => close.run('cancelled')}>{t('pr_cancel')}</button>
          : write && <button className="btn" onClick={() => close.run('done')}>{t('pr_done')}</button>)}
      </div>
      <p className="small muted">{t('pr_disclaimer')}</p>
    </div>
  );
}

function ProtocolChart({ p }: { p: any }) {
  const { t, num } = useApp();
  const g = p.progress;
  const W = 340, H = 140, total = g.total_days;
  const vals = [g.start_kg, ...(g.target_kg ? [g.target_kg] : []), ...g.points.map((x: any) => x.kg), ...(g.projection_kg ? [g.projection_kg] : [])];
  const ys: [number, number] = [Math.floor(Math.min(...vals) - 1), Math.ceil(Math.max(...vals) + 1)];
  const { sx, sy } = scale([0, total], ys, W, H);
  const tgt = (dd: number) => g.start_kg + ((g.target_kg - g.start_kg) * dd) / total;
  const next = g.next_weighing && g.target_kg ? g.next_weighing.day : null;
  const label = t('pr_chart_label', { list: g.points.map((x: any) => `J${x.day} ${num(x.kg, 1)} kg`).join(', '), target: g.target_kg ? num(g.target_kg, 1) : '—', d: total });
  return (
    <figure className="wt-chart">
      <svg role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} width="100%">
        {ticks(ys[0], ys[1]).map((v) => <g key={v}><line x1={30} x2={W - 10} y1={sy(v)} y2={sy(v)} className="g" /><text x={2} y={sy(v) + 4}>{v}</text></g>)}
        {[0, ...p.weigh_days.filter((x: number) => x > 0)].map((dd: number) => <text key={dd} x={sx(dd) - 8} y={H - 4}>J{dd}</text>)}
        {g.target_kg && <>
          <path className="zone" d={`M${sx(0)} ${sy(g.start_kg + 0.5)} L${sx(total)} ${sy(g.target_kg + 0.5)} L${sx(total)} ${sy(g.target_kg - 0.5)} L${sx(0)} ${sy(g.start_kg - 0.5)} Z`} />
          <line className="target" x1={sx(0)} y1={sy(g.start_kg)} x2={sx(total)} y2={sy(g.target_kg)} />
        </>}
        <polyline className="line" points={g.points.map((x: any) => `${sx(x.day)},${sy(x.kg)}`).join(' ')} />
        {g.points.map((x: any, i: number) => <circle key={i} className="dot" cx={sx(x.day)} cy={sy(x.kg)} r={4} />)}
        {next !== null && next > 0 && <>
          <circle className="projdot" cx={sx(next)} cy={sy(tgt(next))} r={5} />
          <text className="projtxt" x={Math.min(sx(next) + 8, W - 110)} y={sy(tgt(next)) + 16}>{g.next_weighing.in_days === 0 ? t('pr_next_today', { d: next }) : t('pr_next_short', { d: next, n: g.next_weighing.in_days })}</text>
        </>}
      </svg>
      <figcaption className="small muted">
        <span><i className="k-dot" /> {t('pr_k_mean')}</span>
        {g.target_kg && <span><i className="k-zone" /> {t('pr_k_target')}</span>}
      </figcaption>
    </figure>
  );
}

// ---------------- Rubrique Alimentation : protocoles et demandes ----------------
export function ProtocolsCard() {
  const { t, farm, num } = useApp();
  const r = useLoad<any>(`/farms/${farm!.id}/feeding/protocols`);
  const reqs = useLoad<any[]>(`/farms/${farm!.id}/feeding/protocol-requests`);
  const [ask, setAsk] = useState(false);
  if (!r.data) return null;
  const x = r.data;
  const active = x.protocols.filter((p: any) => p.status === 'active');
  const open = reqs.data ?? [];
  const write = isWriter(farm!.role);
  if (!active.length && !open.length && !x.is_vet && !(write && x.has_vet)) return (
    <p className="small muted" style={{ margin: 0 }}><Link to="/feeding/races">{t('wt_breed_refs')} →</Link></p>
  );
  return (
    <Card title={t('pr_card_title')} actions={<Link className="btn small" to="/feeding/races">{t('wt_breed_refs')}</Link>}>
      <div className="stack-sm">
        {active.map((p: any) => (
          <Link key={p.id} to={`/feeding/protocoles/${p.id}`} className="pr-row">
            <span><b>{t(`pr_obj.${p.objective}`)}{p.lot ? ` · ${p.lot.name}` : ''}</b><small className="muted">{p.vet_name} · {p.progress.week > 0 ? t('pr_week_of', { n: p.progress.week, total: p.weeks }) : t('pr_not_started')}</small></span>
            {p.needs_apply ? <span className="chip warn">{t('pr_to_apply')}</span> : p.progress.status ? <span className={`chip ${p.progress.status === 'below' ? 'warn' : 'ok'}`}>{t(`pr_status.${p.progress.status}`)}</span> : null}
          </Link>
        ))}
        {open.map((q: any) => (
          <div key={q.id} className="pr-row">
            <span><b>{t('pr_request')} · {t(`pr_obj.${q.objective}`)}</b><small className="muted">{q.lot_name ?? t('pr_heads', { n: q.animals.length })}{q.animals.length ? ` · ${t('pr_heads', { n: q.animals.length })}` : ''}{q.animals.some((a: any) => a.weight) ? ` · ≈ ${num(q.animals.reduce((s: number, a: any) => s + (a.weight ?? 0), 0) / Math.max(1, q.animals.filter((a: any) => a.weight).length), 1)} kg` : ''}</small></span>
            {x.is_vet ? <Link className="btn small primary" to={`/feeding/protocoles/nouveau?request=${q.id}`}>{t('pr_write')}</Link> : <span className="chip">{t('pr_waiting')}</span>}
          </div>
        ))}
        {x.is_vet && <Link className="btn" to="/feeding/protocoles/nouveau">+ {t('pr_new')}</Link>}
        {write && x.has_vet && <button className="btn" onClick={() => setAsk(true)}>{t('pr_ask')}</button>}
      </div>
      {ask && <RequestModal onClose={() => { setAsk(false); reqs.reload(); }} />}
    </Card>
  );
}
