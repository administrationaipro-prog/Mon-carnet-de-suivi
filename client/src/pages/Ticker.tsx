import { Link } from 'react-router-dom';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { del, post, put } from '../api';
import { shrink } from '../photo';
import { useApp } from '../state';
import { MOON_EMOJI, moonAt } from '../components/moon';
import { Card, ErrorMsg, Field, Modal, Notice, useLoad, useSubmit, strOrNull } from '../components/ui';

// ---------- Météo ----------
// Centre approximatif de chaque territoire : météo affichée tant que l'éleveur n'a pas partagé sa position
const CENTERS: Record<string, [number, number]> = {
  MQ: [14.64, -61.02], GP: [16.2, -61.6], BB: [13.17, -59.55], LC: [13.91, -60.98], DM: [15.42, -61.35], TT: [10.45, -61.25], JM: [18.11, -77.3],
};
const ZONE_KEY = 'carnet.wx_zone';
type Zone = { lat: number; lon: number };
function storedZone(): Zone | null {
  try { const z = JSON.parse(localStorage.getItem(ZONE_KEY) ?? 'null'); return z && typeof z.lat === 'number' && typeof z.lon === 'number' ? z : null; } catch { return null; }
}
// Position arrondie à 0,1° (≈ 10 km) avant même de quitter le téléphone
const roundZone = (lat: number, lon: number): Zone => ({ lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 });

export function wxEmoji(code: number | null) {
  if (code === null) return '🌡️';
  if (code === 0) return '☀️';
  if (code <= 2) return '🌤️';
  if (code === 3) return '☁️';
  if (code === 45 || code === 48) return '🌫️';
  if (code >= 95) return '⛈️';
  if ((code >= 51 && code <= 57) || code === 80) return '🌦️';
  return '🌧️';
}

type Slide = { key: string; node: ReactNode };

export function useReducedMotion() {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const [r, setR] = useState(!!q?.matches);
  useEffect(() => { if (!q) return; const f = () => setR(q.matches); q.addEventListener?.('change', f); return () => q.removeEventListener?.('change', f); }, [q]);
  return r;
}

/** Défilement continu ; arrêt au survol, au focus ou quand on pose le doigt. */
function Marquee({ slides, speed }: { slides: Slide[]; speed: 'normal' | 'slow' }) {
  const seq = useRef<HTMLDivElement>(null);
  const [dur, setDur] = useState(30);
  const [paused, setPaused] = useState(false);
  const timer = useRef<number>(undefined);
  useLayoutEffect(() => {
    const el = seq.current; if (!el) return;
    const upd = () => setDur(Math.max(8, el.offsetWidth / (speed === 'slow' ? 32 : 55)));
    upd();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(upd) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [speed, slides.length]);
  const release = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setPaused(false), 2500); };
  const items = slides.map((s) => <span key={s.key} className="tk-item">{s.node}</span>);
  return (
    <div className={`tk-view${paused ? ' paused' : ''}`} onPointerDown={() => { window.clearTimeout(timer.current); setPaused(true); }} onPointerUp={release} onPointerCancel={release}>
      <div className="tk-run" style={{ animationDuration: `${dur}s` }}>
        <div className="tk-seq" ref={seq}>{items}</div>
        <div className="tk-seq" aria-hidden="true" inert>{items}</div>
      </div>
    </div>
  );
}

