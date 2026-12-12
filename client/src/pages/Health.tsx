import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { del, patch, post, put, todayIso } from '../api';
import { useApp } from '../state';
import { shrink } from '../photo';
import { useUndo } from '../components/Undo';
import { Badge, Card, ErrorMsg, Field, Modal, Notice, downloadUrl, numOrNull, strOrNull, useLoad, useSubmit } from '../components/ui';

type L = { fr: string; en: string };
type Catalog = {
  analyses: { code: string; group: string; species: ('ovine' | 'caprine')[]; label: L; hint: L; default?: boolean }[];
  dewormers: { code: string; family: string; label: string; targets: L; note?: L; brands?: string[] }[];
  families: Record<string, L>;
  supplements: { code: string; label: L; hint: L; days?: number; warn?: L }[];
  treatment_kinds: string[];
  notices?: { brand: string; kg_per_ml: number; route: L; meat_days: number }[];
  declaration?: { version: string; fr: string; en: string };
};

const canWrite = (role?: string) => role === 'owner' || role === 'collaborator';
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ANALYSIS_GROUPS = ['parasites', 'repro', 'chronic', 'udder', 'nutrition', 'diagnosis'];
const RECALL_PRESETS = [14, 21, 28, 42];
/** Molécule d'un nom commercial connu (« Cydectine 1 % » → moxidectine). */
const brandOf = (cat: Catalog | null | undefined, name: string) => {
  const n = name.trim().toLowerCase();
  return n.length < 3 ? undefined : cat?.dewormers.find((x) => (x.brands ?? []).some((b) => n.startsWith(b.toLowerCase())));
};
const molLabel = (x: { label: string; brands?: string[] }) => (x.brands?.length ? `${x.label} (${x.brands.join(', ')})` : x.label);

export function useHealthCatalog() {
  const { farm, lang } = useApp();
  const cat = useLoad<Catalog>(farm ? `/farms/${farm.id}/health/catalog` : null);
  const L = (x?: L) => (x ? x[lang as 'fr' | 'en'] ?? x.fr : '');
  return { cat: cat.data, L };
}

