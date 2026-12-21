import { Link, useNavigate } from 'react-router-dom';
import { post } from '../api';
import { Fragment, useState, type ReactNode } from 'react';
import { Field } from '../components/ui';
import { InstallButton } from '../components/Install';
import { Icon, type IconName } from '../components/Icon';
import { useApp } from '../state';
import { Card, ErrorMsg, Loading, Notice, Stat, useLoad, useSubmit, Badge } from '../components/ui';
import { Registration } from './Registration';
import { VetSpace, VetProfileForm } from './Vet';
import { HomeTicker, useZoneWeather } from './Ticker';
import { HerdScene } from '../components/HerdScene';
import { LitterSheet } from '../components/LitterSheet';
import { PastureSheet } from '../components/PastureSheet';
import type { Pen, SceneData } from '../components/sceneLayout';
import { BarnArrange, PenSheet } from '../components/BarnPens';

export function Invitations() {
  const { t, me, refresh } = useApp();
  const s = useSubmit(async (id: string, accept: boolean) => { await post(`/invitations/${id}/${accept ? 'accept' : 'decline'}`); await refresh(); });
  if (!me?.invitations?.length) return null;
  return (
    <Card title={t('invitations_pending')}>
      <ErrorMsg error={s.error} />
      <ul className="list">
        {me.invitations.map((i) => (
          <li key={i.id} className="row between">
            <span><strong>{i.farm_name}</strong> — {t(`mrole.${i.role}`)}</span>
            <span className="row"><button className="btn primary small" onClick={() => s.run(i.id, true)}>{t('accept')}</button><button className="btn small" onClick={() => s.run(i.id, false)}>{t('decline')}</button></span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function daysFromToday(iso: string) {
  const d = new Date(iso + 'T12:00:00Z').getTime(), n = new Date(); const t = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate(), 12);
  return Math.round((d - t) / 86400000);
}

/** Liste « à faire » : une carte par alerte, bordure colorée + libellé texte (accessibilité). */
export function AlertList({ alerts, limit = 30 }: { alerts: any[]; limit?: number }) {
  const { t, d, num } = useApp();
  if (!alerts.length) return <p className="muted">{t('home_no_alerts')}</p>;
  return (
    <ul className="todo">
      {alerts.slice(0, limit).map((a, i) => {
        const n = daysFromToday(a.due_date);
        const chip = n < 0 ? <span className="chip err">{t('late_days', { n: -n })}</span> : n === 0 ? <span className="chip warn">{t('today_lbl')}</span> : <span className={`chip ${a.type === 'weighing_due' ? 'ok' : a.type === 'health_followup' ? 'info' : 'warn'}`}>{t('in_days', { n })}</span>;
        return (
          <li key={i} className={a.type.startsWith('stock') ? 'stock_alert' : a.type}>
            <Link to={a.type.startsWith('stock') ? '/stock' : a.type === 'vet_recommendation' ? '/health' : `/herd/${a.animal_id}`} className="t-main">
              <div className="t-title">{t(`alert_t.${a.type}`, { day: a.day, product: a.product ?? '' })}{a.type.startsWith('stock') ? ` : ${a.animal}` : ''}</div>
              <div className="t-sub">{a.type.startsWith('stock') ? `${t('stock_left', { qty: num(a.qty, 1), unit: a.unit })} · ${t('stock_rupture', { date: d(a.due_date) })}` : `${a.animal} · ${d(a.due_date)}`}</div>
            </Link>
            {chip}
          </li>
        );
      })}
    </ul>
  );
}

/** Création directe de sa propre exploitation par un administrateur (tracée dans le journal d’audit). */
export function CreateOwnFarm() {
  const { t, lang, refresh, setFarmId } = useApp();
  const terr = useLoad<any[]>('/ref/territories');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ territory_code: 'MQ', name: '', locality: '', objective: 'meat' });
  const s = useSubmit(async () => {
    const r = await post('/admin/my-farm', f);
    setFarmId(r.farm_id); setOpen(false); await refresh();
  });
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Card title={t('create_own_farm')}>
      <p className="small muted">{t('create_own_farm_text')}</p>
      {!open ? <button className="btn primary" onClick={() => setOpen(true)}>＋ {t('create_own_farm')}</button> : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
          <div className="grid2">
            <Field label={t('farm_name')} required><input required minLength={2} value={f.name} onChange={up('name')} /></Field>
            <Field label={t('locality')} required><input required value={f.locality} onChange={up('locality')} /></Field>
            <Field label={t('territory')} required>
              <select value={f.territory_code} onChange={up('territory_code')}>
                {(terr.data ?? []).filter((x) => x.active).map((x) => <option key={x.code} value={x.code}>{lang === 'fr' ? x.name_fr : x.name_en}</option>)}
              </select>
            </Field>
            <Field label={t('objective')}><select value={f.objective} onChange={up('objective')}>{['meat', 'reproduction', 'mixed'].map((o) => <option key={o} value={o}>{t(`objective.${o}`)}</option>)}</select></Field>
          </div>
          <ErrorMsg error={s.error} />
          <div className="row"><button className="btn primary" disabled={s.busy}>{t('create_own_farm')}</button><button type="button" className="btn" onClick={() => setOpen(false)}>{t('cancel')}</button></div>
        </form>
      )}
    </Card>
  );
}

