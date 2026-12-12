import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { del, post, put, todayIso } from '../api';
import { useApp } from '../state';
import { Badge, Card, ErrorMsg, Field, Loading, Modal, Notice, numOrNull, strOrNull, useLoad, useSubmit } from '../components/ui';
import { SignaturePad } from '../components/SignaturePad';
import { shrink } from '../photo';

// ---------- Petits éléments partagés ----------
type T = (k: string, v?: Record<string, any>) => string;
export const catLabel = (t: T, key: string, short = false) => {
  const [sp, sex, lit] = key.split('-');
  const s = `${sex === 'M' ? '♂' : '♀'} ${t(`ct_lit.${lit}`)}`;
  return short ? s : `${t(`ct_sp.${sp}`)} · ${t(`sex.${sex}`)} · ${t(`ct_litter.${lit}`)}`;
};
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Bouton photo : appareil photo du téléphone, image réduite avant l'envoi. */
export function PhotoButton({ url, wrap, label, onDone, className = 'btn small' }: { url: string; wrap?: (p: any) => any; label: string; onDone: () => void; className?: string }) {
  const { t } = useApp();
  const ref = useRef<HTMLInputElement>(null);
  const up = useSubmit(async (f: File) => { const p = await shrink(f, 1400); await post(url, wrap ? wrap(p) : p); onDone(); });
  return (
    <span className="ct-photo-btn">
      <input ref={ref} type="file" accept="image/*" capture="environment" hidden aria-label={label} onChange={(e) => { const f = e.target.files?.[0]; if (f) up.run(f); e.target.value = ''; }} />
      <button type="button" className={className} disabled={up.busy} onClick={() => ref.current?.click()}>📷 {up.busy ? t('loading') : label}</button>
      <ErrorMsg error={up.error} />
    </span>
  );
}

/** Étapes J0 / J30 / J60 / J90 d'un animal inscrit. */
function Steps({ e, canWrite, onChanged }: { e: any; canWrite?: boolean; onChanged?: () => void }) {
  const { t, d, num, farm } = useApp();
  return (
    <div className="ct-steps">
      <div className={`ct-step ${e.birth_weight_kg != null && e.birth_photo ? 'done' : 'warn'}`}><b>{e.birth_weight_kg != null ? num(e.birth_weight_kg, 1) : '—'}</b><span>J0 · kg</span>
        {!e.birth_photo && <small>📷 {t('ct_photo_missing')}</small>}</div>
      {e.milestones.map((m: any) => (
        <div key={m.day} className={`ct-step ${m.state === 'done' ? 'done' : m.state === 'upcoming' ? '' : 'warn'}`}>
          {m.weight_kg != null ? <b>{num(m.weight_kg, 1)}</b> : <b>J{m.day}</b>}
          <span>{m.weight_kg != null ? `J${m.day} · kg` : m.state === 'missing' ? t('ct_missing') : t('ct_due', { date: d(m.due).slice(0, 5) })}</span>
          {m.state === 'no_photo' && (canWrite && farm && m.weighing_id
            ? <PhotoButton className="ct-mini" url={`/farms/${farm.id}/weighings/${m.weighing_id}/photo`} label={t('ct_add_photo')} onDone={() => onChanged?.()} />
            : <small>📷 {t('ct_photo_missing')}</small>)}
        </div>
      ))}
    </div>
  );
}

function DewormLine({ e, rules, canWrite, onChanged }: { e: any; rules: any; canWrite?: boolean; onChanged?: () => void }) {
  const { t, d, farm } = useApp();
  const [lot, setLot] = useState('');
  const save = useSubmit(async () => { await post(`/farms/${farm!.id}/health/batches/${e.deworm_batch}/product`, { product_lot: lot.trim() }); onChanged?.(); });
  const w = e.deworm, from = addDays(e.birth_date, rules.deworm_from_day), to = addDays(e.birth_date, rules.deworm_to_day);
  return (
    <div className={`ct-deworm ${w.state}`}>
      <div><b>🪱 {t('ct_deworm')}</b> · {t(`ct_dw.${w.state}`, { from: d(from), to: d(to), n: w.points, date: w.date ? d(w.date) : '', age: w.age })}
        {e.deworm_product && <span className="muted"> · {e.deworm_product}{e.deworm_lot ? ` · ${t('ct_lot')} ${e.deworm_lot}` : ''}</span>}</div>
      {w.points > 0 && <div className="small warn-text">{t('ct_penalty', { n: w.points, g: e.penalty_g })}</div>}
      {w.state === 'incomplete' && canWrite && e.deworm_batch && <div className="stack-sm" style={{ marginTop: '.4rem' }}>
        <span className="small">{t('ct_dw_complete', { list: w.missing.map((m: string) => t(`ct_dw_miss.${m}`)).join(', ') })}</span>
        <div className="row wrap">
          {w.missing.includes('lot') && <><input className="w-num" style={{ width: '9rem' }} aria-label={t('ct_lot')} placeholder={t('ct_lot')} value={lot} onChange={(x) => setLot(x.target.value)} />
            <button className="btn small" disabled={!lot.trim() || save.busy} onClick={() => save.run()}>{t('save')}</button></>}
          {w.missing.includes('photo') && <PhotoButton url={`/farms/${farm!.id}/health/batches/${e.deworm_batch}/product`} wrap={(p) => ({ photo: p })} label={t('ct_dw_photo')} onDone={() => onChanged?.()} />}
        </div>
        <ErrorMsg error={save.error} />
      </div>}
      {w.state === 'pending' && canWrite && <Link className="btn small" style={{ marginTop: '.4rem' }} to={`/health/vermifuge?animals=${e.animal_id}`}>🪱 {t('ct_dw_record')}</Link>}
    </div>
  );
}