export function Health() {
  const { t, farm, d } = useApp();
  const undo = useUndo();
  const [params] = useSearchParams();
  const { cat, L } = useHealthCatalog();
  const list = useLoad<any[]>(farm ? `/farms/${farm.id}/health` : null);
  const prefs = useLoad<any>(farm ? `/farms/${farm.id}/health/prefs` : null);
  const recs = useLoad<any[]>(farm ? `/farms/${farm.id}/health/recommendations` : null);
  const init = { animal_id: params.get('animal') ?? '', date: todayIso(), type: 'observation', symptoms: '', diagnosis_status: 'none', diagnosis: '', analysis_type: '', analysis_custom: '', analysis_result: '',
    famacha: '', body_condition: '', treatment_kind: '', molecule: '', treatment: '', product: '', dose: '', duration_days: '', withdrawal_days: '', recall_date: '', followup_date: '', note: '', recommendation_id: '' };
  const [f, setF] = useState(init);
  const [photos, setPhotos] = useState<File[]>([]);
  const [choose, setChoose] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const previews = useMemo(() => photos.map((p) => URL.createObjectURL(p)), [photos]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  const formRef = useRef<HTMLDivElement>(null);
  const [formOpen, setFormOpen] = useState(!!params.get('animal'));
  const [hubKey, setHubKey] = useState(0);

  const myAnalyses = useMemo(() => {
    if (!cat || !prefs.data) return [] as string[];
    const fromCat = cat.analyses.filter((a) => prefs.data.analyses.includes(a.code)).map((a) => L(a.label));
    const fromVet = (recs.data ?? []).filter((r) => r.kind === 'analysis').map((r) => r.label);
    return [...new Set([...fromVet, ...fromCat, ...prefs.data.custom_analyses])];
  }, [cat, prefs.data, recs.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Noms commerciaux : référentiel + noms déjà utilisés dans l'exploitation
  const brandOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of cat?.dewormers ?? []) for (const b of x.brands ?? []) m.set(b, x.label);
    for (const h of list.data ?? []) if ((h.treatment_kind === 'dewormer' || h.treatment_kind === 'anticoccidial') && h.product && !m.has(h.product)) m.set(h.product, h.molecule ?? '');
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [cat, list.data]);
  const s = useSubmit(async () => {
    const n = strOrNull;
    const analysis = f.analysis_type === '__other' ? f.analysis_custom : f.analysis_type;
    const isTreat = f.type === 'treatment';
    const ev = await post(`/farms/${farm!.id}/health`, {
      animal_id: f.animal_id, date: f.date, type: f.type, symptoms: n(f.symptoms), diagnosis_status: f.diagnosis_status, diagnosis: n(f.diagnosis), analysis_type: n(analysis),
      analysis_result: n(f.analysis_result), famacha: numOrNull(f.famacha), body_condition: numOrNull(f.body_condition),
      treatment_kind: isTreat ? n(f.treatment_kind) : null, molecule: isTreat ? n(f.molecule) : null, treatment: n(f.treatment), product: n(f.product), dose: n(f.dose),
      duration_days: isTreat ? numOrNull(f.duration_days) : null, withdrawal_days: numOrNull(f.withdrawal_days), recall_date: isTreat ? n(f.recall_date) : null,
      followup_date: n(f.followup_date), note: n(f.note), recommendation_id: n(f.recommendation_id),
    });
    for (const p of photos) await post(`/farms/${farm!.id}/health/${ev.id}/photos`, await shrink(p));
    undo({ title: t(`hh_saved.${f.type}`), undo: async () => { await del(`/farms/${farm!.id}/health/${ev.id}`); list.reload(); setHubKey((k) => k + 1); } });
    setF({ ...init, animal_id: '' }); setPhotos([]); if (fileRef.current) fileRef.current.value = '';
    list.reload(); recs.reload(); setHubKey((k) => k + 1); setFormOpen(false);
  });
  const resolve = useSubmit(async (id: string) => { await patch(`/farms/${farm!.id}/health/${id}/resolve`, { resolved: true }); list.reload(); setHubKey((k) => k + 1); });
  const rm = useSubmit(async (id: string) => { await del(`/farms/${farm!.id}/health/${id}`); list.reload(); });
  if (!farm) return null;
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const writer = canWrite(farm.role);
  const isVet = farm.role === 'vet';
  const dew = cat?.dewormers.find((x) => x.label === f.molecule);
  const sup = cat?.supplements.find((x) => L(x.label) === f.product);
  const endDate = f.duration_days && Number(f.duration_days) > 0 ? addDays(f.date, Number(f.duration_days) - 1) : null;

  /** Pré-remplit le formulaire à partir d'une préconisation du vétérinaire. */
  const fromRec = (r: any) => {
    const isAnalysis = r.kind === 'analysis';
    setF({ ...init, animal_id: r.animals?.length === 1 ? r.animals[0].id : '', type: isAnalysis ? 'analysis' : 'treatment', recommendation_id: r.id,
      analysis_type: isAnalysis ? r.label : '', treatment_kind: isAnalysis ? '' : r.kind === 'dewormer' ? (r.code === 'diclazuril' || r.code === 'toltrazuril' ? 'anticoccidial' : 'dewormer') : 'supplement',
      molecule: r.kind === 'dewormer' ? r.label : '', product: r.kind === 'supplement' ? r.label : (r.product ?? ''), dose: r.dose ?? '',
      duration_days: r.duration_days ? String(r.duration_days) : '', withdrawal_days: r.withdrawal_days != null ? String(r.withdrawal_days) : '',
      recall_date: r.recalls?.find((x: string) => x > todayIso()) ?? '' });
    setFormOpen(true);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
  };

  return (
    <div className="stack">
      <div className="row between wrap"><h1>{t('health_title')}</h1>
        <div className="row wrap">{writer && <button className="btn" onClick={() => setChoose(true)}>{t('hp_choose')}</button>}
          {writer && <Link className="btn primary" to="/health/vermifuge">＋ {t('dw_new')}</Link>}
          <button className="btn" onClick={() => downloadUrl(`/api/farms/${farm.id}/health/register.pdf`)}>{t('dw_register')}</button>
          <button className="btn" onClick={() => downloadUrl(`/api/farms/${farm.id}/export/health.csv`)}>{t('export_csv')}</button></div></div>
      <HealthHub key={hubKey} writer={writer} onTile={(k) => {
        setF({ ...init, ...(k === 'analysis' ? { type: 'analysis' } : k === 'supplement' ? { type: 'treatment', treatment_kind: 'supplement' } : { type: 'treatment' }) });
        setFormOpen(true); setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
      }} />
      <Notice kind="warn">{t('health_disclaimer')}</Notice>

      <Recommendations recs={recs} writer={writer} isVet={isVet} onRecord={fromRec} cat={cat ?? undefined} L={L} />

      {writer && formOpen && (
        <div ref={formRef}><Card title={f.recommendation_id ? t('hp_record_rec') : t('hh_new_entry')} actions={<button type="button" className="btn ghost small" aria-label={t('close')} onClick={() => { setFormOpen(false); setF(init); }}>✕</button>}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
            <div className="grid3">
              <AnimalSelect label={t('select_animal')} required value={f.animal_id} onChange={(v) => setF({ ...f, animal_id: v })} />
              <Field label={t('date')} required><input type="date" required max={todayIso()} value={f.date} onChange={up('date')} /></Field>
              <Field label={t('health_type')}><select value={f.type} onChange={up('type')}>{['observation', 'analysis', 'treatment', 'followup'].map((x) => <option key={x} value={x}>{t(`htype.${x}`)}</option>)}</select></Field>
            </div>
            <Field label={t('symptoms')}><textarea value={f.symptoms} onChange={up('symptoms')} /></Field>

            {(f.type === 'observation' || f.type === 'followup') && (
              <Field label={t('hp_photos')} hint={t('hp_photos_hint')}>
                <input ref={fileRef} type="file" accept="image/*" capture="environment" multiple aria-label={t('hp_photos')}
                  onChange={(e) => setPhotos([...photos, ...Array.from(e.target.files ?? [])].slice(0, 4))} />
                {photos.length > 0 && <div className="photo-row">{photos.map((p, i) => (
                  <span key={i} className="photo-thumb"><img src={previews[i]} alt={p.name} />
                    <button type="button" className="btn small ghost" aria-label={t('delete')} onClick={() => setPhotos(photos.filter((_, j) => j !== i))}>✕</button></span>
                ))}</div>}
              </Field>
            )}

            <div className="grid3">
              <Field label={t('famacha')}><input type="number" min={1} max={5} value={f.famacha} onChange={up('famacha')} /></Field>
              <Field label={t('body_condition')}><input type="number" min={1} max={5} step={0.5} value={f.body_condition} onChange={up('body_condition')} /></Field>
              <Field label={t('diagnosis_status')}><select value={f.diagnosis_status} onChange={up('diagnosis_status')}>{['none', 'suspected', 'confirmed'].map((x) => <option key={x} value={x}>{t(`dstatus.${x}`)}</option>)}</select></Field>
              {f.diagnosis_status !== 'none' && <Field label={t('diagnosis')} required><input required value={f.diagnosis} onChange={up('diagnosis')} /></Field>}
            </div>

            {f.type === 'analysis' && (
              <div className="grid3">
                <Field label={t('analysis_type')} hint={prefs.data && !prefs.data.configured ? t('hp_default_list') : undefined}>
                  <select value={f.analysis_type} onChange={up('analysis_type')}>
                    <option value="">—</option>
                    {myAnalyses.map((a) => <option key={a} value={a}>{a}</option>)}
                    <option value="__other">{t('hp_other')}</option>
                  </select>
                </Field>
                {f.analysis_type === '__other' && <Field label={t('hp_other_analysis')} required><input required value={f.analysis_custom} onChange={up('analysis_custom')} /></Field>}
                <Field label={t('analysis_result')}><input value={f.analysis_result} onChange={up('analysis_result')} /></Field>
              </div>
            )}

            {f.type === 'treatment' && (
              <div className="stack-sm">
                <div className="grid3">
                  <Field label={t('hp_kind')} required><select required value={f.treatment_kind} onChange={(e) => setF({ ...f, treatment_kind: e.target.value, molecule: '', product: '' })}>
                    <option value="">—</option>{(cat?.treatment_kinds ?? []).map((k) => <option key={k} value={k}>{t(`tkind.${k}`)}</option>)}</select></Field>
                  {(f.treatment_kind === 'dewormer' || f.treatment_kind === 'anticoccidial') && (
                    <Field label={t('hp_product')} hint={t('hp_brand_hint')}>
                      <input list="dewormer-brands" value={f.product} onChange={(e) => {
                        const v = e.target.value; const m = brandOf(cat, v);
                        setF({ ...f, product: v, ...(m ? { molecule: m.label, treatment_kind: m.family === 'anticoccidials' ? 'anticoccidial' : 'dewormer' } : {}) });
                      }} />
                    </Field>
                  )}
                  {(f.treatment_kind === 'dewormer' || f.treatment_kind === 'anticoccidial') && (
                    <Field label={t('hp_molecule')} hint={dew ? L(dew.targets) : t('hp_molecule_hint')}>
                      <select value={f.molecule} onChange={up('molecule')}>
                        <option value="">—</option>
                        {Object.keys(cat?.families ?? {}).filter((fam) => (f.treatment_kind === 'anticoccidial') === (fam === 'anticoccidials')).map((fam) => (
                          <optgroup key={fam} label={L(cat!.families[fam])}>{cat!.dewormers.filter((x) => x.family === fam).map((x) => <option key={x.code} value={x.label}>{molLabel(x)}</option>)}</optgroup>
                        ))}
                      </select>
                    </Field>
                  )}
                  {f.treatment_kind === 'supplement' ? (
                    <Field label={t('hp_supplement')} hint={sup ? L(sup.hint) : undefined}>
                      <input list="supplements" value={f.product} onChange={(e) => {
                        const v = e.target.value; const s2 = cat?.supplements.find((x) => L(x.label) === v);
                        setF({ ...f, product: v, duration_days: s2?.days && !f.duration_days ? String(s2.days) : f.duration_days });
                      }} />
                    </Field>
                  ) : f.treatment_kind && f.treatment_kind !== 'dewormer' && f.treatment_kind !== 'anticoccidial' ? (
                    <Field label={t('treatment')}><input value={f.treatment} onChange={up('treatment')} /></Field>
                  ) : null}
                  {f.treatment_kind && !['supplement', 'dewormer', 'anticoccidial'].includes(f.treatment_kind) && <Field label={t('hp_product')}><input value={f.product} onChange={up('product')} /></Field>}
                  <Field label={t('dose')}><input value={f.dose} onChange={up('dose')} placeholder={t('hp_dose_ph')} /></Field>
                  <Field label={t('hp_duration')} hint={endDate ? t('hp_until', { date: d(endDate) }) : undefined}><input type="number" min={1} max={365} value={f.duration_days} onChange={up('duration_days')} /></Field>
                  <Field label={t('withdrawal_days')} hint={f.duration_days ? t('hp_withdrawal_hint') : undefined}><input type="number" min={0} value={f.withdrawal_days} onChange={up('withdrawal_days')} /></Field>
                  <Field label={t('hp_recall')} hint={t('hp_recall_hint')}><input type="date" min={addDays(f.date, 1)} value={f.recall_date} onChange={up('recall_date')} /></Field>
                </div>
                {(f.treatment_kind === 'dewormer' || f.treatment_kind === 'anticoccidial') && (
                  <div className="row wrap small"><span className="muted">{t('hp_recall_in')}</span>{RECALL_PRESETS.map((n) => (
                    <button key={n} type="button" className={`btn small ${f.recall_date === addDays(f.date, n) ? 'primary' : 'ghost'}`} onClick={() => setF({ ...f, recall_date: addDays(f.date, n) })}>{t('hp_days', { n })}</button>
                  ))}</div>
                )}
                {dew?.note && <Notice kind="warn">{dew.label} : {L(dew.note)}</Notice>}
                {sup?.warn && <Notice kind="warn">{L(sup.label)} : {L(sup.warn)}</Notice>}
                <datalist id="dewormer-brands">{brandOptions.map(([b, m]) => <option key={b} value={b}>{m}</option>)}</datalist>
                <datalist id="supplements">{(cat?.supplements ?? []).map((x) => <option key={x.code} value={L(x.label)} />)}</datalist>
              </div>
            )}

            <div className="grid3">
              <Field label={t('followup_date')}><input type="date" min={f.date} value={f.followup_date} onChange={up('followup_date')} /></Field>
            </div>
            <Field label={t('note')}><input value={f.note} onChange={up('note')} /></Field>
            <ErrorMsg error={s.error} />
            <div className="row wrap">
              <button className="btn primary" disabled={s.busy}>{t('add')}</button>
              {f.recommendation_id && <button type="button" className="btn ghost" onClick={() => setF(init)}>{t('cancel')}</button>}
            </div>
          </form>
        </Card></div>
      )}

      <ErrorMsg error={rm.error || list.error || resolve.error} />
      <h2 style={{ margin: '.4rem 0 0' }}>{t('hh_history')}</h2>
      <div className="table-wrap"><table className="table">
        <thead><tr><th>{t('date')}</th><th>{t('internal_id')}</th><th>{t('health_type')}</th><th>{t('symptoms')}</th><th>{t('diagnosis_status')}</th><th>{t('analysis_result')}</th><th>{t('treatment')}</th><th>{t('followup_date')}</th><th>{t('author')}</th>{writer && <th />}</tr></thead>
        <tbody>{(list.data ?? []).map((x) => (
          <tr key={x.id}><td>{d(x.date)}</td><td><Link to={`/herd/${x.animal_id}`}>{x.internal_id}</Link></td><td>{t(`htype.${x.type}`)}</td>
            <td>{x.severity && <span className={`sev-chip ${x.severity}`}>{t(`sev.${x.severity}`)}</span>} {x.symptoms ?? ''}{x.famacha ? ` FAMACHA ${x.famacha}` : ''}
              {x.type === 'observation' && x.severity && (x.resolved_at ? <div className="small ok-text">✅ {t('ob_resolved_on', { date: d(x.resolved_at) })}</div> : writer && <div><button type="button" className="btn small ghost" onClick={() => resolve.run(x.id)}>✅ {t('ob_resolve')}</button></div>)}{x.body_condition ? ` NEC ${x.body_condition}` : ''}
              {x.photos?.length > 0 && <div className="photo-row">{x.photos.map((p: any) => {
                const src = `/api/farms/${farm.id}/health/${x.id}/photos/${p.id}`;
                return <button key={p.id} type="button" className="photo-thumb sm" onClick={() => setZoom(src)} aria-label={t('hp_photo_open')}><img src={src} alt={p.name} loading="lazy" /></button>;
              })}</div>}</td>
            <td>{x.diagnosis_status !== 'none' ? <><Badge kind={x.diagnosis_status === 'confirmed' ? 'error' : 'warn'}>{t(`dstatus.${x.diagnosis_status}`)}</Badge> {x.diagnosis}</> : '—'}</td>
            <td>{x.analysis_type ? `${x.analysis_type} : ${x.analysis_result ?? ''}` : ''}</td>
            <td>{x.decided_by && <div className={`dtag ${x.decided_by}`}>{t(`dw_tag.${x.decided_by}`)}</div>}
              {x.treatment_kind && <Badge kind="info">{t(`tkind.${x.treatment_kind}`)}</Badge>} {[x.product, x.molecule && x.molecule !== x.product ? `(${x.molecule})` : null, x.decided_by ? null : x.treatment, x.dose].filter(Boolean).join(' · ')}
              {x.weight_kg ? <div className="small muted">{t('dw_weight')} : {String(x.weight_kg).replace('.', ',')} kg{x.route ? ` · ${x.route}` : ''}</div> : null}
              {x.duration_days ? <div className="small muted">{t('hp_for_days', { n: x.duration_days })}</div> : null}
              {x.withdrawal_days ? <div className="small muted">{t('withdrawal_days')} : {x.withdrawal_days}</div> : null}
              {x.recall_date ? <div className="small">{t('hp_recall_on', { date: d(x.recall_date) })}</div> : null}
              {x.recommendation_id ? <div className="small muted">🩺 {t('hp_from_vet')}</div> : null}</td>
            <td>{d(x.followup_date)}</td><td>{x.author_name}</td>
            {writer && <td><button className="btn small ghost" onClick={() => window.confirm(t('delete') + ' ?') && rm.run(x.id)}>✕</button></td>}</tr>
        ))}</tbody>
      </table></div>
      {zoom && <Modal title={t('hp_photos')} onClose={() => setZoom(null)}><img src={zoom} alt="" style={{ width: '100%', borderRadius: 12 }} /></Modal>}
      {choose && cat && prefs.data && <ChooseAnalyses cat={cat} L={L} prefs={prefs.data} onClose={() => setChoose(false)} onSaved={() => { prefs.reload(); setChoose(false); }} />}
    </div>
  );
}

const WEATHER: Record<string, string> = { sunny: '☀️', mostly_sunny: '🌤️', cloudy: '⛅', storm: '⛈️' };
const TILES = [['observe', '👀'], ['tour', '🔄'], ['deworm', '🪱'], ['analysis', '🧪'], ['supplement', '🌿'], ['other', '📝']] as const;
const BADGE_ICON: Record<string, string> = { weighed: '⚖️', analysed: '🔬', register: '📒', alternate: '🔄', famacha: '👁️', vet: '🩺' };

/** Accueil Santé : « météo » du troupeau, missions de la semaine, grosses tuiles, bonnes pratiques. */
function HealthHub({ writer, onTile }: { writer: boolean; onTile: (k: 'analysis' | 'supplement' | 'other') => void }) {
  const { t, farm, d } = useApp();
  const o = useLoad<any>(farm ? `/farms/${farm.id}/health/overview` : null);
  if (!farm || !o.data) return <ErrorMsg error={o.error} />;
  const x = o.data, today = todayIso();
  const todo = x.missions.filter((m: any) => !m.done), done = x.missions.filter((m: any) => m.done);
  const pct = x.missions.length ? Math.round((done.length / x.missions.length) * 100) : 100;
  const urgent = x.watch_list.filter((w: any) => w.severity === 'urgent');
  const label = (m: any) => t(`${m.done ? 'mission_done' : 'mission'}.${m.kind}`, { animal: m.animal ?? '', product: m.product ?? '', zone: m.zone ? t(`zone.${m.zone}`) : '', n: m.n ?? '' });
  const link = (m: any) => m.kind === 'exam_tour' ? '/parasitisme/tournee' : m.kind === 'vet_rec' && m.rec_id ? `/health/vermifuge?rec=${m.rec_id}` : m.kind === 'recall' && m.animal_id ? `/health/vermifuge?animals=${m.animal_id}` : m.animal_id ? `/herd/${m.animal_id}` : '/health';
  return (
    <div className="hub stack">
      <section className="hero hub-hero">
        <div className="meteo"><span className="sun" aria-hidden>{WEATHER[x.weather]}</span>
          <div><b>{t(`hh_weather.${x.weather}`)}</b><span>{t('hh_weather_sub', { watch: x.counts.watch, wd: x.counts.withdrawal })}</span>
            {urgent.length > 0 && <span className="urgent-line">{t('hh_urgent_line', { names: urgent.map((u: any) => u.animal).join(', ') })}</span>}</div></div>
        <div className="hub-counts">
          <div><b>{x.counts.fine}</b>🟢 {t('hh_fine')}</div><div><b>{x.counts.watch}</b>🟠 {t('hh_watch')}</div><div><b>{x.counts.withdrawal}</b>⛔ {t('hh_withdrawal')}</div>
        </div>
      </section>
      <div className="grid2">
        <Card title={<>🎯 {t('hh_missions')}</>} actions={x.missions.length > 0 && <span className="ring" style={{ ['--p' as any]: `${pct}%` }}><i>{done.length}/{x.missions.length}</i></span>}>
          {!x.missions.length ? <p className="muted" style={{ margin: 0 }}>{t('hh_no_mission')}</p> : <ul className="quests">
            {[...todo, ...done].map((m: any, i: number) => (
              <li key={i} className={m.done ? 'done' : ''}>
                <span className={`chk ${m.done ? 'on' : ''}`} aria-hidden>{m.done ? '✓' : ''}</span>
                {m.done ? <span className="q">{label(m)}</span> : <Link className="q" to={link(m)}>{label(m)}</Link>}
                {!m.done && <span className={`pill ${m.due < today ? 'r' : m.due === today ? 'w' : 'i'}`}>{m.due < today ? t('hh_late') : m.due === today ? t('hh_today') : d(m.due)}</span>}
              </li>
            ))}</ul>}
        </Card>
        <div className="stack-sm">
          {writer && <><h2 className="hub-h">{t('hh_what')}</h2>
            <div className="tiles">{TILES.map(([k, e]) => {
              const inner = <><span className="e" aria-hidden>{e}</span>{t(`tile.${k}`)}</>;
              return k === 'observe' ? <Link key={k} className="tile main" to="/health/observer">{inner}</Link>
                : k === 'tour' ? <Link key={k} className="tile" to="/parasitisme/tournee">{inner}</Link>
                : k === 'deworm' ? <Link key={k} className="tile" to="/health/vermifuge">{inner}</Link>
                : <button key={k} type="button" className="tile" onClick={() => onTile(k)}>{inner}</button>;
            })}</div></>}
          <Card title={<>🏅 {t('hh_badges')}</>} actions={<span className="small muted">{x.badges.filter((b: any) => b.earned).length} / {x.badges.length}</span>}>
            <div className="badges">{x.badges.map((b: any) => (
              <div key={b.key} className={`badge-item ${b.earned ? 'on' : ''}`} title={t(`badge_hint.${b.key}`)}><span aria-hidden>{BADGE_ICON[b.key]}</span>{t(`badge.${b.key}`)}</div>
            ))}</div>
            <p className="small muted" style={{ margin: '.5rem 0 0' }}>{t('hh_badges_note')}</p>
          </Card>
        </div>
      </div>
    </div>
  );
}

function AnimalSelect({ value, onChange, required, label }: { value: string; onChange: (v: string) => void; required?: boolean; label: string }) {
  const { farm } = useApp();
  const list = useLoad<any[]>(farm ? `/farms/${farm.id}/animals` : null);
  return (
    <Field label={label} required={required}>
      <select value={value} required={required} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {(list.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.internal_id}{a.name ? ` — ${a.name}` : ''}</option>)}
      </select>
    </Field>
  );
}

