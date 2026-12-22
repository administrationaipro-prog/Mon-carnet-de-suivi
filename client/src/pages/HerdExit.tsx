import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, post, todayIso } from '../api';
import { useApp } from '../state';
import { Card, ErrorMsg, Field, Loading, Modal, Notice, numOrNull, strOrNull, useLoad, useSubmit } from '../components/ui';
import { AnimalPortrait } from '../components/AnimalPortrait';
import { useUndo } from '../components/Undo';
import { DEFAULT_INCLUDE, IncludeOptions, TransferShare, type Include, type Transfer } from './Transfer';

type Kind = 'sale_breeding' | 'sale_slaughter' | 'dead' | 'culled';
const KINDS: [Kind, string][] = [['sale_breeding', '🤝'], ['sale_slaughter', '🥩'], ['dead', '🕊️'], ['culled', '🏷️']];
const CAUSES = ['disease', 'accident', 'lambing', 'predator', 'unknown'] as const;
const yesterday = () => { const d = new Date(todayIso() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

/** Sortie du cheptel : vente pour l'élevage ou la boucherie, mort (cause facultative), réforme. Un ou plusieurs animaux. */
export function HerdExit() {
  const { t, farm, d, lang, num } = useApp();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const ids = (sp.get('ids') ?? '').split(',').filter(Boolean);
  const h = useLoad<any>(farm ? `/farms/${farm.id}/animals/herd` : null);
  const [kind, setKind] = useState<Kind | ''>(() => (sp.get('kind') === 'culled' ? 'culled' : ''));
  const [when, setWhen] = useState<'today' | 'yesterday' | 'other'>('today');
  const [date, setDate] = useState(todayIso());
  const [buyer, setBuyer] = useState('');
  const [price, setPrice] = useState('');
  const [cause, setCause] = useState<(typeof CAUSES)[number] | ''>('');
  const [note, setNote] = useState('');
  const [onApp, setOnApp] = useState(false);
  const [inc, setInc] = useState<Include>(DEFAULT_INCLUDE);
  const [done, setDone] = useState<Transfer | null>(null);
  const [trErr, setTrErr] = useState<unknown>(null);
  const afterRef = useRef<() => void>(() => {});
  const finish = () => { afterRef.current(); nav('/herd?f=exited'); };
  const undo = useUndo();
  const day = when === 'today' ? todayIso() : when === 'yesterday' ? yesterday() : date;
  const s = useSubmit(async () => {
    const fid = farm!.id;
    const r = await post<{ exited: number; health_ids: string[] }>(`/farms/${fid}/animals/exit`, {
      ids, kind, date: day, buyer: kind.startsWith('sale') ? strOrNull(buyer) : null, price: kind.startsWith('sale') ? numOrNull(price) : null,
      death_cause: kind === 'dead' ? cause || null : null, note: strOrNull(note),
    });
    const names = animals.map((a: any) => a.name ?? a.internal_id);
    const showUndo = () => undo({ title: t('ch_exit_done', { n: ids.length }), sub: names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : ''),
      undo: async () => { await post(`/farms/${fid}/animals/exit/undo`, { ids, health_ids: r.health_ids ?? [] }); nav('/herd'); } });
    afterRef.current = showUndo;
    // L'acheteur utilise l'application : on prépare le transfert (code à lui remettre)
    if (kind === 'sale_breeding' || kind === 'sale_slaughter') {
      if (onApp) {
        try { setDone(await post<Transfer>(`/farms/${fid}/transfers`, { animal_ids: ids, include: inc })); return; }
        catch (e) { setTrErr(e); showUndo(); return; }
      }
    }
    showUndo();
    nav('/herd?f=exited');
  });
  if (!farm) return null;
  if (h.loading && !h.data) return <Loading />;
  const animals = (h.data?.animals ?? []).filter((a: any) => ids.includes(a.id));
  if (!animals.length) return <div className="stack"><h1>🚪 {t('ch_exit_title')}</h1><Notice kind="warn">{t('ch_exit_none')}</Notice><Link className="btn" to="/herd">← {t('herd_title')}</Link></div>;
  const withdrawal = animals.flatMap((a: any) => a.badges.filter((b: any) => b.kind === 'withdrawal' && b.date >= day).map((b: any) => ({ a, until: b.date })));
  const blocked = kind === 'sale_slaughter' && withdrawal.length > 0;
  const serverW = s.error instanceof ApiError && s.error.code === 'withdrawal_active' ? s.error.details?.animals ?? [] : [];
  const one = animals.length === 1 ? animals[0] : null;
  const sex = one?.sex === 'M' ? 'M' : animals.every((a: any) => a.sex === 'F') ? 'F' : 'M';
  return (
    <div className="stack herd-exit">
      <h1>🚪 {t('ch_exit_title')}</h1>
      <Card>
        {one ? <div className="row" style={{ gap: '.7rem', alignItems: 'center', flexWrap: 'nowrap' }}>
          <AnimalPortrait a={one} size={64} round={false} />
          <div><b style={{ fontSize: '1.15rem' }}>{one.name ?? one.internal_id}</b>
            <div className="small muted">{[one.official_id ?? one.internal_id, lang === 'fr' ? one.breed_fr : one.breed_en, one.last_weight !== null ? `${num(one.last_weight, 1)} kg` : null].filter(Boolean).join(' · ')}</div></div>
        </div> : <>
          <b>{t('ch_n_chosen', { n: animals.length })}</b>
          <div className="chips" style={{ marginTop: '.4rem' }}>{animals.map((a: any) => <span key={a.id} className="chip-btn"><AnimalPortrait a={a} size={26} />{a.name ?? a.internal_id}</span>)}</div>
        </>}
      </Card>
      <Card title={t('ch_what')}>
        <div className="exit-grid">
          {KINDS.map(([k, e]) => <button key={k} type="button" className={`exit-k${kind === k ? ' on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}><span aria-hidden>{e}</span>{t(`ch_exit_k.${k}.${sex}`)}</button>)}
        </div>
      </Card>
      {withdrawal.length > 0 && (kind === 'sale_slaughter' || kind === 'culled') && <Notice kind={blocked ? 'error' : 'warn'}>
        {withdrawal.map((w: any) => <div key={w.a.id}>⛔ {t(blocked ? 'ch_withdrawal_block' : 'ch_withdrawal_warn', { name: w.a.name ?? w.a.internal_id, date: d(w.until) })}</div>)}
      </Notice>}
      {kind && <Card title={t('ch_details')}>
        <div className="chips">
          {(['today', 'yesterday', 'other'] as const).map((w) => <button key={w} type="button" className={`chip-btn${when === w ? ' on' : ''}`} aria-pressed={when === w} onClick={() => setWhen(w)}>{w === 'other' ? '📅 ' : ''}{t(`ch_when.${w}`)}</button>)}
        </div>
        {when === 'other' && <Field label={t('ch_exit_date')}><input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
        {kind.startsWith('sale') && <div className="grid2" style={{ marginTop: '.5rem' }}>
          <Field label={t('ch_buyer')} hint={t('ch_buyer_hint')}><input value={buyer} onChange={(e) => setBuyer(e.target.value)} maxLength={150} /></Field>
          <Field label={animals.length > 1 ? t('ch_price_each') : t('ch_price')}><input type="number" min={0} step="0.01" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        </div>}
        {kind === 'dead' && <div style={{ marginTop: '.6rem' }}>
          <b className="small">{t('ch_cause')}</b>
          <div className="chips" style={{ marginTop: '.3rem' }}>
            {CAUSES.map((c) => <button key={c} type="button" className={`chip-btn${cause === c ? ' on' : ''}`} aria-pressed={cause === c} onClick={() => setCause(cause === c ? '' : c)}>{t(`ch_cause.${c}`)}</button>)}
          </div>
          <p className="small muted" style={{ margin: '.3rem 0 0' }}>{t('ch_cause_hint')}</p>
        </div>}
        {kind.startsWith('sale') && <div className={`tr-opt${onApp ? ' on' : ''}`}>
          <label className="tr-opt-head"><input type="checkbox" checked={onApp} onChange={(e) => setOnApp(e.target.checked)} />
            <span><b>📲 {t('tr_opt_title')}</b><small className="muted">{t('tr_opt_sub')}</small></span></label>
          {onApp && <IncludeOptions value={inc} onChange={setInc} />}
        </div>}
        <Field label={t('notes')}><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
      </Card>}
      <ErrorMsg error={serverW.length ? null : s.error} />
      {serverW.length > 0 && <Notice kind="error">{serverW.map((w: any) => <div key={w.id}>⛔ {t('ch_withdrawal_block', { name: w.animal, date: d(w.until) })}</div>)}</Notice>}
      {trErr != null && <><ErrorMsg error={trErr} /><Link className="btn" to={`/herd/${ids[0]}`}>{t('tr_retry_on_sheet')}</Link></>}
      {done && <Modal title={`📲 ${t('tr_ready')}`} onClose={finish}>
        <TransferShare tr={done} />
        <p className="small muted">{t('tr_ready_hint')}</p>
        <button type="button" className="btn primary block" onClick={finish}>{t('tr_done')}</button>
      </Modal>}
      <button className="btn primary block" disabled={!kind || blocked || s.busy || !!done || trErr != null || (when === 'other' && !date)} onClick={() => s.run()}>🚪 {kind.startsWith('sale') && onApp ? t('tr_exit_save') : t('ch_exit_save')}</button>
    </div>
  );
}