// ---------- Fiche de l'animal : inscription et suivi ----------
export function ContestCard({ animalId, canWrite, onState }: { animalId: string; canWrite: boolean; onState?: (entered: boolean) => void }) {
  const { t, d, num, farm } = useApp();
  const c = useLoad<any>(farm ? `/farms/${farm.id}/contest/animal/${animalId}` : null, [animalId]);
  const [consent, setConsent] = useState<Record<string, boolean>>({});
  const reg = useSubmit(async (contestId: string) => { await post(`/farms/${farm!.id}/contest/entries`, { contest_id: contestId, animal_id: animalId, consent: true }); c.reload(); });
  const quit = useSubmit(async (eid: string) => { if (!window.confirm(t('ct_withdraw_confirm'))) return; await del(`/farms/${farm!.id}/contest/entries/${eid}`); c.reload(); });
  const entered = !!c.data?.contests?.some((x: any) => x.entry && x.entry.status === 'active');
  useEffect(() => { onState?.(entered); }, [entered]); // eslint-disable-line
  if (!c.data || !c.data.contests.length) return null;
  return <>{c.data.contests.map(({ contest: k, entry: e, eligibility: el, category }: any) => (
    <section key={k.id} className="card ct-card">
      <h2 className="ct-title">🏆 {k.name}</h2>
      {e ? <div className="stack-sm">
        <div className="row wrap"><span className="ct-cat">{catLabel(t, e.category)}</span>
          {e.status === 'excluded' && <Badge kind="error">{t('ct_excluded')}{e.excluded_reason ? ` : ${e.excluded_reason}` : ''}</Badge>}
          {e.eliminated && e.status === 'active' && <Badge kind="error">{t(`ct_elim.${e.eliminated}`)}</Badge>}</div>
        {!e.birth_photo && canWrite && <div className="ct-alert">📷 {t('ct_birth_photo_needed')} <PhotoButton url={`/farms/${farm!.id}/animals/${animalId}/birth-photo`} label={t('ct_take_photo')} onDone={c.reload} /></div>}
        <Steps e={e} canWrite={canWrite} onChanged={c.reload} />
        <div className="ct-big"><div><small>{t('ct_growth_since_birth')}</small><b>{e.gmq != null ? `${e.gmq} ${t('gmq_unit')}` : '—'}</b></div>
          <small>{e.final ? t(`ct_src.${e.source}`) : e.gmq != null ? t('ct_provisional', { age: e.age }) : t('ct_no_data')}</small></div>
        <DewormLine e={e} rules={k} canWrite={canWrite} onChanged={c.reload} />
        {(e.control_done || e.health_status) && <div className="small">{e.control_done && <>✅ {t('ct_controlled')} </>}{e.health_status === 'good' && <>🩺 {t('ct_health_good')}</>}</div>}
        <div className="ct-lock">🔒 <span>{k.status === 'published' ? <Link to="/concours">{t('ct_see_results')}</Link> : t('ct_lock')}</span></div>
        <div className="row wrap"><Link className="btn small" to="/concours">🏆 {t('ct_my_page')}</Link>
          {canWrite && k.status === 'open' && e.status === 'active' && <button className="btn small ghost" disabled={quit.busy} onClick={() => quit.run(e.entry_id)}>{t('ct_withdraw')}</button>}</div>
        <ErrorMsg error={quit.error} />
      </div> : <div className="stack-sm">
        <p className="small muted" style={{ margin: 0 }}>{t('ct_intro', { from: d(k.birth_from), to: d(k.birth_to) })}</p>
        {category && <span className="ct-cat">{catLabel(t, category)}</span>}
        <ul className="ct-checks">{el.checks.map((x: any) => (
          <li key={x.code} className={x.ok ? 'ok' : 'ko'}><i>{x.ok ? '✓' : '!'}</i>{t(`ct_chk.${x.code}`, { n: x.days_left ?? '', max: k.register_max_days })}</li>
        ))}</ul>
        {canWrite && <>
          <label className={`declaration ${consent[k.id] ? 'on' : ''}`}><input type="checkbox" checked={!!consent[k.id]} onChange={(x) => setConsent({ ...consent, [k.id]: x.target.checked })} /><span>{t('ct_consent')}</span></label>
          <button className="btn primary" disabled={!el.ok || !consent[k.id] || reg.busy} onClick={() => reg.run(k.id)}>🏆 {t('ct_register')}</button>
          <ErrorMsg error={reg.error} />
        </>}
        <p className="small muted" style={{ margin: 0 }}>{t('ct_then', { from: k.deworm_from_day, to: k.deworm_to_day })}</p>
      </div>}
    </section>
  ))}</>;
}

// ---------- Résultats publiés ----------
function Results({ k }: { k: any }) {
  const { t, num } = useApp();
  const cats = k.results?.categories ?? [];
  const [tab, setTab] = useState(cats[0]?.key);
  const cat = cats.find((c: any) => c.key === tab) ?? cats[0];
  if (!cat) return <p className="muted">{t('ct_nobody')}</p>;
  const top = cat.rows.slice(0, 3);
  const podium = [top[1], top[0], top[2]];
  return (
    <div className="stack-sm">
      <div className="ct-tabs" role="tablist">{cats.map((c: any) => <button key={c.key} role="tab" aria-selected={c.key === cat.key} className={c.key === cat.key ? 'on' : ''} onClick={() => setTab(c.key)}>{catLabel(t, c.key, true)}</button>)}</div>
      <div className="ct-podium">{podium.map((r: any, i: number) => r ? (
        <div key={r.rank} className={r.mine ? 'mine' : ''}><b>{r.label}</b><small>{r.farm_name}</small><div className={`blk p${r.rank}`}>{r.rank}</div><small>{r.score} {t('gmq_unit')}</small></div>
      ) : <div key={`e${i}`} />)}</div>
      <ul className="ct-rank">{cat.rows.map((r: any) => (
        <li key={r.rank} className={r.mine ? 'mine' : ''}><span className={`n p${r.rank}`}>{r.rank}</span><span className="tx"><b>{r.label}{r.mine ? ` · ${t('ct_you')}` : ''}</b><small>{r.farm_name}</small></span>
          <span className="v"><b>{r.score} {t('gmq_unit')}</b>{r.points > 0 && <small>{t('ct_minus_points', { gmq: r.gmq, n: r.points })}</small>}<small>{num(r.w90, 1)} kg · 90 j</small></span></li>
      ))}</ul>
      <p className="small muted" style={{ margin: 0 }}>{t('ct_results_note')}</p>
    </div>
  );
}