/** L'éleveur coche les analyses qu'il pratique (ovin / caprin) et ajoute les siennes. */
function ChooseAnalyses({ cat, L, prefs, onClose, onSaved }: { cat: Catalog; L: (x?: L) => string; prefs: any; onClose: () => void; onSaved: () => void }) {
  const { t, farm } = useApp();
  const [sel, setSel] = useState<Set<string>>(new Set(prefs.analyses));
  const [custom, setCustom] = useState<string[]>(prefs.custom_analyses);
  const [sp, setSp] = useState<'ovine' | 'caprine'>('ovine');
  const [extra, setExtra] = useState('');
  const s = useSubmit(async () => { await put(`/farms/${farm!.id}/health/prefs`, { analyses: [...sel], custom_analyses: custom }); onSaved(); });
  const toggle = (c: string) => { const n = new Set(sel); n.has(c) ? n.delete(c) : n.add(c); setSel(n); };
  return (
    <Modal title={t('hp_choose')} onClose={onClose}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>{t('hp_choose_intro')}</p>
        <div className="segmented" role="group">{(['ovine', 'caprine'] as const).map((v) => <button key={v} type="button" className={sp === v ? 'on' : ''} aria-pressed={sp === v} onClick={() => setSp(v)}>{t(`species.${v}`)}</button>)}</div>
        {ANALYSIS_GROUPS.map((g) => {
          const items = cat.analyses.filter((a) => a.group === g && a.species.includes(sp));
          if (!items.length) return null;
          return (
            <div key={g}><h4 style={{ margin: '0 0 .3rem' }}>{t(`agroup.${g}`)}</h4>
              <div className="pick-grid">{items.map((a) => (
                <label key={a.code} className={`pick ${sel.has(a.code) ? 'on' : ''}`}><input type="checkbox" checked={sel.has(a.code)} onChange={() => toggle(a.code)} />{L(a.label)}<small>{L(a.hint)}</small></label>
              ))}</div></div>
          );
        })}
        <div><h4 style={{ margin: '0 0 .3rem' }}>{t('hp_custom')}</h4>
          <div className="row wrap">{custom.map((c) => <span key={c} className="chip info">{c} <button type="button" className="btn small ghost" aria-label={t('delete')} onClick={() => setCustom(custom.filter((x) => x !== c))}>✕</button></span>)}</div>
          <form className="row" onSubmit={(e) => { e.preventDefault(); const v = extra.trim(); if (v.length >= 2 && !custom.includes(v)) setCustom([...custom, v]); setExtra(''); }}>
            <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={t('hp_custom_ph')} aria-label={t('hp_custom')} />
            <button className="btn small">{t('add')}</button>
          </form></div>
        <ErrorMsg error={s.error} />
        <button className="btn primary" disabled={s.busy} onClick={() => s.run()}>{t('save')} ({sel.size + custom.length})</button>
      </div>
    </Modal>
  );
}

