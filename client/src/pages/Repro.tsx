import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, patch, post, todayIso, uuid } from '../api';
import { useApp } from '../state';
import { enqueue } from '../offline';
import { Card, ErrorMsg, Field, Notice, useLoad, useSubmit, downloadUrl } from '../components/ui';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { estimateLambing, GESTATION_DAYS, SeenForm } from '../components/Gestations';
import { Mating } from './Mating';
import { ProtocolTimeline } from '../components/ReproProtocol';

const writerRole = (r?: string) => r === 'owner' || r === 'collaborator';
const nameOf = (a: any) => a?.name ?? a?.internal_id ?? '';
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const LEVEL: Record<string, string> = { ok: '🟢', warning: '🟠', refused: '🔴' };

type Tab = 'suivi' | 'test' | 'carrieres';

/** Page Reproduction : Suivi (luttes, gestations, naissances), Tester un couple (simulateur), Carrières des brebis. */
export function ReproHome() {
  const { t, farm } = useApp();
  const [params, setParams] = useSearchParams();
  const tab = (['suivi', 'test', 'carrieres'].includes(params.get('tab') ?? '') ? params.get('tab') : 'suivi') as Tab;
  const o = useLoad<any>(farm ? `/farms/${farm.id}/repro/overview` : null);
  if (!farm) return null;
  const go = (k: Tab) => { const p = new URLSearchParams(params); p.set('tab', k); if (k !== 'test') { p.delete('ram'); p.delete('ewe'); } setParams(p, { replace: true }); };
  const c = o.data?.counts;
  return (
    <div className="hub repro stack">
      <section className="hero hub-hero">
        <div className="row between wrap"><h1 style={{ margin: 0, color: 'inherit' }}>🐑 {t('repro_title')}</h1>
          <span className="row wrap" style={{ gap: '.4rem' }}><Link className="btn small ghost on-hero" to="/repro/protocole">{t('rp_link')}</Link></span></div>
        <div className="seg-tabs" role="tablist" aria-label={t('repro_title')}>
          {(['suivi', 'test', 'carrieres'] as Tab[]).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => go(k)}>{t(`rh_tab.${k}`)}</button>
          ))}
        </div>
        {tab === 'suivi' && c && <div className="hub-counts">
          <div><b>{c.in_mating}</b>{t('rh_in_mating')}</div><div><b>{c.pregnant}</b>{t('rh_pregnant')}</div><div><b>{c.due_10}</b>{t('rh_due_10')}</div>
        </div>}
      </section>
      {tab === 'suivi' && <Suivi o={o} />}
      {tab === 'test' && <Mating embedded />}
      {tab === 'carrieres' && <Careers />}
    </div>
  );
}

function Suivi({ o }: { o: ReturnType<typeof useLoad<any>> }) {
  const { t, farm, d, lang } = useApp();
  const writer = writerRole(farm?.role);
  if (!o.data) return <ErrorMsg error={o.error} />;
  const x = o.data;
  return (
    <>
      {writer && <div className="tiles">
        <Link className="tile main" to="/repro/lutte"><span className="e" aria-hidden>💞</span>{t('rh_tile_lutte')}</Link>
        <Link className="tile" to="/repro/echographie"><span className="e" aria-hidden>🩻</span>{t('rh_tile_echo')}{x.counts.to_confirm > 0 && <span className="pill r">{x.counts.to_confirm}</span>}</Link>
        <Link className="tile" to="/repro/mise-bas"><span className="e" aria-hidden>🍼</span>{t('rh_tile_lambing')}</Link>
        <Link className="tile" to="/repro/brebis"><span className="e" aria-hidden>🔎</span>{t('pm_tile')}</Link>
      </div>}
      <div className="grid2">
        <div className="stack-sm">
          {x.imminent.length > 0 && <Card title={<>🍼 {t('rh_imminent')}</>} actions={<span className="small muted">{t('rh_10_days')}</span>}>
            <ul className="plain-list">{x.imminent.map((g: any) => (
              <li key={g.id} className="ewe-row">
                <AnimalPortrait a={{ id: g.ewe_id, name: g.ewe_name, internal_id: g.ewe_internal_id, breed_code: g.ewe_breed_code, sex: 'F', birth_date: g.ewe_birth_date, species: g.species, photo_file_id: g.ewe_photo_file_id }} size={40} />
                <span className="grow"><Link to={`/herd/${g.ewe_id}`}><b>{g.ewe_name ?? g.ewe_internal_id}</b></Link>
                  <small className="muted"> {t('rh_due_on', { date: d(g.expected) })} · <b className={g.days_left <= 3 ? 'warn-ink' : ''}>{g.days_left > 0 ? t('rh_j_minus', { n: g.days_left }) : t('gst.due')}</b></small></span>
                {writer && <Link className="btn primary small" to={`/repro/mise-bas?ewe=${g.ewe_id}`} aria-label={t('rh_lambing_for', { name: g.ewe_name ?? g.ewe_internal_id })}>🍼</Link>}
              </li>
            ))}</ul>
          </Card>}
          <Card title={<>💞 {t('rh_luttes')}</>}>
            {!x.luttes.length ? <p className="muted" style={{ margin: 0 }}>{t('rh_no_lutte')}</p>
              : x.luttes.map((l: any) => <LutteCard key={l.ram_id ?? 'none'} l={l} writer={writer} onChange={o.reload} />)}
          </Card>
        </div>
        <div className="stack-sm">
          <Card title={<>🤰 {t('rh_gestations')}</>} actions={<span className="small muted">{x.gestations.length}</span>}>
            {!x.gestations.length ? <p className="muted" style={{ margin: 0 }}>{t('rh_no_gest_list')}</p> : (
              <ul className="plain-list">{x.gestations.map((g: any) => <GestationRow key={g.id} g={g} writer={writer} onChange={o.reload} />)}</ul>
            )}
            <p className="small muted" style={{ margin: '.6rem 0 0' }}>{t('gest_note')}</p>
          </Card>
          <Card title={<>🍼 {t('rh_calendar')}</>}>
            <div className="cal6">{x.calendar.map((m: any) => (
              <div key={m.month} className={m.n ? 'hot' : ''}>{new Date(m.month + '-15T12:00:00Z').toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'short' })}<b>{m.n}</b></div>
            ))}</div>
          </Card>
        </div>
      </div>
      <div className="row wrap">
        <Link className="btn ghost" to="/repro/journal">📋 {t('rh_journal')}</Link>
        <button className="btn ghost" onClick={() => downloadUrl(`/api/farms/${farm!.id}/export/repro.csv`)}>{t('export_csv')}</button>
      </div>
    </>
  );
}

