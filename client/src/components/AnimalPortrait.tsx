import { useState } from 'react';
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

/**
 * Ajouter, changer ou retirer la photo de l'animal (fiche) : prendre une photo
 * avec l'appareil, ou en choisir une déjà dans la galerie du téléphone.
 */
export function PortraitEditor({ a, onChange }: { a: A; onChange: () => void }) {
  const { t, farm } = useApp();
  const [open, setOpen] = useState(false);
  const up = useSubmit(async (f: File) => { await post(`/farms/${farm!.id}/animals/${a.id}/photo`, await shrink(f, 900)); onChange(); });
  const rm = useSubmit(async () => { await del(`/farms/${farm!.id}/animals/${a.id}/photo`); onChange(); });
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; setOpen(false); if (f) up.run(f); e.target.value = ''; };
  const label = a.photo_file_id ? t('photo_change') : t('photo_add');
  return (
    <div className="portrait-edit">
      <button type="button" className="portrait-btn" disabled={up.busy} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((v) => !v)} aria-label={label} title={label}>📷</button>
      {a.photo_file_id && <button type="button" className="portrait-btn rm" disabled={rm.busy} onClick={() => rm.run()} aria-label={t('photo_remove')} title={t('photo_remove')}>✕</button>}
      {open && <>
        <div className="portrait-backdrop" onClick={() => setOpen(false)} aria-hidden />
        <div className="portrait-menu" role="menu" aria-label={label}>
          <p className="portrait-menu-title">{label}</p>
          <label role="menuitem" className="portrait-opt">📷 {t('photo_take')}
            <input type="file" accept="image/*" capture="environment" hidden aria-label={t('photo_take')} onChange={pick} /></label>
          <label role="menuitem" className="portrait-opt">🖼️ {t('photo_gallery')}
            <input type="file" accept="image/*" hidden aria-label={t('photo_gallery')} onChange={pick} /></label>
          <button type="button" className="portrait-cancel" onClick={() => setOpen(false)}>{t('cancel')}</button>
        </div>
      </>}
      <ErrorMsg error={up.error || rm.error} />
    </div>
  );
}
