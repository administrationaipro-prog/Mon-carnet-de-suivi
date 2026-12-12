import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CessionSheet } from '../components/Cession';
import { todayIso } from '../api';
import { useApp } from '../state';
import { Card, ErrorMsg, Loading, Notice, downloadUrl, useLoad } from '../components/ui';

type Mini = { id: string; internal_id: string; official_id: string | null; name: string | null; sex: 'M' | 'F'; species: string };
type Move = { dir: 'in' | 'out'; date: string; kind: string; party: string | null; dam?: string | null; cause?: string | null; reason?: string | null; n: number; animals: Mini[] };
const ICON: Record<string, [string, string]> = {
  birth: ['🐣', 'g'], purchase: ['🛒', 'b'], registered: ['📝', 'n'], sale_breeding: ['🤝', 'o'], sale_slaughter: ['💰', 'o'], dead: ['✝', 'r'], culled: ['🏷️', 'o'],
};
const FILTERS: Record<string, string[]> = { all: [], birth: ['birth'], purchase: ['purchase', 'registered'], sale: ['sale_breeding', 'sale_slaughter'], dead: ['dead', 'culled'] };

/** Identification d'un groupe : « FR 972 0101 à 0110 » ou la liste des numéros. */
export function idsOf(animals: { official_id: string | null; internal_id: string }[]) {
  const ids = animals.map((a) => a.official_id ?? a.internal_id).sort();
  if (ids.length <= 3) return ids.join(', ');
  const first = ids[0], last = ids[ids.length - 1];
  let p = 0; while (p < first.length && first[p] === last[p]) p++;
  return `${first} – ${last.slice(first.lastIndexOf(' ', p) + 1)}`;
}

/** /registre : registre des entrées et sorties, inventaire et impression. Tout vient des fiches. */
export function Register() {
  const { t, farm } = useApp();
  const thisYear = Number(todayIso().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [tab, setTab] = useState<'moves' | 'inv' | 'print'>('moves');
  const r = useLoad<any>(farm ? `/farms/${farm.id}/register?year=${year}` : null);
  if (!farm) return <Loading />;
  const first = Math.min(r.data?.first_year ?? thisYear, thisYear);
  return <div className="hub register stack">
    <section className="hero hub-hero">
      <h1 style={{ margin: 0, color: 'inherit' }}>📒 {t('rg_title')}</h1>
      <div className="rg-year">
        <button type="button" aria-label={t('rg_prev')} disabled={year <= first} onClick={() => setYear(year - 1)}>‹</button>
        <b>{t('rg_year', { y: year })}</b>
        <button type="button" aria-label={t('rg_next')} disabled={year >= thisYear} onClick={() => setYear(year + 1)}>›</button>
      </div>
      <div className="seg-tabs" role="group">
        {(['moves', 'inv', 'print'] as const).map((k) => <button key={k} type="button" className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{t(`rg_tab.${k}`)}</button>)}
      </div>
    </section>
    <ErrorMsg error={r.error} />
    {!r.data ? <Loading /> : tab === 'moves' ? <Moves r={r.data} /> : tab === 'inv' ? <Inventory r={r.data} /> : <Print r={r.data} />}
  </div>;
}

function who(t: (k: string, v?: any) => string, m: Move) {
  if (m.n === 1) { const a = m.animals[0]; return a.name ?? a.internal_id; }
  const sp = new Set(m.animals.map((a) => a.species)), sx = new Set(m.animals.map((a) => a.sex));
  if (sp.size > 1) return t('rg_n_animals', { n: m.n });
  const s = [...sp][0] === 'caprine' ? 'caprine' : 'ovine';
  if (m.kind === 'birth') return t(`rg_n_young.${s}`, { n: m.n });
  return sx.size > 1 ? t('rg_n_animals', { n: m.n }) : t(`ch_kind_n.${s}.${[...sx][0]}`, { n: m.n });
}

function MoveRow({ m }: { m: Move }) {
  const { t, lang, farm } = useApp();
  const canShare = farm?.role !== 'vet';
  const [open, setOpen] = useState(false);
  const [ic, cls] = ICON[m.kind] ?? ['•', 'n'];
  const d = new Date(m.date + 'T12:00:00Z');
  const sale = m.kind.startsWith('sale');
  const sub = [idsOf(m.animals),
    m.kind === 'birth' && m.dam ? t('rg_dam', { d: m.dam }) : null,
    m.kind === 'purchase' && m.party ? m.party : null,
    sale && m.party ? `→ ${m.party}` : null,
    m.kind === 'dead' && m.cause ? t(`ch_cause.${m.cause}`) : null,
    m.kind === 'culled' && m.reason ? m.reason : null].filter(Boolean).join(' · ');
  const miss = m.kind === 'purchase' && !m.party ? t('rg_miss_seller') : sale && !m.party ? t('rg_miss_buyer') : m.kind === 'registered' ? t('rg_miss_date') : null;
  const body = <>
    <span className="rg-d"><b>{String(d.getUTCDate()).padStart(2, '0')}</b>{d.toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'short', timeZone: 'UTC' })}</span>
    <span className={`rg-ic ${cls}`} aria-hidden>{ic}</span>
    <span className="rg-tx"><b>{t(`rg_k.${m.kind}`)} · {who(t, m)}</b>{miss && <span className="rg-miss">{miss}</span>}<small>{sub}</small></span>
    <span className="rg-n">{m.n > 1 ? (open ? '▾' : '▸') : ''} {m.n}</span>
  </>;
  const [sheet, setSheet] = useState(false);
  if (sale && canShare) return <div className={`rg-sale${open ? ' open' : ''}`}>
    <button type="button" className="rg-mv" aria-expanded={open} onClick={() => setOpen(!open)}>{body}</button>
    {open && <>
      <div className="rg-acts">
        <button type="button" className="btn primary small" onClick={() => setSheet(true)}>📄 {t('cs_btn')}</button>
        {m.n === 1 && <Link className="btn small" to={`/herd/${m.animals[0].id}`}>{t('cs_open')}</Link>}
      </div>
      {m.n > 1 && <div className="rg-list">{m.animals.map((a) => <Link key={a.id} to={`/herd/${a.id}`}>{a.official_id ?? a.internal_id}{a.name ? ` · ${a.name}` : ''}</Link>)}</div>}
    </>}
    {sheet && <CessionSheet ids={m.animals.map((a) => a.id)} title={who(t, m)} buyer={m.party} onClose={() => setSheet(false)} />}
  </div>;
  if (m.n === 1) return <Link className="rg-mv" to={`/herd/${m.animals[0].id}`}>{body}</Link>;
  return <div>
    <button type="button" className="rg-mv" aria-expanded={open} onClick={() => setOpen(!open)}>{body}</button>
    {open && <div className="rg-list">{m.animals.map((a) => <Link key={a.id} to={`/herd/${a.id}`}>{a.official_id ?? a.internal_id}{a.name ? ` · ${a.name}` : ''}</Link>)}</div>}
  </div>;
}

