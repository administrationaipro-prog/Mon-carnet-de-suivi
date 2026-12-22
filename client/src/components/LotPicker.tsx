import { useMemo, useState } from 'react';
import { patch, post, put } from '../api';
import { useApp } from '../state';
import { ErrorMsg, Modal, useLoad, useSubmit } from './ui';
import { useUndo } from './Undo';

/**
 * Changer de lot ou de parcelle, pour un ou plusieurs animaux (Mon cheptel, fiche de l'animal, Alimentation).
 * Une parcelle est occupée par un lot : la choisir revient à rejoindre ce lot ; sur une parcelle libre,
 * « Créer un lot ici » crée un lot au nom de la parcelle et le met au pré dessus.
 * `before` : lot actuel de chaque animal, pour « Annuler ».
 */
export function LotPicker({ ids, before, title, onClose, onDone, onUndone }: {
  ids: string[]; before: Record<string, string | null>; title?: string;
  onClose: () => void; onDone: () => void; onUndone?: () => void;
}) {
  const { t, farm } = useApp();
  const undo = useUndo();
  const lotsQ = useLoad<any[]>(`/farms/${farm!.id}/lots`);
  const parcelsQ = useLoad<any[]>(`/farms/${farm!.id}/parcels`);
  const [lot, setLot] = useState(''); // id de lot, 'none', ou 'parcel:<id>' (parcelle libre : lot créé à l'enregistrement)
  const [added, setAdded] = useState<any[]>([]);
  const [newName, setNewName] = useState<string | null>(null);
  const lots = useMemo(() => [...(lotsQ.data ?? []), ...added.filter((a) => !(lotsQ.data ?? []).some((l) => l.id === a.id))], [lotsQ.data, added]);
  const parcels = parcelsQ.data ?? [];
  const parcelOf = (lotId: string) => parcels.find((p) => p.lot_id === lotId && p.occupation === 'occupied');
  const current = new Set(ids.map((id) => before[id] ?? null));
  const only = current.size === 1 ? [...current][0] : undefined;
  const create = useSubmit(async () => {
    const name = (newName ?? '').trim();
    const same = lots.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (same) { setLot(same.id); setNewName(null); return; }
    const l = await post<any>(`/farms/${farm!.id}/lots`, { name });
    setAdded((x) => [...x, { ...l, animals: 0 }]); setLot(l.id); setNewName(null);
  });
  const chosenParcel = lot.startsWith('parcel:') ? parcels.find((p) => p.id === lot.slice(7)) : null;
  const target = chosenParcel ? null : lots.find((l) => l.id === lot);
  const goesOut = chosenParcel ? true : !!(target && (target.pasture || parcelOf(target.id)));
  const s = useSubmit(async () => {
    const fid = farm!.id;
    let lotId: string | null = lot === 'none' ? null : lot;
    let name = lot === 'none' ? t('no_lot') : target?.name ?? '';
    if (chosenParcel) {
      const same = lots.find((l) => l.name.toLowerCase() === chosenParcel.name.toLowerCase());
      const l = same ?? await post<any>(`/farms/${fid}/lots`, { name: chosenParcel.name });
      lotId = l.id; name = l.name;
    }
    const groups = new Map<string | null, string[]>();
    for (const id of ids) { const k = before[id] ?? null; groups.set(k, [...(groups.get(k) ?? []), id]); }
    await patch(`/farms/${fid}/animals/lot`, { ids, lot_id: lotId });
    if (chosenParcel) {
      await put(`/farms/${fid}/parcels/${chosenParcel.id}`, { name: chosenParcel.name, area_ha: chosenParcel.area_ha === null ? null : Number(chosenParcel.area_ha), notes: chosenParcel.notes, occupation: 'occupied', lot_id: lotId });
    }
    undo({ title: t('ch_lot_done', { n: ids.length }), sub: chosenParcel ? t('lp_on_parcel', { lot: name, parcel: chosenParcel.name }) : name,
      undo: async () => { for (const [k, xs] of groups) await patch(`/farms/${fid}/animals/lot`, { ids: xs, lot_id: k }); onUndone?.(); } });
    onDone();
  });
  const place = (l: any) => {
    const p = parcelOf(l.id);
    return p ? t('lp_at_parcel', { parcel: p.name }) : l.pasture ? t('lp_at_pasture') : t('lp_in_barn');
  };
  const free = parcels.filter((p) => p.occupation !== 'occupied' || !p.lot_id);
  return <Modal title={title ?? t('lp_title')} onClose={onClose}>
    <div className="stack-sm lot-picker">
      <p className="small muted" style={{ margin: 0 }}>{t('ch_lot_for', { n: ids.length })}</p>
      <h3 className="lp-h">📁 {t('lp_lots')}</h3>
      <div className="pick-cards">
        {lots.map((l) => (
          <button key={l.id} type="button" className={`pick-card lp-card${lot === l.id ? ' on' : ''}`} aria-pressed={lot === l.id} onClick={() => setLot(l.id)}>
            <span aria-hidden>{parcelOf(l.id) || l.pasture ? '🌿' : '🏠'}</span>
            <span className="lp-txt"><b>{l.name}</b><small>{t('lp_heads', { n: l.animals ?? 0 })} · {place(l)}{only === l.id ? ` · ${t('lp_here')}` : ''}</small></span>
          </button>
        ))}
        <button type="button" className={`pick-card${lot === 'none' ? ' on' : ''}`} aria-pressed={lot === 'none'} onClick={() => setLot('none')}><span aria-hidden>❔</span>{t('ch_no_lot')}</button>
        {newName === null && <button type="button" className="pick-card pick-card-new" onClick={() => setNewName('')}><span aria-hidden>＋</span>{t('ch_new_lot')}</button>}
      </div>
      {newName !== null && (
        <form className="row nowrap lot-new" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) create.run(); }}>
          <input autoFocus maxLength={100} placeholder={t('ch_new_lot_ph')} aria-label={t('ch_new_lot_name')} value={newName} onChange={(e) => setNewName(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
          <button type="submit" className="btn small primary" disabled={!newName.trim() || create.busy}>{t('ch_new_lot_create')}</button>
          <button type="button" className="btn small ghost" aria-label={t('close')} onClick={() => setNewName(null)}>✕</button>
        </form>
      )}
      <ErrorMsg error={create.error || lotsQ.error} />
      {parcels.length > 0 && <>
        <h3 className="lp-h">🌿 {t('lp_parcels')}</h3>
        <div className="pick-cards">
          {parcels.filter((p) => p.occupation === 'occupied' && p.lot_id).map((p) => (
            <button key={p.id} type="button" className={`pick-card lp-card${lot === p.lot_id ? ' on' : ''}`} onClick={() => setLot(p.lot_id)} aria-label={t('lp_join', { parcel: p.name, lot: p.lot_name })}>
              <span aria-hidden>🌿</span><span className="lp-txt"><b>{p.name}</b><small>{t('lp_occupied_by', { lot: p.lot_name })}</small></span>
            </button>
          ))}
          {free.map((p) => {
            const rest = p.occupation === 'rest';
            return (
              <button key={p.id} type="button" disabled={rest} className={`pick-card lp-card${lot === `parcel:${p.id}` ? ' on' : ''}${rest ? ' lp-rest' : ''}`} onClick={() => setLot(`parcel:${p.id}`)}
                aria-label={rest ? `${p.name} — ${t('lp_rest', { n: p.rest_days ?? 0 })}` : t('lp_create_here_for', { parcel: p.name })}>
                <span aria-hidden>{rest ? '💤' : '＋'}</span>
                <span className="lp-txt"><b>{p.name}</b><small>{rest ? t('lp_rest', { n: p.rest_days ?? 0 }) : t('lp_create_here')}</small></span>
              </button>
            );
          })}
        </div>
      </>}
      {lot && lot !== 'none' && goesOut && <p className="small lp-note">🌿 {chosenParcel ? t('lp_note_new', { parcel: chosenParcel.name }) : t('lp_note_out')}</p>}
      {!lots.length && !parcels.length && newName === null && <p className="small muted">{t('ch_no_lots_new')}</p>}
      <ErrorMsg error={s.error} />
      <button className="btn primary" disabled={!lot || s.busy || (only !== undefined && lot === (only ?? 'none'))} onClick={() => s.run()}>{t('save')}</button>
    </div>
  </Modal>;
}

