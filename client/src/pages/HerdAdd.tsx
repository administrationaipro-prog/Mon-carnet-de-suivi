import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, post, todayIso } from '../api';
import { useApp } from '../state';
import { Card, ErrorMsg, Field, Notice, numOrNull, strOrNull, useLoad, useSubmit } from '../components/ui';
import { SheepArt } from '../components/SheepArt';
import { AnimalForm, useBreeds } from './Herd';
import { BreedPicker, breedBody, childSel } from '../components/BreedPicker';

const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Âge approximatif → date de naissance estimée (marquée « ≈ »). */
const birthFromAge = (n: number, unit: 'm' | 'y') => addDays(todayIso(), -Math.round(n * (unit === 'y' ? 365.25 : 30.44)));

/** /herd/new : un animal en 3 étapes, ou plusieurs à la fois ; « ?full=1 » ouvre le formulaire complet. */
export function NewAnimal() {
  const [sp] = useSearchParams();
  return sp.get('full') ? <AnimalForm /> : <AddAnimal />;
}

type Birth = { mode: 'age' | 'date'; age: string; unit: 'm' | 'y'; date: string };
function birthOf(b: Birth): { birth_date: string | null; birth_date_approx: boolean } {
  if (b.mode === 'date') return { birth_date: b.date || null, birth_date_approx: false };
  const n = Number(b.age.replace(',', '.'));
  return n > 0 ? { birth_date: birthFromAge(n, b.unit), birth_date_approx: true } : { birth_date: null, birth_date_approx: false };
}

function BirthInput({ b, set }: { b: Birth; set: (b: Birth) => void }) {
  const { t } = useApp();
  return <div className="stack-sm">
    <div className="segmented">
      <button type="button" className={b.mode === 'age' ? 'on' : ''} onClick={() => set({ ...b, mode: 'age' })}>{t('ch_age_approx')}</button>
      <button type="button" className={b.mode === 'date' ? 'on' : ''} onClick={() => set({ ...b, mode: 'date' })}>{t('birth_date')}</button>
    </div>
    {b.mode === 'date' ? <Field label={t('birth_date')}><input type="date" max={todayIso()} value={b.date} onChange={(e) => set({ ...b, date: e.target.value })} /></Field>
      : <div className="row" style={{ gap: '.4rem', alignItems: 'flex-end' }}>
        <Field label={t('ch_age')}><input type="number" min={0} max={240} inputMode="decimal" value={b.age} onChange={(e) => set({ ...b, age: e.target.value })} style={{ maxWidth: '6rem' }} /></Field>
        <div className="segmented" style={{ marginBottom: '.2rem' }}>
          <button type="button" className={b.unit === 'm' ? 'on' : ''} onClick={() => set({ ...b, unit: 'm' })}>{t('ch_months')}</button>
          <button type="button" className={b.unit === 'y' ? 'on' : ''} onClick={() => set({ ...b, unit: 'y' })}>{t('ch_years')}</button>
        </div>
      </div>}
  </div>;
}


function Origin({ origin, set, entry, setEntry, batch = false }: { origin: 'born' | 'bought'; set: (o: 'born' | 'bought') => void; entry: { date: string; from: string; price: string }; setEntry: (e: { date: string; from: string; price: string }) => void; batch?: boolean }) {
  const { t } = useApp();
  return <div className="stack-sm">
    <div className="chips">
      {(['born', 'bought'] as const).map((o) => <button key={o} type="button" className={`chip-btn${origin === o ? ' on' : ''}`} aria-pressed={origin === o} onClick={() => set(o)}>{t(`ch_origin.${o}`)}</button>)}
    </div>
    {origin === 'bought' && <div className="grid2">
      <Field label={t('ch_entry_date')}><input type="date" max={todayIso()} value={entry.date} onChange={(e) => setEntry({ ...entry, date: e.target.value })} /></Field>
      <Field label={t('ch_entry_from')}><input maxLength={150} value={entry.from} onChange={(e) => setEntry({ ...entry, from: e.target.value })} placeholder={t('ch_entry_from_ph')} /></Field>
      <Field label={batch ? t('fi_purchase_price_each') : t('fi_purchase_price')} hint={t('fi_purchase_hint')}><input type="number" min={0} step="0.01" inputMode="decimal" value={entry.price} onChange={(e) => setEntry({ ...entry, price: e.target.value })} /></Field>
    </div>}
  </div>;
}