/** Animations réduites : une annonce à la fois, sans défilement. */
function Rotator({ slides }: { slides: Slide[] }) {
  const [i, setI] = useState(0);
  const [hold, setHold] = useState(false);
  useEffect(() => { if (hold || slides.length < 2) return; const id = window.setInterval(() => setI((x) => (x + 1) % slides.length), 5000); return () => window.clearInterval(id); }, [slides.length, hold]);
  const s = slides[i % slides.length];
  return <div className="tk-rot" key={s.key} onPointerDown={() => setHold(true)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>{s.node}</div>;
}

function MessageLink({ m }: { m: { text: string; link: string | null } }) {
  if (m.link?.startsWith('/')) return <Link to={m.link}>{m.text} <b className="tk-go">›</b></Link>;
  if (m.link) return <a href={m.link} target="_blank" rel="noopener noreferrer">{m.text} <b className="tk-go">↗</b></a>;
  return <span>{m.text}</span>;
}

/** Météo de la zone (position partagée, sinon centre du territoire) : partagée par le bandeau et la scène de l'accueil. */
export function useZoneWeather() {
  const { farm } = useApp();
  const [zone, setZone] = useState<Zone | null>(storedZone);
  const [denied, setDenied] = useState(false);
  const center = farm ? CENTERS[farm.territory_code] : undefined;
  const pos = zone ?? (center ? { lat: center[0], lon: center[1] } : null);
  const wx = useLoad<any>(pos ? `/ticker/weather?lat=${pos.lat}&lon=${pos.lon}` : null, [pos?.lat, pos?.lon]);
  const geo = typeof navigator !== 'undefined' && 'geolocation' in navigator;
  const locate = (silent = false) => {
    if (!geo) return;
    navigator.geolocation.getCurrentPosition((p) => {
      const z = roundZone(p.coords.latitude, p.coords.longitude);
      try { localStorage.setItem(ZONE_KEY, JSON.stringify(z)); } catch { /* */ }
      setZone(z); setDenied(false);
    }, () => { if (!silent) setDenied(true); }, { enableHighAccuracy: false, maximumAge: 3600000, timeout: 15000 });
  };
  // Position déjà autorisée : mise à jour discrète (déplacements entre parcelles)
  useEffect(() => {
    navigator.permissions?.query({ name: 'geolocation' as PermissionName }).then((s) => { if (s.state === 'granted') locate(true); }).catch(() => { /* */ });
  }, []);
  return { w: wx.data?.available ? wx.data : null, zone, denied, geo, locate };
}
export type ZoneWeather = ReturnType<typeof useZoneWeather>;

/** Bandeau d'annonces en bas de la carte de l'accueil : messages, météo de la zone, partenaires. */
export function HomeTicker({ zw }: { zw: ZoneWeather }) {
  const { t, num, farm, lang } = useApp();
  const tk = useLoad<{ messages: { id: string; text: string; link: string | null }[]; partners: any[]; speed: 'normal' | 'slow' }>('/ticker');
  const { w, zone, denied, geo, locate } = zw;
  const reduced = useReducedMotion();

  const slides: Slide[] = [];
  for (const m of tk.data?.messages ?? []) slides.push({ key: `m${m.id}`, node: <MessageLink m={m} /> });

  const where = zone ? t('tk_wx_my_zone') : farm ? t(`tk_terr.${farm.territory_code}`) : '';
  if (w) {
    const dayTxt = (f: any) => `${wxEmoji(f.code)} ${f.tmin !== null ? num(f.tmin, 0) : '—'}–${f.tmax !== null ? num(f.tmax, 0) : '—'} °C · ${t('tk_wx_rain', { mm: num(f.rain ?? 0, 0) })}${f.prob !== null ? ` (${f.prob} %)` : ''}`;
    if (w.now && w.now.temp !== null) {
      const nowEmoji = w.now.raining ? '🌧️' : w.now.code !== null && w.now.code >= 51 ? (w.now.cloud !== null && w.now.cloud < 60 ? '🌤️' : '☁️') : wxEmoji(w.now.code);
      slides.push({ key: 'wx-now', node: <span><b className="tk-group">{t('tk_wx_label', { where })}</b> {t('tk_wx_now')} {nowEmoji} {num(w.now.temp, 0)} °C{w.now.raining ? ` · ${t('tk_wx_raining')}` : ''}</span> });
    }
    slides.push({ key: 'wx-today', node: <span><b className="tk-group">{t('tk_wx_label', { where })}</b> {t('tk_wx_today')} {dayTxt(w.today)}{w.today.sunrise && w.today.sunset ? ` · ${t('tk_wx_sun', { up: w.today.sunrise.replace(':', ' h '), down: w.today.sunset.replace(':', ' h ') })}` : ''}</span> });
    for (const [i, n] of (w.notes as any[]).entries()) {
      slides.push({ key: `wx-n${i}`, node: <span className={`tk-note ${n.kind}`}>{t(`tk_wx_note.${n.kind}`, { ...n, day: n.day ? t(`tk_wx_day.${n.day}`) : '' })}</span> });
    }
    if (w.tomorrow) slides.push({ key: 'wx-tomorrow', node: <span>{t('tk_wx_tomorrow')} {dayTxt(w.tomorrow)} <small className="tk-src">{t('tk_wx_source')}</small></span> });
  }
  {
    // Calendrier lunaire : phase du jour et prochaines pleine / nouvelle lune
    const m = moonAt(new Date());
    const dm = (x: Date) => x.toLocaleDateString(lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'short' });
    slides.push({ key: 'moon', node: <span><b className="tk-group">{t('tk_moon_label')}</b> {t('tk_moon', { emoji: MOON_EMOJI[m.phase], phase: t(`sc_moon.${m.phase}`), pct: Math.round(m.illum * 100), full: dm(m.nextFull), new: dm(m.nextNew) })}</span> });
  }
  if (!zone && geo && !denied) slides.push({ key: 'wx-loc', node: <button type="button" className="tk-link" onClick={() => locate()}>📍 {t('tk_wx_locate')}</button> });

  const partners = tk.data?.partners ?? [];
  if (partners.length) {
    slides.push({ key: 'p', node: (
      <span className="tk-partners"><b className="tk-group">{t('tk_partners')}</b>
        {partners.map((p) => {
          const inner = <>{p.has_logo ? <img src={`/api/ticker/partners/${p.id}/logo?v=${p.v}`} alt="" /> : <span className="ini" aria-hidden>{p.name.split(/\s+/).map((x: string) => x[0]).join('').slice(0, 2).toUpperCase()}</span>}{p.name}</>;
          return p.url ? <a key={p.id} className="tk-partner" href={p.url} target="_blank" rel="noopener noreferrer">{inner}</a> : <span key={p.id} className="tk-partner">{inner}</span>;
        })}
      </span>
    ) });
  }
  if (!slides.length) return null;
  return (
    <div className="tk" role="region" aria-label={t('tk_aria')}>
      <span className="tk-tag" aria-hidden>📣 {t('tk_info')}</span>
      {reduced ? <Rotator slides={slides} /> : <Marquee slides={slides} speed={tk.data?.speed ?? 'normal'} />}
    </div>
  );
}

