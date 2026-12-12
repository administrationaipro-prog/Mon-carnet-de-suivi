import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { del, post, todayIso } from '../api';
import { useUndo } from '../components/Undo';
import { useApp } from '../state';
import { shrink } from '../photo';
import { Card, ErrorMsg, Field, Notice, useLoad, useSubmit } from '../components/ui';
import { SheepArt, zonesOf, type Zone } from '../components/SheepArt';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { useBreeds } from './Herd';

const ZONE_ICON: Record<Zone, string> = { head: '👁️', fleece: '🧶', belly: '🫁', rear: '💩', legs: '🦶', udder: '🍼' };
const SEVERITIES = [['mild', '🙂'], ['watch', '😟'], ['urgent', '🚨']] as const;

/** « J'ai remarqué quelque chose » : l'animal, la zone touchée sur son portrait, ce qu'on voit, la gravité, une photo. */
export function Observe() {
  const { t, farm } = useApp();
  const undo = useUndo();
  const [params] = useSearchParams();
  const { label } = useBreeds();
  const animals = useLoad<any[]>(farm ? `/farms/${farm.id}/animals` : null);
  const [animalId, setAnimalId] = useState(params.get('animal') ?? '');
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [zone, setZone] = useState<Zone | null>(null);
  const [signs, setSigns] = useState<string[]>([]);
  const [other, setOther] = useState('');
  const [severity, setSeverity] = useState<'mild' | 'watch' | 'urgent'>('watch');
  const [date, setDate] = useState(todayIso());
  const [photos, setPhotos] = useState<File[]>([]);
  const [done, setDone] = useState<{ id: string; urgent: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const previews = useMemo(() => photos.map((p) => URL.createObjectURL(p)), [photos]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  const list = (animals.data ?? []).filter((a) => a.status === 'active');
  const a = list.find((x) => x.id === animalId);
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    const f = n ? list.filter((x) => `${x.name ?? ''} ${x.internal_id} ${x.official_id ?? ''}`.toLowerCase().includes(n)) : list;
    return all || n ? f : f.slice(0, 8);
  }, [list, q, all]); // eslint-disable-line react-hooks/exhaustive-deps
  const zones = a ? zonesOf(a) : [];
  const signList = zone ? t(`sign.${zone}`).split('|') : [];
  const toggle = (s: string) => setSigns(signs.includes(s) ? signs.filter((x) => x !== s) : [...signs, s]);
  const pickZone = (z: Zone) => { setZone(z); setSigns([]); };

  const s = useSubmit(async () => {
    const what = [...signs, ...(other.trim() ? [other.trim()] : [])];
    const ev = await post(`/farms/${farm!.id}/health`, {
      animal_id: a.id, date, type: 'observation', body_zone: zone, signs: what, severity,
      symptoms: `${t(`zone.${zone}`)} : ${what.join(', ')}`,
    });
    for (const p of photos) await post(`/farms/${farm!.id}/health/${ev.id}/photos`, await shrink(p));
    setDone({ id: ev.id, urgent: severity === 'urgent' });
    const fid = farm!.id;
    undo({ title: t('hh_saved.observation'), sub: a.name ?? a.internal_id, undo: async () => { await del(`/farms/${fid}/health/${ev.id}`); setDone(null); } });
  });
  if (!farm) return null;
  const name = a ? a.name ?? a.internal_id : '';
  const reset = () => { setDone(null); setZone(null); setSigns([]); setOther(''); setSeverity('watch'); setPhotos([]); };

  if (done) return (
    <div className="stack">
      <h1>👀 {t('ob_title')}</h1>
      {done.urgent && <Notice kind="error"><b>🚨 {t('ob_urgent_call')}</b> <Link to="/veterinaire">{t('ob_contact_vet')}</Link></Notice>}
      <Card><div className="stack" style={{ alignItems: 'center', textAlign: 'center' }}>
        <AnimalPortrait a={a} size={96} />
        <p style={{ margin: 0 }}>{t('ob_done', { name })}</p>
        <div className="row wrap" style={{ justifyContent: 'center' }}>
          <Link className="btn primary" to={`/herd/${a.id}`}>{t('ob_see_card')}</Link>
          <button className="btn" onClick={reset}>{t('ob_again')}</button>
          <Link className="btn ghost" to="/health">← {t('health_title')}</Link>
        </div>
      </div></Card>
    </div>
  );

  const ready = !!a && !!zone && (signs.length > 0 || other.trim().length > 1);
  return (
    <div className="stack observe">
      <div className="row between wrap"><h1>👀 {t('ob_title')}</h1><Link className="btn small" to="/health">← {t('health_title')}</Link></div>
      <Card title={t('ob_which')}>
        <div className="stack-sm">
          {list.length > 8 && <input type="search" placeholder={t('ob_search')} aria-label={t('ob_search')} value={q} onChange={(e) => setQ(e.target.value)} />}
          <div className="chips">{shown.map((x) => (
            <button key={x.id} type="button" className={`chip-btn ${x.id === animalId ? 'on' : ''}`} aria-pressed={x.id === animalId} onClick={() => { setAnimalId(x.id); setZone(null); setSigns([]); }}>
              <AnimalPortrait a={x} size={26} />{x.name ?? x.internal_id}
            </button>
          ))}</div>
          {!q && !all && list.length > 8 && <button type="button" className="btn ghost small" onClick={() => setAll(true)}>{t('ob_more', { n: list.length })}</button>}
        </div>
      </Card>

      {a && <Card title={t('ob_touch')}>
        <div className="zone-art">
          <SheepArt a={a} title={t('portrait_hint', { breed: label(a.breed_code, a.breed_mix) })} />
          {zones.map((z) => (
            <button key={z.zone} type="button" className={`zone-spot ${zone === z.zone ? 'on' : ''}`} style={{ left: `${(z.x / 320) * 100}%`, top: `${(z.y / 210) * 100}%` }}
              aria-pressed={zone === z.zone} onClick={() => pickZone(z.zone)}>
              <i aria-hidden>{ZONE_ICON[z.zone]}</i><span>{t(`zone.${z.zone}`)}</span>
            </button>
          ))}
        </div>
        <div className="row between small muted" style={{ marginTop: '.4rem' }}>
          <span>{t('portrait_hint', { breed: label(a.breed_code, a.breed_mix) })}</span>
          {a.photo_file_id && <AnimalPortrait a={a} size={40} />}
        </div>
        {!zone && <p className="small muted" style={{ margin: '.3rem 0 0' }}>{t('ob_pick_zone')}</p>}
      </Card>}

      {a && zone && <Card title={`${ZONE_ICON[zone]} ${t('ob_seen', { zone: t(`zone.${zone}`) })}`}>
        <div className="chips">{signList.map((x) => <button key={x} type="button" className={`chip-btn ${signs.includes(x) ? 'on' : ''}`} aria-pressed={signs.includes(x)} onClick={() => toggle(x)}>{x}</button>)}</div>
        <Field label={t('ob_other')}><input value={other} onChange={(e) => setOther(e.target.value)} maxLength={80} /></Field>
      </Card>}

      {a && zone && <Card title={t('ob_severity')}>
        <div className="sev-grid" role="radiogroup" aria-label={t('ob_severity')}>{SEVERITIES.map(([k, e]) => (
          <button key={k} type="button" role="radio" aria-checked={severity === k} className={`sev ${k} ${severity === k ? 'on' : ''}`} onClick={() => setSeverity(k)}><b aria-hidden>{e}</b>{t(`sev.${k}`)}</button>
        ))}</div>
        <div className="grid3" style={{ marginTop: '.7rem' }}>
          <Field label={t('date')} required><input type="date" required max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={t('hp_photos')} hint={t('hp_photos_hint')}>
            <input ref={fileRef} type="file" accept="image/*" capture="environment" multiple aria-label={t('hp_photos')} onChange={(e) => setPhotos([...photos, ...Array.from(e.target.files ?? [])].slice(0, 4))} />
          </Field>
        </div>
        {photos.length > 0 && <div className="photo-row">{photos.map((p, i) => (
          <span key={i} className="photo-thumb"><img src={previews[i]} alt={p.name} /><button type="button" className="btn small ghost" aria-label={t('delete')} onClick={() => setPhotos(photos.filter((_, j) => j !== i))}>✕</button></span>
        ))}</div>}
      </Card>}

      {a && zone && <>
        <ErrorMsg error={s.error} />
        <button className="btn primary block xl" disabled={!ready || s.busy} onClick={() => s.run()}>{t('ob_save')}</button>
        <p className="small muted" style={{ textAlign: 'center', margin: 0 }}>{t('ob_note_diag')}</p>
      </>}
    </div>
  );
}