function AddAnimal() {
  const { t } = useApp();
  const [mode, setMode] = useState<'one' | 'many'>('one');
  return <div className="stack herd-add">
    <h1>➕ {t('ch_add_title')}</h1>
    <div className="choice-row">
      <button type="button" className={`choice center${mode === 'one' ? ' on' : ''}`} aria-pressed={mode === 'one'} onClick={() => setMode('one')}><b className="e" aria-hidden>🐑</b><b>{t('ch_one')}</b><span>{t('ch_one_sub')}</span></button>
      <button type="button" className={`choice center${mode === 'many' ? ' on' : ''}`} aria-pressed={mode === 'many'} onClick={() => setMode('many')}><b className="e" aria-hidden>🐑🐑🐑</b><b>{t('ch_many')}</b><span>{t('ch_many_sub')}</span></button>
    </div>
    {mode === 'one' ? <OneWizard /> : <BatchAdd />}
    <p className="small muted center"><Link to="/herd/new?full=1">{t('ch_full_form')}</Link></p>
  </div>;
}

function OneWizard() {
  const { t, farm } = useApp();
  const nav = useNavigate();
  const lots = useLoad<any[]>(farm ? `/farms/${farm.id}/lots` : null);
  const all = useLoad<any[]>(farm ? `/farms/${farm.id}/animals?status=all` : null);
  const [step, setStep] = useState(1);
  const [sel, setSel] = useState<string[]>([]);
  const { label } = useBreeds();
  const [f, setF] = useState({ sex: '', species: 'ovine', breed_declared: '', official_id: '', internal_id: '', name: '', lot_id: '', dam_id: '', sire_id: '', dam_external: '', sire_external: '' });
  const [origin, setOrigin] = useState<'born' | 'bought'>('born');
  const [entry, setEntry] = useState({ date: todayIso(), from: '', price: '' });
  const [birth, setBirth] = useState<Birth>({ mode: 'date', age: '', unit: 'y', date: '' });
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  // N° de travail proposé : les 4 derniers chiffres de la boucle
  const autoId = (f.official_id.replace(/\D/g, '').slice(-4)) || '';
  const internal = f.internal_id.trim() || autoId;
  const s = useSubmit(async () => {
    const b = birthOf(birth);
    const r = await post(`/farms/${farm!.id}/animals`, {
      internal_id: internal, official_id: strOrNull(f.official_id), name: strOrNull(f.name), sex: f.sex, species: f.species, ...breedBody(sel.length ? sel : kid),
      breed_declared: strOrNull(f.breed_declared), status: 'active', lot_id: f.lot_id || null, ...b,
      dam_id: f.dam_id || null, sire_id: f.sire_id || null, dam_external: f.dam_id ? null : strOrNull(f.dam_external), sire_external: f.sire_id ? null : strOrNull(f.sire_external),
      origin, entry_date: origin === 'bought' ? entry.date || null : null, entry_from: origin === 'bought' ? strOrNull(entry.from) : null, purchase_price: origin === 'bought' ? numOrNull(entry.price) : null,
    });
    nav(`/herd/${r.id}`);
  });
  const others = (all.data ?? []).filter((a) => a.status === 'active' && (a.species ?? 'ovine') === f.species);
  const byId = (id: string) => (all.data ?? []).find((a) => a.id === id);
  const kid = childSel(byId(f.sire_id), byId(f.dam_id));
  const kidNew = kid.length > 0 && kid.join() !== sel.join();
  const ok1 = !!f.sex && (birth.mode === 'date' ? true : !birth.age || Number(birth.age) > 0);
  const ok2 = !!internal;
  return <div className="stack-sm">
    <div className="row between"><b>{t(`ch_step_t.${step}`)}</b><small className="muted">{t('ch_step', { n: step })}</small></div>
    <div className="steps-bar" aria-hidden>{[1, 2, 3].map((i) => <i key={i} className={i <= step ? 'on' : ''} />)}</div>
    {step === 1 && <>
      <Card title={t('ch_who')}>
        <div className="seg-row big">
          {(['M', 'F'] as const).map((x) => <button key={x} type="button" className={f.sex === x ? 'on' : ''} aria-pressed={f.sex === x} onClick={() => setF({ ...f, sex: x })}>{t(`ch_sex_one.${x}`)}</button>)}
        </div>
        <div className="chips" style={{ marginTop: '.5rem' }}>
          {(['ovine', 'caprine'] as const).map((x) => <button key={x} type="button" className={`chip-btn${f.species === x ? ' on' : ''}`} aria-pressed={f.species === x} onClick={() => { if (x !== f.species) setSel([]); setF({ ...f, species: x }); }}>{x === 'ovine' ? '🐑' : '🐐'} {t(`species.${x}`)}</button>)}
        </div>
      </Card>
      <Card title={t('ch_breed')}>
        <BreedPicker species={f.species} sex={f.sex || 'F'} sel={sel} onChange={setSel} declared={f.breed_declared} onDeclared={(v) => setF({ ...f, breed_declared: v })} />
      </Card>
      <Card title={t('ch_born')}>
        <Origin origin={origin} set={setOrigin} entry={entry} setEntry={setEntry} batch />
        <div style={{ marginTop: '.5rem' }}><BirthInput b={birth} set={setBirth} /></div>
      </Card>
      <button className="btn primary block" disabled={!ok1} onClick={() => setStep(2)}>{t('ch_next_2')}</button>
      {!f.sex && <p className="small muted center">{t('ch_pick_sex')}</p>}
    </>}
    {step === 2 && <Card title={t('ch_ident')}>
      <div className="grid2">
        <Field label={t('ch_tag')} hint={t('ch_tag_hint')}><input value={f.official_id} onChange={up('official_id')} maxLength={50} placeholder="FR 972 0042" /></Field>
        <Field label={t('ch_work_id')} hint={autoId && !f.internal_id ? t('ch_work_id_auto', { id: autoId }) : t('ch_work_id_hint')} required><input value={f.internal_id} onChange={up('internal_id')} maxLength={50} placeholder={autoId} /></Field>
        <Field label={t('animal_name')}><input value={f.name} onChange={up('name')} maxLength={100} /></Field>
        <Field label={t('lot')}><select value={f.lot_id} onChange={up('lot_id')}><option value="">{t('no_lot')}</option>{(lots.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
      </div>
      <div className="row between" style={{ marginTop: '.6rem' }}><button className="btn ghost" onClick={() => setStep(1)}>← {t('back')}</button><button className="btn primary" disabled={!ok2} onClick={() => setStep(3)}>{t('ch_next_3')}</button></div>
    </Card>}
    {step === 3 && <Card title={t('ch_parents')}>
      <p className="small muted" style={{ marginTop: 0 }}>{origin === 'bought' ? t('ch_parents_bought') : t('ch_parents_hint')}</p>
      <div className="grid2">
        <Field label={t('dam')}><select value={f.dam_id} onChange={up('dam_id')}><option value="">{t('unknown')}</option>{others.filter((a) => a.sex === 'F').map((a) => <option key={a.id} value={a.id}>{a.name ?? a.internal_id}{a.name ? ` (${a.internal_id})` : ''}</option>)}</select></Field>
        {!f.dam_id && <Field label={t('dam_external')}><input value={f.dam_external} onChange={up('dam_external')} /></Field>}
        <Field label={t('sire')}><select value={f.sire_id} onChange={up('sire_id')}><option value="">{t('unknown')}</option>{others.filter((a) => a.sex === 'M').map((a) => <option key={a.id} value={a.id}>{a.name ?? a.internal_id}{a.name ? ` (${a.internal_id})` : ''}</option>)}</select></Field>
        {!f.sire_id && <Field label={t('sire_external')}><input value={f.sire_external} onChange={up('sire_external')} /></Field>}
      </div>
      {kidNew && <div className="mix-banner" style={{ marginTop: '.5rem' }}>
        <span className="breed-art big"><SheepArt a={{ species: f.species, breed_code: kid[0], breed_mix: kid, sex: f.sex, age_days: 900 }} /></span>
        <span className="grow"><small>{t(sel.length ? 'bp_from_parents' : 'bp_from_parents_auto')}</small><b>{label(kid[0], kid)}</b>{sel.length > 0 && <small className="muted"> · {t('bp_now', { b: label(sel[0], sel) })}</small>}</span>
        <button type="button" className="btn small" onClick={() => setSel(kid)}>{t('bp_use')}</button>
      </div>}
      <ErrorMsg error={s.error} />
      <div className="row between" style={{ marginTop: '.6rem' }}><button className="btn ghost" onClick={() => setStep(2)}>← {t('back')}</button><button className="btn primary" disabled={s.busy} onClick={() => s.run()}>{t('ch_save_one')}</button></div>
    </Card>}
  </div>;
}

/** Série de boucles : préfixe commun + numéros de début à fin (zéros conservés). */
export function tagSeries(prefix: string, from: string, to: string, max = 200): { nums: string[]; error?: string } {
  if (!/^\d+$/.test(from) || !/^\d+$/.test(to)) return { nums: [] };
  const a = Number(from), b = Number(to), w = Math.max(from.length, to.length);
  if (b < a) return { nums: [], error: 'order' };
  if (b - a + 1 > max) return { nums: [], error: 'too_many' };
  return { nums: Array.from({ length: b - a + 1 }, (_, i) => String(a + i).padStart(w, '0')) };
}

function BatchAdd() {
  const { t, farm } = useApp();
  const nav = useNavigate();
  const lots = useLoad<any[]>(farm ? `/farms/${farm.id}/lots` : null);
  const { label } = useBreeds();
  const [sex, setSex] = useState<'M' | 'F'>('F');
  const [species, setSpecies] = useState('ovine');
  const [sel, setSel] = useState<string[]>([]);
  const [lot, setLot] = useState('');
  const [origin, setOrigin] = useState<'born' | 'bought'>('bought');
  const [entry, setEntry] = useState({ date: todayIso(), from: '', price: '' });
  const [birth, setBirth] = useState<Birth>({ mode: 'age', age: '', unit: 'y', date: '' });
  const [prefix, setPrefix] = useState('FR 972 ');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const ser = useMemo(() => tagSeries(prefix, from.trim(), to.trim()), [prefix, from, to]);
  const n = ser.nums.length;
  const word = t(`ch_kind_n.${species}.${sex}`, { n });
  const s = useSubmit(async () => {
    const pre = prefix.trim();
    const r = await post(`/farms/${farm!.id}/animals/batch`, {
      species, sex, ...breedBody(sel), lot_id: lot || null, ...birthOf(birth), origin,
      entry_date: origin === 'bought' ? entry.date || null : null, entry_from: origin === 'bought' ? strOrNull(entry.from) : null, purchase_price: origin === 'bought' ? numOrNull(entry.price) : null,
      items: ser.nums.map((x) => ({ internal_id: x, official_id: pre ? `${pre} ${x}` : null })),
    });
    nav(`/herd?added=${r.created}`);
  });
  const taken = s.error instanceof ApiError && Array.isArray(s.error.details?.ids) ? s.error.details.ids as string[] : [];
  return <div className="stack-sm">
    <Card title={t('ch_common')}>
      <div className="seg-row">
        {(['M', 'F'] as const).map((x) => <button key={x} type="button" className={sex === x ? 'on' : ''} aria-pressed={sex === x} onClick={() => setSex(x)}>{t(`ch_sex_many.${x}`)}</button>)}
      </div>
      <div className="chips" style={{ margin: '.5rem 0' }}>
        {(['ovine', 'caprine'] as const).map((x) => <button key={x} type="button" className={`chip-btn${species === x ? ' on' : ''}`} aria-pressed={species === x} onClick={() => { if (x !== species) setSel([]); setSpecies(x); }}>{x === 'ovine' ? '🐑' : '🐐'} {t(`species.${x}`)}</button>)}
      </div>
      <BreedPicker species={species} sex={sex} sel={sel} onChange={setSel} />
      <div style={{ marginTop: '.5rem' }}><BirthInput b={birth} set={setBirth} /></div>
      <div className="grid2" style={{ marginTop: '.5rem' }}>
        <Field label={t('lot')}><select value={lot} onChange={(e) => setLot(e.target.value)}><option value="">{t('no_lot')}</option>{(lots.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
      </div>
      <Origin origin={origin} set={setOrigin} entry={entry} setEntry={setEntry} batch />
    </Card>
    <Card title={t('ch_tags')}>
      <div className="series">
        <Field label={t('ch_prefix')}><input value={prefix} onChange={(e) => setPrefix(e.target.value)} maxLength={30} /></Field>
        <Field label={t('ch_from')}><input inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="0101" maxLength={12} /></Field>
        <span aria-hidden className="arrow">→</span>
        <Field label={t('ch_to')}><input inputMode="numeric" value={to} onChange={(e) => setTo(e.target.value)} placeholder="0110" maxLength={12} /></Field>
      </div>
      {ser.error && <Notice kind="warn">{t(`ch_series_err.${ser.error}`)}</Notice>}
      {n > 0 && <>
        <p className="small" style={{ margin: '.3rem 0' }}><b>= {word}</b> · {t('ch_series_hint')}</p>
        <div className="tag-grid">
          {ser.nums.slice(0, 40).map((x) => <span key={x} className={taken.includes(x) || taken.includes(`${prefix.trim()} ${x}`) ? 'bad' : ''}><span className="breed-art"><SheepArt a={{ species, breed_code: sel[0] ?? 'UNKNOWN', breed_mix: sel, sex, age_days: 900 }} /></span>{x}</span>)}
          {n > 40 && <span className="more">+{n - 40}</span>}
        </div>
      </>}
      {sel.length > 0 && n > 0 && <p className="small muted" style={{ margin: '.3rem 0 0' }}>{label(sel[0], sel)}{lot ? ` · ${(lots.data ?? []).find((l) => l.id === lot)?.name ?? ''}` : ''}</p>}
    </Card>
    <ErrorMsg error={s.error} />
    {taken.length > 0 && <Notice kind="warn">{t('ch_taken_list', { ids: taken.join(', ') })}</Notice>}
    <button className="btn primary block" disabled={!n || s.busy} onClick={() => s.run()}>➕ {n ? t('ch_add_n', { what: word }) : t('ch_add_series')}</button>
  </div>;
}
