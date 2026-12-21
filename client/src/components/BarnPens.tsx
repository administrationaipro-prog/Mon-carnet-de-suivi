/**
 * Bergerie par lots : fiche d'une case (animaux du lot, ration habituelle) et « Placer mes lots »
 * (ordre des cases de gauche à droite, largeur, cases vides). Descriptif : aucune ration conseillée.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { put } from '../api';
import { useApp } from '../state';
import { ErrorMsg, Modal, useSubmit } from './ui';
import type { Barn, BarnLot, BarnSlot, Pen, PenWidth, SceneAnimal } from './sceneLayout';

/** Couleur d'un lot (aperçu et pastilles), d'après son rang dans la liste des lots. */
const SW = ['#E9C46A', '#C8805A', '#8FB573', '#D9A27A', '#A98BC4', '#7FB0C9', '#E39B9B', '#B7A27A'];
const lotColor = (lots: BarnLot[], id: string) => SW[Math.max(0, lots.findIndex((l) => l.id === id)) % SW.length];

export function PenSheet({ pen, animals, barn, canWrite, onClose }: { pen: Pen; animals: SceneAnimal[]; barn: Barn | null | undefined; canWrite: boolean; onClose: () => void }) {
  const { t, num } = useApp();
  const list = animals.filter((a) => !a.watch && a.place !== 'pasture' && (a.lot_id ?? null) === pen.lot_id)
    .sort((a, b) => Number(b.age_days === null || b.age_days >= 180) - Number(a.age_days === null || a.age_days >= 180) || a.label.localeCompare(b.label));
  const lot: BarnLot | undefined = barn?.lots.find((l) => l.id === pen.lot_id);
  const q = (v: number | null) => (v === null ? t('fd_free') : `${num(v, v < 1 ? 2 : 1)} kg`);
  const items = (lot?.items ?? []).map((i) => i.split === 'age' && i.qty_young !== null ? t('pen_item_age', { food: i.label, a: q(i.qty), y: q(i.qty_young) }) : `${i.label} ${q(i.qty)}`);
  const times = (lot?.times ?? []).map((x) => t(`fd_${x}`).toLowerCase()).join(` ${t('pen_and')} `);
  return (
    <Modal title={`${pen.label ?? t('sc_no_lot')} · ${t('pen_n', { n: pen.n })}`} onClose={onClose}>
      <div className="stack-sm">
        {pen.lot_id && (
          <div className="pen-ration">🍽️ {items.length ? <><b>{t('pen_ration')} :</b> {items.join(' + ')} {t('pen_per_head')}{times ? ` · ${times}` : ''}</> : t('pen_no_ration')}</div>
        )}
        <ul className="pen-animals">
          {list.map((a) => (
            <li key={a.id}><Link to={`/herd/${a.id}`}>
              <span><b>{a.label}</b> <small>{a.sex === 'M' ? '♂' : '♀'}{a.age_days !== null ? ` · ${a.age_days < 60 ? t('pen_days', { n: a.age_days }) : a.age_days < 730 ? t('pen_months', { n: Math.round(a.age_days / 30.4) }) : t('pen_years', { n: Math.floor(a.age_days / 365.25) })}` : ''}</small></span>
              {a.lambing_due ? <span className="pen-tag">{t('pen_pregnant')}</span> : null}
            </Link></li>
          ))}
        </ul>
        <div className="grid2">
          <Link className="btn primary" to={`/herd?lot=${pen.lot_id ?? 'none'}`}>{t('pen_see_herd')}</Link>
          {canWrite && pen.lot_id && <Link className="btn" to="/feeding">{t('fd_plan_link')}</Link>}
        </div>
      </div>
    </Modal>
  );
}

type Row = { key: string; slot: BarnSlot };

