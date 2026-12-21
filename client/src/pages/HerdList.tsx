import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { patch, post } from '../api';
import { useApp } from '../state';
import { ErrorMsg, Loading, Modal, Notice, useLoad, useSubmit, downloadUrl } from '../components/ui';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { useUndo } from '../components/Undo';

type Badge = { kind: string; date?: string | null; day?: number; product?: string };
type A = {
  id: string; internal_id: string; official_id: string | null; name: string | null; sex: 'M' | 'F'; species: string; breed_code: string | null; breed_fr: string | null; breed_en: string | null;
  birth_date: string | null; birth_date_approx: boolean; age_days: number | null; category: 'ewe' | 'ram' | 'young' | 'goat'; status: string;
  lot_id: string | null; lot_name: string | null; parcel_name: string | null; dam_id: string | null; dam_name: string | null; dam_internal_id: string | null; photo_file_id: string | null;
  last_weight: number | null; last_weighing: string | null; gmq_last: number | null; gmq_overall: number | null; badges: Badge[];
  exit_date: string | null; exit_kind: string | null; exit_reason: string | null;
};
type Herd = { animals: A[]; counts: Record<string, number>; todo: Record<string, number> };
type Group = 'category' | 'lot';
type View = 'cards' | 'compact' | 'table';
type Filter = 'all' | 'weigh' | 'tag' | 'watch' | 'lambing' | 'exited';

const CATS = ['ewe', 'ram', 'young', 'goat'] as const;
const CAT_ICON: Record<string, string> = { ewe: '🐑', ram: '🐏', young: '🍼', goat: '🐐' };
const FILTER_KINDS: Record<string, string[]> = { weigh: ['weigh', 'weigh_late'], tag: ['tag'], watch: ['watch', 'urgent', 'followup'], lambing: ['lambing'] };
const stored = <T extends string>(k: string, ok: readonly T[], dflt: T): T => { try { const v = localStorage.getItem(k) as T; return ok.includes(v) ? v : dflt; } catch { return dflt; } };
const store = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } };
const digitsOf = (s?: string | null) => (s ?? '').replace(/\D/g, '');
const daysTo = (iso?: string | null) => (iso ? Math.round((Date.parse(iso + 'T12:00:00Z') - Date.parse(new Date().toISOString().slice(0, 10) + 'T12:00:00Z')) / 86400000) : 0);
const nameOf = (a: { name?: string | null; internal_id: string }) => a.name ?? a.internal_id;

/** Pastille « à faire » : icône + texte court, couleur selon l'urgence. */
function Pastille({ b, iconOnly }: { b: Badge; iconOnly?: boolean }) {
  const { t, d } = useApp();
  const n = daysTo(b.date);
  const spec: Record<string, [string, string, string]> = {
    withdrawal: ['r', '⛔', t('ch_b_withdrawal')],
    urgent: ['r', '🚨', t('ch_b_urgent')],
    lambing: ['w', '🤰', n > 0 ? t('rh_j_minus', { n }) : t('ch_b_lambing_now')],
    weigh_late: ['r', '⚖️', t('ch_b_weigh_late', { day: b.day ?? '' })],
    weigh: ['w', '⚖️', `J${b.day ?? ''}`],
    watch: ['i', '👀', t('ch_b_watch')],
    followup: ['i', '🩺', t('ch_b_followup')],
    tag: ['w', '🏷️', t('ch_b_tag')],
  };
  const [cls, ic, txt] = spec[b.kind] ?? ['i', '•', b.kind];
  const title = b.kind === 'withdrawal' ? t('ch_b_withdrawal_until', { date: d(b.date), product: b.product ?? '' }) : txt;
  return <span className={`pill ${cls}`} title={title}>{ic}{iconOnly ? <span className="sr-only"> {txt}</span> : ` ${txt}`}</span>;
}

function Pastilles({ a, max = 2 }: { a: A; max?: number }) {
  const { t } = useApp();
  if (!a.badges.length) return null;
  const rest = a.badges.slice(max);
  return <span className="pastilles">{a.badges.slice(0, max).map((b) => <Pastille key={b.kind} b={b} />)}
    {rest.length > 0 && <span className="pill more" title={rest.map((b) => t(`ch_bk.${b.kind}`)).join(', ')}>+{rest.length}</span>}</span>;
}

