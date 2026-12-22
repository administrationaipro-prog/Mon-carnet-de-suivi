import { Link } from 'react-router-dom';
import { useApp } from '../state';
import { Card, useLoad } from './ui';
import { FoodIcon } from '../pages/Feeding';

/**
 * « Sa ration du jour (estimée) » sur la fiche d'un animal : sa part de la ration du lot,
 * et, si la valeur nutritive des aliments est renseignée, l'énergie apportée face au besoin estimé.
 * Estimations descriptives d'après les références publiées : jamais un conseil.
 */
export function RationCard({ animalId, canWrite, onChooseLot }: { animalId: string; canWrite: boolean; onChooseLot?: () => void }) {
  const { t, farm, num, d } = useApp();
  const r = useLoad<any>(farm ? `/farms/${farm.id}/animals/${animalId}/ration` : null, [animalId]);
  const x = r.data;
  if (!x || x.status === 'inactive') return null;
  if (x.status === 'no_lot') return (
    <Card title={t('rc_title')}>
      <p className="muted" style={{ margin: 0 }}>{t('rc_status.no_lot')}</p>
      {canWrite && onChooseLot && <button type="button" className="btn small" style={{ marginTop: '.5rem' }} onClick={onChooseLot}>📁 {t('lp_choose')}</button>}
    </Card>
  );
  const kg = (v: number) => (v < 1 ? `${Math.round(v * 1000)} g` : `${num(v, v < 10 ? 2 : 1)} kg`);
  const week = (v: number) => (v * 7 < 1 ? `${Math.round(v * 7000)} g` : `${num(v * 7, 1)} kg`);
  const title = t('rc_title');
  const set = canWrite && <Link className="btn small" to="/feeding">{t('rc_set')}</Link>;
  if (x.status !== 'ok') {
    return (
      <Card title={title} actions={set}>
        <p className="muted" style={{ margin: 0 }}>{t(`rc_status.${x.status}`, { lot: x.lot.name })}</p>
      </Card>
    );
  }
  const p = x.profile;
  const age = p.age_days === null ? null : p.age_days < 70 ? t('rc_weeks', { n: Math.floor(p.age_days / 7) }) : p.age_days < 730 ? t('rc_months', { n: Math.round(p.age_days / 30.4) }) : null;
  const gs = p.gestation;
  const stage = gs && p.stage === 'pregnant' ? null : t(`rc_stage.${p.stage}`, { n: p.lactating_young });
  const n = x.nutrition;
  const level = n?.coverage_pct == null ? null : n.coverage_pct < 90 ? 'low' : n.coverage_pct <= 110 ? 'ok' : 'high';
  const weekly = x.items.filter((i: any) => i.kg || i.free_est_kg).slice(0, 2);
  return (
    <Card title={title} actions={set}>
      <div className="rc">
        <p className="muted small rc-who">
          {[`${t('lot')} ${x.lot.name}`, age, stage, `${num(p.weight, 1)} kg ${p.weight_estimated ? t('rc_w_est') : t('rc_w_real')}`].filter(Boolean).join(' · ')}
        </p>
        {gs && (
          <div className={`rc-gest ${gs.phase}`}>
            <b>🤰 {t(`rc_gest.${gs.phase}`)}{gs.litter ? ` · ${t(gs.litter >= 3 ? 'rh_litter_3' : 'rh_litter_n', { n: gs.litter })}` : ''}</b>
            <span>{t('rc_gest_due', { date: d(gs.expected), n: gs.days_left })}{gs.confirmed ? '' : ` · ${t('rc_gest_unconfirmed')}`}</span>
            <small>{t('rc_gest_extra', { u: num(gs.extra_ufl, 2) })}{gs.phase === 'early' ? ` ${t('rc_gest_none')}` : ''}{gs.litter ? '' : ` ${t('rc_gest_litter_unknown')}`}</small>
          </div>
        )}
        <ul className="rc-items">
          {x.items.map((i: any, k: number) => (
            <li key={k}>
              <span><FoodIcon food={i.food} size={18} /> {i.label}</span>
              <b>{i.free ? (i.free_est_kg ? `≈ ${kg(i.free_est_kg)}` : t('fd_free')) : i.kg ? `≈ ${kg(i.kg)}` : '0'}</b>
              <small className="muted">{i.free ? (i.free_est_kg ? t('rc_free_est') : '') : i.split === 'age' ? t('rc_by_age') : i.share_pct !== null ? t('rc_share', { p: num(i.share_pct, 0) }) : ''}</small>
            </li>
          ))}
        </ul>
        {weekly.length > 0 && (
          <div className="rc-week">
            {weekly.map((i: any, k: number) => <div key={k}><b>≈ {week(i.kg ?? i.free_est_kg)}</b><span>{t('rc_per_week', { food: i.label.toLowerCase() })}</span></div>)}
          </div>
        )}
        {x.dam && (
          <p className="small rc-dam">{t('rc_dam')} <Link to={`/herd/${x.dam.id}`}>{x.dam.internal_id}</Link> : {x.dam.items.map((i: any) => `${i.kg ? `≈ ${kg(i.kg)}` : t('fd_free')} ${i.label.toLowerCase()}`).join(' · ')}</p>
        )}
        {n ? (
          <div className="rc-nutri">
            <div className="rc-energy">
              <span>{t('rc_energy')}</span><b>≈ {num(n.ufl, 2)} UFL</b>
              {!n.with_milk && <><span>{t('rc_need')}</span><b>≈ {num(n.need_ufl, 2)} UFL</b></>}
            </div>
            {level && (
              <div className={`rc-cover ${level}`}>
                <span className="rc-bar"><i style={{ width: `${Math.min(100, (n.coverage_pct / 150) * 100)}%` }} /><em style={{ left: `${(100 / 150) * 100}%` }} /></span>
                <b>{n.coverage_pct} %</b> <span>{t(`rc_level.${level}`)}</span>
              </div>
            )}
            {n.mat_pct !== null && <p className="small" style={{ margin: 0 }}>{t('rc_protein', { p: num(n.mat_pct, 1), ref: n.mat_ref_pct })}</p>}
            {n.with_milk && <p className="small muted" style={{ margin: 0 }}>{t('rc_with_milk')}</p>}
            {!n.complete && <p className="small muted" style={{ margin: 0 }}>{t('rc_missing', { list: n.missing.join(', ') })}</p>}
            {n.estimated_free && <p className="small muted" style={{ margin: 0 }}>{t('rc_free_note')}</p>}
          </div>
        ) : <p className="small muted" style={{ margin: 0 }}>{t('rc_no_value')}</p>}
        <p className="small muted" style={{ margin: 0 }}>{t(gs ? 'rc_disclaimer_gest' : 'rc_disclaimer')}</p>
      </div>
    </Card>
  );
}
