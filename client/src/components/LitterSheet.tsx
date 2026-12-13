import { useState } from 'react';
import { del, post } from '../api';
import { useApp } from '../state';
import { ErrorMsg, Field, Modal, useLoad, useSubmit } from './ui';
import type { Litter } from './sceneLayout';

/** Risques connus d'une litière sale chez les ovins et caprins (information générale, pas un diagnostic). */
export const LITTER_RISKS = ['cocci', 'neonatal', 'foot', 'mastitis', 'lungs', 'myiasis', 'worms'] as const;

type Cleaning = { id: string; date: string; kind: 'bedding' | 'mucking'; straw_qty: number | null; straw_name: string | null; straw_unit: string | null };

/** Fiche « Litière de la bergerie » : niveau estimé, part de chaque animal, risques, et nettoyage (paillage / curage). */
export function LitterSheet({ litter, farmId, canWrite, stock, onClose, onCleaned }: {
  litter: Litter; farmId: string; canWrite: boolean; stock: { id: string; name: string; unit: string; category: string }[];
  onClose: () => void; onCleaned: () => void;
}) {
  const { t, d, num } = useApp();
  const hist = useLoad<Cleaning[]>(`/farms/${farmId}/barn/cleanings`);
  const today = new Date().toISOString().slice(0, 10);
  const straws = [...stock.filter((s) => s.category === 'bedding'), ...stock.filter((s) => s.category === 'hay')];
  const [date, setDate] = useState(today);
  const [item, setItem] = useState(stock.find((s) => s.category === 'bedding')?.id ?? '');
  const [qty, setQty] = useState('');
  const [all, setAll] = useState(false);
  const save = useSubmit(async (kind: 'bedding' | 'mucking') => {
    const q = Number(qty.replace(',', '.'));
    await post(`/farms/${farmId}/barn/cleanings`, { date, kind, straw_item_id: item && q > 0 ? item : null, straw_qty: item && q > 0 ? q : null });
    onCleaned();
  });
  const remove = useSubmit(async (id: string) => { await del(`/farms/${farmId}/barn/cleanings/${id}`); hist.reload(); onCleaned(); });
  const pct = litter.pct;
  const bad = litter.level === 'dirty' || litter.level === 'very_dirty';
  const rows = all ? litter.per_animal : litter.per_animal.slice(0, 6);

  return (
    <Modal title={t('lt_title')} onClose={onClose}>
      <div className="stack-sm litter-sheet">
        <div className={`lt-level ${litter.level}`}>
          <div className="row between nowrap"><b>{t(`lt_level.${litter.level}`)}</b><b className="num">{pct === null ? '—' : `${pct} %`}</b></div>
          <div className="meter"><span style={{ width: `${pct ?? 0}%` }} /></div>
          <p className="small" style={{ margin: 0 }}>
            {litter.last_date
              ? t('lt_last', { kind: t(`lt_kind.${litter.last_kind}`), n: litter.days ?? 0, date: d(litter.last_date) })
              : t('lt_never')}
          </p>
        </div>
        <p className="small" style={{ margin: 0 }}>
          {litter.kg !== null && <>{t('lt_kg', { kg: num(litter.kg, 0) })} · </>}
          {t('lt_kg_day', { kg: num(litter.kg_day, 1), n: litter.box_count })}
          {litter.since_mucking_kg !== null && <> · {t('lt_under', { kg: num(litter.since_mucking_kg, 0) })}</>}
        </p>
        <p className="small muted" style={{ margin: 0 }}>{t('lt_hint')}</p>

        <h3 className="lt-h">{t('lt_per_animal')}</h3>
        <div className="mini-table lt-table">
          <span className="small muted">{t('lt_col_animal')}</span><span className="small muted">{t('lt_col_day')}</span><span className="small muted">{t('lt_col_share')}</span>
          {rows.map((a) => (
            <div key={a.id} style={{ display: 'contents' }}>
              <span>{a.label}</span><span className="num">{num(a.kg_day, 1)} kg</span>
              <span className="num lt-share"><i style={{ width: `${Math.min(100, a.share)}%` }} />{num(a.share, 1)} %</span>
            </div>
          ))}
        </div>
        {litter.per_animal.length > 6 && <button type="button" className="btn ghost small" onClick={() => setAll(!all)}>{all ? t('close') : t('v3_more_tasks', { n: litter.per_animal.length - 6 })}</button>}

        <div className={`lt-risks${bad ? ' warn' : ''}`}>
          <h3 className="lt-h">⚠️ {t('lt_risks_title')}</h3>
          <ul>{LITTER_RISKS.map((k) => <li key={k}><b>{t(`lt_risk.${k}`)}</b> — {t(`lt_risk_d.${k}`)}</li>)}</ul>
          <p className="small muted" style={{ margin: 0 }}>{t('lt_risks_note')}</p>
        </div>

        {canWrite && (
          <div className="lt-actions stack-sm">
            <h3 className="lt-h">{t('lt_clean_title')}</h3>
            <div className="row wrap">
              <Field label={t('date')}><input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} /></Field>
              {straws.length > 0 && <>
                <Field label={t('lt_straw')}>
                  <select value={item} onChange={(e) => setItem(e.target.value)}>
                    <option value="">{t('lt_straw_none')}</option>
                    {straws.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </Field>
                {item && <Field label={t('lt_straw_qty', { unit: straws.find((s) => s.id === item)?.unit ?? '' })}><input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} style={{ width: '6rem' }} /></Field>}
              </>}
            </div>
            <div className="row wrap">
              <button type="button" className="btn primary" disabled={save.busy} onClick={() => save.run('bedding')}>🌾 {t('lt_do_bedding')}</button>
              <button type="button" className="btn" disabled={save.busy} onClick={() => save.run('mucking')}>🧹 {t('lt_do_mucking')}</button>
            </div>
            <p className="small muted" style={{ margin: 0 }}>{t('lt_kinds_help')}</p>
            <ErrorMsg error={save.error} />
          </div>
        )}

        {!!hist.data?.length && (
          <>
            <h3 className="lt-h">{t('lt_history')}</h3>
            <ul className="lt-hist">
              {hist.data.slice(0, 5).map((c) => (
                <li key={c.id} className="row between nowrap">
                  <span>{c.kind === 'mucking' ? '🧹' : '🌾'} {t(`lt_kind.${c.kind}`)} · {d(c.date)}{c.straw_qty ? ` · ${num(c.straw_qty, 1)} ${c.straw_unit ?? ''} ${c.straw_name ?? ''}` : ''}</span>
                  {canWrite && <button type="button" className="btn ghost small" disabled={remove.busy} onClick={() => remove.run(c.id)} aria-label={t('delete')}>✕</button>}
                </li>
              ))}
            </ul>
            <ErrorMsg error={remove.error} />
          </>
        )}
      </div>
    </Modal>
  );
}
