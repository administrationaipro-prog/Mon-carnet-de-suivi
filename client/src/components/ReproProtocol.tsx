import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state';
import { Card, Notice } from './ui';

export const PHASES = ['prep', 'mating', 'early', 'mid', 'late', 'lactation'] as const;

const SOURCES: [string, string][] = [
  ['Réussir Pâtre — Un flushing surtout sur les brebis maigres', 'https://www.reussir.fr/patre/un-flushing-surtout-sur-les-brebis-maigres'],
  ['Chambre d’agriculture de la Creuse — Lettre technique ovine n° 51', 'https://creuse.chambre-agriculture.fr/fileadmin/user_upload/Nouvelle-Aquitaine/098_Inst-Creuse/PDF/ELEVAGE/elevage_ovin/lettre-technique-51.pdf'],
  ['CIIRPO / Chambre d’agriculture de Haute-Loire — Fin de gestation', 'https://haute-loire.chambre-agriculture.fr/fileadmin/user_upload/Auvergne-Rhone-Alpes/121_Extr-Haute-Loire_img/%C3%A9levage/2018/chroniques_ovines/chroniques_ovines/semaine_2-2023_CIIRPO_fin_gestation.pdf'],
  ['Ontario (MAAARO) — Alimentation du troupeau de brebis', 'https://www.ontario.ca/fr/page/alimentation-du-troupeau-de-brebis'],
  ['Penn State Extension — Body condition scoring and nutrition throughout pregnancy', 'https://extension.psu.edu/monitor-body-condition-scoring-and-nutrition-throughout-pregnancy'],
  ['Ohio State University — Sheep Team', 'https://u.osu.edu/sheep/?p=2388'],
  ['EMA — Albendazole, référé article 82 (contre-indication début de gestation)', 'https://www.ema.europa.eu/fr/documents/referral/albendazole-article-82-referral-annex-i-ii-iii_fr.pdf'],
];

const lines = (s: string) => s.split('|').filter(Boolean);

/** Conseils d'une phase : alimentation + parasitisme. */
export function PhaseAdvice({ phase }: { phase: string }) {
  const { t } = useApp();
  return (
    <div className="grid2">
      <div><h4 style={{ margin: '0 0 .3rem' }}>{t('rp_feed')}</h4><ul className="small" style={{ margin: 0, paddingLeft: '1.1rem' }}>{lines(t(`rpf.${phase}`)).map((l, i) => <li key={i}>{l}</li>)}</ul></div>
      <div><h4 style={{ margin: '0 0 .3rem' }}>{t('rp_parasite')}</h4><ul className="small" style={{ margin: 0, paddingLeft: '1.1rem' }}>{lines(t(`rpp.${phase}`)).map((l, i) => <li key={i}>{l}</li>)}</ul></div>
    </div>
  );
}

/** Calendrier daté d'une lutte : phases, phase en cours mise en avant. */
export function ProtocolTimeline({ g }: { g: any }) {
  const { t, d } = useApp();
  const [open, setOpen] = useState(false);
  const list: any[] = g.phases ?? [];
  if (!list.length) return null;
  const cur = g.phase as string | null;
  return (
    <div className="stack-sm">
      <div className="row between small">
        <span>{cur ? <><span className="chip info">{t(`rph.${cur}`)}</span></> : null}</span>
        <button type="button" className="btn small ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('rp_hide') : t('rp_show')}</button>
      </div>
      {open && (
        <div className="stack-sm rp-box">
          <ol className="rp-steps">{list.map((p) => (
            <li key={p.key} className={p.key === cur ? 'on' : p.to < new Date().toISOString().slice(0, 10) ? 'done' : ''}>
              <b>{t(`rph.${p.key}`)}</b> <span className="muted">{d(p.from)} → {d(p.to)}</span>{p.key === cur && <span className="chip ok" style={{ marginLeft: '.4rem' }}>{t('rp_now')}</span>}
            </li>
          ))}</ol>
          {g.parasite_check && <p className="small" style={{ margin: 0 }}>🔬 {t('rp_parasite_window', { a: d(g.parasite_check.from), b: d(g.parasite_check.to) })}</p>}
          {cur && <PhaseAdvice phase={cur} />}
          <p className="small muted" style={{ margin: 0 }}>{t('rp_disclaimer')} <Link to="/repro/protocole">{t('rp_link')}</Link></p>
        </div>
      )}
    </div>
  );
}

/** Page guide : protocole complet, phase par phase. */
export function ReproProtocolPage() {
  const { t } = useApp();
  return (
    <div className="stack">
      <div className="row between"><h1>{t('rp_title')}</h1><Link className="btn small" to="/repro">← {t('nav_repro')}</Link></div>
      <p>{t('rp_intro')}</p>
      <Notice kind="warn">{t('rp_disclaimer')}</Notice>
      {PHASES.map((p, i) => (
        <Card key={p} title={`${i + 1}. ${t(`rph.${p}`)}`}>
          <p className="small muted" style={{ marginTop: 0 }}>{t('rp_when')} : {t(`rpw.${p}`)}</p>
          <PhaseAdvice phase={p} />
        </Card>
      ))}
      <Card title={t('rp_sources')}>
        <ul className="small">{SOURCES.map(([l, u]) => <li key={u}><a href={u} target="_blank" rel="noopener noreferrer">{l}</a></li>)}</ul>
      </Card>
    </div>
  );
}
