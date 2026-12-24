import { useState } from 'react';
import { put } from '../api';
import { useApp } from '../state';
import { ErrorMsg, Modal, useLoad, useSubmit } from './ui';
import { grassQuality, smallOk, fmtUfl, type Forage, type GrassQ } from '../lib/grass';
import { HERB_PHOTOS } from '../lib/herbPhotos';

export type ParcelRow = {
  id: string; name: string; area_ha: number | string | null; occupation: 'free' | 'occupied' | 'rest'; rest_since: string | null;
  rest_days: number | null; lot_id: string | null; lot_name: string | null; notes: string | null; herb: string | null;
};

export const useForages = () => useLoad<Forage[]>('/ref/forages');
export const forageName = (f: Forage | null | undefined, lang: string) => (f ? (lang === 'en' ? f.name_en : f.name_fr) : '');

/** Pastille « zone · classe » et valeurs d'une herbe estimée. */
/** Photo d'une herbe, avec son auteur et sa licence (Wikimedia Commons). */
export function HerbPhoto({ k, alt }: { k: string; alt: string }) {
  const { t } = useApp();
  const [big, setBig] = useState(false);
  const p = HERB_PHOTOS[k];
  if (!p) return null;
  return (
    <figure className="gr-photo">
      <button type="button" className={big ? 'big' : ''} onClick={() => setBig((b) => !b)} aria-label={t(big ? 'gr_photo_small' : 'gr_photo_big')}>
        <img src={p.src} alt={alt} loading="lazy" width={640} height={480} />
      </button>
      <figcaption>{t('gr_photo_by', { by: p.by, lic: p.lic })}{p.where ? ` · ${p.where}` : ''}</figcaption>
    </figure>
  );
}
export const HerbThumb = ({ k }: { k: string | null | undefined }) => (k && HERB_PHOTOS[k] ? <img className="gr-thumb" src={HERB_PHOTOS[k].src} alt="" loading="lazy" width={64} height={64} /> : null);
export function HerbLook({ f }: { f: Forage }) {
  const { t, lang } = useApp();
  const look = lang === 'en' ? f.look_en : f.look_fr;
  if (!look?.length) return null;
  return (
    <div className="gr-look">
      <b>{t('gr_look')}</b>
      <ul className="gr-facts">{look.map((x) => <li key={x}>{x}</li>)}</ul>
    </div>
  );
}

export function GrassTag({ q }: { q: GrassQ }) {
  const { t } = useApp();
  return <span className={`gr-tag ${q.zone}`}>{t(`gr_zone.${q.zone}`)}{q.zone !== 'young' ? ` · ${t('gr_cls', { n: q.cls })}` : ''}</span>;
}
export function grassVals(q: GrassQ, t: (k: string, p?: any) => string, lang: string) {
  return t(q.zone === 'young' ? 'gr_vals_min' : 'gr_vals', { ufl: fmtUfl(q.ufl, lang), mat: q.mat });
}