// ---------- Page Concours : éleveur, validateur ----------
export function ContestPage() {
  const { t, d, me } = useApp();
  const mine = useLoad<any>('/contests/mine');
  const val = useLoad<any[]>('/contests/validate');
  const [form, setForm] = useState<{ kind: 'weighing' | 'health'; row: any } | null>(null);
  if (mine.loading && !mine.data) return <Loading />;
  const contests = mine.data?.contests ?? [];
  return (
    <div className="stack">
      <div className="row between wrap"><h1>🏆 {t('ct_title')}</h1>{me?.user?.platform_role === 'admin' && <Link className="btn" to="/admin/concours">⚙️ {t('ct_organize')}</Link>}</div>
      <ErrorMsg error={mine.error} />
      {(val.data ?? []).filter((v) => v.contest.status === 'open').map((v) => (
        <Card key={v.contest.id} title={`🩺 ${t('ct_val_title', { name: v.contest.name })}`}>
          <p className="small muted" style={{ marginTop: 0 }}>{t(v.kind === 'vet' ? 'ct_val_intro_vet' : 'ct_val_intro_ref', { tol: v.contest.tolerance_pct })}</p>
          {!v.todo.length ? <p className="muted">{t('ct_val_none')}</p> : <ul className="ct-rank">{v.todo.map((r: any) => (
            <li key={r.entry_id}><span className="tx"><b>{r.label}</b><small>{r.official_id ?? r.internal_id} · {r.farm_name}{r.farm_locality ? ` (${r.farm_locality})` : ''} · {catLabel(t, r.category, true)}</small>
              <small>{t('ct_val_declared', { kg: r.declared_weight_kg ?? '—', date: r.declared_date ? d(r.declared_date) : '—' })}</small></span>
              <span className="v stack-sm">
                {r.control_weight_kg ? <Badge kind="ok">⚖️ {r.control_weight_kg} kg</Badge> : null}
                {r.health_status && <Badge kind={r.health_status === 'good' ? 'ok' : 'error'}>🩺 {t(`ct_hs.${r.health_status}`)}</Badge>}
                <button className={`btn small ${r.needs_control ? 'primary' : ''}`} onClick={() => setForm({ kind: 'weighing', row: { ...r, contest: v.contest } })}>⚖️ {t('ct_val_weigh')}</button>
                {v.kind === 'vet' && <button className={`btn small ${r.needs_health ? 'primary' : ''}`} onClick={() => setForm({ kind: 'health', row: { ...r, contest: v.contest } })}>🩺 {t('ct_val_health')}</button>}
              </span></li>
          ))}</ul>}
        </Card>
      ))}
      {form?.kind === 'weighing' && <ControlForm row={form.row} onClose={() => setForm(null)} onDone={() => { setForm(null); val.reload(); }} />}
      {form?.kind === 'health' && <HealthForm row={form.row} onClose={() => setForm(null)} onDone={() => { setForm(null); val.reload(); }} />}
      {!contests.length && <Notice>{t('ct_none')}</Notice>}
      {contests.map((k: any) => (
        <Card key={k.id} title={k.name} actions={<Badge kind={k.status === 'published' ? 'ok' : 'info'}>{k.status === 'published' ? t('ct_published_on', { date: d(k.published_at?.slice(0, 10)) }) : t('ct_open_until', { date: d(k.close_date) })}</Badge>}>
          <div className="stack">
            {k.status === 'published' ? <Results k={k} /> : <div className="ct-lock">🔒 <span>{t('ct_lock')}</span></div>}
            {k.entries.length > 0 ? <div className="stack-sm"><h3 style={{ margin: 0 }}>{t('ct_my_entries', { n: k.entries.length })}</h3>
              {k.entries.map((e: any) => (
                <div key={e.entry_id} className="ct-entry">
                  <div className="row between wrap"><Link to={`/herd/${e.animal_id}`}><b>{e.label}</b></Link><span className="ct-cat">{catLabel(t, e.category, true)}</span></div>
                  <Steps e={e} />
                  <div className="row between wrap small"><span>{t('ct_growth_since_birth')} : <b>{e.gmq != null ? `${e.gmq} ${t('gmq_unit')}` : '—'}</b> {e.gmq != null && !e.final ? `(${t('ct_prov_short')})` : ''}</span>
                    <span>🪱 {t(`ct_dw_short.${e.deworm.state}`, { n: e.points })}</span></div>
                  {e.flags.filter((f: string) => !f.startsWith('weighing_missing_j90')).length > 0 && <div className="row wrap">{e.flags.map((f: string) => <span key={f} className="ct-flag">{t(`ct_flag.${f}`)}</span>)}</div>}
                </div>
              ))}</div> : k.status === 'open' && <p className="small muted" style={{ margin: 0 }}>{t('ct_how', { max: k.register_max_days })}</p>}
            <details className="more"><summary>{t('ct_rules')}</summary><RulesText k={k} /></details>
          </div>
        </Card>
      ))}
    </div>
  );
}

function RulesText({ k }: { k: any }) {
  const { t, d } = useApp();
  return (
    <ul className="small" style={{ margin: '.5rem 0 0', paddingLeft: '1.1rem' }}>
      <li>{t('ct_r_period', { from: d(k.birth_from), to: d(k.birth_to), close: d(k.close_date) })}</li>
      <li>{t('ct_r_criterion')}</li>
      <li>{t('ct_r_register', { max: k.register_max_days })}</li>
      <li>{t('ct_r_photos')}</li>
      <li>{t('ct_r_deworm', { from: k.deworm_from_day, to: k.deworm_to_day, g: k.penalty_g_per_day })}</li>
      <li>{t('ct_r_control', { n: k.podium_size, tol: k.tolerance_pct })}</li>
      <li>{t('ct_r_visibility')}</li>
    </ul>
  );
}