/** Lutte en cours d'un bélier : brebis (saillie vue d'un toucher), retirer le bélier, ajouter une brebis. */
function LutteCard({ l, writer, onChange }: { l: any; writer: boolean; onChange: () => void }) {
  const { t, farm, d } = useApp();
  const [pick, setPick] = useState<any>(null);
  const [ending, setEnding] = useState(false);
  const [end, setEnd] = useState(todayIso());
  const stop = useSubmit(async () => { for (const e of l.ewes) await patch(`/farms/${farm!.id}/repro/${e.repro_id}`, { end_date: end }); setEnding(false); onChange(); });
  const minStart = l.ewes.reduce((m: string, e: any) => (e.start > m ? e.start : m), l.start);
  return (
    <div className="lutte-box">
      <div className="row" style={{ gap: '.6rem' }}>
        {l.ram_id ? <AnimalPortrait a={{ id: l.ram_id, name: l.ram_name, breed_code: l.ram_breed_code, sex: 'M', photo_file_id: l.ram_photo_file_id }} size={40} /> : <span className="e" aria-hidden>🐏</span>}
        <span><b>{l.ram_name ?? t('rh_ram_unknown')}</b><div className="small muted">{t('rh_with_n', { n: l.ewes.length, days: l.days })}</div></span>
      </div>
      <div className="chips" style={{ margin: '.55rem 0' }}>
        {l.ewes.map((e: any) => (
          <button key={e.repro_id} type="button" className={`chip-btn ${e.observed ? 'seen' : ''} ${pick?.repro_id === e.repro_id ? 'on' : ''}`} disabled={!writer}
            onClick={() => setPick(pick?.repro_id === e.repro_id ? null : e)}>
            {e.observed ? `✓ ${e.name} · ${t('rh_seen_on', { date: d(e.observed).slice(0, 5) })}` : e.name}
          </button>
        ))}
      </div>
      {pick && writer && <SeenForm key={pick.repro_id} id={pick.repro_id} start={pick.start} end={null} observed={pick.observed} name={pick.name} onDone={() => { setPick(null); onChange(); }} onCancel={() => setPick(null)} />}
      {!pick && writer && <p className="small muted" style={{ margin: '0 0 .5rem' }}>{t('rh_touch_hint')}</p>}
      {writer && (ending ? (
        <form className="row wrap inline-panel" onSubmit={(ev) => { ev.preventDefault(); stop.run(); }}>
          <span className="small"><b>{t('rh_end_q', { ram: l.ram_name ?? t('rh_ram_unknown') })}</b></span>
          <input type="date" aria-label={t('lutte_end')} min={minStart} max={todayIso()} value={end} onChange={(e) => setEnd(e.target.value)} style={{ maxWidth: '11rem' }} />
          <button className="btn primary small" disabled={stop.busy || !end}>🏁 {t('rh_end_confirm')}</button>
          <button type="button" className="btn ghost small" onClick={() => setEnding(false)}>{t('cancel')}</button>
          <ErrorMsg error={stop.error} />
        </form>
      ) : (
        <div className="row wrap">
          <button type="button" className="btn small danger" onClick={() => setEnding(true)}>🏁 {t('rh_end')}</button>
          {l.ram_id && <Link className="btn small ghost" to={`/repro/lutte?ram=${l.ram_id}`}>+ {t('rh_add_ewe')}</Link>}
        </div>
      ))}
    </div>
  );
}