/** Numéro de boucle avec la fin surlignée quand on la cherche (« 0042 »). */
function Tag({ a, tail }: { a: A; tail: string }) {
  const id = a.official_id ?? a.internal_id;
  if (tail.length >= 2 && digitsOf(id).endsWith(tail)) {
    // retrouve la position de la fin cherchée dans le texte d'origine (espaces compris)
    let i = id.length, k = tail.length;
    while (i > 0 && k > 0) { i--; if (/\d/.test(id[i])) k--; }
    return <>{id.slice(0, i)}<mark>{id.slice(i)}</mark></>;
  }
  return <>{id}</>;
}

function Trend({ a }: { a: A }) {
  const { t, num } = useApp();
  if (a.last_weight === null) return <span className="w-col"><small className="muted">{t('ch_not_weighed')}</small></span>;
  const g = a.gmq_last;
  return <span className="w-col"><b>{num(a.last_weight, 1)} kg</b>
    {g !== null && <small className={g > 5 ? 'up' : g < -5 ? 'down' : 'muted'}>{g > 5 ? '▲' : g < -5 ? '▼' : '＝'} {num(Math.abs(g), 0)} {t('gmq_unit')}</small>}
  </span>;
}

const ageLabel = (a: A, t: (k: string, v?: any) => string) => {
  if (a.age_days === null) return '';
  const pre = a.birth_date_approx ? '≈\u00a0' : '';
  if (a.age_days < 120) return `${pre}${t('ch_age_d', { n: a.age_days })}`;
  if (a.age_days < 730) return `${pre}${t('ch_age_m', { n: Math.floor(a.age_days / 30.44) })}`;
  return `${pre}${t('ch_age_y', { n: Math.floor(a.age_days / 365.25) })}`;
};

