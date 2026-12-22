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

/**
 * Saisir le jour d'une saillie vue. Si ce jour tombe hors de la période de lutte notée
 * (lutte mal datée à l'époque), on propose d'ajuster la période plutôt que de refuser.
 */
export function SeenForm({ id, start, end, observed, name, onDone, onCancel }: { id: string; start: string; end?: string | null; observed?: string | null; name: string; onDone: () => void; onCancel: () => void }) {
  const { t, farm, d } = useApp();
  const [v, setV] = useState(observed ?? todayIso());
  const [ask, setAsk] = useState(false);
  const s = useSubmit(async (val: string | null, adjust = false) => {
    await patch(`/farms/${farm!.id}/repro/${id}`, { observed_date: val, ...(adjust ? { adjust_span: true } : {}) });
    setAsk(false); onDone();
  });
  const before = !!v && v < start, after = !!v && !!end && v > end;
  const submit = () => { if (!v) return; if (before || after) setAsk(true); else s.run(v); };
  return (
    <form className="stack-sm inline-panel" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <span className="small"><b>{t('rh_seen_q', { name })}</b></span>
      <div className="row wrap">
        <input type="date" required max={todayIso()} value={v} aria-label={t('gest_observe_label', { name })} onChange={(e) => { setV(e.target.value); setAsk(false); }} style={{ maxWidth: '12rem' }} />
        {!ask && <button className="btn primary small" disabled={s.busy || !v}>{v === todayIso() ? t('rh_seen_today') : t('save')}</button>}
        {!ask && observed && <button type="button" className="btn ghost small" disabled={s.busy} onClick={() => s.run(null)}>{t('gest_observe_clear')}</button>}
        {!ask && <button type="button" className="btn ghost small" onClick={onCancel}>{t('cancel')}</button>}
      </div>
      {ask && (
        <div className="seen-adjust" role="alert">
          <p className="small" style={{ margin: 0 }}>{before ? t('seen_before', { o: d(v), s: d(start) }) : t('seen_after', { o: d(v), e: d(end!) })} {t('seen_adjust_hint')}</p>
          <div className="row wrap">
            <button type="button" className="btn primary small" disabled={s.busy} onClick={() => s.run(v, true)}>{before ? t('seen_adjust_before', { o: d(v) }) : t('seen_adjust_after', { o: d(v) })}</button>
            <button type="button" className="btn ghost small" onClick={() => setAsk(false)}>{t('seen_other_day')}</button>
          </div>
        </div>
      )}
      <ErrorMsg error={s.error} />
    </form>
  );
}

/** Préciser le jour de la saillie constatée pour une brebis. */
function ObservedEditor({ x, onSaved }: { x: any; onSaved: () => void }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="btn ghost small" onClick={() => setOpen(true)}>{x.observed ? t('gest_observe_edit') : t('gest_observe_btn')}</button>;
  return <SeenForm id={x.id} start={x.start} end={x.end} observed={x.observed} name={x.ewe_name ?? x.ewe_internal_id} onDone={() => { setOpen(false); onSaved(); }} onCancel={() => setOpen(false)} />;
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
