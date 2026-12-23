import { useState } from 'react';
import { Link } from 'react-router-dom';
import { post } from '../api';
import { useApp } from '../state';
import { ErrorMsg, Field, Modal, useLoad, useSubmit } from './ui';
import type { Parcel, Pasture } from './sceneLayout';
import { grassQuality, fmtUfl } from '../lib/grass';
import { useForages, forageName } from './GrassSheet';

/** Risques connus quand un lot reste trop longtemps sur la même parcelle (information générale, pas un diagnostic). */
export const PASTURE_RISKS = ['strongyles', 'cocci', 'fluke', 'myiasis', 'overgrazing'] as const;
/** Repos souvent cité aux Antilles pour casser le cycle des strongles (indicatif). */
export const REST_REF = { min: 30, max: 35 };

/** Fiche « Parcelle » : charge du pâturage, part de chaque animal, repos des autres parcelles, changement de parcelle. */
export function PastureSheet({ pastures, parcels, farmId, canWrite, rain7, wet, onClose, onChanged }: {
  pastures: Pasture[]; parcels: Parcel[]; farmId: string; canWrite: boolean; rain7: number | null; wet: boolean;
  onClose: () => void; onChanged: () => void;
}) {
  const { t, d, num, lang } = useApp();
  const forages = useForages();
  const sorted = [...pastures].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  const [lotId, setLotId] = useState(sorted[0]?.lot_id ?? '');
  const p = sorted.find((x) => x.lot_id === lotId) ?? sorted[0];
  const para = useLoad<any>(`/farms/${farmId}/parasite/summary`);
  const today = new Date().toISOString().slice(0, 10);
  // parcelles où aller : les plus reposées d'abord ; celles occupées par un autre lot ne sont pas proposées
  const free = parcels.filter((x) => x.id !== p?.parcel_id && !(x.occupation === 'occupied' && x.lot_id && x.lot_id !== p?.lot_id))
    .sort((a, b) => (b.rest_days ?? (b.occupation === 'free' ? 9999 : -1)) - (a.rest_days ?? (a.occupation === 'free' ? 9999 : -1)));
  const best = free[0] ?? null;
  const [target, setTarget] = useState(best?.id ?? '');
  const [date, setDate] = useState(today);
  const [all, setAll] = useState(false);
  const move = useSubmit(async () => { await post(`/farms/${farmId}/feeding/plans/${p!.lot_id}/move`, { parcel_id: target, date }); onChanged(); });
  const back = useSubmit(async () => { await post(`/farms/${farmId}/feeding/plans/${p!.lot_id}/pasture`, { pasture: false, date }); onChanged(); });
  if (!p) return null;
  const bad = p.level === 'dirty' || p.level === 'very_dirty';
  const rows = all ? p.per_animal ?? [] : (p.per_animal ?? []).slice(0, 6);
  const rested = (x: Parcel) => x.rest_days !== null && x.rest_days >= REST_REF.min;

  return (
    <Modal title={t('pz_title')} onClose={onClose}>
      <div className="stack-sm litter-sheet">
        {sorted.length > 1 && (
          <div className="row wrap">
            {sorted.map((x) => (
              <button key={x.lot_id} type="button" className={`chip-btn${x.lot_id === p.lot_id ? ' on' : ''}`} aria-pressed={x.lot_id === p.lot_id} onClick={() => setLotId(x.lot_id)}>
                {x.lot_name}{x.pct !== null && x.pct !== undefined ? ` · ${x.pct} %` : ''}
              </button>
            ))}
          </div>
        )}
        <div className={`lt-level ${p.level ?? 'unknown'}`}>
          <div className="row between nowrap"><b>🌿 {p.lot_name} · {p.parcel_name ?? t('pz_no_parcel')}</b><b className="num">{p.pct === null || p.pct === undefined ? '—' : `${p.pct} %`}</b></div>
          <div className="meter"><span style={{ width: `${p.pct ?? 0}%` }} /></div>
          <p className="small" style={{ margin: 0 }}>
            <b>{t(`pz_level.${p.level ?? 'unknown'}`)}</b>
            {p.days ? ` · ${t('pz_day', { n: p.days, date: p.since ? d(p.since) : '—' })}` : ` · ${t('pz_no_date')}`}
          </p>
        </div>
        <p className="small" style={{ margin: 0 }}>
          {t('pz_heads', { n: p.heads ?? 0 })}
          {p.area_ha ? ` · ${num(p.area_ha, 2)} ha · ${t('pz_heads_ha', { n: num(p.heads_ha ?? 0, 1) })}` : ''}
          {p.kg !== null && p.kg !== undefined ? ` · ${t('pz_kg', { kg: num(p.kg, 0) })}` : ''}
          {p.kg_ha !== null && p.kg_ha !== undefined ? ` (${num(p.kg_ha, 0)} kg/ha)` : ''}
        </p>
        <p className="small muted" style={{ margin: 0 }}>{p.basis === 'area' ? t('pz_hint_area') : t('pz_hint_days')}</p>
        {rain7 !== null && (
          <p className={`small${wet ? ' pt-wet' : ''}`} style={{ margin: 0 }}>💧 {t('pz_rain', { mm: num(rain7, 0) })}{wet ? ` — ${t('pz_rain_wet')}` : ''}</p>
        )}

        {!!rows.length && <>
          <h3 className="lt-h">{t('lt_per_animal')}</h3>
          <div className="mini-table lt-table">
            <span className="small muted">{t('lt_col_animal')}</span><span className="small muted">{t('lt_col_day')}</span><span className="small muted">{t('lt_col_share')}</span>
            {rows.map((a) => (
              <div key={a.id} style={{ display: 'contents' }}>
                <span>{a.label}</span><span className="num">{num(a.kg_day, 1)} kg</span>
                <span className="num lt-share"><i style={{ width: `${Math.min(100, a.share)}%` }} />{num(a.share, 1)} %</span>
              </div>
            ))}
          </div>
          {(p.per_animal?.length ?? 0) > 6 && <button type="button" className="btn ghost small" onClick={() => setAll(!all)}>{all ? t('close') : t('v3_more_tasks', { n: (p.per_animal?.length ?? 0) - 6 })}</button>}
        </>}

        <h3 className="lt-h">{t('pz_parcels')}</h3>
        {parcels.length === 0 ? <p className="small muted" style={{ margin: 0 }}>{t('pz_no_parcels')} <Link to="/parcels">{t('pz_add_parcels')}</Link></p> : (
          <ul className="pt-parcels">
            {parcels.map((x) => (
              <li key={x.id} className={x.id === p.parcel_id ? 'cur' : ''}>
                <span>{x.name}{x.area_ha ? <small> · {num(x.area_ha, 2)} ha</small> : null}</span>
                <span className="small">
                  {x.occupation === 'occupied' ? `🐑 ${x.lot_name ?? t('occ.occupied')}` : x.rest_days !== null ? <>{rested(x) ? '✅' : '⏳'} {t('pz_rest_days', { n: x.rest_days })}</> : t(`occ.${x.occupation}`)}
                  {(() => {
                    const f = (forages.data ?? []).find((g) => g.key === x.herb);
                    const q = x.occupation !== 'occupied' ? grassQuality(f, x.rest_days) : null;
                    return f ? <small className="pt-grass"> · 🌿 {forageName(f, lang)}{q ? ` · ${t(`gr_zone.${q.zone}`)} (${fmtUfl(q.ufl, lang)} UFL)` : ''}</small> : null;
                  })()}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="small muted" style={{ margin: 0 }}>{t('pz_rest_ref', { min: REST_REF.min, max: REST_REF.max })}</p>

        {canWrite && (
          <div className="lt-actions stack-sm">
            <h3 className="lt-h">{t('pz_move_title')}</h3>
            {best && <p className="small" style={{ margin: 0 }}>💡 {t('pz_suggest', { name: best.name, n: best.rest_days ?? '—' })}</p>}
            <div className="row wrap">
              {free.length > 0 && (
                <Field label={t('pz_to')}>
                  <select value={target} onChange={(e) => setTarget(e.target.value)}>
                    {free.map((x) => <option key={x.id} value={x.id}>{x.name}{x.rest_days !== null ? ` · ${t('pz_rest_days', { n: x.rest_days })}` : ` · ${t(`occ.${x.occupation}`)}`}</option>)}
                  </select>
                </Field>
              )}
              <Field label={t('date')}><input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} /></Field>
            </div>
            <div className="row wrap">
              {free.length > 0 && <button type="button" className="btn primary" disabled={move.busy || !target} onClick={() => move.run()}>🔄 {t('pz_move')}</button>}
              <button type="button" className="btn" disabled={back.busy} onClick={() => back.run()}>🏠 {t('pz_back')}</button>
            </div>
            <p className="small muted" style={{ margin: 0 }}>{t('pz_move_help')}</p>
            <ErrorMsg error={move.error || back.error} />
          </div>
        )}

        <div className={`lt-risks${bad || wet ? ' warn' : ''}`}>
          <h3 className="lt-h">⚠️ {t('pz_risks_title')}</h3>
          <ul>{PASTURE_RISKS.map((k) => <li key={k}><b>{t(`pz_risk.${k}`)}</b> — {t(`pz_risk_d.${k}`)}</li>)}</ul>
          {para.data?.date && (
            <p className="small" style={{ margin: '0 0 .3rem' }}>
              🩺 {t('pz_para_last', { date: d(para.data.date), treat: para.data.counts?.treat ?? 0, watch: para.data.counts?.watch ?? 0 })}
              {(para.data.herd?.ovine?.alert || para.data.herd?.caprine?.alert) && <b> · {t('pz_para_alert')}</b>}
              {para.data.next_date && ` · ${t('pz_para_next', { date: d(para.data.next_date) })}`}
            </p>
          )}
          <p className="small" style={{ margin: '0 0 .3rem' }}><Link to="/parasitisme">{t('pz_para_link')} →</Link></p>
          <p className="small muted" style={{ margin: 0 }}>{t('lt_risks_note')}</p>
        </div>
      </div>
    </Modal>
  );
}