/** Mon cheptel : par catégorie ou par lot / parcelle, en cartes, en lignes compactes ou en tableau. */
export function Herd() {
  const { t, farm, lang, d, num } = useApp();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const filter = ((['weigh', 'tag', 'watch', 'lambing', 'exited'] as const).find((f) => f === sp.get('f')) ?? 'all') as Filter;
  const setFilter = (f: Filter) => { const p = new URLSearchParams(sp); if (f === 'all') p.delete('f'); else p.set('f', f); setSp(p, { replace: true }); setSel(null); };
  const [cat, setCat] = useState<string>('');
  const [lot, setLot] = useState(sp.get('lot') ?? '');
  const [group, setGroupS] = useState<Group>(() => stored('herd.group', ['category', 'lot'] as const, 'category'));
  const [view, setViewS] = useState<View>(() => stored('herd.view', ['cards', 'compact', 'table'] as const, 'cards'));
  const setGroup = (g: Group) => { setGroupS(g); store('herd.group', g); };
  const setView = (v: View) => { setViewS(v); store('herd.view', v); };
  const [sort, setSort] = useState<'name' | 'weight' | 'age'>('name');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Set<string> | null>(null);
  const [lotOpen, setLotOpen] = useState(false);
  const exited = filter === 'exited';
  const h = useLoad<Herd>(farm ? `/farms/${farm.id}/animals/herd${exited ? '?exited=1' : ''}` : null, [exited]);
  const lots = useLoad<any[]>(farm ? `/farms/${farm.id}/lots` : null);
  const writer = farm?.role === 'owner' || farm?.role === 'collaborator';
  const press = useRef<{ timer?: number; fired?: boolean }>({});

  const tail = digitsOf(q).length >= 2 && /^[\d\s.-]+$/.test(q.trim()) ? digitsOf(q) : '';
  const shown = useMemo(() => {
    const qs = q.trim().toLowerCase();
    let xs = (h.data?.animals ?? []).filter((a) => {
      if (cat && a.category !== cat) return false;
      if (lot && (lot === 'none' ? a.lot_id : a.lot_id !== lot)) return false;
      if (!exited && filter !== 'all' && !a.badges.some((b) => FILTER_KINDS[filter].includes(b.kind))) return false;
      if (!qs) return true;
      if (tail && (digitsOf(a.official_id).endsWith(tail) || digitsOf(a.internal_id).endsWith(tail))) return true;
      return [a.name, a.internal_id, a.official_id].some((v) => v && v.toLowerCase().includes(qs));
    });
    const key = (a: A) => (sort === 'weight' ? -(a.last_weight ?? -1) : sort === 'age' ? -(a.age_days ?? -1) : 0);
    xs = [...xs].sort((a, b) => key(a) - key(b) || nameOf(a).localeCompare(nameOf(b), lang, { numeric: true }));
    return xs;
  }, [h.data, q, tail, cat, lot, filter, exited, sort, lang]);

  if (!farm) return null;
  const c = h.data?.counts, todo = h.data?.todo;
  const toggle = (id: string) => setSel((s) => { const n = new Set(s ?? []); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const startPress = (id: string) => {
    if (!writer || exited) return;
    press.current.fired = false;
    press.current.timer = window.setTimeout(() => { press.current.fired = true; setSel((s) => new Set([...(s ?? []), id])); navigator.vibrate?.(30); }, 550);
  };
  const endPress = () => window.clearTimeout(press.current.timer);
  const open = (a: A) => (e: React.MouseEvent) => {
    if (press.current.fired) { e.preventDefault(); press.current.fired = false; return; }
    if (sel) { e.preventDefault(); toggle(a.id); }
  };
  const pressProps = (a: A) => ({
    onPointerDown: () => startPress(a.id), onPointerUp: endPress, onPointerLeave: endPress, onPointerCancel: endPress,
    onContextMenu: (e: React.MouseEvent) => { if (writer && !exited) e.preventDefault(); }, onClick: open(a),
  });
  const sub = (a: A) => [lang === 'fr' ? a.breed_fr : a.breed_en, ageLabel(a, t)].filter(Boolean).join(' · ');
  const checkbox = (a: A) => sel && <input type="checkbox" className="sel-box" checked={sel.has(a.id)} readOnly tabIndex={-1} aria-hidden />;
  const exitPill = (a: A) => <span className="pill i">{t(`ch_exit.${a.exit_kind ?? a.status}`)} · {d(a.exit_date)}</span>;

  const card = (a: A) => (
    <Link key={a.id} to={`/herd/${a.id}`} className={`herd-card${sel?.has(a.id) ? ' on' : ''}`} {...pressProps(a)} aria-pressed={sel ? sel.has(a.id) : undefined}>
      {checkbox(a)}
      <AnimalPortrait a={a} size={52} round={false} />
      <span className="grow">
        <b className="nm">{nameOf(a)}</b>
        <small className="muted">{(a.official_id || a.name) && <span className="tag-id"><Tag a={a} tail={tail} /></span>}{(a.official_id || a.name) && sub(a) ? ' · ' : ''}{sub(a)}</small>
        {exited ? exitPill(a) : <Pastilles a={a} />}
      </span>
      <Trend a={a} />
    </Link>
  );
  const row = (a: A) => (
    <Link key={a.id} to={`/herd/${a.id}`} className={`herd-row${sel?.has(a.id) ? ' on' : ''}`} {...pressProps(a)} aria-pressed={sel ? sel.has(a.id) : undefined}>
      {checkbox(a)}
      <AnimalPortrait a={a} size={30} />
      <b className="nm">{nameOf(a)}</b>
      <small className="muted tag-id"><Tag a={a} tail={tail} />{ageLabel(a, t) ? ` · ${ageLabel(a, t)}` : ''}</small>
      <span className="ic">{exited ? exitPill(a) : a.badges[0] ? <Pastille b={a.badges[0]} iconOnly /> : null}</span>
      <b className="kg">{a.last_weight !== null ? `${num(a.last_weight, 1)} kg` : '—'}</b>
    </Link>
  );
  const list = (xs: A[]) => view === 'compact' ? <div className="herd-rows">{xs.map(row)}</div> : <div className="herd-cards">{xs.map(card)}</div>;

  /** Agneaux rangés sous leur mère, par portée (même mère, même date de naissance). */
  const youngByLitter = (xs: A[]) => {
    const litters = new Map<string, A[]>(), alone: A[] = [];
    for (const a of xs) {
      if (!a.dam_id) { alone.push(a); continue; }
      const k = `${a.dam_id}|${a.birth_date ?? ''}`;
      litters.set(k, [...(litters.get(k) ?? []), a]);
    }
    return <>
      {[...litters.entries()].map(([k, ls]) => {
        const f = ls[0], open = !closed.has(`l:${k}`);
        return <div key={k} className="litter">
          <button type="button" className="litter-h" aria-expanded={open} onClick={() => flip(`l:${k}`)}>
            <AnimalPortrait a={{ id: f.dam_id!, name: f.dam_name, internal_id: f.dam_internal_id ?? '', breed_code: f.breed_code, sex: 'F', species: f.species }} size={34} />
            <span className="grow">{t('ch_litter', { dam: f.dam_name ?? f.dam_internal_id ?? '', n: ls.length, date: f.birth_date ? d(f.birth_date) : '—' })}</span>
            <span aria-hidden>{open ? '▾' : '▸'}</span>
          </button>
          {open && list(ls)}
        </div>;
      })}
      {alone.length > 0 && list(alone)}
    </>;
  };
  const flip = (k: string) => setClosed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const section = (k: string, title: ReactNode, sub: ReactNode, body: ReactNode) => {
    const open = !closed.has(k);
    return <section key={k} className="herd-sec">
      <button type="button" className="sec-h" aria-expanded={open} onClick={() => flip(k)}><span className="grow">{title}</span><small className="muted">{sub}</small><span aria-hidden>{open ? '▾' : '▸'}</span></button>
      {open && body}
    </section>;
  };

  let body: ReactNode;
  if (view === 'table') {
    body = <div className="table-wrap"><table className="table">
      <thead><tr>{sel && <th />}<th>{t('internal_id')}</th><th>{t('animal_name')}</th><th>{t('official_id')}</th><th>{t('sex')}</th><th>{t('breed')}</th><th>{t('ch_age')}</th><th>{t('lot')}</th><th className="num">{t('last_weight')}</th><th className="num">{t('gmq_overall')} ({t('gmq_unit')})</th><th>{t('ch_todo')}</th></tr></thead>
      <tbody>{shown.map((a) => <tr key={a.id} className={sel?.has(a.id) ? 'on' : ''} onClick={sel ? () => toggle(a.id) : undefined}>
        {sel && <td><input type="checkbox" checked={sel.has(a.id)} onChange={() => toggle(a.id)} aria-label={nameOf(a)} /></td>}
        <td><Link to={`/herd/${a.id}`}>{a.internal_id}</Link></td><td>{a.name ?? '—'}</td><td className="tag-id">{a.official_id ? <Tag a={a} tail={tail} /> : '—'}</td><td>{t(`sex.${a.sex}`)}</td>
        <td>{(lang === 'fr' ? a.breed_fr : a.breed_en) ?? '—'}</td><td>{ageLabel(a, t) || '—'}</td><td>{a.lot_name ?? '—'}</td>
        <td className="num">{a.last_weight !== null ? `${num(a.last_weight, 1)} kg` : '—'}</td><td className="num">{num(a.gmq_overall, 0)}</td>
        <td>{exited ? exitPill(a) : <Pastilles a={a} max={3} />}</td>
      </tr>)}</tbody></table></div>;
  } else if (group === 'lot') {
    const by = new Map<string, A[]>();
    for (const a of shown) by.set(a.lot_id ?? '', [...(by.get(a.lot_id ?? '') ?? []), a]);
    const keys = [...by.keys()].sort((x, y) => (x === '' ? 1 : y === '' ? -1 : (by.get(x)![0].lot_name ?? '').localeCompare(by.get(y)![0].lot_name ?? '', lang)));
    body = keys.map((k) => {
      const xs = by.get(k)!, f = xs[0];
      const title = k === '' ? <>❔ {t('ch_no_lot')}</> : <>{f.parcel_name ? '🌿' : '🏠'} {f.parcel_name ?? f.lot_name}</>;
      const sub = k === '' ? xs.length : f.parcel_name ? t('ch_lot_sub', { n: xs.length, lot: f.lot_name }) : xs.length;
      return section(`g:${k}`, title, sub, list(xs));
    });
  } else {
    body = CATS.map((k) => {
      const xs = shown.filter((a) => a.category === k);
      if (!xs.length) return null;
      return section(`c:${k}`, <>{CAT_ICON[k]} {t(`ch_cat.${k}`)}</>, k === 'young' ? t('ch_by_litter', { n: xs.length }) : xs.length, k === 'young' && !exited ? youngByLitter(xs) : list(xs));
    });
  }

  const chip = (f: Filter, label: ReactNode, n?: number) => (n === undefined || n > 0 || filter === f) &&
    <button key={f} type="button" className={`chip-btn${filter === f ? ' on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(filter === f && f !== 'all' ? 'all' : f)}>{label}{n !== undefined && <b className="n">{n}</b>}</button>;
  const ids = sel ? [...sel] : [];
  const selAll = () => setSel(new Set(shown.map((a) => a.id)));

  return (
    <div className="hub herd stack">
      <section className="hero hub-hero">
        <div className="row between wrap"><h1 style={{ margin: 0, color: 'inherit' }}>🐑 {t('herd_title')}</h1>
          <span className="row wrap" style={{ gap: '.4rem' }}>
            {sel ? <b>{t('ch_n_chosen', { n: sel.size })}</b> : c && <span className="small">{t('ch_n_animals', { n: c.total })}</span>}
          </span></div>
        {c && !exited && <div className="hub-counts herd-counts">
          {CATS.filter((k) => k !== 'goat' || c.goat > 0).map((k) => (
            <button key={k} type="button" className={cat === k ? 'on' : ''} aria-pressed={cat === k} onClick={() => setCat(cat === k ? '' : k)}><b>{c[k]}</b>{t(`ch_cat_n.${k}`)}</button>
          ))}
        </div>}
        <div className="seg-tabs" role="group" aria-label={t('ch_group')}>
          {(['category', 'lot'] as Group[]).map((g) => { const on = group === g && view !== 'table'; return <button key={g} type="button" aria-pressed={on} className={on ? 'on' : ''} onClick={() => { setGroup(g); if (view === 'table') setView('cards'); }}>{t(`ch_group.${g}`)}</button>; })}
          {(['compact', 'table'] as View[]).map((v) => <button key={v} type="button" aria-pressed={view === v} className={view === v ? 'on alt' : ''} onClick={() => setView(view === v ? 'cards' : v)}>{t(`ch_view.${v}`)}</button>)}
        </div>
      </section>

      <div className="herd-tools">
        <input type="search" className="herd-search" placeholder={t('ch_search')} aria-label={t('ch_search')} value={q} onChange={(e) => setQ(e.target.value)} />
        {writer && <Link className="btn primary" to="/herd/new">＋ {t('ch_add')}</Link>}
      </div>
      {q.trim() && h.data && <p className="small muted" style={{ margin: 0 }} role="status">{tail ? t('ch_found_tail', { n: shown.length }) : t('ch_found', { n: shown.length })}</p>}
      <div className="chips herd-chips">
        {chip('all', t('ch_f_all'), exited ? undefined : c?.total)}
        {!exited && <>{chip('weigh', <>⚖️ {t('ch_f_weigh')}</>, todo?.weigh)}{chip('tag', <>🏷️ {t('ch_f_tag')}</>, todo?.tag)}{chip('watch', <>👀 {t('ch_f_watch')}</>, todo?.watch)}{chip('lambing', <>🤰 {t('ch_f_lambing')}</>, todo?.lambing)}</>}
        {chip('exited', <>🚪 {t('ch_f_exited')}</>)}
        <select className="chip-select" value={lot} onChange={(e) => setLot(e.target.value)} aria-label={t('lot')}>
          <option value="">{t('lot')} : {t('all')}</option>{(lots.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}<option value="none">{t('ch_no_lot')}</option>
        </select>
        <select className="chip-select" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={t('ch_sort')}>
          {(['name', 'weight', 'age'] as const).map((s) => <option key={s} value={s}>{t(`ch_sort.${s}`)}</option>)}
        </select>
      </div>
      {writer && !exited && (sel ? <div className="row wrap sel-tools"><button type="button" className="btn small" onClick={selAll}>{t('ch_sel_all', { n: shown.length })}</button><button type="button" className="btn small ghost" onClick={() => setSel(null)}>{t('cancel')}</button></div>
        : <p className="small muted hint-line"><button type="button" className="link-btn" onClick={() => setSel(new Set())}>☑️ {t('ch_choose')}</button> · {t('ch_long_press')}</p>)}

      {sp.get('added') && <Notice kind="ok">{t('ch_added', { n: sp.get('added') })}</Notice>}
      <ErrorMsg error={h.error} />
      {h.loading && !h.data ? <Loading /> : !shown.length ? <Notice>{q.trim() || filter !== 'all' || cat || lot ? t('ch_none_match') : exited ? t('ch_none_exited') : t('no_animals')}</Notice> : body}
      <div className="row" style={{ justifyContent: 'flex-end', gap: '.4rem' }}>{writer && <Link className="btn small" to="/transfert">📲 {t('tr_receive_btn')}</Link>}<Link className="btn small" to="/registre">📒 {t('nav_register')}</Link><button className="btn small ghost" onClick={() => downloadUrl(`/api/farms/${farm.id}/export/animals.csv`)}>{t('export_csv')}</button></div>

      {sel && <div className="sel-bar" role="region" aria-label={t('ch_n_chosen', { n: sel.size })}>
        <b>{t('ch_n_chosen', { n: sel.size })}</b>
        <div className="sel-actions">
          <button type="button" disabled={!ids.length} onClick={() => nav(`/weigh?tour=1&ids=${ids.join(',')}`)}><span>⚖️</span>{t('ch_a_weigh')}</button>
          <button type="button" disabled={!ids.length} onClick={() => setLotOpen(true)}><span>📁</span>{t('ch_a_lot')}</button>
          <button type="button" disabled={!ids.length} onClick={() => nav(`/health/vermifuge?animals=${ids.join(',')}`)}><span>💊</span>{t('ch_a_deworm')}</button>
          <button type="button" disabled={!ids.length} onClick={() => nav(`/herd/sortie?ids=${ids.join(',')}`)}><span>🚪</span>{t('ch_exit')}</button>
        </div>
      </div>}
      {lotOpen && <LotModal ids={ids} animals={h.data?.animals ?? []} lots={lots.data ?? []} onClose={() => { setLotOpen(false); lots.reload(); }} onDone={() => { setLotOpen(false); setSel(null); h.reload(); lots.reload(); }} onUndone={() => h.reload()} />}
    </div>
  );
}

function LotModal({ ids, animals, lots, onClose, onDone, onUndone }: { ids: string[]; animals: A[]; lots: any[]; onClose: () => void; onDone: () => void; onUndone: () => void }) {
  const { t, farm } = useApp();
  const undo = useUndo();
  const [lot, setLot] = useState('');
  const [added, setAdded] = useState<any[]>([]); // lots créés depuis cette fenêtre
  const [newName, setNewName] = useState<string | null>(null);
  const all = [...lots, ...added.filter((a) => !lots.some((l) => l.id === a.id))];
  const create = useSubmit(async () => {
    const name = (newName ?? '').trim();
    const same = all.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (same) { setLot(same.id); setNewName(null); return; }
    const l = await post<any>(`/farms/${farm!.id}/lots`, { name });
    setAdded((x) => [...x, l]); setLot(l.id); setNewName(null);
  });
  const s = useSubmit(async () => {
    const fid = farm!.id;
    // lot d'origine de chaque animal, pour « Annuler »
    const before = new Map<string | null, string[]>();
    for (const id of ids) { const k = animals.find((a) => a.id === id)?.lot_id ?? null; before.set(k, [...(before.get(k) ?? []), id]); }
    await patch(`/farms/${fid}/animals/lot`, { ids, lot_id: lot === 'none' ? null : lot });
    const name = lot === 'none' ? t('no_lot') : all.find((l) => l.id === lot)?.name ?? '';
    undo({ title: t('ch_lot_done', { n: ids.length }), sub: name, undo: async () => { for (const [k, xs] of before) await patch(`/farms/${fid}/animals/lot`, { ids: xs, lot_id: k }); onUndone(); } });
    onDone();
  });
  return <Modal title={t('ch_a_lot')} onClose={onClose}>
    <div className="stack-sm">
      <p className="small muted" style={{ margin: 0 }}>{t('ch_lot_for', { n: ids.length })}</p>
      <div className="pick-cards">
        {all.map((l) => <button key={l.id} type="button" className={`pick-card${lot === l.id ? ' on' : ''}`} onClick={() => setLot(l.id)}><span aria-hidden>📁</span>{l.name}</button>)}
        <button type="button" className={`pick-card${lot === 'none' ? ' on' : ''}`} onClick={() => setLot('none')}><span aria-hidden>❔</span>{t('ch_no_lot')}</button>
        {newName === null && <button type="button" className="pick-card pick-card-new" onClick={() => setNewName('')}><span aria-hidden>＋</span>{t('ch_new_lot')}</button>}
      </div>
      {newName !== null && (
        <form className="row nowrap lot-new" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) create.run(); }}>
          <input autoFocus maxLength={100} placeholder={t('ch_new_lot_ph')} aria-label={t('ch_new_lot_name')} value={newName} onChange={(e) => setNewName(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
          <button type="submit" className="btn small primary" disabled={!newName.trim() || create.busy}>{t('ch_new_lot_create')}</button>
          <button type="button" className="btn small ghost" aria-label={t('close')} onClick={() => setNewName(null)}>✕</button>
        </form>
      )}
      <ErrorMsg error={create.error} />
      {!all.length && newName === null && <p className="small muted">{t('ch_no_lots_new')}</p>}
      <ErrorMsg error={s.error} />
      <button className="btn primary" disabled={!lot || s.busy} onClick={() => s.run()}>{t('save')}</button>
    </div>
  </Modal>;
}
