import { useEffect, useState } from 'react';
import { useApp } from '../state';
import { Modal } from './ui';
import { HAY_DEFAULTS, hayDefaults, simulateHay, type Container, type HayInput } from '../lib/hayImport';

const KEY = 'carnet.hayImport';
function load(): HayInput {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (s && (s.container === '20' || s.container === '40')) return { ...hayDefaults(s.container), ...s }; } catch { /* valeurs par défaut */ }
  return hayDefaults('20');
}

/** Carte d'accès au simulateur, affichée dans la boutique pour l'administrateur seulement. */
export function HayImportCard() {
  const { t, me } = useApp();
  const [open, setOpen] = useState(false);
  if (me?.user?.platform_role !== 'admin') return null;
  return (
    <section className="hi-card" aria-labelledby="hi-card-t">
      <div className="row between nowrap" style={{ alignItems: 'baseline' }}>
        <b id="hi-card-t">🚢 {t('hi_title')}</b>
        <small className="hi-admin">{t('hi_admin_only')}</small>
      </div>
      <small className="muted">{t('hi_card_sub')}</small>
      <button type="button" className="btn sk-outline" onClick={() => setOpen(true)}>{t('hi_open')}</button>
      {open && <HayImportSim onClose={() => setOpen(false)} />}
    </section>
  );
}

function Num({ id, label, value, onChange, step = 1, suffix }: { id: string; label: string; value: number | null; onChange: (v: number | null) => void; step?: number; suffix?: string }) {
  return (
    <label className="hi-num" htmlFor={id}>
      <span>{label}</span>
      <span className="hi-in">
        <input id={id} type="number" inputMode="decimal" min={0} step={step} value={value ?? ''}
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
        {suffix && <i>{suffix}</i>}
      </span>
    </label>
  );
}

