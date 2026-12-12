import { useRef, useState } from 'react';
import { shrink } from '../photo';
import { ApiError, del, post, todayIso, uuid } from '../api';
import { enqueue } from '../offline';
import { useUndo } from './Undo';
import { useApp } from '../state';
import { ErrorMsg, Field, Notice, numOrNull } from './ui';
import { Icon } from './Icon';

type Props = {
  submitLabel?: string;
  animal: { id: string; internal_id: string; name?: string | null; birth_date?: string | null } | null;
  last?: { date: string; weight_kg: number } | null;
  onSaved?: () => void;
  onUndone?: () => void;
  /** Animal inscrit au concours des jeunes : photo et alimentation demandées à chaque pesée. */
  contest?: boolean;
};

const addDaysIso = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const coarse = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

/** Saisie d’une pesée : validation serveur, confirmation explicite des alertes, file hors connexion. */
export function WeighingForm({ animal, last, onSaved, onUndone, submitLabel, contest }: Props) {
  const { t, farm, online, num } = useApp();
  const undo = useUndo();
  const [f, setF] = useState({ date: todayIso(), weight_kg: '', height_cm: '', length_cm: '', note: '' });
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [diet, setDiet] = useState<string[]>([]);
  const [photo, setPhoto] = useState<{ name: string; mime: string; data_base64: string } | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);

  const submit = async (confirm = false) => {
    if (!animal || !farm) return;
    setBusy(true); setError(null); setMsg(null);
    const body = { date: f.date, weight_kg: numOrNull(f.weight_kg) ?? NaN, height_cm: numOrNull(f.height_cm), length_cm: numOrNull(f.length_cm), note: f.note || null, ...(contest && diet.length ? { diet } : {}) };
    if (!(body.weight_kg > 0)) { setError(new ApiError(400, 'weight_not_positive')); setBusy(false); return; }
    if (animal.birth_date && body.date < animal.birth_date) { setError(new ApiError(400, 'date_before_birth')); setBusy(false); return; }
    const client_uuid = uuid();
    try {
      if (!online) throw new ApiError(0, 'network');
      const w = await post<any>(`/farms/${farm.id}/animals/${animal.id}/weighings`, { ...body, confirm, client_uuid });
      if (contest && photo && w?.id) await post(`/farms/${farm.id}/weighings/${w.id}/photo`, photo);
      setMsg(t('weighing_saved')); setWarnings(null); setPhoto(null);
      const fid = farm.id;
      undo({ title: t('weighing_saved'), sub: `${animal.name ?? animal.internal_id} · ${num(body.weight_kg)} kg`,
        undo: w?.id ? async () => { await del(`/farms/${fid}/weighings/${w.id}?reason=${encodeURIComponent(t('undo'))}`); setMsg(null); onUndone?.(); } : undefined });
      setF({ ...f, weight_kg: '', height_cm: '', length_cm: '', note: '' });
      onSaved?.();
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) setWarnings(e.details?.warnings ?? []);
      else if (e instanceof ApiError && e.status === 0) {
        enqueue({ client_uuid, farmId: farm.id, animalId: animal.id, animalLabel: animal.name ?? animal.internal_id, body, queued_at: new Date().toISOString() });
        setMsg(t('weighing_queued')); setF({ ...f, weight_kg: '', height_cm: '', length_cm: '', note: '' });
        onSaved?.();
      } else setError(e);
    } finally { setBusy(false); }
  };
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => { setF({ ...f, [k]: e.target.value }); setWarnings(null); };
  const today = todayIso(), yesterday = addDaysIso(today, -1);
  // Pavé numérique : chiffres, virgule (2 décimales max), effacement
  const key = (k: string) => {
    setWarnings(null); setMsg(null);
    setF((cur) => {
      let v = cur.weight_kg.replace('.', ',');
      if (k === 'del') v = v.slice(0, -1);
      else if (k === ',') { if (!v.includes(',')) v = (v || '0') + ','; }
      else if (!(v.includes(',') && v.split(',')[1].length >= 2) && v.replace(',', '').length < 5) v = v === '0' ? k : v + k;
      return { ...cur, weight_kg: v };
    });
  };
  const w = numOrNull(f.weight_kg);
  const days = last && f.date > last.date ? Math.round((Date.parse(f.date) - Date.parse(last.date)) / 86400000) : 0;
  const estGmq = w && last && days > 0 ? Math.round(((w - last.weight_kg) * 1000) / days) : null;

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(false); }}>
      <div className="date-chips">
        <button type="button" className={f.date === today ? 'on' : ''} onClick={() => setF({ ...f, date: today })}>{t('today_cap')}</button>
        <button type="button" className={f.date === yesterday ? 'on' : ''} onClick={() => setF({ ...f, date: yesterday })}>{t('yesterday_cap')}</button>
        <input type="date" aria-label={t('date')} required max={today} min={animal?.birth_date ?? undefined} value={f.date} onChange={up('date')} />
      </div>
      <div className="weight-box">
        <label htmlFor="weight-input">{t('weight_kg')}</label>
        <div className="weight-input">
          <span className="autosize"><span aria-hidden="true">{f.weight_kg || '0,0'}</span><input id="weight-input" size={1} aria-label={t('weight_kg')} inputMode={coarse() ? 'none' : 'decimal'} autoComplete="off" placeholder="0,0" required
            value={f.weight_kg} onChange={(e) => { setF({ ...f, weight_kg: e.target.value.replace(/[^0-9.,]/g, '') }); setWarnings(null); }} autoFocus /></span>
          <span className="unit">kg</span>
        </div>
        <div className="row wrap" style={{ gap: '.4rem', minHeight: 26 }}>
          {estGmq !== null && <span className={`chip ${estGmq < 0 ? 'err' : 'ok'}`}>{t('gmq_estimated')} : {estGmq} {t('gmq_unit')}</span>}
          {w && last ? <span className="chip">{w - last.weight_kg >= 0 ? '+' : ''}{num(w - last.weight_kg, 2)} kg</span> : null}
          {last && <span className="small muted">{t('last_weighing')} : {num(last.weight_kg, 2)} kg</span>}
        </div>
      </div>
      <div className="keypad" aria-hidden="true">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0'].map((k) => <button type="button" tabIndex={-1} key={k} onClick={() => key(k)}>{k}</button>)}
        <button type="button" tabIndex={-1} onClick={() => key('del')} aria-label="⌫"><Icon name="del" size={26} /></button>
      </div>
      <details className="more">
        <summary>＋ {t('more_measures')}</summary>
        <div className="grid2" style={{ marginTop: '.7rem' }}>
          <Field label={`${t('height_cm')} (${t('optional')})`}><input type="number" step="0.1" min="1" inputMode="decimal" value={f.height_cm} onChange={up('height_cm')} /></Field>
          <Field label={`${t('length_cm')} (${t('optional')})`}><input type="number" step="0.1" min="1" inputMode="decimal" value={f.length_cm} onChange={up('length_cm')} /></Field>
        </div>
        <Field label={`${t('note')} (${t('optional')})`}><input value={f.note} onChange={up('note')} /></Field>
        <p className="small muted">{t('measure_hint')}</p>
      </details>
      {contest && (
        <div className="ct-weigh">
          <div className="small"><b>🏆 {t('ct_weigh_title')}</b></div>
          <div>
            <input ref={photoRef} type="file" accept="image/*" capture="environment" hidden aria-label={t('ct_weigh_photo')} onChange={async (e) => { const x = e.target.files?.[0]; if (x) setPhoto(await shrink(x, 1400)); e.target.value = ''; }} />
            <button type="button" className={`btn small ${photo ? 'primary' : ''}`} onClick={() => photoRef.current?.click()}>📷 {photo ? t('ct_photo_ok') : t('ct_weigh_photo')}</button>
            {!photo && <span className="small muted"> {t('ct_weigh_photo_hint')}</span>}
          </div>
          <div className="row wrap" role="group" aria-label={t('ct_diet_now')}>
            <span className="small">{t('ct_diet_now')} :</span>
            {['milk', 'concentrate', 'hay', 'pasture', 'weaned'].map((k) => (
              <button key={k} type="button" aria-pressed={diet.includes(k)} className={`ct-pill ${diet.includes(k) ? 'on' : ''}`} onClick={() => setDiet(diet.includes(k) ? diet.filter((z) => z !== k) : [...diet, k])}>{t(`ct_diet.${k}`)}</button>
            ))}
          </div>
        </div>
      )}
      {warnings && (
        <Notice kind="warn">
          {t('confirm_warnings', { list: warnings.map((x) => t(`warn.${x}`)).join(' ; ') })}
          <div className="row"><button type="button" className="btn primary small" onClick={() => submit(true)} disabled={busy}>{t('confirm')}</button><button type="button" className="btn small" onClick={() => setWarnings(null)}>{t('cancel')}</button></div>
        </Notice>
      )}
      <ErrorMsg error={error} />
      {msg && <Notice kind="ok">{msg}</Notice>}
      <button className="btn primary block xl" disabled={busy || !animal}><Icon name="check" />{submitLabel ?? t('save_weighing')}</button>
    </form>
  );
}