const CHIP: Record<string, string> = { mating: 'info', pregnant: 'ok', due_soon: 'warn', due: 'warn', overdue: 'err' };

function GestationRow({ g, writer, onChange }: { g: any; writer: boolean; onChange: () => void }) {
  const { t, d } = useApp();
  const [seeing, setSeeing] = useState(false);
  const name = g.ewe_name ?? g.ewe_internal_id;
  return (
    <li className="gest-row">
      <div className="row between">
        <span><Link to={`/herd/${g.ewe_id}`}><b>{g.ewe_name ?? g.ewe_internal_id}</b></Link>{g.ram_id ? <> × {g.ram_name ?? g.ram_internal_id}</> : null}</span>
        {g.check_due ? <span className="pill r">{t('rh_to_confirm')}</span> : <span className={`chip ${CHIP[g.status]}`}>{t(`gst.${g.status}`, { n: g.days_left })}</span>}
      </div>
      <div className="gest-bar" role="progressbar" aria-valuemin={0} aria-valuemax={GESTATION_DAYS} aria-valuenow={g.day} aria-label={t('gest_day', { n: g.day })}><i style={{ width: `${g.progress}%` }} /></div>
      <div className="small muted">{g.observed ? t('rh_seen_line', { date: d(g.observed) }) + ' · ' : ''}{t('rh_due_on', { date: d(g.expected) })}{g.confirmed ? ` · ✓ ${t('gest_confirmed')}` : ''}{g.confirmed && /\d/.test(g.check_result ?? '') ? ` · ${t('rh_litter_n', { n: /(\d)/.exec(g.check_result)![1] })}` : ''}</div>
      {g.check_due && <div className="small warn-ink">{t('rh_echo_now')}</div>}
      {writer && (seeing
        ? <SeenForm id={g.id} start={g.start} end={g.end} observed={g.observed} name={name} onDone={() => { setSeeing(false); onChange(); }} onCancel={() => setSeeing(false)} />
        : <button type="button" className="link-btn small" aria-label={`${g.observed ? t('gest_observe_edit') : t('rh_seen_btn')} — ${name}`} onClick={() => setSeeing(true)}>👁 {g.observed ? t('gest_observe_edit') : t('rh_seen_btn')}</button>)}
      {writer && g.confirmed === null && <EchoButtons g={g} onChange={onChange} compact={!g.check_due} />}
      <ProtocolTimeline g={g} />
    </li>
  );
}

