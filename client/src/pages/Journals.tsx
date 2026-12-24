import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { del, post, put, todayIso } from '../api';
import { useApp } from '../state';
import { Gestations, estimateLambing } from '../components/Gestations';
import { ParcelSheet, GrassTag, HerbThumb, grassVals, useForages, forageName, type ParcelRow } from '../components/GrassSheet';
import { grassQuality, gaugePos, smallOk, fmtUfl } from '../lib/grass';
import { Card, ErrorMsg, Field, Notice, numOrNull, strOrNull, useLoad, useSubmit, downloadUrl, Badge } from '../components/ui';

function AnimalSelect({ value, onChange, sex, required, label }: { value: string; onChange: (v: string) => void; sex?: 'M' | 'F'; required?: boolean; label: string }) {
  const { farm } = useApp();
  const list = useLoad<any[]>(farm ? `/farms/${farm.id}/animals` : null);
  return (
    <Field label={label} required={required}>
      <select value={value} required={required} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {(list.data ?? []).filter((a) => !sex || a.sex === sex).map((a) => <option key={a.id} value={a.id}>{a.internal_id}{a.name ? ` — ${a.name}` : ''}</option>)}
      </select>
    </Field>
  );
}

const canWrite = (role?: string) => role === 'owner' || role === 'collaborator';