/** Choisir des animaux à faire venir dans un lot (Alimentation). */
export function AddToLot({ lot, onClose, onDone, noLotOnly }: { lot: { id: string; name: string } | null; noLotOnly?: boolean; onClose: () => void; onDone: () => void }) {
  const { t, farm } = useApp();
  const h = useLoad<any>(`/farms/${farm!.id}/animals/herd`);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [pick, setPick] = useState(false);
  const all: any[] = (h.data?.animals ?? []).filter((a: any) => a.status === 'active' && (lot ? a.lot_id !== lot.id : true) && (!noLotOnly || !a.lot_id));
  const ql = q.trim().toLowerCase();
  const list = all.filter((a) => !ql || [a.internal_id, a.name, a.official_id].some((x) => x && String(x).toLowerCase().includes(ql)));
  const groups = new Map<string, any[]>();
  for (const a of list) { const k = a.lot_name ?? t('ch_no_lot'); groups.set(k, [...(groups.get(k) ?? []), a]); }
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const before = Object.fromEntries(all.map((a) => [a.id, a.lot_id ?? null]));
  const undo = useUndo();
  const s = useSubmit(async () => {
    const fid = farm!.id, ids = [...sel];
    const groups = new Map<string | null, string[]>();
    for (const id of ids) { const k = before[id] ?? null; groups.set(k, [...(groups.get(k) ?? []), id]); }
    await patch(`/farms/${fid}/animals/lot`, { ids, lot_id: lot!.id });
    undo({ title: t('ch_lot_done', { n: ids.length }), sub: lot!.name, undo: async () => { for (const [k, xs] of groups) await patch(`/farms/${fid}/animals/lot`, { ids: xs, lot_id: k }); onDone(); } });
    onDone();
  });
  if (pick) return <LotPicker ids={[...sel]} before={before} onClose={() => setPick(false)} onDone={onDone} />;
  return <Modal title={lot ? t('lp_add_to', { lot: lot.name }) : t('lp_assign_title')} onClose={onClose}>
    <div className="stack-sm">
      <input type="search" placeholder={t('lp_search')} aria-label={t('lp_search')} value={q} onChange={(e) => setQ(e.target.value)} />
      <ErrorMsg error={h.error} />
      <div className="lp-list">
        {[...groups].map(([g, xs]) => (
          <fieldset key={g} className="lp-group">
            <legend>{g} <span className="muted small">({xs.length})</span></legend>
            {xs.map((a) => (
              <label key={a.id} className="lp-row">
                <input type="checkbox" checked={sel.has(a.id)} onChange={() => toggle(a.id)} />
                <b>{a.internal_id}</b>{a.name && a.name !== a.internal_id ? <span className="muted">{a.name}</span> : null}
              </label>
            ))}
          </fieldset>
        ))}
        {h.data && !list.length && <p className="muted small">{t('lp_none')}</p>}
      </div>
      <ErrorMsg error={s.error} />
      {lot
        ? <button className="btn primary" disabled={!sel.size || s.busy} onClick={() => s.run()}>{t('lp_add_n', { n: sel.size, lot: lot.name })}</button>
        : <button className="btn primary" disabled={!sel.size} onClick={() => setPick(true)}>{t('lp_choose_for', { n: sel.size })}</button>}
    </div>
  </Modal>;
}