function ControlForm({ row, onClose, onDone }: { row: any; onClose: () => void; onDone: () => void }) {
  const { t } = useApp();
  const [f, setF] = useState({ weight: '', date: todayIso(), tag: false, note: '' });
  const [photo, setPhoto] = useState<any>(null);
  const [sig, setSig] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const s = useSubmit(async () => { await post(`/contests/validate/${row.entry_id}/weighing`, { weight_kg: numOrNull(f.weight), date: f.date, tag_checked: f.tag, signature: sig, note: strOrNull(f.note), photo }); onDone(); });
  const w = numOrNull(f.weight);
  const gap = w && row.declared_weight_kg ? ((w - row.declared_weight_kg) / row.declared_weight_kg) * 100 : null;
  return (
    <Modal title={`⚖️ ${t('ct_val_weigh')} — ${row.label}`} onClose={onClose}>
      <div className="stack">
        {row.declared_photo_id && <img className="ct-ref-photo" src={`/api/contests/validate/${row.entry_id}/photo/${row.declared_photo_id}`} alt={t('ct_declared_photo')} />}
        <div className="ct-cmp"><div>{t('ct_declared')}<b>{row.declared_weight_kg ?? '—'} kg</b></div><div className="on">{t('ct_controlled_w')}<b>{w ?? '—'} kg</b></div></div>
        {gap != null && <p className={`small ${Math.abs(gap) > row.contest.tolerance_pct ? 'warn-text' : 'muted'}`} style={{ margin: 0, textAlign: 'center' }}>{t('ct_gap', { pct: gap.toFixed(1).replace('.', ','), tol: row.contest.tolerance_pct })}</p>}
        <div className="grid2">
          <Field label={t('weight_kg')} required><input type="number" step="0.1" min="0.5" inputMode="decimal" value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value })} /></Field>
          <Field label={t('date')} required><input type="date" max={todayIso()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        </div>
        <label className="row"><input type="checkbox" checked={f.tag} onChange={(e) => setF({ ...f, tag: e.target.checked })} />{t('ct_tag_checked', { id: row.official_id ?? row.internal_id })}</label>
        <div><input ref={ref} type="file" accept="image/*" capture="environment" hidden aria-label={t('ct_control_photo')} onChange={async (e) => { const x = e.target.files?.[0]; if (x) setPhoto(await shrink(x, 1400)); e.target.value = ''; }} />
          <button type="button" className="btn" onClick={() => ref.current?.click()}>📷 {photo ? t('ct_photo_ok') : t('ct_control_photo')}</button></div>
        <Field label={`${t('note')} (${t('optional')})`}><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <SignaturePad onChange={setSig} />
        <ErrorMsg error={s.error} />
        <button className="btn primary" disabled={!w || !f.tag || !photo || !sig || s.busy} onClick={() => s.run()}>✓ {t('ct_validate_weigh')}</button>
        <p className="small muted" style={{ margin: 0 }}>{t('ct_control_note')}</p>
      </div>
    </Modal>
  );
}

const LEVELS = ['normal', 'watch', 'abnormal'] as const;
const ZONES = ['general', 'eyes', 'parasites', 'coat', 'limbs', 'breathing', 'digestive'] as const;
function HealthForm({ row, onClose, onDone }: { row: any; onClose: () => void; onDone: () => void }) {
  const { t } = useApp();
  const [z, setZ] = useState<Record<string, string>>({});
  const [n, setN] = useState({ famacha: '', bcs: '', temp: '', note: '', date: todayIso() });
  const [status, setStatus] = useState<'good' | 'not_good' | ''>('');
  const [sig, setSig] = useState<string | null>(null);
  const s = useSubmit(async () => {
    await post(`/contests/validate/${row.entry_id}/health`, { status, date: n.date, signature: sig, note: strOrNull(n.note),
      checks: { ...z, famacha: numOrNull(n.famacha), body_condition: numOrNull(n.bcs), temperature_c: numOrNull(n.temp) } });
    onDone();
  });
  return (
    <Modal title={`🩺 ${t('ct_val_health')} — ${row.label}`} onClose={onClose}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>{t('ct_health_intro')}</p>
        <div className="grid3">
          <Field label="FAMACHA (1–5)"><input type="number" min={1} max={5} value={n.famacha} onChange={(e) => setN({ ...n, famacha: e.target.value })} /></Field>
          <Field label={t('ct_bcs')}><input type="number" min={1} max={5} step="0.5" value={n.bcs} onChange={(e) => setN({ ...n, bcs: e.target.value })} /></Field>
          <Field label={t('ct_temp')}><input type="number" min={35} max={43} step="0.1" value={n.temp} onChange={(e) => setN({ ...n, temp: e.target.value })} /></Field>
        </div>
        <div className="ct-zones">{ZONES.map((k) => (
          <div key={k} className="row between"><span>{t(`ct_zone.${k}`)}</span><span className="row" style={{ gap: '.25rem' }}>{LEVELS.map((l) => (
            <button key={l} type="button" aria-pressed={z[k] === l} className={`btn small ${z[k] === l ? (l === 'normal' ? 'primary' : 'accent') : 'ghost'}`} onClick={() => setZ({ ...z, [k]: l })}>{t(`ct_lvl.${l}`)}</button>
          ))}</span></div>
        ))}</div>
        <fieldset className="radio-list"><legend className="field-label">{t('ct_conclusion')} *</legend>
          {(['good', 'not_good'] as const).map((v) => <label key={v} className="row"><input type="radio" name="hs" checked={status === v} onChange={() => setStatus(v)} />{t(`ct_hs_long.${v}`)}</label>)}</fieldset>
        <Field label={status === 'not_good' ? `${t('note')} *` : `${t('note')} (${t('optional')})`}><textarea rows={2} value={n.note} onChange={(e) => setN({ ...n, note: e.target.value })} /></Field>
        <Field label={t('date')}><input type="date" max={todayIso()} value={n.date} onChange={(e) => setN({ ...n, date: e.target.value })} /></Field>
        <SignaturePad onChange={setSig} />
        <ErrorMsg error={s.error} />
        <button className="btn primary" disabled={!status || !sig || (status === 'not_good' && !n.note.trim()) || s.busy} onClick={() => s.run()}>✓ {t('ct_validate_health')}</button>
      </div>
    </Modal>
  );
}

