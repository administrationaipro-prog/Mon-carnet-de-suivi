import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { post, todayIso } from '../api';
import { useApp } from '../state';
import { Card, ErrorMsg, Field, Notice, numOrNull, strOrNull, useLoad, useSubmit } from '../components/ui';
import { useHealthCatalog } from './Health';
import { shrink } from '../photo';

type Notice = {
  brand: string; product: string; dewormer: string; composition: string; dose_text: { fr: string; en: string }; kg_per_ml: number; max_ml?: number;
  route: { fr: string; en: string }; meat_days: number; milk_days: number | null; milk_excluded: boolean; targets: { fr: string; en: string };
  precautions?: { fr: string; en: string }; source: string; checked: string;
};

const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysSince = (iso: string) => Math.round((Date.now() - Date.parse(iso + 'T12:00:00Z')) / 86400000);
const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
const RECALLS = [14, 21, 28, 42];
const STALE_DAYS = 30;

/** Vermifuge : prescrit par le vétérinaire ou automédication (déclaration de responsabilité). Dose selon le poids. */
export function Deworm() {
  const { t, farm, d, lang } = useApp();
  const [params] = useSearchParams();
  const { cat, L } = useHealthCatalog();
  const animals = useLoad<any[]>(farm ? `/farms/${farm.id}/animals` : null);
  const recs = useLoad<any[]>(farm ? `/farms/${farm.id}/health/recommendations` : null);
  const history = useLoad<any[]>(farm ? `/farms/${farm.id}/health` : null);
  const recId = params.get('rec');
  const rec = (recs.data ?? []).find((r) => r.id === recId && r.kind === 'dewormer');
  const [by, setBy] = useState<'vet' | 'farmer'>(recId ? 'vet' : 'farmer');
  const [product, setProduct] = useState('');
  const [date, setDate] = useState(todayIso());
  const [picked, setPicked] = useState<Set<string> | null>(params.get('animals') ? new Set(params.get('animals')!.split(',')) : null);
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [manualDose, setManualDose] = useState<Record<string, string>>({});
  const [own, setOwn] = useState({ kg_per_ml: '', route: '', meat: '', milk: '', milk_excluded: false, molecule: '' });
  const [delivery, setDelivery] = useState<'' | 'prescription' | 'care_protocol' | 'none'>('');
  const [ref, setRef] = useState('');
  const [recall, setRecall] = useState('');
  const [agree, setAgree] = useState(false);
  const [lot, setLot] = useState('');
  const [photo, setPhoto] = useState<{ name: string; mime: string; data_base64: string } | null>(null);
  const [done, setDone] = useState<any>(null);

  // Animaux de la préconisation pré-cochés
  const sel = picked ?? new Set<string>(rec?.animals?.map((a: any) => a.id) ?? []);
  const prod = by === 'vet' && rec ? (product || rec.product || rec.label) : product;
  const notice: Notice | undefined = useMemo(() => {
    const n = prod.trim().toLowerCase();
    return n.length >= 3 ? (cat as any)?.notices?.find((x: Notice) => n.startsWith(x.brand.toLowerCase())) : undefined;
  }, [cat, prod]);
  const dew = notice ? cat?.dewormers.find((x) => x.code === notice.dewormer)
    : cat?.dewormers.find((x) => (x.brands ?? []).some((b) => prod.toLowerCase().startsWith(b.toLowerCase())) || x.label === own.molecule);
  const family = dew ? L(cat!.families[dew.family]) : null;
  const lastDew = (history.data ?? []).find((h) => h.type === 'treatment' && (h.treatment_kind === 'dewormer' || h.treatment_kind === 'anticoccidial'));
  const lastFam = lastDew ? cat?.dewormers.find((x) => x.label === lastDew.molecule || (x.brands ?? []).some((b) => (lastDew.product ?? '').startsWith(b))) : undefined;

  // Posologie retenue : vétérinaire > notice > saisie de l'éleveur
  const kgPerMl = by === 'vet' && rec?.kg_per_ml ? Number(rec.kg_per_ml) : notice ? notice.kg_per_ml : numOrNull(own.kg_per_ml);
  const maxMl = by === 'vet' ? null : notice?.max_ml ?? null;
  const meatDays = by === 'vet' && rec ? rec.withdrawal_days : notice ? notice.meat_days : numOrNull(own.meat);
  const milkDays = by === 'vet' ? null : notice ? notice.milk_days : numOrNull(own.milk);
  const milkExcluded = by === 'vet' ? false : notice ? notice.milk_excluded : own.milk_excluded;
  const route = by === 'vet' && rec?.route ? rec.route : notice ? L(notice.route) : own.route;

  const list = (animals.data ?? []).filter((a) => a.status === 'active');
  const rows = list.filter((a) => sel.has(a.id)).map((a) => {
    const stale = !a.last_weight || !a.last_weighing || daysSince(a.last_weighing) > STALE_DAYS;
    const w = weights[a.id] !== undefined ? numOrNull(weights[a.id]) : stale ? null : Number(a.last_weight);
    const caprine = a.species === 'caprine' && !!notice && by === 'farmer';
    const auto = !caprine && kgPerMl && w ? Math.min(Math.round((w / kgPerMl) * 10) / 10, maxMl ?? Infinity) : null;
    const dose = auto ?? numOrNull(manualDose[a.id] ?? '');
    return { a, stale, w, caprine, auto, dose };
  });
  const total = rows.reduce((s, r) => s + (r.dose ?? 0), 0);
  const ready = rows.length > 0 && rows.every((r) => r.dose && r.dose > 0) && prod.trim().length >= 2 && (by === 'vet' ? !!rec : !!delivery && agree);
  const toggle = (id: string) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setPicked(n); };
  const decl = (cat as any)?.declaration;

  const s = useSubmit(async () => {
    const r = await post(`/farms/${farm!.id}/health/treatments`, {
      decided_by: by, recommendation_id: by === 'vet' ? rec?.id : null, date, treatment_kind: dew?.family === 'anticoccidials' ? 'anticoccidial' : 'dewormer',
      product: prod.trim(), molecule: notice ? dew?.label ?? null : by === 'vet' ? rec?.label : strOrNull(own.molecule) ?? dew?.label ?? null,
      kg_per_ml: kgPerMl ?? null, max_ml: maxMl, route: strOrNull(route ?? ''), withdrawal_days: meatDays ?? null, withdrawal_milk_days: milkDays ?? null,
      milk_excluded: milkExcluded, recall_date: strOrNull(recall), delivery: by === 'farmer' ? delivery : null, prescription_ref: by === 'farmer' ? strOrNull(ref) : null, product_lot: strOrNull(lot),
      declaration_accepted: by === 'farmer' ? agree : undefined, declaration_version: by === 'farmer' ? decl?.version : undefined, declaration_lang: lang,
      animals: rows.map((x) => ({ animal_id: x.a.id, weight_kg: x.w, dose_ml: x.auto ? null : x.dose })),
    });
    if (photo && (r as any)?.batch_id) await post(`/farms/${farm!.id}/health/batches/${(r as any).batch_id}/product`, { photo });
    setDone({ ...r, rows });
  });
  if (!farm) return null;

  if (done) return (
    <div className="stack">
      <h1>{t('dw_title')}</h1>
      <Notice kind="ok">{t('dw_done', { n: done.count })}</Notice>
      <Card title={t('dw_done_where')}>
        <ul className="list">{done.rows.map((r: any) => <li key={r.a.id} className="row between"><Link to={`/herd/${r.a.id}`}><b>{r.a.name ?? r.a.internal_id}</b></Link><span>{fmt(r.dose)} mL</span></li>)}</ul>
        {done.declaration_hash && <p className="small muted">{t('dw_proof', { hash: done.declaration_hash.slice(0, 12) })}</p>}
      </Card>
      <div className="row wrap"><Link className="btn primary" to="/health">{t('health_title')}</Link><button className="btn" onClick={() => { setDone(null); setAgree(false); setPicked(new Set()); }}>{t('dw_again')}</button></div>
    </div>
  );

  return (
    <div className="stack">
      <div className="row between wrap"><h1>{t('dw_title')}</h1><Link className="btn small" to="/health">← {t('health_title')}</Link></div>

      {/* ① Qui décide, quel produit, quels animaux */}
      <Card title={`1. ${t('dw_step1')}`}>
        <div className="stack">
          <div className="choice-row" role="radiogroup" aria-label={t('dw_who')}>
            <button type="button" role="radio" aria-checked={by === 'vet'} className={`choice ${by === 'vet' ? 'on vet' : ''}`} onClick={() => setBy('vet')}>
              <b>🩺 {t('dw_by_vet')}</b><span>{t('dw_by_vet_hint')}</span></button>
            <button type="button" role="radio" aria-checked={by === 'farmer'} className={`choice ${by === 'farmer' ? 'on' : ''}`} onClick={() => setBy('farmer')}>
              <b>👤 {t('dw_by_me')}</b><span>{t('dw_by_me_hint')}</span></button>
          </div>
          {by === 'vet' && (rec ? (
            <Notice kind="info">{t('dw_rec', { label: rec.label, vet: rec.vet_name })}{rec.kg_per_ml ? ` · ${t('dw_rec_dose', { kg: fmt(Number(rec.kg_per_ml)) })}` : ''}{rec.note ? ` — « ${rec.note} »` : ''}</Notice>
          ) : (
            <div className="stack-sm">
              <Notice kind="warn">{t('dw_need_rec')}</Notice>
              {(recs.data ?? []).filter((r) => r.kind === 'dewormer').map((r) => <Link key={r.id} className="btn small" to={`/health/vermifuge?rec=${r.id}`}>{r.label} · {r.vet_name}</Link>)}
            </div>
          ))}
          <div className="grid3">
            <Field label={t('hp_product')} hint={t('hp_brand_hint')} required>
              <input list="dw-brands" required value={prod} onChange={(e) => setProduct(e.target.value)} />
            </Field>
            <Field label={t('dw_date')} required><input type="date" required max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          <datalist id="dw-brands">{((cat as any)?.notices ?? []).map((n: Notice) => <option key={n.brand} value={n.product}>{n.composition}</option>)}
            {(cat?.dewormers ?? []).flatMap((x) => (x.brands ?? []).filter((b) => !((cat as any)?.notices ?? []).some((n: Notice) => n.brand === b)).map((b) => <option key={b} value={b}>{x.label}</option>))}</datalist>
          {dew && <div className="row wrap"><span className="chip info">{dew.label}</span>{family && <span className="chip">{family}</span>}<span className="small muted">{t('dw_recognized')}</span></div>}
          <div>
            <div className="row between"><span className="field-label">{t('dw_animals', { n: sel.size })} *</span>
              <span className="row"><button type="button" className="btn ghost small" onClick={() => setPicked(new Set(list.map((a) => a.id)))}>{t('all')}</button><button type="button" className="btn ghost small" onClick={() => setPicked(new Set())}>{t('none_lbl')}</button></span></div>
            <div className="pick-grid">{list.map((a) => (
              <label key={a.id} className={`pick ${sel.has(a.id) ? 'on' : ''}`}><input type="checkbox" checked={sel.has(a.id)} onChange={() => toggle(a.id)} />{a.name ?? a.internal_id}<small>{a.internal_id}{a.last_weight ? ` · ${fmt(Number(a.last_weight))} kg` : ''}</small></label>
            ))}</div>
          </div>
        </div>
      </Card>

      {/* ② La notice */}
      {prod.trim().length >= 3 && (
        <Card title={`2. ${t('dw_step2')}`}>
          {notice ? (
            <div className="notice-box stack-sm">
              <h3 style={{ margin: 0 }}>📄 {t('dw_notice_extract')}</h3>
              <dl className="dl">
                <dt>{t('dw_what_for')}</dt><dd>{L(notice.targets)}</dd>
                <dt>{t('dw_product')}</dt><dd>{notice.product} · {notice.composition}{family ? ` · ${family}` : ''}</dd>
                <dt>{t('dw_posology')}</dt><dd><b>{L(notice.dose_text)}</b></dd>
                <dt>{t('dw_route')}</dt><dd>{L(notice.route)}</dd>
                <dt>{t('dw_meat')}</dt><dd><b>{t('dw_days', { n: notice.meat_days })}</b></dd>
                <dt>{t('dw_milk')}</dt><dd>{notice.milk_excluded ? <b>{t('dw_milk_excluded')}</b> : notice.milk_days != null ? <b>{t('dw_days', { n: notice.milk_days })}</b> : '—'}</dd>
                {notice.precautions && <><dt>{t('dw_precautions')}</dt><dd>{L(notice.precautions)}</dd></>}
                {dew?.note && <><dt>{t('dw_contra')}</dt><dd>{L(dew.note)}</dd></>}
              </dl>
              <p className="small muted" style={{ margin: 0 }}>{t('dw_source')} <a href={notice.source} target="_blank" rel="noopener noreferrer">{t('dw_official')}</a> · {t('dw_checked', { date: d(notice.checked) })}. {t('dw_species_note')}</p>
            </div>
          ) : by === 'vet' && rec ? (
            <p className="small" style={{ margin: 0 }}>{t('dw_vet_posology', { kg: rec.kg_per_ml ? fmt(Number(rec.kg_per_ml)) : '—', route: rec.route ?? '—', meat: rec.withdrawal_days ?? '—' })}</p>
          ) : (
            <div className="stack-sm">
              <Notice kind="info">{t('dw_no_notice')}</Notice>
              <div className="grid3">
                <Field label={t('hp_molecule')}><input list="dw-molecules" value={own.molecule} onChange={(e) => setOwn({ ...own, molecule: e.target.value })} /></Field>
                <Field label={t('dw_kg_per_ml')} required hint={t('dw_kg_per_ml_hint')}><input type="number" min={0.1} step="any" value={own.kg_per_ml} onChange={(e) => setOwn({ ...own, kg_per_ml: e.target.value })} /></Field>
                <Field label={t('dw_route')}><input value={own.route} onChange={(e) => setOwn({ ...own, route: e.target.value })} /></Field>
                <Field label={t('dw_meat')} required><input type="number" min={0} value={own.meat} onChange={(e) => setOwn({ ...own, meat: e.target.value })} /></Field>
                <Field label={t('dw_milk')}><input type="number" min={0} disabled={own.milk_excluded} value={own.milk} onChange={(e) => setOwn({ ...own, milk: e.target.value })} /></Field>
                <label className="row small"><input type="checkbox" checked={own.milk_excluded} onChange={(e) => setOwn({ ...own, milk_excluded: e.target.checked })} />{t('dw_milk_excluded')}</label>
              </div>
              <datalist id="dw-molecules">{(cat?.dewormers ?? []).map((x) => <option key={x.code} value={x.label} />)}</datalist>
            </div>
          )}
          {lastDew && (
            <div className="small" style={{ marginTop: '.6rem' }}><b>{t('dw_why')}</b> {t('dw_why_text')} {t('dw_last', { product: lastDew.product ?? lastDew.molecule ?? '', family: lastFam ? L(cat!.families[lastFam.family]) : '—', date: d(lastDew.date) })}
              <div className="muted">{t('dw_last_note')}</div></div>
          )}
        </Card>
      )}

      {/* ③ Doses et validation */}
      {rows.length > 0 && prod.trim().length >= 3 && (
        <Card title={`3. ${t('dw_step3')}`}>
          <div className="stack">
            <div className="table-wrap"><table className="table">
              <thead><tr><th>{t('animal')}</th><th>{t('dw_weight')}</th><th className="num">{t('dw_dose')}</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.a.id}>
                  <td><b>{r.a.name ?? r.a.internal_id}</b><div className={`small ${r.stale ? 'warn-text' : 'muted'}`}>{r.a.last_weighing ? (r.stale ? `⚠ ${t('dw_weighed_ago', { n: daysSince(r.a.last_weighing) })}` : t('dw_weighed_on', { date: d(r.a.last_weighing) })) : `⚠ ${t('dw_never_weighed')}`}</div>
                    {r.caprine && <div className="small warn-text">⚠ {t('dw_goat')}</div>}</td>
                  <td><input className="w-num" type="number" min={1} max={300} step="0.1" aria-label={t('dw_weight_of', { name: r.a.name ?? r.a.internal_id })} placeholder={r.a.last_weight ? fmt(Number(r.a.last_weight)) : 'kg'}
                    value={weights[r.a.id] ?? (r.stale ? '' : String(r.a.last_weight))} onChange={(e) => setWeights({ ...weights, [r.a.id]: e.target.value })} /> kg</td>
                  <td className="num">{r.auto ? <b className="dose">{fmt(r.auto)} mL</b> : (
                    <input className="w-num" type="number" min={0.1} step="0.1" aria-label={t('dw_dose_of', { name: r.a.name ?? r.a.internal_id })} value={manualDose[r.a.id] ?? ''} onChange={(e) => setManualDose({ ...manualDose, [r.a.id]: e.target.value })} />
                  )}</td>
                </tr>
              ))}
                <tr><td colSpan={2}><b>{t('dw_total')}</b></td><td className="num"><b className="dose">{fmt(total)} mL</b></td></tr></tbody>
            </table></div>
            <p className="small muted" style={{ margin: 0 }}>{kgPerMl ? t('dw_calc', { kg: fmt(kgPerMl) }) : t('dw_calc_manual')}{maxMl ? ` ${t('dw_max', { n: maxMl })}` : ''}
              {meatDays != null ? ` · ${t('dw_meat_until', { date: d(addDays(date, meatDays)) })}` : ''}{milkExcluded ? ` · ${t('dw_milk_excluded')}` : milkDays ? ` · ${t('dw_milk_until', { date: d(addDays(date, milkDays)) })}` : ''}</p>

            <div className="row wrap small"><span className="field-label">{t('hp_recall')}</span>{RECALLS.map((n) => (
              <button key={n} type="button" aria-pressed={recall === addDays(date, n)} className={`btn small ${recall === addDays(date, n) ? 'primary' : 'ghost'}`} onClick={() => setRecall(recall === addDays(date, n) ? '' : addDays(date, n))}>{t('hp_days', { n })}</button>
            ))}{recall && <span>{d(recall)}</span>}</div>

            <div className="grid2">
              <Field label={t('ct_lot_label')} hint={t('ct_lot_hint')}><input value={lot} onChange={(e) => setLot(e.target.value)} /></Field>
              <div className="field"><span className="field-label">{t('ct_product_photo')}</span>
                <label className="btn small" style={{ alignSelf: 'flex-start' }}>📷 {photo ? t('ct_photo_ok') : t('ct_take_photo')}
                  <input type="file" accept="image/*" capture="environment" hidden onChange={async (e) => { const x = e.target.files?.[0]; if (x) setPhoto(await shrink(x, 1400)); e.target.value = ''; }} /></label></div>
            </div>
            {by === 'farmer' && <>
              <fieldset className="radio-list"><legend className="field-label">{t('dw_delivery')} *</legend>
                {(['prescription', 'care_protocol', 'none'] as const).map((v) => (
                  <label key={v} className="row"><input type="radio" name="delivery" checked={delivery === v} onChange={() => setDelivery(v)} />{t(`dw_deliv.${v}`)}</label>
                ))}
                {(delivery === 'prescription' || delivery === 'care_protocol') && <Field label={t('dw_ref')}><input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>}
                {delivery === 'none' && <p className="small warn-text" style={{ margin: 0 }}>{t('dw_no_prescription_note')}</p>}
              </fieldset>
              <label className={`declaration ${agree ? 'on' : ''}`}>
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span><b>{t('dw_decl_title')}</b> {decl ? (decl[lang] ?? decl.fr).replace(/^[^.]*\.\s*/, '') : ''}</span>
              </label>
            </>}
            <ErrorMsg error={s.error} />
            <button className="btn primary" disabled={!ready || s.busy} onClick={() => s.run()}>✓ {t('dw_validate', { n: rows.length })}</button>
            <p className="small muted" style={{ margin: 0, textAlign: 'center' }}>{by === 'farmer' ? t('dw_validate_note') : t('dw_validate_vet_note')}</p>
          </div>
        </Card>
      )}
    </div>
  );
}