type TaskKind = 'weigh' | 'stock' | 'tag' | 'other';
type Task = { key: string; to: string; icon: IconName; color: string; title: string; sub: string; chip?: ReactNode; action?: string; keys: string[]; kind: TaskKind; skip: boolean };
/** Rappels pour lesquels « Je ne l'ai pas fait » a un sens (pas les délais d'attente ni les mises bas). */
const SKIPPABLE = new Set(['health_followup', 'treatment_recall', 'vet_recommendation', 'lamb_untagged', 'repro_late_feeding', 'repro_parasite_check']);

/** Regroupe les alertes : toutes les pesées en retard = une seule carte « Lancer la tournée ». */
function useTasks(alerts: any[]): Task[] {
  const { t, d, num } = useApp();
  const chipFor = (iso: string) => {
    const n = daysFromToday(iso);
    return n < 0 ? <span className="chip err">{t('late_days', { n: -n })}</span> : n === 0 ? <span className="chip warn">{t('today_lbl')}</span> : <span className="chip info">{t('in_days', { n })}</span>;
  };
  const names = (xs: any[]) => [...new Set(xs.map((a) => a.animal))];
  const overdue = alerts.filter((a) => a.type === 'weighing_overdue' || (a.type === 'weighing_due' && daysFromToday(a.due_date) <= 0));
  const soon = alerts.filter((a) => a.type === 'weighing_due' && daysFromToday(a.due_date) > 0);
  const out: Task[] = [];
  if (overdue.length) {
    const n = names(overdue);
    out.push({ key: 'overdue', to: '/weigh?tour=1', icon: 'scale', color: 'red', title: t('v3_overdue_group', { n: n.length }), sub: `${t('overdue_weighings')} : ${overdue.length} · ` + n.slice(0, 4).join(', ') + (n.length > 4 ? '…' : ''), action: t('v3_start'), keys: overdue.map((a) => a.key), kind: 'weigh', skip: true });
  }
  for (const a of alerts.filter((x) => x.type.startsWith('stock'))) {
    out.push({ key: `s${a.item_id}`, to: '/stock', icon: 'box', color: 'gold', title: `${t(`alert_t.${a.type}`)} : ${a.animal}`, sub: `${t('stock_left', { qty: num(a.qty, 1), unit: a.unit })} · ${t('stock_rupture', { date: d(a.due_date) })}`, chip: chipFor(a.due_date), keys: [a.key], kind: 'stock', skip: false });
  }
  for (const a of alerts.filter((x) => !x.type.startsWith('stock') && !x.type.startsWith('weighing'))) {
    if (a.type === 'vet_recommendation') { out.push({ key: `vr${a.rec_id}${a.due_date}`, to: '/health', icon: 'health', color: 'blue', title: t('alert_t.vet_recommendation'), sub: `${a.animal} · ${d(a.due_date)}`, chip: chipFor(a.due_date), keys: [a.key], kind: 'other', skip: true }); continue; }
    const repro = a.type.startsWith('repro_') || a.type === 'lambing_expected' || a.type === 'lamb_untagged';
    const icon: IconName = repro ? 'repro' : 'health';
    out.push({ key: `${a.type}${a.animal_id}${a.due_date}`, to: a.type.startsWith('repro_') ? '/repro/protocole' : a.type === 'lambing_expected' ? `/repro/mise-bas?ewe=${a.animal_id}` : a.type === 'lamb_untagged' ? `/herd/${a.animal_id}/edit` : `/herd/${a.animal_id}`, icon, color: repro ? 'gold' : 'blue', title: t(`alert_t.${a.type}`, { product: a.product ?? '' }), sub: `${a.animal} · ${d(a.due_date)}`, chip: chipFor(a.due_date), keys: [a.key], kind: a.type === 'lamb_untagged' ? 'tag' : 'other', skip: SKIPPABLE.has(a.type) });
  }
  if (soon.length) {
    const n = names(soon);
    out.push({ key: 'soon', to: `/weigh`, icon: 'scale', color: '', title: t('v3_due_group', { n: soon.length }), sub: n.slice(0, 5).join(', ') + (n.length > 5 ? '…' : ''), chip: chipFor(soon.map((a) => a.due_date).sort()[0]), keys: soon.map((a) => a.key), kind: 'weigh', skip: true });
  }
  return out;
}