// ---------- Organisateur ----------
const EMPTY = { name: '', species: 'ovine', birth_from: '', birth_to: '', close_date: '', register_max_days: '30', deworm_from_day: '30', deworm_to_day: '60', penalty_g_per_day: '5', tolerance_pct: '3', podium_size: '3' };
function ContestForm({ init, onClose, onSaved }: { init?: any; onClose: () => void; onSaved: (k: any) => void }) {
  const { t } = useApp();
  const [f, setF] = useState<Record<string, string>>(init ? Object.fromEntries(Object.keys(EMPTY).map((k) => [k, String(init[k] ?? '')])) : EMPTY);
  const up = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const s = useSubmit(async () => {
    const body: any = { ...f };
    for (const k of ['register_max_days', 'deworm_from_day', 'deworm_to_day', 'penalty_g_per_day', 'tolerance_pct', 'podium_size']) body[k] = numOrNull(f[k]);
    onSaved(init ? await put(`/admin/contests/${init.id}`, body) : await post('/admin/contests', body));
  });
  const n = (k: string, label: string, step = '1') => <Field label={label}><input type="number" step={step} min={0} value={f[k]} onChange={up(k)} /></Field>;
  return (
    <Modal title={init ? t('ct_edit') : t('ct_new')} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
        <Field label={t('ct_name')} required><input value={f.name} onChange={up('name')} placeholder={t('ct_name_ph')} /></Field>
        <Field label={t('ct_species')}><select value={f.species} onChange={up('species')}>{['ovine', 'caprine', 'both'].map((x) => <option key={x} value={x}>{t(`ct_sp.${x}`)}</option>)}</select></Field>
        <div className="grid3">
          <Field label={t('ct_birth_from')} required><input type="date" value={f.birth_from} onChange={up('birth_from')} /></Field>
          <Field label={t('ct_birth_to')} required><input type="date" value={f.birth_to} onChange={up('birth_to')} /></Field>
          <Field label={t('ct_close')} required><input type="date" value={f.close_date} onChange={up('close_date')} /></Field>
        </div>
        <div className="grid3">
          {n('register_max_days', t('ct_f_register'))}{n('deworm_from_day', t('ct_f_dw_from'))}{n('deworm_to_day', t('ct_f_dw_to'))}
          {n('penalty_g_per_day', t('ct_f_penalty'), '0.5')}{n('tolerance_pct', t('ct_f_tolerance'), '0.5')}{n('podium_size', t('ct_f_podium'))}
        </div>
        <p className="small muted" style={{ margin: 0 }}>{t('ct_f_help')}</p>
        <ErrorMsg error={s.error} />
        <button className="btn primary" disabled={s.busy}>✓ {t('save')}</button>
      </form>
    </Modal>
  );
}

export function AdminContests() {
  const { t, d } = useApp();
  const l = useLoad<any[]>('/admin/contests');
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <div className="stack">
      <div className="row between wrap"><h1>🏆 {t('ct_admin_title')}</h1><button className="btn primary" onClick={() => setOpen(true)}>＋ {t('ct_new')}</button></div>
      <ErrorMsg error={l.error} />
      {l.data && !l.data.length && <Notice>{t('ct_admin_none')}</Notice>}
      {l.data?.map((k) => (
        <Link key={k.id} to={`/admin/concours/${k.id}`} className="card ct-admin-row">
          <div className="row between wrap"><b>{k.name}</b><Badge kind={k.status === 'published' ? 'ok' : 'info'}>{k.status === 'published' ? t('ct_published') : t('ct_open')}</Badge></div>
          <small className="muted">{t(`ct_sp.${k.species}`)} · {t('ct_r_period', { from: d(k.birth_from), to: d(k.birth_to), close: d(k.close_date) })} · {t('ct_n_entries', { n: k.entries, f: k.farms })}</small>
        </Link>
      ))}
      {open && <ContestForm onClose={() => setOpen(false)} onSaved={(k) => nav(`/admin/concours/${k.id}`)} />}
    </div>
  );
}