/** Fiche parcelle : herbe, qualité selon les jours de repousse (curseur), charge du passage et repères de la source. */
export function ParcelSheet({ parcel, forages, farmId, canWrite, onClose, onChanged, onEdit }: {
  parcel: ParcelRow; forages: Forage[]; farmId: string; canWrite: boolean; onClose: () => void; onChanged: () => void; onEdit: () => void;
}) {
  const { t, num, lang } = useApp();
  const en = lang === 'en';
  const [herb, setHerb] = useState<string | null>(parcel.herb);
  const [picking, setPicking] = useState(false);
  const f = forages.find((x) => x.key === herb) ?? null;
  const today = parcel.occupation !== 'occupied' ? parcel.rest_days : null;
  const [days, setDays] = useState<number>(today ?? 28);
  const q = grassQuality(f, days);
  const graze = useLoad<{ pass: any }>(`/farms/${farmId}/parcels/${parcel.id}/grazing`);
  const save = useSubmit(async (k: string | null) => { await put(`/farms/${farmId}/parcels/${parcel.id}/herb`, { herb: k }); setHerb(k); onChanged(); });
  const g = graze.data?.pass;
  const passLine = (() => {
    if (!g) return t('gr_pass_none');
    const parts = [g.kg_ha !== null ? t('gr_pass_kg', { kg: num(g.kg_ha, 0) }) : '', g.heads_ha !== null ? t('gr_pass_heads_ha', { n: num(g.heads_ha, 1) }) : '', g.days ? t('gr_pass_days', { n: g.days }) : ''].join('');
    return t(g.current ? 'gr_pass_now' : 'gr_pass_last', { lot: g.lot_name ?? '—', heads: g.heads, rest: parts });
  })();
  if (picking) return <HerbPicker parcelName={parcel.name} forages={forages} value={herb} busy={save.busy}
    onClose={() => setPicking(false)} onSave={async (k) => { if (await save.run(k)) setPicking(false); }} />;
  const wl = f?.points ? f.points.map((x, i) => (i === f.points!.length - 1 && x.w >= 12 ? t('gr_weeks_more', { n: x.w }) : String(x.w))) : [];
  const weeks = wl.length > 1 ? `${wl.slice(0, -1).join(', ')} ${t('gr_and')} ${wl[wl.length - 1]}` : wl.join('');
  return (
    <Modal title={parcel.name} onClose={onClose}>
      <div className="stack-sm gr-sheet">
        <p className="small muted" style={{ margin: 0 }}>
          {parcel.area_ha !== null ? `${num(Number(parcel.area_ha), 2)} ha · ` : ''}
          {parcel.occupation === 'occupied' ? t('gr_on_lot_nod', { lot: parcel.lot_name ?? t('occ.occupied') }) : parcel.rest_days !== null ? t('gr_regrowth', { n: parcel.rest_days }) : t(`occ.${parcel.occupation}`)}
        </p>

        <section className="gr-box">
          <label className="gr-h" htmlFor="gr-herb">{t('gr_herb_label')}</label>
          <select id="gr-herb" value={herb ?? ''} disabled={!canWrite || save.busy} onChange={(e) => save.run(e.target.value || null)}>
            <option value="">{t('gr_herb_none')}</option>
            {forages.map((x) => <option key={x.key} value={x.key}>{forageName(x, lang)} ({x.latin})</option>)}
          </select>
          {f && <HerbPhoto k={f.key} alt={forageName(f, lang)} />}
          {f && <div className="row wrap gr-chips">
            <span className={`gr-chip ${smallOk(f) ? 'ok' : 'warn'}`}>{t('gr_small', { v: t(`gr_small.${f.small}`) })}</span>
            {f.dry && <span className="gr-chip">{t('gr_dry', { v: t(`gr_lvl.${f.dry}`) })}</span>}
            {f.wet && <span className="gr-chip">{t('gr_wet', { v: t(`gr_lvl.${f.wet}`) })}</span>}
          </div>}
          {canWrite && <button type="button" className="btn ghost small gr-link" onClick={() => setPicking(true)}>{t(f ? 'gr_see_card' : 'gr_choose')} →</button>}
          <ErrorMsg error={save.error} />
        </section>

        {f && (f.points ? (
          <section className="gr-box">
            <div className="row between nowrap"><b className="gr-h">{t('gr_quality')}</b>{today !== null && <span className="small muted">{t('gr_today_days', { n: today })}</span>}</div>
            <label className="small" htmlFor="gr-days">{t('gr_days_label')} : <b className="gr-days">{t('gr_days_v', { n: days })}</b></label>
            <input id="gr-days" type="range" min={7} max={100} step={1} value={days} onChange={(e) => setDays(Number(e.target.value))} />
            <div className="gr-bands" aria-hidden="true"><span>{t('gr_band_peak')}</span><span /><span>{t('gr_band_old')}</span></div>
            {q && <>
              <div className="gr-stats">
                <div><b>{fmtUfl(q.ufl, lang)}</b>{t('gr_ufl_dm')}</div>
                <div><b>{q.mat} g</b>{t('gr_mat_dm')}</div>
                <div><b>{t('gr_cls', { n: q.cls })}</b>{t(`gr_cls.${q.cls}`)}</div>
              </div>
              <p className={`gr-verdict ${q.zone}`}>{t(`gr_v.${q.zone}`)}</p>
            </>}
            <small className="muted">{t('gr_q_note', { weeks })}</small>
          </section>
        ) : <p className="small muted gr-box">{t('gr_no_values')}</p>)}

        <section className="gr-box">
          <b className="gr-h">{t('gr_charge')}</b>
          <p className="small" style={{ margin: 0 }}>{graze.loading ? '…' : passLine}</p>
          {g && g.live_kg === null && <small className="muted">{t('gr_pass_noweight')}</small>}
          {g && g.live_kg !== null && g.weighed < g.heads && <small className="muted">{t('gr_pass_weighed', { a: g.weighed, b: g.heads })}</small>}
          {f && (en ? f.load_en : f.load_fr) && <p className="gr-ref">{en ? f.load_en : f.load_fr}</p>}
          {f && (en ? f.rhythm_en : f.rhythm_fr) && <p className="gr-ref">{en ? f.rhythm_en : f.rhythm_fr}</p>}
          <small className="muted">{t('gr_charge_note')}</small>
        </section>

        {canWrite && <button type="button" className="btn" onClick={onEdit}>✏️ {t('gr_edit')}</button>}
      </div>
    </Modal>
  );
}