/** Heures proposées pour « Me le rappeler plus tard », calculées à l'heure de l'appareil. */
function laterChoices(now = new Date()) {
  const at = (days: number, h: number) => { const x = new Date(now); x.setDate(x.getDate() + days); x.setHours(h, 0, 0, 0); return x; };
  const evening = at(0, 18);
  return [
    ...(evening.getTime() - now.getTime() > 30 * 60000 ? [{ id: 'evening', at: evening }] : [{ id: 'in2h', at: new Date(now.getTime() + 2 * 3600000) }]),
    { id: 'tomorrow', at: at(1, 7) }, { id: 'd3', at: at(3, 7) }, { id: 'w1', at: at(7, 7) },
  ];
}

function TaskSheet({ task, onClose, onDone }: { task: Task; onClose: () => void; onDone: () => void }) {
  const { t, farm } = useApp();
  const nav = useNavigate();
  const [later, setLater] = useState(false);
  const s = useSubmit(async (action: string, until?: Date) => {
    await post(`/farms/${farm!.id}/tasks/respond`, { keys: task.keys, action, until: until?.toISOString() });
    onDone();
  });
  const midnight = () => { const x = new Date(); x.setDate(x.getDate() + 1); x.setHours(0, 5, 0, 0); return x; };
  const doLabel = task.kind === 'weigh' ? 'task_do_weigh' : task.kind === 'stock' ? 'task_do_order' : task.kind === 'tag' ? 'task_do_tag' : 'task_do_open';
  return (
    <>
      <div className="portrait-backdrop" onClick={onClose} />
      <div className="portrait-menu task-sheet" role="dialog" aria-modal="true" aria-label={task.title}>
        <p className="portrait-menu-title">{task.title}<small>{task.sub}</small></p>
        <button type="button" className="portrait-opt primary" onClick={() => nav(task.to)}><span aria-hidden="true">{task.kind === 'weigh' ? '⚖️' : task.kind === 'stock' ? '🛒' : task.kind === 'tag' ? '🏷️' : '➡️'}</span><span>{t(doLabel)}</span></button>
        {task.kind === 'stock' && (
          <button type="button" className="portrait-opt" disabled={s.busy} onClick={() => s.run('ordered')}><span aria-hidden="true">✅</span><span>{t('task_ordered')}<small>{t('task_ordered_hint')}</small></span></button>
        )}
        <button type="button" className="portrait-opt" aria-expanded={later} onClick={() => setLater(!later)}><span aria-hidden="true">⏰</span><span>{t('task_later')}<small>{t('task_later_hint')}</small></span></button>
        {later && (
          <div className="task-later" role="group" aria-label={t('task_later')}>
            {laterChoices().map((c) => <button key={c.id} type="button" className="chip-btn" disabled={s.busy} onClick={() => s.run('snooze', c.at)}>{t(`task_at.${c.id}`)}</button>)}
          </div>
        )}
        <button type="button" className="portrait-opt" disabled={s.busy} onClick={() => s.run('ack', midnight())}><span aria-hidden="true">👍</span><span>{t('task_ack')}<small>{t(task.kind === 'stock' ? 'task_ack_hint_stock' : 'task_ack_hint')}</small></span></button>
        {task.skip && (
          <button type="button" className="portrait-opt" disabled={s.busy} onClick={() => s.run('skip')}><span aria-hidden="true">✖️</span><span>{t('task_skip')}<small>{t(task.kind === 'weigh' ? 'task_skip_hint_weigh' : 'task_skip_hint')}</small></span></button>
        )}
        <ErrorMsg error={s.error} />
        <button type="button" className="portrait-cancel" onClick={onClose}>{t('close')}</button>
      </div>
    </>
  );
}

