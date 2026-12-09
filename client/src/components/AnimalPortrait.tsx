import { useRef, useState } from 'react';
import { del, post } from '../api';
import { useApp } from '../state';
import { shrink } from '../photo';
import { SheepArt, type ArtAnimal } from './SheepArt';
import { ErrorMsg, useSubmit } from './ui';

type A = ArtAnimal & { id: string; photo_file_id?: string | null; name?: string | null; internal_id?: string };

/** Photo de l'animal si l'éleveur en a ajouté une, sinon dessin fidèle à sa race, son sexe et son âge. */
export function AnimalPortrait({ a, size = 56, round = true }: { a: A; size?: number; round?: boolean }) {
  const { farm } = useApp();
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, borderRadius: round ? '50%' : 16 };
  if (a.photo_file_id && farm && !broken) {
    return <img className="portrait photo" style={style} src={`/api/farms/${farm.id}/animals/${a.id}/photo?v=${a.photo_file_id}`} alt={a.name ?? a.internal_id ?? ''} onError={() => setBroken(true)} />;
  }
  return <span className="portrait art" style={style}><SheepArt a={a} title={a.name ?? a.internal_id ?? ''} /></span>;
}

/** Ajouter, changer ou retirer la photo de l'animal (fiche). */
export function PortraitEditor({ a, onChange }: { a: A; onChange: () => void }) {
  const { t, farm } = useApp();
  const ref = useRef<HTMLInputElement>(null);
  const up = useSubmit(async (f: File) => { await post(`/farms/${farm!.id}/animals/${a.id}/photo`, await shrink(f, 900)); onChange(); });
  const rm = useSubmit(async () => { await del(`/farms/${farm!.id}/animals/${a.id}/photo`); onChange(); });
  return (
    <div className="portrait-edit">
      <input ref={ref} type="file" accept="image/*" capture="environment" hidden aria-label={t('photo_animal')} onChange={(e) => { const f = e.target.files?.[0]; if (f) up.run(f); e.target.value = ''; }} />
      <button type="button" className="portrait-btn" disabled={up.busy} onClick={() => ref.current?.click()} aria-label={a.photo_file_id ? t('photo_change') : t('photo_add')} title={a.photo_file_id ? t('photo_change') : t('photo_add')}>📷</button>
      {a.photo_file_id && <button type="button" className="portrait-btn rm" disabled={rm.busy} onClick={() => rm.run()} aria-label={t('photo_remove')} title={t('photo_remove')}>✕</button>}
      <ErrorMsg error={up.error || rm.error} />
    </div>
  );
}