function Moves({ r }: { r: any }) {
  const { t, lang } = useApp();
  const [f, setF] = useState('all');
  const s = r.summary;
  const moves: Move[] = r.moves.filter((m: Move) => f === 'all' || FILTERS[f].includes(m.kind));
  let month = '';
  return <div className="stack-sm">
    <div className="rg-sum">
      <div className="in"><b>+{r.entries}</b>{t('rg_entries')}<small>🐣 {t('rg_s.birth', { n: s.birth })}<br />🛒 {t('rg_s.purchase', { n: s.purchase })}{s.registered ? <><br />📝 {t('rg_s.registered', { n: s.registered })}</> : null}</small></div>
      <div className="out"><b>−{r.exits}</b>{t('rg_exits')}<small>💰 {t('rg_s.sale', { n: s.sale_breeding + s.sale_slaughter })} · ✝ {t('rg_s.dead', { n: s.dead })}{s.culled ? <><br />🏷️ {t('rg_s.culled', { n: s.culled })}</> : null}</small></div>
    </div>
    <div className="chips">
      {Object.keys(FILTERS).map((k) => <button key={k} type="button" className={`chip-btn${f === k ? ' on' : ''}`} aria-pressed={f === k} onClick={() => setF(k)}>{t(`rg_f.${k}`)}</button>)}
    </div>
    {!moves.length && <Notice kind="info">{t('rg_none')}</Notice>}
    {moves.map((m, i) => {
      const mo = new Date(m.date + 'T12:00:00Z').toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', timeZone: 'UTC' });
      const head = mo !== month ? (month = mo) : null;
      return <div key={i} className="stack-sm">{head && <b className="rg-mo">{head}</b>}<MoveRow m={m} /></div>;
    })}
  </div>;
}