/** Choisir l'herbe : liste avec l'étiquette « petits ruminants » et la carte de l'herbe sélectionnée. */
export function HerbPicker({ parcelName, forages, value, busy, onClose, onSave }: {
  parcelName: string; forages: Forage[]; value: string | null; busy: boolean; onClose: () => void; onSave: (k: string | null) => void;
}) {
  const { t, lang } = useApp();
  const en = lang === 'en';
  const [sel, setSel] = useState<string>(value ?? 'none');
  const f = forages.find((x) => x.key === sel) ?? null;
  const tagOf = (x: Forage | null) => (x ? x.small : 'none');
  const okOf = (x: Forage | null) => !!x && smallOk(x);
  const opts: (Forage | null)[] = [...forages, null];
  const facts = f ? (en ? f.facts_en : f.facts_fr) : [t('gr_none_fact')];
  const warn = f ? (en ? f.warn_en : f.warn_fr) : null;
  return (
    <Modal title={t('gr_pick_title', { name: parcelName })} onClose={onClose}>
      <div className="stack-sm">
        <p className="small muted" style={{ margin: 0 }}>{t('gr_pick_sub')}</p>
        <div role="radiogroup" aria-label={t('gr_herb_label')} className="gr-pick">
          {opts.map((x) => {
            const k = x?.key ?? 'none', on = sel === k, tag = tagOf(x);
            return (
              <button key={k} type="button" role="radio" aria-checked={on} className={on ? 'on' : ''} onClick={() => setSel(k)}>
                <HerbThumb k={x?.key} />
                <span className="gr-pick-n"><b>{x ? forageName(x, lang) : t('gr_herb_none')}</b>{x && <i>{x.latin}</i>}</span>
                <span className={`gr-chip ${okOf(x) ? 'ok' : tag === 'no' || tag === 'not_recommended' ? 'warn' : ''}`}>{t(`gr_tag_small.${tag}`)}</span>
              </button>
            );
          })}
        </div>
        <section className="gr-box" aria-live="polite">
          <b className="gr-h">{f ? forageName(f, lang) : t('gr_herb_none')}</b>
          {f && <HerbPhoto key={f.key} k={f.key} alt={forageName(f, lang)} />}
          {f && <HerbLook f={f} />}
          {f && <b>{t('gr_good_to_know')}</b>}
          <ul className="gr-facts">{facts.map((x) => <li key={x}>{x}</li>)}</ul>
          {warn && <p className="gr-verdict declining">{warn}</p>}
          <small className="muted">{t('gr_source')}</small>
        </section>
        <button type="button" className="btn primary big" disabled={busy} onClick={() => onSave(sel === 'none' ? null : sel)}>
          {t('gr_save_herb', { name: f ? forageName(f, lang) : t('gr_herb_none') })}
        </button>
      </div>
    </Modal>
  );
}