const flagKind = (f: string) => (/missing|not_good|exceeded|incomplete/.test(f) ? 'error' : 'warn');
export function AdminContest() {
  const { t, d } = useApp();
  const { id } = useParams();
  const r = useLoad<any>(`/admin/contests/${id}/ranking`, [id]);
  const [tab, setTab] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState({ email: '', kind: 'vet' });
  const addV = useSubmit(async () => { await post(`/admin/contests/${id}/validators`, v); setV({ ...v, email: '' }); r.reload(); });
  const rmV = useSubmit(async (uid: string) => { await del(`/admin/contests/${id}/validators/${uid}`); r.reload(); });
  const pub = useSubmit(async () => { if (!window.confirm(t('ct_publish_confirm'))) return; await post(`/admin/contests/${id}/publish`); r.reload(); });
  if (r.loading && !r.data) return <Loading />;
  if (r.error) return <ErrorMsg error={r.error} />;
  const x = r.data, k = x.contest;
  const cat = x.categories.find((c: any) => c.key === tab) ?? x.categories[0];
  return (
    <div className="stack">
      <div className="row between wrap"><div><Link to="/admin/concours" className="small">← {t('ct_admin_title')}</Link><h1 style={{ margin: '.2rem 0 0' }}>🏆 {k.name} <span className="ct-admin-badge">ADMIN</span></h1>
        <small className="muted">{t('ct_r_period', { from: d(k.birth_from), to: d(k.birth_to), close: d(k.close_date) })}</small></div>
        {k.status === 'open' && <button className="btn" onClick={() => setEdit(true)}>⚙️ {t('ct_edit')}</button>}</div>
      {edit && <ContestForm init={k} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); r.reload(); }} />}
      <p className="small muted" style={{ margin: 0 }}>{t('ct_admin_rules', { from: k.deworm_from_day, to: k.deworm_to_day, g: k.penalty_g_per_day, tol: k.tolerance_pct, n: k.podium_size })}</p>
      {!x.categories.length ? <Notice>{t('ct_no_entries')}</Notice> : <Card>
        <div className="ct-tabs" role="tablist">{x.categories.map((c: any) => <button key={c.key} role="tab" aria-selected={c.key === cat.key} className={c.key === cat.key ? 'on' : ''} onClick={() => setTab(c.key)}>{catLabel(t, c.key, x.categories.some((o: any) => o.key.split('-')[0] !== c.key.split('-')[0]) ? false : true)} <small>({c.rows.length})</small></button>)}</div>
        <ul className="ct-rank">{cat.rows.map((row: any) => (
          <li key={row.entry_id}>
            <span className={`n p${row.rank ?? 0}`}>{row.rank ?? '—'}</span>
            <Link className="tx" to={`/admin/concours/${id}/${row.entry_id}`}><b>{row.label}</b><small>{row.farm_name} · 📷 {row.photos}/4 · {t(`ct_dw_short.${row.r.deworm.state}`, { n: row.r.points })}</small>
              <span className="row wrap" style={{ gap: '.25rem' }}>
                {row.status === 'excluded' && <Badge kind="error">{t('ct_excluded')}</Badge>}
                {row.control_done ? <Badge kind={row.r.gap_ok === false && !row.gap_accepted ? 'error' : 'ok'}>⚖️ {t('ct_controlled')}{row.r.gap_pct != null ? ` ${row.r.gap_pct > 0 ? '+' : ''}${String(row.r.gap_pct).replace('.', ',')} %` : ''}</Badge> : row.needs_control && <Badge kind="warn">⚖️ {t('ct_needs_control')}</Badge>}
                {row.health_status ? <Badge kind={row.health_status === 'good' ? 'ok' : 'error'}>🩺 {t(`ct_hs.${row.health_status}`)}</Badge> : row.needs_health && <Badge kind="warn">🩺 {t('ct_needs_health')}</Badge>}
                {row.r.flags.filter((f: string) => f !== 'gap_exceeded').map((f: string) => <span key={f} className={`ct-flag ${flagKind(f)}`}>{t(`ct_flag.${f}`)}</span>)}
              </span></Link>
            <span className="v"><b>{row.r.score != null ? `${row.r.score} ${t('gmq_unit')}` : '—'}</b><small>{row.r.final ? t(`ct_src.${row.r.source}`) : row.r.gmq != null ? t('ct_prov_short') : ''}</small>{row.r.points > 0 && <small>{t('ct_minus_points', { gmq: row.r.gmq, n: row.r.points })}</small>}</span>
          </li>
        ))}</ul>
      </Card>}
      <Card title={`🩺 ${t('ct_validators')}`}>
        <ul className="list">{x.validators.map((u: any) => (
          <li key={u.user_id} className="row between"><span>{u.first_name} {u.last_name} · <span className="muted">{t(`ct_vkind.${u.kind}`)}</span></span>{k.status === 'open' && <button className="btn small ghost" onClick={() => rmV.run(u.user_id)}>✕</button>}</li>
        ))}</ul>
        {k.status === 'open' && <form className="row wrap" onSubmit={(e) => { e.preventDefault(); addV.run(); }}>
          <input type="email" required placeholder={t('email')} aria-label={t('email')} value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />
          <select aria-label={t('ct_vkind_label')} value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}><option value="vet">{t('ct_vkind.vet')}</option><option value="referent">{t('ct_vkind.referent')}</option></select>
          <button className="btn" disabled={addV.busy}>＋ {t('ct_add_validator')}</button></form>}
        <p className="small muted">{t('ct_validators_help')}</p>
        <ErrorMsg error={addV.error || rmV.error} />
      </Card>
      {k.status === 'open' ? <div className="stack-sm">
        <button className="btn primary block" disabled={!x.can_publish || pub.busy} onClick={() => pub.run()}>📣 {t('ct_publish')}</button>
        {x.blockers.length > 0 && <ul className="small muted" style={{ margin: 0 }}>{x.blockers.map((b: any, i: number) => <li key={i}>{t(`ct_block.${b.code}`, { n: b.n, cat: b.category ? catLabel(t, b.category) : '' })}</li>)}</ul>}
        <ErrorMsg error={pub.error} />
      </div> : <Notice kind="ok">{t('ct_published_on', { date: d(k.published_at?.slice(0, 10)) })}</Notice>}
    </div>
  );
}