// ---------- Administration ----------
type Msg = { id: string; text: string; link: string | null; starts_on: string | null; ends_on: string | null; active: boolean };
type Partner = { id: string; name: string; url: string | null; active: boolean; has_logo: boolean; v: number };

function move<T extends { id: string }>(list: T[], i: number, dir: -1 | 1) {
  const j = i + dir; if (j < 0 || j >= list.length) return null;
  const ids = list.map((x) => x.id); [ids[i], ids[j]] = [ids[j], ids[i]]; return ids;
}

function linkKind(link: string | null) { return !link ? 'none' : link === '/concours' ? 'contest' : link.startsWith('/') ? 'page' : 'url'; }

function MessageForm({ m, onClose, onSaved }: { m: Msg | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useApp();
  const [v, setV] = useState({ text: m?.text ?? '', kind: linkKind(m?.link ?? null), link: m?.link ?? '', starts_on: m?.starts_on ?? '', ends_on: m?.ends_on ?? '', active: m?.active ?? true });
  const s = useSubmit(async () => {
    const link = v.kind === 'none' ? null : v.kind === 'contest' ? '/concours' : strOrNull(v.link);
    const body = { text: v.text, link, starts_on: v.starts_on || null, ends_on: v.ends_on || null, active: v.active };
    if (m) await put(`/admin/ticker/messages/${m.id}`, body); else await post('/admin/ticker/messages', body);
    onSaved();
  });
  return (
    <Modal title={m ? t('tk_edit_msg') : t('tk_add_msg')} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
        <Field label={t('tk_msg_text')} hint={t('tk_msg_hint', { n: 200 - v.text.length })} required><input value={v.text} maxLength={200} required onChange={(e) => setV({ ...v, text: e.target.value })} placeholder="🏆 Concours des jeunes 2027 : inscrivez vos agneaux" /></Field>
        <Field label={t('tk_link')}>
          <select value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>
            {['none', 'contest', 'page', 'url'].map((k) => <option key={k} value={k}>{t(`tk_link.${k}`)}</option>)}
          </select>
        </Field>
        {(v.kind === 'page' || v.kind === 'url') && (
          <Field label={v.kind === 'page' ? t('tk_link_page') : t('tk_link_url')}><input value={v.link} required onChange={(e) => setV({ ...v, link: e.target.value })} placeholder={v.kind === 'page' ? '/sante' : 'https://'} /></Field>
        )}
        <div className="grid2">
          <Field label={t('tk_starts')}><input type="date" value={v.starts_on} onChange={(e) => setV({ ...v, starts_on: e.target.value })} /></Field>
          <Field label={t('tk_ends')}><input type="date" value={v.ends_on} onChange={(e) => setV({ ...v, ends_on: e.target.value })} /></Field>
        </div>
        <label className="row nowrap"><input type="checkbox" className="switch" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />{t('tk_active')}</label>
        <ErrorMsg error={s.error} />
        <button className="btn primary block" disabled={s.busy}>{t('save')}</button>
      </form>
    </Modal>
  );
}

function PartnerForm({ p, onClose, onSaved }: { p: Partner | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useApp();
  const [v, setV] = useState({ name: p?.name ?? '', url: p?.url ?? '', active: p?.active ?? true });
  const [logo, setLogo] = useState<{ mime: string; data_base64: string } | null | undefined>(undefined);
  const s = useSubmit(async () => {
    const body: any = { name: v.name, url: strOrNull(v.url), active: v.active };
    if (logo !== undefined) body.logo = logo;
    if (p) await put(`/admin/ticker/partners/${p.id}`, body); else await post('/admin/ticker/partners', body);
    onSaved();
  });
  const preview = logo ? `data:${logo.mime};base64,${logo.data_base64}` : logo === undefined && p?.has_logo ? `/api/ticker/partners/${p.id}/logo?v=${p.v}` : null;
  return (
    <Modal title={p ? t('tk_edit_partner') : t('tk_add_partner')} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); s.run(); }}>
        <Field label={t('tk_partner_name')} required><input value={v.name} maxLength={80} required onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label={t('tk_partner_url')} hint={t('tk_partner_url_hint')}><input value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} placeholder="https://" inputMode="url" /></Field>
        <Field label={t('tk_partner_logo')}>
          <div className="row nowrap">
            <span className="tk-logo-prev">{preview ? <img src={preview} alt="" /> : '—'}</span>
            <label className="btn small">{t('tk_choose_logo')}<input type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const r = await shrink(f, 256); setLogo({ mime: r.mime, data_base64: r.data_base64 }); } }} /></label>
            {preview && <button type="button" className="btn ghost small" onClick={() => setLogo(null)}>{t('tk_remove_logo')}</button>}
          </div>
        </Field>
        <label className="row nowrap"><input type="checkbox" className="switch" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />{t('tk_active')}</label>
        <ErrorMsg error={s.error} />
        <button className="btn primary block" disabled={s.busy}>{t('save')}</button>
      </form>
    </Modal>
  );
}