/** Résultat d'échographie en un geste ; une brebis vide peut être remise en lutte aussitôt. */
function EchoButtons({ g, onChange, compact }: { g: any; onChange: () => void; compact?: boolean }) {
  const { t, farm } = useApp();
  const [date, setDate] = useState(todayIso());
  const [open, setOpen] = useState(!compact);
  const [empty, setEmpty] = useState(false);
  const [full, setFull] = useState(false);
  const name = g.ewe_name ?? g.ewe_internal_id;
  const save = useSubmit(async (result: string) => {
    await post(`/farms/${farm!.id}/repro`, { ewe_id: g.ewe_id, type: 'pregnancy_check', date, result });
    if (result === 'negative') setEmpty(true); else onChange();
  });
  const again = useSubmit(async () => {
    await post(`/farms/${farm!.id}/repro`, { ewe_id: g.ewe_id, type: 'mating', date: todayIso(), ram_id: g.ram_id ?? null });
    setEmpty(false); onChange();
  });
  if (empty) return (
    <div className="sheet-card" role="dialog" aria-label={t('rh_empty_title', { name })}>
      <b>⭕ {t('rh_empty_title', { name })}</b>
      <p className="small muted" style={{ margin: '.2rem 0 .5rem' }}>{t('rh_empty_sub')}</p>
      <div className="row wrap">
        <button type="button" className="btn primary small" disabled={again.busy} onClick={() => again.run()}>💞 {g.ram_id ? t('rh_again_with', { ram: g.ram_name ?? g.ram_internal_id }) : t('rh_again')}</button>
        <button type="button" className="btn ghost small" onClick={() => { setEmpty(false); onChange(); }}>{t('rh_later')}</button>
      </div>
      <ErrorMsg error={again.error} />
    </div>
  );
  if (!open) return <button type="button" className="btn ghost small" onClick={() => setOpen(true)}>🩻 {t('rh_echo_note')}</button>;
  // le nombre d'agneaux annoncé par l'échographie compte pour la ration de fin de gestation
  if (full) return (
    <div className="sheet-card" role="group" aria-label={t('rh_litter_q', { name })}>
      <b>🤰 {t('rh_litter_q', { name })}</b>
      <div className="row wrap" style={{ marginTop: '.4rem' }}>
        {['1', '2', '3'].map((n) => <button key={n} type="button" className="btn small" disabled={save.busy} onClick={() => save.run(`positive:${n}`)}>{n === '3' ? t('rh_litter_3') : t('rh_litter_n', { n })}</button>)}
        <button type="button" className="btn ghost small" disabled={save.busy} onClick={() => save.run('positive')}>{t('rh_litter_unknown')}</button>
      </div>
      <p className="small muted" style={{ margin: '.4rem 0 0' }}>{t('rh_litter_hint')}</p>
      <ErrorMsg error={save.error} />
    </div>
  );
  return (
    <div className="row wrap echo-row">
      <button type="button" className="btn small ok-btn" disabled={save.busy} onClick={() => setFull(true)} aria-label={t('rh_full_for', { name })}>🤰 {t('rh_full')}</button>
      <button type="button" className="btn small danger" disabled={save.busy} onClick={() => save.run('negative')} aria-label={t('rh_empty_for', { name })}>⭕ {t('rh_empty')}</button>
      <input type="date" aria-label={t('rh_echo_date')} max={todayIso()} min={g.start} value={date} onChange={(e) => setDate(e.target.value)} style={{ maxWidth: '10.5rem' }} />
      <ErrorMsg error={save.error} />
    </div>
  );
}

/** Échographies : toutes les gestations pas encore confirmées. */
export function EchoPage() {
  const { t, farm } = useApp();
  const o = useLoad<any>(farm ? `/farms/${farm.id}/repro/overview` : null);
  if (!farm) return null;
  const list = (o.data?.gestations ?? []).filter((g: any) => g.confirmed === null).sort((a: any, b: any) => Number(b.check_due) - Number(a.check_due));
  return (
    <div className="stack hub repro">
      <div className="row"><Link className="btn ghost small" to="/repro" aria-label={t('back')}>‹</Link><h1 style={{ margin: 0 }}>🩻 {t('rh_echo_title')}</h1></div>
      <p className="muted" style={{ margin: 0 }}>{t('rh_echo_intro')}</p>
      <ErrorMsg error={o.error} />
      <Card>
        {!list.length ? <p className="muted" style={{ margin: 0 }}>{t('rh_echo_none')}</p>
          : <ul className="plain-list">{list.map((g: any) => <GestationRow key={g.id} g={{ ...g, check_due: true }} writer={writerRole(farm.role)} onChange={o.reload} />)}</ul>}
      </Card>
    </div>
  );
}