/** Frise de l'alimentation : pour chaque aliment, de la première à la dernière pesée où il est coché. */
function DietBars({ ws }: { ws: any[] }) {
  const { t } = useApp();
  const items = ['milk', 'concentrate', 'hay', 'pasture'].map((k) => {
    const ages = ws.filter((w) => w.diet.includes(k)).map((w) => w.age);
    return { k, from: ages.length ? Math.min(...ages) : null, to: ages.length ? Math.max(...ages) : null };
  });
  const weaned = ws.find((w) => w.diet.includes('weaned'));
  const pos = (a: number) => `${Math.min(100, (a / 100) * 100)}%`;
  return (
    <div className="ct-gantt">
      {items.map((i) => (
        <div key={i.k} className="r"><span>{t(`ct_diet.${i.k}`)}</span><div className="tr">{i.from != null && <div className={`b ${i.k}`} style={{ left: pos(i.k === 'milk' ? 0 : i.from), width: `calc(${pos(i.to! - (i.k === 'milk' ? 0 : i.from))} + 4px)` }} />}</div></div>
      ))}
      <div className="r ax"><span /><div><span>J0</span><span>J30</span><span>J60</span><span>J90</span></div></div>
      <p className="small muted" style={{ margin: '.3rem 0 0' }}>{items.filter((i) => i.from != null).map((i) => t('ct_diet_since', { what: t(`ct_diet.${i.k}`), n: i.k === 'milk' ? 0 : i.from })).join(' · ')}{weaned ? ` · ${t('ct_weaned_at', { n: weaned.age })}` : ''}</p>
    </div>
  );
}