function Inventory({ r }: { r: any }) {
  const { t, farm, d } = useApp();
  const [date, setDate] = useState(`${r.year + 1}-01-01`);
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const inv = useLoad<any>(farm && ok ? `/farms/${farm.id}/register/inventory?date=${date}` : null);
  const i = inv.data;
  const todo = r.todo;
  const items: [string, string, Mini[], string][] = [
    ['purchase_no_seller', '🛒', todo.purchase_no_seller, 'edit'], ['sale_no_buyer', '💰', todo.sale_no_buyer, 'edit'],
    ['no_tag', '🏷️', todo.no_tag, 'edit'], ['no_date', '📅', todo.no_date, 'edit'],
  ];
  const nTodo = items.reduce((s, x) => s + x[2].length, 0);
  return <div className="stack-sm">
    <Card title={`🧮 ${t('rg_eq_title')}`}>
      <div className="rg-eq">
        <span><b>{r.opening}</b>{t('rg_eq_open')}</span><i>+</i><span><b className="ok">{r.entries}</b>{t('rg_entries')}</span><i>−</i>
        <span><b className="warn">{r.exits}</b>{t('rg_exits')}</span><i>=</i><span className="res"><b>{r.closing}</b>{r.end === todayIso() ? t('rg_eq_today') : d(r.end)}</span>
      </div>
    </Card>
    <Card title={`📋 ${t('rg_inv_title')}`} actions={<input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label={t('rg_inv_date')} style={{ maxWidth: '11rem' }} />}>
      {!i ? <Loading /> : <table className="rg-inv"><tbody>
        <tr className="sp"><td>🐑 {t('species.ovine')}</td><td>{i.ovine.total}</td></tr>
        {(['ewes', 'ewe_lambs', 'rams', 'lambs'] as const).map((k) => <tr key={k}><td>{t(`rg_cat.${k}`)}</td><td>{i.ovine[k]}</td></tr>)}
        {i.caprine.total > 0 && <>
          <tr className="sp"><td>🐐 {t('species.caprine')}</td><td>{i.caprine.total}</td></tr>
          {(['does', 'bucks', 'kids'] as const).map((k) => <tr key={k}><td>{t(`rg_cat.${k}`)}</td><td>{i.caprine[k]}</td></tr>)}
        </>}
        <tr className="sp"><td>{t('rg_total')}</td><td>{i.total}</td></tr>
      </tbody></table>}
      {i?.unknown_age > 0 && <p className="small muted" style={{ margin: '.4rem 0 0' }}>{t('rg_unknown_age', { n: i.unknown_age })}</p>}
    </Card>
    <Card title={`✏️ ${t('rg_todo')} · ${nTodo}`}>
      {!nTodo && <p className="small muted" style={{ margin: 0 }}>✓ {t('rg_todo_none')}</p>}
      {items.filter((x) => x[2].length).map(([k, e, list]) => <details key={k} className="rg-todo">
        <summary>{e} {t(`rg_todo.${k}`, { n: list.length })}<span className="go">{t('rg_fix')} →</span></summary>
        <div className="rg-list">{list.map((a) => <Link key={a.id} to={`/herd/${a.id}/edit`}>{a.official_id ?? a.internal_id}{a.name ? ` · ${a.name}` : ''}</Link>)}</div>
      </details>)}
    </Card>
  </div>;
}

function Print({ r }: { r: any }) {
  const { t, farm, d } = useApp();
  const base = `/api/farms/${farm!.id}/register`;
  const inv = `${r.year + 1}-01-01`;
  const prev: Move[] = [...r.moves].reverse().slice(0, 6);
  return <div className="stack-sm">
    <div className="rg-paper" aria-hidden>
      <b>{t('rg_pdf_title', { y: r.year })}</b>
      <small>{farm!.name}</small>
      <table><tbody>{prev.map((m, i) => <tr key={i}><td>{d(m.date)}</td><td>{t(`rg_k.${m.kind}`)}</td><td>{idsOf(m.animals)}</td><td>{m.n}</td></tr>)}</tbody></table>
      {r.moves.length > 6 && <small>…</small>}
      <small><b>{t('rg_pdf_sum', { o: r.opening, e: r.entries, x: r.exits, c: r.closing })}</b></small>
    </div>
    <button type="button" className="rg-dl rg-main" onClick={() => downloadUrl(`${base}/moves.pdf?year=${r.year}`)}><span aria-hidden>📄</span><span>{t('rg_dl_moves', { y: r.year })}<small>{t('rg_dl_moves_sub')}</small></span><b>↓</b></button>
    <button type="button" className="rg-dl" onClick={() => downloadUrl(`${base}/inventory.pdf?date=${inv}`)}><span aria-hidden>🧮</span><span>{t('rg_dl_inv', { d: d(inv) })}<small>{t('rg_dl_inv_sub')}</small></span><b>↓</b></button>
    <button type="button" className="rg-dl" onClick={() => downloadUrl(`${base}/moves.csv?year=${r.year}`)}><span aria-hidden>📊</span><span>{t('rg_dl_csv')}<small>{t('rg_dl_csv_sub')}</small></span><b>↓</b></button>
    <p className="rg-note">ℹ️ {t('rg_note')}</p>
  </div>;
}