export function AdminTicker() {
  const { t, d } = useApp();
  const l = useLoad<{ messages: Msg[]; partners: Partner[]; speed: 'normal' | 'slow' }>('/admin/ticker');
  const [msg, setMsg] = useState<Msg | null | false>(false);
  const [par, setPar] = useState<Partner | null | false>(false);
  const act = useSubmit(async (fn: () => Promise<unknown>) => { await fn(); l.reload(); });
  if (!l.data) return <ErrorMsg error={l.error} />;
  const { messages, partners, speed } = l.data;
  const msgBody = (m: Msg, active: boolean) => ({ text: m.text, link: m.link, starts_on: m.starts_on, ends_on: m.ends_on, active });
  const sub = (m: Msg) => [m.link ? (m.link === '/concours' ? t('tk_link.contest') : m.link) : t('tk_no_link'),
    m.starts_on && m.ends_on ? t('tk_from_to', { from: d(m.starts_on), to: d(m.ends_on) }) : m.starts_on ? t('tk_from', { from: d(m.starts_on) }) : m.ends_on ? t('tk_until', { to: d(m.ends_on) }) : null].filter(Boolean).join(' · ');
  return (
    <div className="stack">
      <Notice>{t('tk_admin_intro')}</Notice>
      <ErrorMsg error={act.error} />
      <Card title={t('tk_messages')}>
        {!messages.length && <p className="muted">{t('tk_no_msg')}</p>}
        <ul className="tk-admin">
          {messages.map((m, i) => (
            <li key={m.id} className={m.active ? '' : 'off'}>
              <span className="tk-order">
                <button type="button" className="icon-btn small" aria-label={t('tk_up')} disabled={i === 0} onClick={() => { const ids = move(messages, i, -1); if (ids) act.run(() => put('/admin/ticker/messages-order', { ids })); }}>↑</button>
                <button type="button" className="icon-btn small" aria-label={t('tk_down')} disabled={i === messages.length - 1} onClick={() => { const ids = move(messages, i, 1); if (ids) act.run(() => put('/admin/ticker/messages-order', { ids })); }}>↓</button>
              </span>
              <button type="button" className="tk-main" onClick={() => setMsg(m)}><b>{m.text}</b><small className="muted">{sub(m)}</small></button>
              <input type="checkbox" className="switch" aria-label={t('tk_active')} checked={m.active} onChange={(e) => act.run(() => put(`/admin/ticker/messages/${m.id}`, msgBody(m, e.target.checked)))} />
              <button type="button" className="btn ghost small" aria-label={t('delete')} onClick={() => { if (confirm(t('tk_confirm_delete'))) act.run(() => del(`/admin/ticker/messages/${m.id}`)); }}>✕</button>
            </li>
          ))}
        </ul>
        <button className="btn block" onClick={() => setMsg(null)}>＋ {t('tk_add_msg')}</button>
      </Card>

      <Card title={t('tk_partners')}>
        {!partners.length && <p className="muted">{t('tk_no_partner')}</p>}
        <ul className="tk-admin">
          {partners.map((p, i) => (
            <li key={p.id} className={p.active ? '' : 'off'}>
              <span className="tk-order">
                <button type="button" className="icon-btn small" aria-label={t('tk_up')} disabled={i === 0} onClick={() => { const ids = move(partners, i, -1); if (ids) act.run(() => put('/admin/ticker/partners-order', { ids })); }}>↑</button>
                <button type="button" className="icon-btn small" aria-label={t('tk_down')} disabled={i === partners.length - 1} onClick={() => { const ids = move(partners, i, 1); if (ids) act.run(() => put('/admin/ticker/partners-order', { ids })); }}>↓</button>
              </span>
              <span className="tk-logo-prev">{p.has_logo ? <img src={`/api/ticker/partners/${p.id}/logo?v=${p.v}`} alt="" /> : '—'}</span>
              <button type="button" className="tk-main" onClick={() => setPar(p)}><b>{p.name}</b><small className="muted">{p.url ?? t('tk_no_link')}</small></button>
              <input type="checkbox" className="switch" aria-label={t('tk_active')} checked={p.active} onChange={(e) => act.run(() => put(`/admin/ticker/partners/${p.id}`, { name: p.name, url: p.url, active: e.target.checked }))} />
              <button type="button" className="btn ghost small" aria-label={t('delete')} onClick={() => { if (confirm(t('tk_confirm_delete'))) act.run(() => del(`/admin/ticker/partners/${p.id}`)); }}>✕</button>
            </li>
          ))}
        </ul>
        <button className="btn block" onClick={() => setPar(null)}>＋ {t('tk_add_partner')}</button>
      </Card>

      <Card title={t('tk_speed')}>
        <div className="row">
          {(['normal', 'slow'] as const).map((s) => (
            <label key={s} className="row nowrap"><input type="radio" name="tk-speed" checked={speed === s} onChange={() => act.run(() => put('/admin/ticker/speed', { speed: s }))} />{t(`tk_speed.${s}`)}</label>
          ))}
        </div>
      </Card>
      {msg !== false && <MessageForm m={msg} onClose={() => setMsg(false)} onSaved={() => { setMsg(false); l.reload(); }} />}
      {par !== false && <PartnerForm p={par} onClose={() => setPar(false)} onSaved={() => { setPar(false); l.reload(); }} />}
    </div>
  );
}