export function AdminEntrySheet() {
  const { t, d, num } = useApp();
  const { id, eid } = useParams();
  const s = useLoad<any>(`/admin/contests/${id}/entries/${eid}`, [eid]);
  const act = useSubmit(async (action: string) => {
    const reason = action === 'exclude' ? window.prompt(t('ct_exclude_reason')) : null;
    if (action === 'exclude' && !reason) return;
    await post(`/admin/contests/${id}/entries/${eid}/decision`, { action, reason }); s.reload();
  });
  if (s.loading && !s.data) return <Loading />;
  if (s.error) return <ErrorMsg error={s.error} />;
  const x = s.data, e = x.entry, r = e.r;
  const img = (fid: string) => `/api/admin/contests/${id}/entries/${eid}/photo/${fid}`;
  const photos: { id: string; label: string }[] = [
    ...(e.birth_photo_id ? [{ id: e.birth_photo_id, label: t('ct_birth') }] : []),
    ...x.weighings.filter((w: any) => w.photo_id).map((w: any) => ({ id: w.photo_id, label: `J${w.age}` })),
    ...x.dewormers.filter((dw: any) => dw.product_photo_id).map((dw: any) => ({ id: dw.product_photo_id, label: `🪱 ${dw.product ?? ''}` })),
    ...(e.control?.photo_id ? [{ id: e.control.photo_id, label: `✅ ${t('ct_control')}` }] : []),
  ];
  const pts = [{ age: 0, w: e.birth_weight_kg }, ...x.weighings.map((w: any) => ({ age: w.age, w: w.weight_kg }))].filter((p) => p.w != null && p.age <= 110);
  const maxW = Math.max(...pts.map((p) => p.w), 1);
  return (
    <div className="stack">
      <div><Link to={`/admin/concours/${id}`} className="small">← {x.contest.name}</Link>
        <h1 style={{ margin: '.2rem 0 0' }}>📋 {e.label} <span className="ct-admin-badge">ADMIN</span></h1>
        <small className="muted">{e.official_id ?? e.internal_id} · {e.farm_name}{e.farm_locality ? ` (${e.farm_locality})` : ''} · {catLabel(t, e.category)} · {t('born_on', { date: d(e.birth_date) })}</small></div>
      <div className="kpis">
        <div className="stat accent"><div className="stat-label">{t('ct_score')}</div><div className="stat-value">{r.score ?? '—'}<small className="muted" style={{ fontSize: '.75rem' }}> {t('gmq_unit')}</small></div><div className="stat-sub">{r.points ? t('ct_minus_points', { gmq: r.gmq, n: r.points }) : r.final ? t(`ct_src.${r.source}`) : t('ct_prov_short')}</div></div>
        <div className="stat"><div className="stat-label">{t('ct_w90')}</div><div className="stat-value">{r.w90 != null ? num(r.w90, 1) : '—'}<small className="muted" style={{ fontSize: '.75rem' }}> kg</small></div></div>
        <div className="stat mango"><div className="stat-label">{t('ct_photos')}</div><div className="stat-value">{e.photos}/4</div></div>
      </div>
      {r.flags.length > 0 && <div className="row wrap">{r.flags.map((f: string) => <span key={f} className={`ct-flag ${flagKind(f)}`}>{t(`ct_flag.${f}`)}</span>)}</div>}
      <Card title={`📷 ${t('ct_photos')}`}>
        {photos.length ? <div className="ct-thumbs">{photos.map((p) => <a key={p.id} href={img(p.id)} target="_blank" rel="noreferrer"><img src={img(p.id)} alt={p.label} loading="lazy" /><small>{p.label}</small></a>)}</div> : <p className="muted">{t('ct_no_photo')}</p>}
      </Card>
      <Card title={`⚖️ ${t('ct_weights')}`}>
        <svg viewBox="0 0 320 120" className="ct-chart" role="img" aria-label={t('ct_weights')}>
          {[0, 30, 60, 90].map((a) => <g key={a}><line x1={10 + a * 3} x2={10 + a * 3} y1={8} y2={104} className="grid" /><text x={10 + a * 3} y={117} textAnchor="middle">J{a}</text></g>)}
          <polyline fill="none" className="line" points={pts.map((p) => `${10 + p.age * 3},${104 - (p.w / maxW) * 92}`).join(' ')} />
          {pts.map((p, i) => <g key={i}><circle cx={10 + p.age * 3} cy={104 - (p.w / maxW) * 92} r={3.5} className="dot" /><text x={10 + p.age * 3 + 4} y={104 - (p.w / maxW) * 92 - 5}>{num(p.w, 1)}</text></g>)}
        </svg>
        <table className="table"><thead><tr><th>{t('date')}</th><th>{t('ct_age')}</th><th className="num">kg</th><th>{t('ct_diet_title')}</th></tr></thead>
          <tbody>{x.weighings.map((w: any) => <tr key={w.id}><td>{d(w.date)}</td><td>J{w.age}</td><td className="num">{num(w.weight_kg, 1)}</td><td>{w.photo_id ? '📷 ' : ''}{w.diet.map((k: string) => t(`ct_diet.${k}`)).join(', ')}</td></tr>)}</tbody></table>
      </Card>
      <Card title={`🍼 ${t('ct_diet_title')}`}>
        <DietBars ws={x.weighings} />
        {x.feeding_plan && <p className="small" style={{ marginBottom: 0 }}>{t('ct_lot_plan', { lot: x.feeding_plan.lot_name })} : {(x.feeding_plan.items ?? []).map((i: any) => i.label ?? i.food ?? i.name).filter(Boolean).join(', ') || '—'}{x.feeding_plan.pasture ? ` · ${t('ct_diet.pasture')}` : ''}</p>}
        {x.weaning_date && <p className="small" style={{ marginBottom: 0 }}>{t('ct_weaning_dam', { date: d(x.weaning_date) })}</p>}
      </Card>
      <Card title={`🩺 ${t('ct_care')}`}>
        <DewormDetail x={x} r={r} />
        <ul className="ct-timeline">{x.health.map((h: any) => (
          <li key={h.id}><b>J{Math.round((Date.parse(h.date) - Date.parse(e.birth_date)) / 86400000)}</b><span>{d(h.date)} · {h.type === 'treatment' ? `${t(`tkind.${h.treatment_kind ?? 'other'}`)} · ${h.product ?? h.molecule ?? ''}${h.dose ? ` · ${h.dose}` : ''}${h.product_lot ? ` · ${t('ct_lot')} ${h.product_lot}` : ''}` : h.type === 'analysis' ? `${h.analysis_type ?? t('ct_analysis')}${h.famacha ? ` · FAMACHA ${h.famacha}` : ''}${h.analysis_result ? ` · ${h.analysis_result}` : ''}` : `${t(`htype.${h.type}`)}${h.symptoms ? ` · ${h.symptoms}` : ''}${(h.signs ?? []).length ? ` · ${h.signs.join(', ')}` : ''}`}{h.note ? ` — ${h.note}` : ''}</span></li>
        ))}{!x.health.length && <li className="muted">{t('ct_no_care')}</li>}</ul>
      </Card>
      <Card title={`✅ ${t('ct_controls')}`}>
        {e.control ? <div className="stack-sm"><div>⚖️ <b>{num(e.control.weight_kg, 1)} kg</b> · {d(e.control.date)} · {e.control.by}{e.control.tag_checked ? ` · ${t('ct_tag_ok')}` : ''}</div>
          {r.gap_pct != null && <div className={r.gap_ok ? 'small muted' : 'small warn-text'}>{t('ct_gap_vs', { pct: String(r.gap_pct).replace('.', ','), tol: x.contest.tolerance_pct, gmq: r.declared_gmq })}{e.control.gap_accepted_at ? ` · ${t('ct_gap_accepted')}` : ''}</div>}
          {e.control.note && <div className="small">{e.control.note}</div>}
          {e.control.signature && <img className="ct-sig" src={e.control.signature} alt={t('signature')} />}</div> : <p className="muted">{t('ct_no_control')}</p>}
        {e.health ? <div className="stack-sm" style={{ marginTop: '.8rem' }}><div>🩺 <b>{t(`ct_hs_long.${e.health.status}`)}</b> · {d(e.health.date)} · {e.health.by}</div>
          <div className="small">{Object.entries(e.health.checks ?? {}).filter(([, v]) => v != null).map(([k, v]) => `${['famacha', 'body_condition', 'temperature_c'].includes(k) ? t(`ct_chk_num.${k}`) : t(`ct_zone.${k}`)} : ${typeof v === 'string' ? t(`ct_lvl.${v}`) : String(v).replace('.', ',')}`).join(' · ')}</div>
          {e.health.note && <div className="small">{e.health.note}</div>}
          {e.health.signature && <img className="ct-sig" src={e.health.signature} alt={t('signature')} />}</div> : <p className="muted" style={{ marginTop: '.8rem' }}>{t('ct_no_health')}</p>}
      </Card>
      {x.contest.status === 'open' && <div className="row wrap">
        {e.status === 'excluded' ? <button className="btn" onClick={() => act.run('reinstate')}>↩ {t('ct_reinstate')}</button> : <button className="btn danger" onClick={() => act.run('exclude')}>{t('ct_exclude')}</button>}
        {e.control && r.gap_ok === false && !e.control.gap_accepted_at && <button className="btn" onClick={() => act.run('accept_gap')}>✓ {t('ct_accept_gap')}</button>}
      </div>}
      <ErrorMsg error={act.error} />
      <p className="small muted">{t('ct_consent_on', { date: d(e.consent_at?.slice(0, 10)) })}</p>
    </div>
  );
}

function DewormDetail({ x, r }: { x: any; r: any }): ReactNode {
  const { t, d } = useApp();
  const w = r.deworm;
  const dw = x.dewormers.find((z: any) => z.date === w.date);
  return (
    <div className={`ct-deworm ${w.state}`} style={{ marginBottom: '.6rem' }}>
      <b>🪱 {t('ct_deworm')}</b> · {t(`ct_dw.${w.state}`, { from: `J${x.contest.deworm_from_day}`, to: `J${x.contest.deworm_to_day}`, n: w.points, date: w.date ? d(w.date) : '', age: w.age })}
      {dw && <div className="small">{dw.product}{dw.molecule ? ` (${dw.molecule})` : ''} · {dw.dose ?? '—'}{dw.weight_kg ? ` · ${dw.weight_kg} kg` : ''}{dw.route ? ` · ${dw.route}` : ''} · {t('ct_lot')} {dw.product_lot ?? '—'} · {t(`ct_by.${dw.decided_by ?? 'farmer'}`)}</div>}
      {w.points > 0 && <div className="small warn-text">{t('ct_penalty', { n: w.points, g: r.penalty_g })}</div>}
    </div>
  );
}