export function HayImportSim({ onClose }: { onClose: () => void }) {
  const { t, lang, num } = useApp();
  const [v, setV] = useState<HayInput>(load);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* stockage indisponible */ } }, [v]);
  const set = <K extends keyof HayInput>(k: K) => (x: HayInput[K]) => setV((s) => ({ ...s, [k]: x }));
  const n = (k: 'pallets' | 'palletKg' | 'balesPerPallet' | 'palletPrice' | 'frVatPct' | 'preCarriage' | 'freight' | 'insurancePct' | 'arrival' | 'omPct' | 'vatPct') => (x: number | null) => setV((s) => ({ ...s, [k]: x ?? 0 }));
  const pick = (c: Container) => setV((s) => ({ ...s, container: c, ...HAY_DEFAULTS[c] }));
  const r = simulateHay(v);
  const loc = lang === 'en' ? 'en-GB' : 'fr-FR';
  const eur = (x: number, d = 0) => `${x.toLocaleString(loc, { minimumFractionDigits: d, maximumFractionDigits: d })} €`;
  const lines: [string, number][] = [
    [t('hi_l_goods', { n: v.pallets }), r.goods], [t('hi_l_pre'), r.preCarriage], [t('hi_l_freight'), r.freight],
    [t('hi_l_ins', { p: num(v.insurancePct, 1) }), r.insurance], [t('hi_l_arrival'), r.arrival],
    [t('hi_l_om', { p: num(v.omPct, 1) }), r.om], [t('hi_l_vat', { p: num(v.vatPct, 1) }), r.vat],
  ];
  return (
    <Modal title={t('hi_title')} onClose={onClose}>
      <div className="stack-sm hi">
        <div className="hi-cont" role="radiogroup" aria-label={t('hi_container')}>
          {(['20', '40'] as Container[]).map((c) => (
            <button key={c} type="button" role="radio" aria-checked={v.container === c} className={v.container === c ? 'on' : ''} onClick={() => pick(c)}>{t('hi_feet', { n: c })}</button>
          ))}
        </div>

        <section className="hi-res" aria-live="polite" data-testid="hi-result">
          <small>{t('hi_res_t', { kg: num(r.kg / 1000, 1), b: r.bales })}</small>
          <strong className="hi-total">{eur(r.net)}</strong>
          {v.vatRecoverable && <small>{t('hi_res_net', { total: eur(r.total) })}</small>}
          <div className="gr-hero-stats">
            <div><b>{eur(r.perKg, 2)}</b>{t('hi_per_kg')}</div>
            <div><b>{eur(r.perBale, 2)}</b>{t('hi_per_bale')}</div>
            <div><b>{eur(r.perPallet)}</b>{t('hi_per_pallet')}</div>
          </div>
          {r.diff != null && <small className="hi-cmp">{r.diff > 0 ? t('hi_cmp_more', { d: eur(r.diff), l: eur(r.localTotal!) }) : t('hi_cmp_less', { d: eur(-r.diff), l: eur(r.localTotal!) })}</small>}
        </section>

        <table className="hi-tab">
          <tbody>
            {lines.map(([l, x]) => <tr key={l}><td>{l}</td><td>{eur(x)}</td></tr>)}
            <tr className="hi-sum"><td>{t('hi_l_total')}</td><td>{eur(r.total)}</td></tr>
          </tbody>
        </table>

        <fieldset className="gr-box">
          <legend className="gr-h">{t('hi_s_hay')}</legend>
          <div className="hi-grid">
            <Num id="hi-pal" label={t('hi_pallets')} value={v.pallets} onChange={n('pallets')} />
            <Num id="hi-ppr" label={t('hi_pallet_price')} value={v.palletPrice} onChange={n('palletPrice')} step={0.01} suffix="€" />
            <Num id="hi-pkg" label={t('hi_pallet_kg')} value={v.palletKg} onChange={n('palletKg')} suffix="kg" />
            <Num id="hi-bpp" label={t('hi_bales')} value={v.balesPerPallet} onChange={n('balesPerPallet')} />
          </div>
          <label className="row nowrap hi-chk"><input type="checkbox" checked={v.priceTtc} onChange={(e) => set('priceTtc')(e.target.checked)} />
            <span>{t('hi_ttc', { p: num(v.frVatPct, 1) })}</span></label>
        </fieldset>

        <fieldset className="gr-box">
          <legend className="gr-h">{t('hi_s_trip')}</legend>
          <div className="hi-grid">
            <Num id="hi-pre" label={t('hi_l_pre')} value={v.preCarriage} onChange={n('preCarriage')} suffix="€" />
            <Num id="hi-frt" label={t('hi_l_freight')} value={v.freight} onChange={n('freight')} suffix="€" />
            <Num id="hi-arr" label={t('hi_l_arrival')} value={v.arrival} onChange={n('arrival')} suffix="€" />
            <Num id="hi-ins" label={t('hi_ins')} value={v.insurancePct} onChange={n('insurancePct')} step={0.1} suffix="%" />
          </div>
        </fieldset>

        <fieldset className="gr-box">
          <legend className="gr-h">{t('hi_s_tax')}</legend>
          <div className="hi-grid">
            <Num id="hi-om" label={t('hi_om')} value={v.omPct} onChange={n('omPct')} step={0.1} suffix="%" />
            <Num id="hi-vat" label={t('hi_vat')} value={v.vatPct} onChange={n('vatPct')} step={0.1} suffix="%" />
          </div>
          <label className="row nowrap hi-chk"><input type="checkbox" checked={v.vatRecoverable} onChange={(e) => set('vatRecoverable')(e.target.checked)} />
            <span>{t('hi_vat_rec')}</span></label>
        </fieldset>

        <fieldset className="gr-box">
          <legend className="gr-h">{t('hi_s_cmp')}</legend>
          <Num id="hi-loc" label={t('hi_local')} value={v.localPerKg} onChange={(x) => set('localPerKg')(x)} step={0.01} suffix="€/kg" />
        </fieldset>

        <div className="gr-ref">
          <b>{t('hi_check')}</b>
          <ul className="gr-facts">
            <li>{t('hi_chk_seller')}</li><li>{t('hi_chk_daaf')}</li><li>{t('hi_chk_om')}</li><li>{t('hi_chk_quote')}</li>
          </ul>
        </div>
        <p className="small muted" style={{ margin: 0 }}>{t('hi_note')}</p>
        <button type="button" className="btn ghost small" onClick={() => setV(hayDefaults(v.container))}>{t('hi_reset')}</button>
      </div>
    </Modal>
  );
}