// ---------------- Santé ----------------
// ---------------- Reproduction ----------------
export function Repro() {
  const { t, farm, d } = useApp();
  const [params] = useSearchParams();
  const list = useLoad<any[]>(farm ? `/farms/${farm.id}/repro` : null);
  const animals = useLoad<any[]>(farm ? `/farms/${farm.id}/animals` : null);
  const [ewes, setEwes] = useState<Set<string>>(new Set(params.get('ewe') ? [params.get('ewe')!] : []));
  const init = { ewe_id: params.get('ewe') ?? '', type: 'mating', date: todayIso(), end_date: '', observed_date: '', ram_id: '', result: '', born_alive: '', born_dead: '', weaned: '', note: '' };
  const [f, setF] = useState(init);
  const [gKey, setGKey] = useState(0);
  const s = useSubmit(async () => {
    const targets = f.type === 'mating' ? [...ewes] : [f.ewe_id];
    for (const ewe of targets) {
      await post(`/farms/${farm!.id}/repro`, { ewe_id: ewe, type: f.type, date: f.date, end_date: f.type === 'mating' ? strOrNull(f.end_date) : null, observed_date: f.type === 'mating' && ewes.size === 1 ? strOrNull(f.observed_date) : null, ram_id: f.type === 'mating' ? strOrNull(f.ram_id) : null, result: strOrNull(f.result),
        born_alive: f.type === 'lambing' ? numOrNull(f.born_alive) : null, born_dead: f.type === 'lambing' ? numOrNull(f.born_dead) : null, weaned: f.type === 'weaning' ? numOrNull(f.weaned) : null, note: strOrNull(f.note) });
    }
    setF({ ...init, ewe_id: '' }); setEwes(new Set()); list.reload(); setGKey((k) => k + 1);
  });
  const est = f.type === 'mating' ? estimateLambing(f.date, f.end_date, ewes.size === 1 ? f.observed_date : null) : null;
  const females = (animals.data ?? []).filter((a) => a.sex === 'F' && a.status === 'active');
  const toggleEwe = (id: string) => { const n = new Set(ewes); n.has(id) ? n.delete(id) : n.add(id); setEwes(n); };
  const rm = useSubmit(async (id: string) => { await del(`/farms/${farm!.id}/repro/${id}`); list.reload(); });
  if (!farm) return null;
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="stack">
      <div className="row between wrap"><div className="row"><Link className="btn ghost small" to="/repro" aria-label={t('back')}>‹</Link><h1 style={{ margin: 0 }}>📋 {t('rh_journal')}</h1></div><div className="row wrap"><Link className="btn" to="/repro/protocole">{t('rp_link')}</Link><button className="btn" onClick={() => downloadUrl(`/api/farms/${farm.id}/export/repro.csv`)}>{t('export_csv')}</button></div></div>
      {canWrite(farm.role) && (
        <Card>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
            <div className="grid3">
              {f.type !== 'mating' && <AnimalSelect label={t('ewe')} sex="F" required value={f.ewe_id} onChange={(v) => setF({ ...f, ewe_id: v })} />}
              <Field label={t('repro_type')}><select value={f.type} onChange={up('type')}>{['mating', 'pregnancy_check', 'lambing', 'weaning', 'abortion'].map((x) => <option key={x} value={x}>{t(`rtype.${x}`)}</option>)}</select></Field>
              <Field label={f.type === 'mating' ? t('lutte_start') : t('date')} required><input type="date" required max={todayIso()} value={f.date} onChange={up('date')} /></Field>
              {f.type === 'mating' && <Field label={t('lutte_end')} hint={t('lutte_end_hint')}><input type="date" min={f.date} value={f.end_date} onChange={up('end_date')} /></Field>}
              {f.type === 'mating' && ewes.size <= 1 && <Field label={t('lutte_observed')} hint={t('lutte_observed_hint')}><input type="date" min={f.date} max={f.end_date && f.end_date < todayIso() ? f.end_date : todayIso()} value={f.observed_date} onChange={up('observed_date')} /></Field>}
              {f.type === 'mating' && <AnimalSelect label={t('ram')} sex="M" value={f.ram_id} onChange={(v) => setF({ ...f, ram_id: v })} />}
              {f.type === 'lambing' && <>
                <Field label={t('born_alive')} required><input type="number" required min={0} max={8} value={f.born_alive} onChange={up('born_alive')} /></Field>
                <Field label={t('born_dead')}><input type="number" min={0} max={8} value={f.born_dead} onChange={up('born_dead')} /></Field>
              </>}
              {f.type === 'weaning' && <Field label={t('weaned')} required><input type="number" required min={0} max={8} value={f.weaned} onChange={up('weaned')} /></Field>}
              <Field label={t('result')}><input value={f.result} onChange={up('result')} /></Field>
              <Field label={t('note')}><input value={f.note} onChange={up('note')} /></Field>
            </div>
            {f.type === 'mating' && (
              <div>
                <div className="row between"><span className="field-label">{t('lutte_ewes', { n: ewes.size })} *</span>
                  <span className="row"><button type="button" className="btn ghost small" onClick={() => setEwes(new Set(females.map((a) => a.id)))}>{t('all')}</button><button type="button" className="btn ghost small" onClick={() => setEwes(new Set())}>{t('none_lbl')}</button></span></div>
                <div className="pick-grid">{females.map((a) => (
                  <label key={a.id} className={`pick ${ewes.has(a.id) ? 'on' : ''}`}><input type="checkbox" checked={ewes.has(a.id)} onChange={() => toggleEwe(a.id)} />{a.name ?? a.internal_id}<small>{a.official_id ?? a.internal_id}</small></label>
                ))}</div>
              </div>
            )}
            {f.type === 'mating' && ewes.size > 1 && <p className="small muted" style={{ margin: 0 }}>{t('lutte_observed_many')}</p>}
            {est && <div className="decision none"><b>{t('lutte_estimate', { date: d(est.expected) })}</b><small>{t('lutte_estimate_window', { a: d(est.earliest), b: d(est.latest) })}</small></div>}
            <ErrorMsg error={s.error} />
            <button className="btn primary" disabled={s.busy || (f.type === 'mating' && !ewes.size)}>{f.type === 'mating' ? t('lutte_save', { n: ewes.size }) : t('add')}</button>
          </form>
        </Card>
      )}
      <Gestations key={gKey} onChange={list.reload} />
      <ErrorMsg error={rm.error || list.error} />
      <div className="table-wrap"><table className="table">
        <thead><tr><th>{t('date')}</th><th>{t('ewe')}</th><th>{t('repro_type')}</th><th>{t('ram')}</th><th className="num">{t('born_alive')}</th><th className="num">{t('born_dead')}</th><th className="num">{t('weaned')}</th><th>{t('result')}</th>{canWrite(farm.role) && <th />}</tr></thead>
        <tbody>{(list.data ?? []).map((x) => (
          <tr key={x.id}><td>{d(x.date)}{x.end_date ? ` → ${d(x.end_date)}` : ''}{x.observed_date ? <div className="small muted">{t('gest_observed', { a: d(x.observed_date) })}</div> : null}</td><td><Link to={`/herd/${x.ewe_id}`}>{x.ewe_internal_id}</Link></td><td>{t(`rtype.${x.type}`)}{x.derived ? <div className="small muted" title={t('derived_lambing_help')}>{t('derived_lambing', { names: x.note ?? '' })}</div> : null}</td><td>{x.ram_internal_id ?? ''}</td>
            <td className="num">{x.born_alive ?? ''}</td><td className="num">{x.born_dead ?? ''}</td><td className="num">{x.weaned ?? ''}</td><td>{x.result ?? ''}</td>
            {canWrite(farm.role) && <td>{x.derived ? null : <button className="btn small ghost" onClick={() => window.confirm(t('delete') + ' ?') && rm.run(x.id)}>✕</button>}</td>}</tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}

// ---------------- Lots & parcelles ----------------
export function Parcels() {
  const { t, farm, num, lang } = useApp();
  const lots = useLoad<any[]>(farm ? `/farms/${farm.id}/lots` : null);
  const parcels = useLoad<ParcelRow[]>(farm ? `/farms/${farm.id}/parcels` : null);
  const forages = useForages();
  const [lot, setLot] = useState({ name: '', conduct_system: '' });
  const pInit = { id: '', name: '', area_ha: '', occupation: 'free', rest_since: '', lot_id: '', notes: '', herb: '' };
  const [p, setP] = useState(pInit);
  const [open, setOpen] = useState<string | null>(null);
  const sl = useSubmit(async () => { await post(`/farms/${farm!.id}/lots`, { name: lot.name, conduct_system: strOrNull(lot.conduct_system) }); setLot({ name: '', conduct_system: '' }); lots.reload(); });
  const rl = useSubmit(async (id: string) => { await del(`/farms/${farm!.id}/lots/${id}`); lots.reload(); parcels.reload(); });
  const sp = useSubmit(async () => {
    const body = { name: p.name, area_ha: numOrNull(p.area_ha), occupation: p.occupation, rest_since: p.occupation === 'rest' ? strOrNull(p.rest_since) : null, lot_id: p.occupation === 'occupied' ? strOrNull(p.lot_id) : null, notes: strOrNull(p.notes), herb: p.herb || null };
    if (p.id) await put(`/farms/${farm!.id}/parcels/${p.id}`, body); else await post(`/farms/${farm!.id}/parcels`, body);
    setP(pInit); parcels.reload();
  });
  const rp = useSubmit(async (id: string) => { await del(`/farms/${farm!.id}/parcels/${id}`); setP(pInit); parcels.reload(); });
  if (!farm) return null;
  const w = canWrite(farm.role);
  const upP = (k: keyof typeof p) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setP({ ...p, [k]: e.target.value });
  const F = forages.data ?? [];
  const fOf = (x: ParcelRow) => F.find((f) => f.key === x.herb) ?? null;
  const qOf = (x: ParcelRow) => (x.occupation !== 'occupied' ? grassQuality(fOf(x), x.rest_days) : null);
  const list = parcels.data ?? [];
  // l'herbe la plus riche : parcelles au repos avec une herbe estimée, la plus grande énergie (puis protéines)
  const best = list.map((x) => ({ x, q: qOf(x) })).filter((r) => r.q && r.q.zone !== 'young')
    .sort((a, b) => b.q!.ufl - a.q!.ufl || b.q!.mat - a.q!.mat)[0] ?? null;
  const cur = list.find((x) => x.id === open) ?? null;
  const edit = (x: ParcelRow) => { setOpen(null); setP({ id: x.id, name: x.name, area_ha: x.area_ha === null ? '' : String(x.area_ha), occupation: x.occupation, rest_since: x.rest_since ? String(x.rest_since).slice(0, 10) : '', lot_id: x.lot_id ?? '', notes: x.notes ?? '', herb: x.herb ?? '' }); setTimeout(() => document.getElementById('parcel-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0); };
  return (
    <div className="stack">
      <h1>{t('nav_parcels')}</h1>
      {best && (
        <section className="gr-hero" aria-labelledby="gr-hero-h">
          <span className="small">{t('gr_today_title')}</span>
          <b id="gr-hero-h" className="gr-hero-h">{t('gr_best', { name: best.x.name, herb: forageName(fOf(best.x), lang).toLowerCase(), n: best.q!.days })}</b>
          <div className="gr-hero-stats">
            <div><b>{fmtUfl(best.q!.ufl, lang)}</b>{t('gr_ufl_dm')}</div>
            <div><b>{best.q!.mat} g</b>{t('gr_mat_dm')}</div>
            <div><b>{t('gr_cls', { n: best.q!.cls })}</b>{t(`gr_cls.${best.q!.cls}`)}</div>
          </div>
          <small>{t('gr_hero_note')}</small>
        </section>
      )}
      <section className="stack-sm" aria-labelledby="gr-all">
        <h2 id="gr-all" className="gr-sec">{t('gr_all')}</h2>
        {list.length === 0 && !parcels.loading && <p className="small muted">{t('pz_no_parcels')}</p>}
        {list.map((x) => {
          const f = fOf(x), q = qOf(x);
          return (
            <button key={x.id} type="button" className="gr-card" data-testid="parcel-card" onClick={() => setOpen(x.id)}>
              <span className="row between nowrap"><b className="gr-name">{x.name}</b>{x.area_ha !== null && <small className="muted">{num(Number(x.area_ha), 2)} ha</small>}</span>
              <span className="gr-line">{f ? <HerbThumb k={f.key} /> : '🌿'} <b>{f ? forageName(f, lang) : t('gr_no_herb')}</b> · {x.occupation === 'occupied' ? t('gr_on_lot_nod', { lot: x.lot_name ?? t('occ.occupied') }) : x.rest_days !== null ? t('gr_regrowth', { n: x.rest_days }) : t(`occ.${x.occupation}`)}</span>
              {q && <>
                <span className="gr-gauge" aria-hidden="true"><i style={{ left: `${gaugePos(q.days)}%` }} /></span>
                <span className="row between nowrap small"><GrassTag q={q} /><span>{grassVals(q, t, lang)}</span></span>
              </>}
              {!f && <span className="gr-ask">{t('gr_pick_herb')} →</span>}
              {f && !smallOk(f) && f.small !== 'cut' && (lang === 'en' ? f.warn_en : f.warn_fr) && <span className="gr-warn">{lang === 'en' ? f.warn_en : f.warn_fr}</span>}
            </button>
          );
        })}
        <p className="small muted" style={{ margin: 0 }}>{t('gr_ref_note')}</p>
      </section>
      {cur && <ParcelSheet key={cur.id} parcel={cur} forages={F} farmId={farm.id} canWrite={w} onClose={() => setOpen(null)} onChanged={() => parcels.reload()} onEdit={() => edit(cur)} />}
      <div className="grid2">
        {w && <Card title={p.id ? `${t('edit')} — ${p.name}` : t('gr_add')}>
          <form id="parcel-form" className="stack" onSubmit={(e) => { e.preventDefault(); sp.run(); }}>
            <div className="grid2">
              <Field label={t('parcel_name')} required><input required value={p.name} onChange={upP('name')} /></Field>
              <Field label={t('area_ha')}><input type="number" step="0.001" min="0" value={p.area_ha} onChange={upP('area_ha')} /></Field>
              <Field label={t('gr_herb_label')}><select value={p.herb} onChange={upP('herb')}><option value="">{t('gr_herb_none')}</option>{F.map((f) => <option key={f.key} value={f.key}>{forageName(f, lang)}</option>)}</select></Field>
              <Field label={t('occupation')}><select value={p.occupation} onChange={upP('occupation')}>{['free', 'occupied', 'rest'].map((x) => <option key={x} value={x}>{t(`occ.${x}`)}</option>)}</select></Field>
              {p.occupation === 'rest' && <Field label={t('rest_since')}><input type="date" value={p.rest_since} onChange={upP('rest_since')} /></Field>}
              {p.occupation === 'occupied' && <Field label={t('lot')}><select value={p.lot_id} onChange={upP('lot_id')}><option value="">—</option>{(lots.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>}
            </div>
            <Field label={t('notes')}><input value={p.notes} onChange={upP('notes')} /></Field>
            <ErrorMsg error={sp.error || rp.error} />
            <div className="row wrap"><button className="btn primary" disabled={sp.busy}>{t('save')}</button>
              {p.id && <button type="button" className="btn" onClick={() => setP(pInit)}>{t('cancel')}</button>}
              {p.id && <button type="button" className="btn ghost" onClick={() => window.confirm(t('delete') + ' ?') && rp.run(p.id)}>✕ {t('delete')}</button>}</div>
          </form>
        </Card>}
        <Card title={t('lots')}>
          {w && <form className="row wrap" onSubmit={(e) => { e.preventDefault(); sl.run(); }}>
            <input required placeholder={t('lot_name')} aria-label={t('lot_name')} value={lot.name} onChange={(e) => setLot({ ...lot, name: e.target.value })} />
            <input placeholder={t('conduct_system')} aria-label={t('conduct_system')} value={lot.conduct_system} onChange={(e) => setLot({ ...lot, conduct_system: e.target.value })} />
            <button className="btn primary" disabled={sl.busy}>{t('add')}</button>
          </form>}
          <ErrorMsg error={sl.error || rl.error} />
          <ul className="list">{(lots.data ?? []).map((l) => <li key={l.id} className="row between"><span><strong>{l.name}</strong>{l.conduct_system ? ` · ${l.conduct_system}` : ''} · {l.animals} {t('animals_count').toLowerCase()}</span>{w && <button className="btn small ghost" onClick={() => window.confirm(t('delete') + ' ?') && rl.run(l.id)}>✕</button>}</li>)}</ul>
        </Card>
      </div>
    </div>
  );
}