function TaskList({ tasks, limit, canWrite, onChange }: { tasks: Task[]; limit: number; canWrite: boolean; onChange: () => void }) {
  const { t } = useApp();
  const [open, setOpen] = useState<Task | null>(null);
  if (!tasks.length) return <p className="muted" style={{ margin: 0 }}>{t('home_no_alerts')}</p>;
  return (
    <>
      <ul className="tasks">
        {tasks.slice(0, limit).map((x) => (
          <li key={x.key} className="task-row">
            <Link to={x.to} className="task">
              <span className={`ic ${x.color}`}><Icon name={x.icon} /></span>
              <span className="t"><b>{x.title}</b><small>{x.sub}</small></span>
              {x.action ? <span className="btn primary small">{x.action}</span> : x.chip}
            </Link>
            {canWrite && <button type="button" className="task-more" aria-label={t('task_choices', { title: x.title })} aria-haspopup="dialog" onClick={() => setOpen(x)}>⋯</button>}
          </li>
        ))}
      </ul>
      {open && <TaskSheet task={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); onChange(); }} />}
    </>
  );
}

/** Rappels mis de côté (plus tard, compris, commande validée, pas fait) : visibles et réversibles. */
function SetAside({ items, canWrite, onChange }: { items: any[]; canWrite: boolean; onChange: () => void }) {
  const { t, farm, d, dt } = useApp();
  const [open, setOpen] = useState(false);
  const s = useSubmit(async (keys: string[]) => { await post(`/farms/${farm!.id}/tasks/respond`, { keys, action: 'clear' }); onChange(); });
  if (!items.length) return null;
  // les pesées mises de côté ensemble (même choix, même heure) forment une seule ligne
  const groups: { key: string; keys: string[]; label: string; x: any }[] = [];
  for (const x of items) {
    const a = x.alert;
    if (a.type.startsWith('weighing')) {
      const g = groups.find((y) => y.x.alert.type.startsWith('weighing') && y.x.action === x.action && y.x.until === x.until);
      if (g) { g.keys.push(x.key); if (!g.label.includes(a.animal)) g.label += `, ${a.animal}`; continue; }
      groups.push({ key: x.key, keys: [x.key], label: a.animal, x });
    } else groups.push({ key: x.key, keys: [x.key], x, label: a.type.startsWith('stock') ? `${t(`alert_t.${a.type}`)} : ${a.animal}` : `${t(`alert_t.${a.type}`, { product: a.product ?? '' })} · ${a.animal}` });
  }
  for (const g of groups) if (g.x.alert.type.startsWith('weighing')) g.label = t('task_weigh_of', { animal: g.label, n: g.keys.length });
  const state = (x: any) => x.action === 'skip' ? t('task_state.skip') : x.action === 'ordered' ? (x.auto ? t('task_state.shop') : t('task_state.ordered', { date: d(x.until) })) : x.action === 'ack' ? t('task_state.ack') : t('task_state.snooze', { date: dt(x.until) });
  return (
    <div className="set-aside">
      <button type="button" className="set-aside-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>⏰ {t('task_set_aside', { n: groups.length })}</b><span>{open ? t('close') : t('task_see')}</span>
      </button>
      {open && (
        <ul>
          {groups.map((g) => (
            <li key={g.key}>
              <span><b>{g.label}</b><small>{state(g.x)}</small></span>
              {canWrite && !g.x.auto && <button type="button" className="btn ghost small" disabled={s.busy} onClick={() => s.run(g.keys)}>{t('task_restore')}</button>}
            </li>
          ))}
        </ul>
      )}
      <ErrorMsg error={s.error} />
    </div>
  );
}