/** Préconisations du vétérinaire : saisie (vétérinaire en consultation), suivi et enregistrement (éleveur). */
function Recommendations({ recs, writer, isVet, onRecord, cat, L }: { recs: ReturnType<typeof useLoad<any[]>>; writer: boolean; isVet: boolean; onRecord: (r: any) => void; cat?: Catalog; L: (x?: L) => string }) {
  const { t, farm, d } = useApp();
  const [open, setOpen] = useState(false);
  const st = useSubmit(async (id: string, status: string) => { await patch(`/farms/${farm!.id}/health/recommendations/${id}`, { status }); recs.reload(); });
  const list = recs.data ?? [];
  if (!isVet && !list.length) return null;
  return (
    <Card title={<>🩺 {t('hp_recs')}</>} actions={isVet && <button className="btn small vet" onClick={() => setOpen(!open)}>{open ? t('cancel') : `＋ ${t('hp_rec_new')}`}</button>}>
      {open && cat && <RecForm cat={cat} L={L} onDone={() => { setOpen(false); recs.reload(); }} />}
      <ErrorMsg error={st.error || recs.error} />
      {!list.length ? <p className="muted" style={{ margin: 0 }}>{t('hp_recs_none')}</p> : (
        <ul className="list">{list.map((r) => (
          <li key={r.id} className="stack-sm">
            <div className="row between wrap">
              <span><Badge kind={r.kind === 'analysis' ? 'info' : r.kind === 'dewormer' ? 'warn' : 'ok'}>{t(`rkind.${r.kind}`)}</Badge> <b>{r.label}</b>{r.product ? ` · ${r.product}` : ''}</span>
              <span className="small muted">{r.vet_name}{r.vet_ordinal ? ` · n° ${r.vet_ordinal}` : ''}</span>
            </div>
            <div className="small">{r.animals.length ? r.animals.map((a: any) => a.name ?? a.internal_id).join(', ') : t('hp_whole_herd')}{r.species ? ` · ${t(`species.${r.species}`)}` : ''}</div>
            <div className="small">
              {r.dose && <>{t('dose')} : {r.dose} · </>}
              {t('hp_from', { date: d(r.start_date) })}{r.end_date ? ` → ${d(r.end_date)} (${t('hp_for_days', { n: r.duration_days })})` : ''}
              {r.recalls.length > 0 && <> · {t('hp_recalls')} : {r.recalls.map((x: string) => d(x)).join(', ')}</>}
              {r.withdrawal_days != null && <> · {t('withdrawal_days')} : {r.withdrawal_days}</>}
            </div>
            {r.note && <div className="small muted">« {r.note} »</div>}
            {(writer || isVet) && <div className="row wrap">
              {writer && (r.kind === 'dewormer' ? <Link className="btn small primary" to={`/health/vermifuge?rec=${r.id}`}>{t('hp_rec_record')}</Link>
                : <button className="btn small primary" onClick={() => onRecord(r)}>{t('hp_rec_record')}</button>)}
              {writer && <button className="btn small" onClick={() => st.run(r.id, 'done')}>{t('hp_rec_done')}</button>}
              {isVet && <button className="btn small ghost" onClick={() => window.confirm(t('hp_rec_cancel') + ' ?') && st.run(r.id, 'cancelled')}>{t('hp_rec_cancel')}</button>}
              {r.records > 0 && <span className="small muted">{t('hp_rec_records', { n: r.records })}</span>}
            </div>}
          </li>
        ))}</ul>
      )}
      <p className="small muted" style={{ margin: '.6rem 0 0' }}>{t('hp_recs_note')}</p>
    </Card>
  );
}