/** Mettre en lutte : bélier → brebis (parenté affichée tout de suite) → dates. */
export function LutteWizard() {
  const { t, farm, d, num } = useApp();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const animals = useLoad<any[]>(farm ? `/farms/${farm.id}/animals` : null);
  const ov = useLoad<any>(farm ? `/farms/${farm.id}/repro/overview` : null);
  const [ram, setRam] = useState(params.get('ram') ?? '');
  const [ewes, setEwes] = useState<Set<string>>(new Set(params.get('ewe') ? [params.get('ewe')!] : []));
  const [start, setStart] = useState(todayIso());
  const [end, setEnd] = useState('');
  const check = useLoad<any>(farm && ram ? `/farms/${farm.id}/mating/check?ram=${ram}` : null, [ram]);
  const all = animals.data ?? [];
  const rams = all.filter((a) => a.sex === 'M' && a.status === 'active');
  const females = all.filter((a) => a.sex === 'F' && a.status === 'active' && (!a.birth_date || a.birth_date <= addDays(todayIso(), -180)));
  const busy = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of ov.data?.luttes ?? []) for (const e of l.ewes) m.set(e.ewe_id, 'rh_busy_lutte');
    for (const g of ov.data?.gestations ?? []) m.set(g.ewe_id, 'rh_busy_gest');
    return m;
  }, [ov.data]);
  const lv = new Map<string, any>((check.data?.ewes ?? []).map((x: any) => [x.ewe_id, x]));
  const est = estimateLambing(start, end || null, null);
  const s = useSubmit(async () => {
    for (const id of ewes) await post(`/farms/${farm!.id}/repro`, { ewe_id: id, type: 'mating', date: start, end_date: end || null, ram_id: ram || null });
    nav('/repro?tab=suivi');
  });
  if (!farm) return null;
  const step = !ram ? 1 : !ewes.size ? 2 : 3;
  const toggle = (id: string) => { const n = new Set(ewes); n.has(id) ? n.delete(id) : n.add(id); setEwes(n); };
  const ramObj = rams.find((r) => r.id === ram);
  return (
    <div className="stack hub repro">
      <div className="row"><Link className="btn ghost small" to="/repro" aria-label={t('back')}>‹</Link><h1 style={{ margin: 0 }}>💞 {t('rh_tile_lutte')}</h1><span className="small muted" style={{ marginLeft: 'auto' }}>{t('rh_step', { n: step })}</span></div>
      <div className="steps-bar" aria-hidden>{[1, 2, 3].map((i) => <i key={i} className={i <= step ? 'on' : ''} />)}</div>
      <ErrorMsg error={animals.error} />
      <Card title={t('rh_s1')}>
        {!rams.length ? <p className="muted" style={{ margin: 0 }}>{t('rh_no_ram')}</p> : (
          <div className="pick-cards">{rams.map((r) => (
            <button key={r.id} type="button" className={`pick-card ${ram === r.id ? 'on' : ''}`} aria-pressed={ram === r.id} onClick={() => { setRam(r.id); setEwes(new Set([...ewes].filter((e) => lv.get(e)?.level !== 'refused'))); }}>
              <AnimalPortrait a={r} size={52} /><b>{nameOf(r)}</b><small>{r.breed_fr ?? ''}</small>
            </button>
          ))}</div>
        )}
      </Card>
      <Card title={t('rh_s2')} actions={<span className="small muted">{t('rh_checked', { n: ewes.size })}</span>}>
        {!ram && <p className="small muted" style={{ margin: '0 0 .4rem' }}>{t('rh_pick_ram_first')}</p>}
        <ErrorMsg error={check.error} />
        <ul className="plain-list">{females.map((a) => {
          const c = lv.get(a.id);
          const refused = c?.level === 'refused';
          return (
            <li key={a.id} className={`ewe-row ${refused ? 'off' : ''}`}>
              <label className="ewe-label">
                <AnimalPortrait a={a} size={36} />
                <span className="grow"><b>{nameOf(a)}</b><small className="muted"> {a.breed_fr ?? ''}{busy.get(a.id) ? ` · ${t(busy.get(a.id)!)}` : ''}</small></span>
                {ram && c && <span className={`lvl ${c.level}`} title={t(`rh_lvl.${c.level}`)}>{LEVEL[c.level]} {c.level === 'ok' && !c.coefficient_percent ? t('rh_ok') : `${num(c.coefficient_percent ?? 0, c.coefficient_percent < 10 ? 1 : 0)} %`}</span>}
                <input type="checkbox" checked={ewes.has(a.id)} disabled={refused} onChange={() => toggle(a.id)} aria-label={nameOf(a)} />
              </label>
            </li>
          );
        })}</ul>
        {ram && <p className="small muted" style={{ margin: '.5rem 0 0' }}>{t('rh_lvl_legend')}</p>}
        <div className="row" style={{ marginTop: '.4rem' }}>
          <button type="button" className="btn ghost small" onClick={() => setEwes(new Set(females.filter((a) => lv.get(a.id)?.level !== 'refused' && !busy.has(a.id)).map((a) => a.id)))}>{t('rh_all_free')}</button>
          <button type="button" className="btn ghost small" onClick={() => setEwes(new Set())}>{t('none_lbl')}</button>
        </div>
      </Card>
      <Card title={t('rh_s3')}>
        <div className="grid2">
          <Field label={t('rh_ram_in')} required><input type="date" required max={todayIso()} value={start} onChange={(e) => setStart(e.target.value || todayIso())} /></Field>
          <Field label={t('rh_ram_out')} hint={t('rh_ram_out_hint')}><input type="date" min={start} max={todayIso()} value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
        {est && <p className="small" style={{ margin: '.5rem 0 0' }}>🍼 {t('rh_window', { a: d(est.earliest), b: d(end ? est.latest : addDays(start, 150 + 5 + 42)) })}</p>}
      </Card>
      <ErrorMsg error={s.error} />
      <button className="btn primary xl block" disabled={s.busy || !ewes.size} onClick={() => s.run()}>💞 {ramObj ? t('rh_save_lutte', { n: ewes.size }) : t('rh_save_lutte', { n: ewes.size })}</button>
    </div>
  );
}

type Lamb = { sex: 'M' | 'F' | ''; weight: string; tag: string };