/** Nouveau compte : éleveur (dossier d'inscription) ou vétérinaire (profil vérifié par la plateforme). */
function ProfileChoice() {
  const { t, me } = useApp();
  const [kind, setKind] = useState<'farmer' | 'vet'>(me?.registration ? 'farmer' : 'farmer');
  return (
    <div className="stack">
      {!me?.registration && (
        <div className="role-pick" role="group" aria-label={t('profile_choice')}>
          <button type="button" className={kind === 'farmer' ? 'on' : ''} aria-pressed={kind === 'farmer'} onClick={() => setKind('farmer')}><span>🐑</span>{t('profile_farmer')}</button>
          <button type="button" className={kind === 'vet' ? 'on' : ''} aria-pressed={kind === 'vet'} onClick={() => setKind('vet')}><span>🩺</span>{t('profile_vet')}</button>
        </div>
      )}
      {kind === 'farmer' ? <Registration /> : <Card title={t('vet_create_title')}><p className="small muted" style={{ marginTop: 0 }}>{t('vet_create_intro')}</p><VetProfileForm /></Card>}
    </div>
  );
}

const EMPTY_SCENE: SceneData = { animals: [] };

export function Home() {
  const { t, me, farm, d, num, lang } = useApp();
  const dash = useLoad<any>(farm ? `/farms/${farm.id}/dashboard` : null, [farm?.id]);
  const stock = useLoad<any[]>(farm ? `/farms/${farm.id}/stock` : null, [farm?.id]);
  const animals = useLoad<any[]>(farm ? `/farms/${farm.id}/animals` : null, [farm?.id]);
  const scene = useLoad<SceneData>(farm ? `/farms/${farm.id}/animals/scene` : null, [farm?.id]);
  const zw = useZoneWeather();
  const [all, setAll] = useState(false);
  const [litterOpen, setLitterOpen] = useState(false);
  const [pastureOpen, setPastureOpen] = useState(false);
  const [pen, setPen] = useState<Pen | null>(null);
  const [arrange, setArrange] = useState(false);
  const [cleaned, setCleaned] = useState(false);
  const tasks = useTasks(dash.data?.alerts ?? []);
  const role = me?.user?.platform_role;

  if (me?.vet && (!farm || farm.role === 'vet')) return <VetSpace />;
  if (!farm) {
    return (
      <div className="stack">
        <Invitations />
        {(role === 'admin' || role === 'validator') && <Notice>{t('no_farm')} <Link to="/review">{t('review_title')} →</Link></Notice>}
        {role === 'admin' && <CreateOwnFarm />}
        {role === 'analyst' && <Notice><Link to="/collective">{t('collective_stats')} →</Link></Notice>}
        {role === 'none' && <ProfileChoice />}
      </div>
    );
  }
  const canWrite = farm.role !== 'referent' && farm.role !== 'vet';
  const g = dash.data?.growth;
  const today = new Date().toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const lambings = (dash.data?.alerts ?? []).filter((a: any) => a.type === 'lambing_expected').length;
  const lots = Object.values((animals.data ?? []).filter((a) => a.status === 'active').reduce((m: Record<string, { name: string; n: number; gmq: number[] }>, a) => {
    const k = a.lot_name ?? ''; m[k] ??= { name: a.lot_name ?? t('v3_no_lot'), n: 0, gmq: [] }; m[k].n++; if (a.gmq_overall !== null) m[k].gmq.push(Number(a.gmq_overall)); return m;
  }, {})).sort((a, b) => b.n - a.n);
  const maxLot = Math.max(1, ...lots.map((l) => l.n));
  const weighings = (dash.data?.recent ?? []).filter((r: any) => r.kind === 'weighing').slice(0, 5);
  const LIMIT = 4;
  return (
    <div className="stack">
      <div className="greet">
        <h1>{t('hello_name', { name: me?.user?.first_name ?? '' })}</h1>
        <p>{today.charAt(0).toUpperCase() + today.slice(1)} · {farm.name} · <Badge>{t(`mrole.${farm.role}`)}</Badge></p>
      </div>
      <Invitations />
      {dash.loading && !dash.data && <Loading />}
      <ErrorMsg error={dash.error} />
      {dash.data && (
        <div className="home-grid">
          <div className="home-col">
            <section className="hero hero-scene" aria-label={t('home_herd')}>
              <HerdScene data={scene.data ?? EMPTY_SCENE} w={zw.w} onLitter={() => setLitterOpen(true)} onPasture={() => setPastureOpen(true)} onPen={setPen} onArrange={canWrite ? () => setArrange(true) : undefined} cleaned={cleaned} />
              {!zw.zone && zw.geo && !zw.denied && <button type="button" className="sc-locate" onClick={() => zw.locate()}>📍 <span className="long">{t('sc_locate')}</span><span className="short">{t('sc_locate_short')}</span></button>}
              <div className="hero-kpis">
                <div className="k"><small>{t('v3_herd')}</small><b className="num">{dash.data.animals.active}</b><i>{dash.data.animals.females} ♀ · {dash.data.animals.males} ♂</i></div>
                <div className="k"><small>{t('gmq_mean')}</small><b className="num">{g?.mean_overall ?? '—'}<em>{t('gmq_unit')}</em></b>
                  <i>{g?.trend !== null && g?.trend !== undefined ? `${g.trend >= 0 ? '▲' : '▼'} ${t('trend_vs', { n: `${g.trend >= 0 ? '+' : ''}${g.trend}` })}` : g?.animals_measured ? t('animals_measured', { n: g.animals_measured }) : t('gmq_no_data')}</i></div>
                <div className="k"><small>{t('v3_lambings')}</small><b className="num">{lambings}</b><i>{t('v3_within_10')}</i></div>
                <div className="k wide"><small>{t('v3_weighings')}</small><b className="num">{dash.data.weighings.last_30_days}</b><i>{t('v3_30d')}</i></div>
              </div>
              <div className="hero-gap" />
              <HomeTicker zw={zw} />
            </section>
            {canWrite && (scene.data?.barn?.lots.length ?? 0) >= 2 && !scene.data?.barn?.slots && (
              <button type="button" className="barn-arrange" onClick={() => setArrange(true)}>✏️ {t('arr_open')}</button>
            )}

            {scene.data?.litter && (
              <button type="button" className={`litter-cta ${scene.data.litter.level}`} onClick={() => setLitterOpen(true)}>
                <span aria-hidden>{scene.data.litter.level === 'clean' ? '✨' : '🧹'}</span>
                <span><b>{t('lt_title')}</b> · {t(`lt_level.${scene.data.litter.level}`)}{scene.data.litter.pct !== null ? ` (${scene.data.litter.pct} %)` : ''}</span>
                <em>{canWrite ? t('lt_open_clean') : t('lt_open')} →</em>
              </button>
            )}
            {!!scene.data?.pasture?.length && (() => {
              const p = [...scene.data.pasture].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1))[0];
              return (
                <button type="button" className={`litter-cta ${p.level ?? 'unknown'}`} onClick={() => setPastureOpen(true)}>
                  <span aria-hidden>🌿</span>
                  <span><b>{t('pz_title')}</b> · {p.parcel_name ?? p.lot_name} · {t(`pz_level.${p.level ?? 'unknown'}`)}{p.pct !== null && p.pct !== undefined ? ` (${p.pct} %)` : ''}</span>
                  <em>{canWrite ? t('pz_open_move') : t('lt_open')} →</em>
                </button>
              );
            })()}
            {pastureOpen && !!scene.data?.pasture?.length && (
              <PastureSheet pastures={scene.data.pasture} parcels={scene.data.parcels ?? []} farmId={farm.id} canWrite={canWrite}
                rain7={zw.w?.rain_7d ?? null} wet={!!zw.w?.notes?.some((n: any) => n.kind === 'parasites')}
                onClose={() => setPastureOpen(false)} onChanged={() => { setPastureOpen(false); scene.reload(); dash.reload(); }} />
            )}
            {pen && scene.data && <PenSheet pen={pen} animals={scene.data.animals} barn={scene.data.barn} canWrite={canWrite} onClose={() => setPen(null)} />}
            {arrange && scene.data?.barn && <BarnArrange barn={scene.data.barn} animals={scene.data.animals} onClose={() => setArrange(false)} onSaved={() => { setArrange(false); scene.reload(); }} />}
            {litterOpen && scene.data?.litter && (
              <LitterSheet litter={scene.data.litter} farmId={farm.id} canWrite={canWrite} stock={stock.data ?? []} onClose={() => setLitterOpen(false)}
                onCleaned={() => { setLitterOpen(false); scene.reload(); stock.reload(); setCleaned(true); window.setTimeout(() => setCleaned(false), 4000); }} />
            )}

            {canWrite && (
              <nav className="qa-row" aria-label={t('v3_add')}>
                <Link className="qa" to="/weigh"><span className="ic"><Icon name="scale" size={18} /></span>{t('tile_weigh')}</Link>
                <Link className="qa" to="/health"><span className="ic blue"><Icon name="health" size={18} /></span>{t('v3_act_health')}</Link>
                <Link className="qa" to="/repro"><span className="ic gold"><Icon name="repro" size={18} /></span>{t('v3_act_repro')}</Link>
                <Link className="qa" to="/stock"><span className="ic grey"><Icon name="box" size={18} /></span>{t('v3_act_stock')}</Link>
                <Link className="qa" to="/herd/new"><span className="ic grey"><Icon name="plus" size={18} /></span>{t('tile_new_animal')}</Link>
              </nav>
            )}

            <section className="stack-sm">
              <div className="sec-head"><h2>{t('v3_today_tasks')}</h2>{tasks.length > LIMIT && <button className="btn ghost small" onClick={() => setAll(!all)}>{all ? t('close') : t('v3_more_tasks', { n: tasks.length - LIMIT })}</button>}</div>
              <TaskList tasks={tasks} limit={all ? 100 : LIMIT} canWrite={canWrite} onChange={dash.reload} />
              <SetAside items={dash.data?.set_aside ?? []} canWrite={canWrite} onChange={dash.reload} />
            </section>

            {lots.length > 0 && (
              <Card>
                <div className="sec-head" style={{ marginBottom: '.8rem' }}><h2>{t('v3_lots')}</h2><Link to="/herd">{t('v3_open_herd')}</Link></div>
                <div>
                  {lots.slice(0, 6).map((l, i) => (
                    <div className="lot-row" key={l.name}>
                      <div className="row between nowrap"><b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.name}</b>
                        <span className="small num" style={{ whiteSpace: 'nowrap' }}>{t('v3_heads', { n: l.n })}{l.gmq.length ? <> · <b>{num(l.gmq.reduce((s, x) => s + x, 0) / l.gmq.length, 0)} {t('gmq_unit')}</b></> : null}</span></div>
                      <div className="meter"><span style={{ width: `${(l.n / maxLot) * 100}%`, background: ['var(--primary-bright)', 'var(--info)', 'var(--accent)', '#8A3FA8'][i % 4] }} /></div>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>

          <div className="home-col">
            {!!stock.data?.length && (
              <Card>
                <div className="sec-head" style={{ marginBottom: '.8rem' }}><h2>{t('v3_stocks')}</h2><Link to="/stock">{t('v3_manage')}</Link></div>
                {stock.data.slice(0, 4).map((it) => {
                  const e = it.estimate; const horizon = Math.max(30, it.lead_days * 3);
                  return (
                    <div className="stock-line" key={it.id}>
                      <div className="row between nowrap"><b>{it.name}</b><span className={`chip ${{ ok: 'ok', order: 'warn', empty: 'err', unknown: '' }[e.status as string]}`}>{t(`stst.${e.status}`)}</span></div>
                      {e.days_left !== null && <div className="meter"><span style={{ width: `${Math.max(3, Math.min(100, (e.days_left / horizon) * 100))}%`, background: e.status === 'ok' ? 'var(--primary-bright)' : e.status === 'order' ? 'var(--accent)' : 'var(--danger)' }} /></div>}
                      <div className="small muted">{e.estimated === null ? '—' : `${num(e.estimated, 1)} ${it.unit}`}{e.days_left !== null ? ` · ${t('stock_days_left', { n: num(e.days_left, 0) })}` : ''}</div>
                    </div>
                  );
                })}
                {canWrite && stock.data.some((it) => it.estimate.status === 'order' || it.estimate.status === 'empty') && (
                  <Link className="btn accent block" style={{ marginTop: '1rem' }} to="/boutique"><Icon name="cart" size={18} />{t('stock_order_btn')}</Link>
                )}
              </Card>
            )}
            <Card>
              <div className="sec-head" style={{ marginBottom: '.8rem' }}><h2>{t('v3_last_weighings')}</h2><span className="chip" title={t('home_weighings_30')}>{t('n_weighings_30d', { n: dash.data.weighings.last_30_days })}</span></div>
              {weighings.length === 0 ? <p className="muted" style={{ margin: 0 }}>—</p> : (
                <div className="mini-table">
                  {weighings.map((r: any, i: number) => (
                    <Fragment key={i}><Link to={`/herd/${r.animal_id}`}>{r.animal}</Link><span className="small muted">{d(r.date)}</span><b className="num">{num(Number(r.value), 2)} kg</b></Fragment>
                  ))}
                </div>
              )}
            </Card>
            <div className="row"><InstallButton small /></div>
          </div>
        </div>
      )}
    </div>
  );
}