function RecForm({ cat, L, onDone }: { cat: Catalog; L: (x?: L) => string; onDone: () => void }) {
  const { t, farm } = useApp();
  const animals = useLoad<any[]>(farm ? `/farms/${farm.id}/animals` : null);
  const [f, setF] = useState({ kind: 'dewormer', species: '', code: '', label: '', product: '', dose: '', start_date: todayIso(), duration_days: '', withdrawal_days: '', note: '', kg_per_ml: '', route: '' });
  const [recalls, setRecalls] = useState<number[]>([]);
  const [who, setWho] = useState<Set<string>>(new Set());
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const s = useSubmit(async () => {
    await post(`/farms/${farm!.id}/health/recommendations`, {
      kind: f.kind, species: strOrNull(f.species), animal_ids: [...who], code: strOrNull(f.code), label: f.label, product: strOrNull(f.product), dose: strOrNull(f.dose),
      start_date: f.start_date, duration_days: numOrNull(f.duration_days), recall_days: recalls, withdrawal_days: numOrNull(f.withdrawal_days), note: strOrNull(f.note),
      kg_per_ml: f.kind === 'dewormer' ? numOrNull(f.kg_per_ml) : null, route: f.kind === 'analysis' ? null : strOrNull(f.route),
    });
    onDone();
  });
  const pick = (code: string) => {
    if (f.kind === 'analysis') { const a = cat.analyses.find((x) => x.code === code); setF({ ...f, code, label: a ? L(a.label) : '' }); }
    else if (f.kind === 'dewormer') { const a = cat.dewormers.find((x) => x.code === code); setF({ ...f, code, label: a?.label ?? '' }); }
    else { const a = cat.supplements.find((x) => x.code === code); setF({ ...f, code, label: a ? L(a.label) : '', duration_days: a?.days ? String(a.days) : f.duration_days }); }
  };
  const sp = f.species as 'ovine' | 'caprine' | '';
  const list = (animals.data ?? []).filter((a) => !sp || (a.species ?? 'ovine') === sp);
  const toggle = (id: string) => { const n = new Set(who); n.has(id) ? n.delete(id) : n.add(id); setWho(n); };
  const dew = f.kind === 'dewormer' ? cat.dewormers.find((x) => x.code === f.code) : undefined;
  return (
    <form className="stack rec-form" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
      <div className="grid3">
        <Field label={t('hp_rec_kind')}><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, code: '', label: '' })}>{['analysis', 'dewormer', 'supplement'].map((k) => <option key={k} value={k}>{t(`rkind.${k}`)}</option>)}</select></Field>
        <Field label={t('species')}><select value={f.species} onChange={up('species')}><option value="">{t('hp_both_species')}</option><option value="ovine">{t('species.ovine')}</option><option value="caprine">{t('species.caprine')}</option></select></Field>
        <Field label={t('hp_rec_item')} required>
          <select value={f.code} onChange={(e) => pick(e.target.value)}>
            <option value="">{t('hp_free_entry')}</option>
            {f.kind === 'analysis' && cat.analyses.filter((a) => !sp || a.species.includes(sp)).map((a) => <option key={a.code} value={a.code}>{L(a.label)}</option>)}
            {f.kind === 'dewormer' && Object.keys(cat.families).map((fam) => <optgroup key={fam} label={L(cat.families[fam])}>{cat.dewormers.filter((x) => x.family === fam).map((x) => <option key={x.code} value={x.code}>{molLabel(x)}</option>)}</optgroup>)}
            {f.kind === 'supplement' && cat.supplements.map((a) => <option key={a.code} value={a.code}>{L(a.label)}</option>)}
          </select>
        </Field>
        <Field label={t('hp_rec_label')} required><input required minLength={2} value={f.label} onChange={up('label')} /></Field>
        {f.kind !== 'analysis' && <Field label={t('hp_product')}><input list={f.kind === 'dewormer' ? 'vet-dewormer-brands' : undefined} value={f.product} onChange={(e) => {
          const v = e.target.value; const m = f.kind === 'dewormer' ? brandOf(cat, v) : undefined;
          const n = f.kind === 'dewormer' ? cat.notices?.find((x) => v.toLowerCase().startsWith(x.brand.toLowerCase())) : undefined;
          setF({ ...f, product: v, ...(m && !f.code ? { code: m.code, label: m.label } : {}),
            ...(n ? { kg_per_ml: String(Math.round(n.kg_per_ml * 1000) / 1000), route: L(n.route), withdrawal_days: f.withdrawal_days || String(n.meat_days) } : {}) });
        }} /></Field>}
        {f.kind === 'dewormer' && <Field label={t('dw_kg_per_ml')} hint={t('dw_kg_per_ml_vet_hint')}><input type="number" min={0.1} step="any" value={f.kg_per_ml} onChange={up('kg_per_ml')} /></Field>}
        {f.kind !== 'analysis' && <Field label={t('dw_route')}><input value={f.route} onChange={up('route')} /></Field>}
        {f.kind !== 'analysis' && <Field label={t('dose')}><input value={f.dose} onChange={up('dose')} placeholder={t('hp_dose_ph')} /></Field>}
        <Field label={f.kind === 'analysis' ? t('hp_rec_when') : t('hp_rec_start')} required><input type="date" required value={f.start_date} onChange={up('start_date')} /></Field>
        {f.kind !== 'analysis' && <Field label={t('hp_duration')}><input type="number" min={1} max={365} value={f.duration_days} onChange={up('duration_days')} /></Field>}
        {f.kind !== 'analysis' && <Field label={t('withdrawal_days')}><input type="number" min={0} max={365} value={f.withdrawal_days} onChange={up('withdrawal_days')} /></Field>}
      </div>
      {dew?.note && <Notice kind="warn">{dew.label} : {L(dew.note)}</Notice>}
      <datalist id="vet-dewormer-brands">{cat.dewormers.flatMap((x) => (x.brands ?? []).map((b) => <option key={b} value={b}>{x.label}</option>))}</datalist>
      <div className="row wrap small"><span className="field-label">{t('hp_recalls')}</span>{RECALL_PRESETS.concat([56, 90, 180]).map((n) => (
        <button key={n} type="button" aria-pressed={recalls.includes(n)} className={`btn small ${recalls.includes(n) ? 'primary' : 'ghost'}`}
          onClick={() => setRecalls(recalls.includes(n) ? recalls.filter((x) => x !== n) : [...recalls, n].sort((a, b) => a - b).slice(0, 6))}>{t('hp_days', { n })}</button>
      ))}</div>
      <div>
        <div className="row between"><span className="field-label">{t('hp_rec_animals', { n: who.size })}</span>
          <span className="row"><button type="button" className="btn ghost small" onClick={() => setWho(new Set(list.map((a) => a.id)))}>{t('all')}</button><button type="button" className="btn ghost small" onClick={() => setWho(new Set())}>{t('none_lbl')}</button></span></div>
        <p className="small muted" style={{ margin: '.2rem 0' }}>{t('hp_rec_animals_hint')}</p>
        <div className="pick-grid">{list.map((a) => (
          <label key={a.id} className={`pick ${who.has(a.id) ? 'on' : ''}`}><input type="checkbox" checked={who.has(a.id)} onChange={() => toggle(a.id)} />{a.name ?? a.internal_id}<small>{a.internal_id}</small></label>
        ))}</div>
      </div>
      <Field label={t('note')}><textarea value={f.note} onChange={up('note')} /></Field>
      <ErrorMsg error={s.error} />
      <button className="btn primary vet" disabled={s.busy}>{t('hp_rec_save')}</button>
    </form>
  );
}
