import { useState } from 'react';
import { Link } from 'react-router-dom';
import { patch, todayIso } from '../api';
import { useApp } from '../state';
import { Card, ErrorMsg, useLoad, useSubmit } from './ui';
import { Icon } from './Icon';
import { ProtocolTimeline } from './ReproProtocol';

// Même règle que server/src/lib/gestation.ts : 150 j ± 5, depuis la saillie constatée, sinon le milieu de la lutte.
export const GESTATION_DAYS = 150;
const add = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diff = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
export function estimateLambing(start: string, end?: string | null, observed?: string | null) {
  if (!start) return null;
  const stop = end && end > start ? end : start;
  const obs = observed && observed >= start ? observed : null;
  const mid = obs ?? add(start, Math.floor(diff(start, stop) / 2));
  return { expected: add(mid, GESTATION_DAYS), earliest: add(obs ?? start, GESTATION_DAYS - 5), latest: add(obs ?? stop, GESTATION_DAYS + 5) };
}

/** Préciser le jour de la saillie constatée pour une brebis (dans la période de lutte). */
function ObservedEditor({ x, onSaved }: { x: any; onSaved: () => void }) {
  const { t, farm } = useApp();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(x.observed ?? '');
  const max = x.end && x.end < todayIso() ? x.end : todayIso();
  const s = useSubmit(async (val: string | null) => { await patch(`/farms/${farm!.id}/repro/${x.id}`, { observed_date: val }); setOpen(false); onSaved(); });
  if (!open) return <button type="button" className="btn ghost small" onClick={() => setOpen(true)}>{x.observed ? t('gest_observe_edit') : t('gest_observe_btn')}</button>;
  return (
    <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (v) s.run(v); }}>
      <input type="date" required min={x.start} max={max} value={v} aria-label={t('gest_observe_label', { name: x.ewe_name ?? x.ewe_internal_id })} onChange={(e) => setV(e.target.value)} style={{ maxWidth: '12rem' }} />
      <button className="btn primary small" disabled={s.busy || !v}>{t('save')}</button>
      {x.observed && <button type="button" className="btn ghost small" disabled={s.busy} onClick={() => s.run(null)}>{t('gest_observe_clear')}</button>}
      <button type="button" className="btn ghost small" onClick={() => setOpen(false)}>{t('cancel')}</button>
      <ErrorMsg error={s.error} />
    </form>
  );
}

const CHIP: Record<string, string> = { mating: 'info', pregnant: 'ok', due_soon: 'warn', due: 'warn', overdue: 'err' };

/** Luttes et gestations en cours, avec la fenêtre de mise bas estimée. */
export function Gestations({ ewe, title, onChange }: { ewe?: string; title?: string; onChange?: () => void }) {
  const { t, farm, d } = useApp();
  const g = useLoad<any[]>(farm ? `/farms/${farm.id}/gestations${ewe ? `?ewe=${ewe}` : ''}` : null, [ewe]);
  const writer = farm?.role === 'owner' || farm?.role === 'collaborator';
  if (!farm || (ewe && !g.data?.length)) return null;
  return (
    <Card title={title ?? t('gest_title')}>
      <ErrorMsg error={g.error} />
      {!g.data?.length ? <p className="muted" style={{ margin: 0 }}>{t('gest_none')}</p> : (
        <ul className="list">{g.data.map((x) => (
          <li key={x.id} className="stack-sm">
            <div className="row between">
              <span><Link to={`/herd/${x.ewe_id}`}><b>{x.ewe_name ?? x.ewe_internal_id}</b></Link>{x.ram_id ? <> × <Link to={`/herd/${x.ram_id}`}>{x.ram_name ?? x.ram_internal_id}</Link></> : null}
                <div className="small muted">{x.end ? t('gest_period', { a: d(x.start), b: d(x.end) }) : t('gest_single', { a: d(x.start) })}{x.observed ? <> · <b>{t('gest_observed', { a: d(x.observed) })}</b></> : ''}{x.confirmed ? ` · ${t('gest_confirmed')}` : ''}</div></span>
              <span className={`chip ${CHIP[x.status]}`}>{t(`gst.${x.status}`, { n: x.days_left })}</span>
            </div>
            <div className="gest-bar" role="progressbar" aria-valuemin={0} aria-valuemax={GESTATION_DAYS} aria-valuenow={x.day} aria-label={t('gest_day', { n: x.day })}><i style={{ width: `${x.progress}%` }} /></div>
            <div className="row between small"><span className="muted">{t('gest_day', { n: x.day })}</span>
              <span><Icon name="calendar" size={15} /> {t('gest_expected', { date: d(x.expected) })} <span className="muted">({t('gest_window', { a: d(x.earliest), b: d(x.latest) })})</span></span></div>
            {writer && <div className="row"><ObservedEditor x={x} onSaved={() => { g.reload(); onChange?.(); }} /></div>}
            <ProtocolTimeline g={x} />
          </li>
        ))}</ul>
      )}
      <p className="small muted" style={{ margin: '.6rem 0 0' }}>{t('gest_note')} <Link to="/repro/protocole">{t('rp_link')}</Link></p>
    </Card>
  );
}