/** « Placer mes lots » : de gauche (porte) à droite, comme en entrant dans la bergerie. */
export function BarnArrange({ barn, animals, onClose, onSaved }: { barn: Barn; animals: SceneAnimal[]; onClose: () => void; onSaved: () => void }) {
  const { t, farm } = useApp();
  const inBox = (id: string) => animals.filter((a) => a.lot_id === id && !a.watch && a.place !== 'pasture').length;
  const outside = (id: string) => animals.filter((a) => a.lot_id === id && a.place === 'pasture').length;
  const lotOf = new Map(barn.lots.map((l) => [l.id, l]));
  // départ : la disposition enregistrée, puis les autres lots (à droite)
  const [rows, setRows] = useState<Row[]>(() => {
    const out: Row[] = [];
    let n = 0;
    for (const s of barn.slots ?? []) if (s.kind === 'empty' || lotOf.has(s.lot_id)) out.push({ key: s.kind === 'lot' ? s.lot_id : `e${n++}`, slot: s });
    for (const l of barn.lots) if (!out.some((r) => r.key === l.id)) out.push({ key: l.id, slot: { kind: 'lot', lot_id: l.id, width: 'normal' } });
    return out;
  });
  const [moved, setMoved] = useState<string | null>(null);
  const move = (i: number, d: number) => {
    const j = i + d; if (j < 0 || j >= rows.length) return;
    const r = [...rows]; [r[i], r[j]] = [r[j], r[i]]; setRows(r); setMoved(r[j].key);
  };
  const set = (i: number, s: Partial<BarnSlot>) => setRows(rows.map((r, k) => (k === i ? { ...r, slot: { ...r.slot, ...s } as BarnSlot } : r)));
  const save = useSubmit(async () => {
    await put(`/farms/${farm!.id}/barn-layout`, { slots: rows.map((r) => r.slot) });
    onSaved();
  });
  const W: Record<PenWidth, number> = { narrow: 0.6, normal: 1, wide: 1.6 };
  // aperçu : seulement ce qui se voit dans la bergerie (lots présents en box et cases vides)
  const shown = rows.filter((r) => r.slot.kind === 'empty' || inBox(r.slot.lot_id) > 0);
  const name = (r: Row) => (r.slot.kind === 'lot' ? lotOf.get(r.slot.lot_id)?.name ?? '' : r.slot.label || t('arr_empty'));
  const pastureLots = barn.lots.filter((l) => outside(l.id) > 0 && inBox(l.id) === 0);
  return (
    <Modal title={t('arr_title')} onClose={onClose}>
      <div className="stack-sm">
        <p className="small muted" style={{ margin: 0 }}>{t('arr_hint')}</p>
        <div className="arr-preview" aria-hidden="true">
          {shown.map((r) => (
            <div key={r.key} className={r.slot.kind === 'empty' ? 'empty' : ''} style={{ flexGrow: W[r.slot.width] * (r.slot.kind === 'empty' ? 0.7 : 1), flexBasis: 0, background: r.slot.kind === 'lot' ? lotColor(barn.lots, r.slot.lot_id) : undefined }}>
              <span>{name(r)}</span>
            </div>
          ))}
        </div>
        <div className="arr-ends" aria-hidden="true"><span>⬅ {t('arr_left')}</span><span>{t('arr_right')} ➡</span></div>
        {rows.map((r, i) => {
          const lot = r.slot.kind === 'lot' ? lotOf.get(r.slot.lot_id) : null;
          const n = lot ? inBox(lot.id) : 0;
          const sub = !lot ? t('arr_empty_sub') : n > 0 ? t('pen_n', { n }) : outside(lot.id) > 0 ? t('arr_at_pasture') : t('arr_no_animal');
          return (
            <div key={r.key} className={`arr-row${moved === r.key ? ' moved' : ''}`} onAnimationEnd={() => setMoved(null)} data-testid="arr-row">
              <div className="arr-head">
                <span className="arr-sw" style={{ background: lot ? lotColor(barn.lots, lot.id) : 'repeating-linear-gradient(135deg,#cdb8a4 0 4px,#efe3d6 4px 8px)' }} aria-hidden="true" />
                <span className="arr-name">
                  {r.slot.kind === 'empty'
                    ? <input value={r.slot.label ?? ''} maxLength={30} placeholder={t('arr_empty_ph')} aria-label={t('arr_empty_name')} onChange={(e) => set(i, { label: e.target.value })} />
                    : <b>{lot?.name}</b>}
                  <small>{sub}</small>
                </span>
                <span className="arr-moves">
                  <button type="button" className="icon-btn" disabled={i === 0} aria-label={t('arr_move_left', { name: name(r) })} onClick={() => move(i, -1)}>◀</button>
                  <button type="button" className="icon-btn" disabled={i === rows.length - 1} aria-label={t('arr_move_right', { name: name(r) })} onClick={() => move(i, 1)}>▶</button>
                  {r.slot.kind === 'empty' && <button type="button" className="icon-btn" aria-label={t('arr_remove')} onClick={() => setRows(rows.filter((_, k) => k !== i))}>✕</button>}
                </span>
              </div>
              <div className="segmented" role="group" aria-label={t('arr_width', { name: name(r) })}>
                {(['narrow', 'normal', 'wide'] as PenWidth[]).map((w) => (
                  <button key={w} type="button" className={r.slot.width === w ? 'on' : ''} aria-pressed={r.slot.width === w} onClick={() => set(i, { width: w })}>{t(`arr_w.${w}`)}</button>
                ))}
              </div>
            </div>
          );
        })}
        <button type="button" className="arr-add" onClick={() => setRows([...rows, { key: `e${Date.now()}`, slot: { kind: 'empty', label: '', width: 'narrow' } }])}>＋ {t('arr_add_empty')}</button>
        {pastureLots.length > 0 && <p className="arr-note" style={{ margin: 0 }}>🌿 {t('arr_pasture_note', { names: pastureLots.map((l) => l.name).join(', ') })}</p>}
        <ErrorMsg error={save.error} />
        <button type="button" className="btn primary" disabled={save.busy} onClick={() => save.run()}>{t('arr_save')}</button>
        <small className="muted" style={{ textAlign: 'center' }}>{t('arr_new_lots')}</small>
      </div>
    </Modal>
  );
}