/** Mise bas en 3 gestes : jour, nombre d'agneaux, sexe (poids et boucle facultatifs). Fonctionne hors connexion. */
export function LambingPage() {
  const { t, farm, d, online } = useApp();
  const [params, setParams] = useSearchParams();
  const eweId = params.get('ewe') ?? '';
  const animals = useLoad<any[]>(farm ? `/farms/${farm.id}/animals` : null);
  const ov = useLoad<any>(farm ? `/farms/${farm.id}/repro/overview` : null);
  const [day, setDay] = useState<'today' | 'yesterday' | 'other'>('today');
  const [other, setOther] = useState(todayIso());
  const [alive, setAlive] = useState(1);
  const [dead, setDead] = useState(0);
  const [lambs, setLambs] = useState<Lamb[]>([{ sex: '', weight: '', tag: '' }]);
  const [done, setDone] = useState<any>(null);
  const [other_ewe, setOtherEwe] = useState('');
  const ewe = (animals.data ?? []).find((a) => a.id === eweId);
  const gest = [...(ov.data?.imminent ?? []), ...(ov.data?.gestations ?? [])].find((g: any) => g.ewe_id === eweId);
  const date = day === 'today' ? todayIso() : day === 'yesterday' ? addDays(todayIso(), -1) : other;
  const setCount = (n: number) => { const v = Math.max(0, Math.min(8, n)); setAlive(v); setLambs((l) => Array.from({ length: v }, (_, i) => l[i] ?? { sex: '', weight: '', tag: '' })); };
  const upd = (i: number, k: keyof Lamb, v: string) => setLambs((l) => l.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const s = useSubmit(async () => {
    const body = { ewe_id: eweId, date, born_dead: dead, client_uuid: uuid(), lambs: lambs.map((l) => ({ sex: l.sex, weight_kg: l.weight ? Number(l.weight.replace(',', '.')) : null, official_id: l.tag.trim() || null })) };
    const queue = () => { enqueue({ kind: 'lambing', client_uuid: body.client_uuid, farmId: farm!.id, animalId: eweId, animalLabel: nameOf(ewe), body: body as any, queued_at: new Date().toISOString() }); setDone({ offline: true, n: lambs.length }); };
    if (!online) return queue();
    try { setDone(await post(`/farms/${farm!.id}/repro/lambing`, body)); }
    catch (e) { if (e instanceof ApiError && e.status === 0) queue(); else throw e; }
  });
  if (!farm) return null;
  const back = <Link className="btn ghost small" to="/repro" aria-label={t('back')}>‹</Link>;

  if (!eweId) {
    const g = [...(ov.data?.imminent ?? []), ...(ov.data?.gestations ?? []).filter((x: any) => !(ov.data?.imminent ?? []).some((i: any) => i.id === x.id))];
    return (
      <div className="stack hub repro">
        <div className="row">{back}<h1 style={{ margin: 0 }}>🍼 {t('rh_tile_lambing')}</h1></div>
        <Card title={t('rh_which_ewe')}>
          {!g.length ? <p className="muted" style={{ margin: 0 }}>{t('gest_none')}</p> : <ul className="plain-list">{g.map((x: any) => (
            <li key={x.id} className="ewe-row"><button type="button" className="ewe-pick" onClick={() => setParams({ ewe: x.ewe_id })}>
              <AnimalPortrait a={{ id: x.ewe_id, name: x.ewe_name, internal_id: x.ewe_internal_id, breed_code: x.ewe_breed_code, sex: 'F', birth_date: x.ewe_birth_date, species: x.species, photo_file_id: x.ewe_photo_file_id }} size={40} />
              <span className="grow"><b>{x.ewe_name ?? x.ewe_internal_id}</b><small className="muted"> {t('rh_due_on', { date: d(x.expected) })}</small></span><span aria-hidden>🍼</span></button></li>
          ))}</ul>}
          <div className="row wrap" style={{ marginTop: '.7rem' }}>
            <select aria-label={t('rh_other_ewe')} value={other_ewe} onChange={(e) => setOtherEwe(e.target.value)}>
              <option value="">{t('rh_other_ewe')}…</option>
              {(animals.data ?? []).filter((a) => a.sex === 'F' && a.status === 'active').map((a) => <option key={a.id} value={a.id}>{nameOf(a)}</option>)}
            </select>
            <button type="button" className="btn small" disabled={!other_ewe} onClick={() => setParams({ ewe: other_ewe })}>{t('rh_next')}</button>
          </div>
        </Card>
      </div>
    );
  }

  if (done) return (
    <div className="stack hub repro">
      <div className="row">{back}<h1 style={{ margin: 0 }}>🎉 {t('rh_lambing_done')}</h1></div>
      {done.offline ? <Notice kind="info">{t('rh_lambing_queued', { n: done.n })}</Notice> : <>
        <Notice kind="ok">{t('rh_lambs_added', { n: done.lambs.length })}</Notice>
        {done.sire_skipped && <Notice kind="warn">{t('rh_sire_skipped', { pct: done.inbreeding_percent })}</Notice>}
        {done.lambs.length > 0 && <Card><ul className="plain-list">{done.lambs.map((l: any) => (
          <li key={l.id} className="ewe-row"><span aria-hidden>{l.sex === 'M' ? '♂' : '♀'}</span><Link className="grow" to={`/herd/${l.id}`}><b>{l.internal_id}</b></Link><span className="small muted">{l.official_id ?? `🏷️ ${t('rh_tag_later')}`}</span></li>
        ))}</ul></Card>}
      </>}
      <div className="row wrap"><Link className="btn primary" to="/repro">{t('rh_back_follow')}</Link><Link className="btn ghost" to="/repro/mise-bas">🍼 {t('rh_another')}</Link></div>
    </div>
  );

  const ready = lambs.every((l) => l.sex) && alive + dead > 0;
  return (
    <div className="stack hub repro">
      <div className="row">{back}<h1 style={{ margin: 0 }}>🍼 {t('rh_tile_lambing')}</h1>{!online && <span className="pill w" style={{ marginLeft: 'auto' }}>{t('rh_offline_ok')}</span>}</div>
      <Card>
        <div className="row" style={{ gap: '.7rem' }}>
          {ewe && <AnimalPortrait a={ewe} size={56} round={false} />}
          <span><b style={{ fontSize: '1.1rem' }}>{nameOf(ewe) || '…'}</b>
            <div className="small muted">{gest ? t('rh_gest_of', { ram: gest.ram_name ?? gest.ram_internal_id ?? '?', date: d(gest.expected) }) : t('rh_no_gest')}</div></span>
          <button type="button" className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={() => setParams({})}>{t('rh_change')}</button>
        </div>
      </Card>
      <Card title={t('rh_the_day')}>
        <div className="chips">
          {(['today', 'yesterday', 'other'] as const).map((k) => <button key={k} type="button" className={`chip-btn ${day === k ? 'on' : ''}`} aria-pressed={day === k} onClick={() => setDay(k)}>{k === 'other' ? '📅 ' : ''}{t(`rh_day.${k}`)}</button>)}
        </div>
        {day === 'other' && <input type="date" aria-label={t('date')} max={todayIso()} value={other} onChange={(e) => setOther(e.target.value || todayIso())} style={{ maxWidth: '12rem', marginTop: '.5rem' }} />}
      </Card>
      <Card title={t('rh_the_lambs')}>
        <Counter label={t('born_alive')} value={alive} onChange={setCount} />
        <Counter label={t('born_dead')} value={dead} onChange={(n) => setDead(Math.max(0, Math.min(8, n)))} />
        <div className="lamb-grid">{lambs.map((l, i) => (
          <div key={i} className="lamb-card">
            <b>{t('rh_lamb_n', { n: i + 1 })}</b>
            <div className="sx" role="group" aria-label={t('sex')}>
              <button type="button" className={l.sex === 'M' ? 'on' : ''} aria-pressed={l.sex === 'M'} onClick={() => upd(i, 'sex', 'M')}>♂ {t('sex.M')}</button>
              <button type="button" className={l.sex === 'F' ? 'on' : ''} aria-pressed={l.sex === 'F'} onClick={() => upd(i, 'sex', 'F')}>♀ {t('sex.F')}</button>
            </div>
            <input inputMode="decimal" placeholder={t('rh_weight_ph')} aria-label={t('rh_weight_of', { n: i + 1 })} value={l.weight} onChange={(e) => upd(i, 'weight', e.target.value)} />
            <input placeholder={`🏷️ ${t('rh_tag_ph')}`} aria-label={t('rh_tag_of', { n: i + 1 })} value={l.tag} onChange={(e) => upd(i, 'tag', e.target.value)} />
            {!l.tag && <small className="muted">🏷️ {t('rh_tag_later')}</small>}
          </div>
        ))}</div>
        <p className="small muted" style={{ margin: '.5rem 0 0' }}>{t('rh_lambs_hint')}</p>
      </Card>
      {alive > 0 && <div className="party">🎉 <span>{t('rh_party', { n: alive })}</span></div>}
      <ErrorMsg error={s.error} />
      <button className="btn primary xl block" disabled={s.busy || !ready} onClick={() => s.run()}>🍼 {t('rh_save_lambing')}</button>
    </div>
  );
}

function Counter({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const { t } = useApp();
  return (
    <div className="counter"><span>{label}</span>
      <span className="ctl"><button type="button" onClick={() => onChange(value - 1)} aria-label={`${t('rh_less')} — ${label}`}>−</button><b aria-live="polite">{value}</b><button type="button" onClick={() => onChange(value + 1)} aria-label={`${t('rh_more')} — ${label}`}>+</button></span>
    </div>
  );
}

type Sort = 'litter_mean' | 'interval_months' | 'n_lambings' | 'lost';
/** Carrières des brebis : chiffres descriptifs pour aider à choisir, sans conseil imposé. */
function Careers() {
  const { t, farm, num } = useApp();
  const c = useLoad<any[]>(farm ? `/farms/${farm.id}/repro/careers` : null);
  const [sel, setSel] = useState('');
  const [sort, setSort] = useState<Sort>('litter_mean');
  if (!c.data) return <ErrorMsg error={c.error} />;
  const list = [...c.data].sort((a, b) => {
    const va = a[sort], vb = b[sort];
    if (va === null && vb === null) return 0; if (va === null) return 1; if (vb === null) return -1;
    return sort === 'interval_months' || sort === 'lost' ? va - vb : vb - va;
  });
  const x = c.data.find((e) => e.id === sel) ?? list.find((e) => e.n_lambings > 0) ?? list[0];
  const max = Math.max(1, ...(x?.lambings ?? []).map((l: any) => l.born_alive));
  const n1 = (v: number | null, dg = 1) => (v === null ? '—' : num(v, dg));
  return (
    <div className="grid2">
      {x ? <div className="stack-sm">
        <Card>
          <div className="row" style={{ gap: '.7rem' }}><AnimalPortrait a={x} size={52} round={false} />
            <span><Link to={`/herd/${x.id}`}><b style={{ fontSize: '1.1rem' }}>{nameOf(x)}</b></Link><div className="small muted">{x.age_years !== null ? t('rh_age', { n: x.age_years }) + ' · ' : ''}{t('rh_n_lambings', { n: x.n_lambings })}{x.abortions ? ` · ${t('rh_n_abortions', { n: x.abortions })}` : ''}</div></span></div>
        </Card>
        <Card title={t('rh_chart_title')}>
          {!x.lambings.length ? <p className="muted" style={{ margin: 0 }}>{t('rh_no_lambing')}</p> : <>
            <div className="career-chart" role="img" aria-label={x.lambings.map((l: any) => `${l.date.slice(0, 4)} : ${l.born_alive}`).join(', ')}>
              {x.lambings.map((l: any, i: number) => <div key={i}><b>{l.born_alive}</b><i style={{ height: `${Math.max(6, (l.born_alive / max) * 64)}px` }} /><small>{l.date.slice(0, 4)}</small></div>)}
            </div>
          </>}
        </Card>
        <div className="stat-grid">
          <div><b>{n1(x.litter_mean)}</b>{t('rh_per_litter')}</div>
          <div><b>{x.interval_months === null ? '—' : t('rh_months', { n: num(x.interval_months, 1) })}</b>{t('rh_interval')}</div>
          <div><b>{x.born_total ? `${x.lost} / ${x.born_total}` : '—'}</b>{t('rh_lost')}</div>
          <div><b>{x.lamb_gmq === null ? '—' : `${num(x.lamb_gmq, 0)} g/j`}</b>{t('rh_lamb_growth')}</div>
        </div>
      </div> : <p className="muted">{t('rh_no_ewes')}</p>}
      <Card title={t('rh_all_ewes')} actions={<select aria-label={t('rh_sort')} value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="small-select">
        {(['litter_mean', 'interval_months', 'n_lambings', 'lost'] as Sort[]).map((k) => <option key={k} value={k}>{t(`rh_sort.${k}`)}</option>)}</select>}>
        <ul className="plain-list">{list.map((e) => (
          <li key={e.id}><button type="button" className={`ewe-pick ${x?.id === e.id ? 'on' : ''}`} onClick={() => setSel(e.id)}>
            <AnimalPortrait a={e} size={34} />
            <span className="grow"><b>{nameOf(e)}</b><small className="muted"> {t('rh_n_lambings', { n: e.n_lambings })}{e.abortions ? ` · ${t('rh_n_abortions', { n: e.abortions })}` : ''}</small></span>
            <span className="career-v"><b>{n1(e.litter_mean)}</b><small>{e.interval_months === null ? '' : t('rh_months', { n: num(e.interval_months, 1) })}</small></span>
          </button></li>
        ))}</ul>
        <p className="small muted" style={{ margin: '.6rem 0 0' }}>{t('rh_careers_note')}</p>
        <Link className="btn ghost small" to="/repro/journal" style={{ marginTop: '.5rem' }}>📋 {t('rh_journal')}</Link>
      </Card>
    </div>
  );
}
