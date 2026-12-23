import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool, withTx } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, put, del } from './helpers.js';
import { autoDays, dayState, isScheduled, nextAfter } from '../src/lib/feedSchedule.js';
import { addDays } from '../src/lib/indicators.js';

const today = new Date().toISOString().slice(0, 10);

describe('Rythme de la ration (calcul)', () => {
  const sun = '2026-12-20'; // dimanche
  const week = { every: 7, anchor: sun, times: ['morning'] };
  it('jours prévus et prochaine remise', () => {
    expect(isScheduled(week, '2026-12-27')).toBe(true);
    expect(isScheduled(week, '2026-12-23')).toBe(false);
    expect(nextAfter(week, '2026-12-20')).toBe('2026-12-27');
    expect(nextAfter({ every: 3, anchor: sun }, '2026-12-21')).toBe('2026-12-23');
  });
  it('état du jour : remise, en place, à remettre, en attente', () => {
    expect(dayState(week, [{ date: sun, meal: null }], sun).state).toBe('given');
    expect(dayState(week, [{ date: sun, meal: null }], '2026-12-23')).toMatchObject({ state: 'covered', next: '2026-12-27', last: sun });
    expect(dayState(week, [{ date: sun, meal: null }], '2026-12-27').state).toBe('todo');
    expect(dayState(week, [{ date: sun, meal: null }], '2026-12-29').state).toBe('todo'); // en retard
    expect(dayState(week, [], '2026-12-23')).toMatchObject({ state: 'waiting', next: '2026-12-27' });
    expect(dayState(week, [], sun).state).toBe('todo');
  });
  it('chaque jour, deux repas : matin noté → il reste le soir', () => {
    const two = { every: 1, anchor: null, times: ['morning', 'evening'] };
    expect(dayState(two, [{ date: sun, meal: 'morning' }], sun)).toMatchObject({ state: 'partial', meals: ['morning'] });
    expect(dayState(two, [{ date: sun, meal: 'morning' }, { date: sun, meal: 'evening' }], sun).state).toBe('given');
    expect(dayState(two, [{ date: sun, meal: null }], sun).state).toBe('given');
    expect(dayState(two, [{ date: '2026-12-19', meal: null }], sun).state).toBe('todo');
  });
  it('automatique : jours prévus sans distribution, rattrapage limité à 14 jours', () => {
    expect(autoDays(week, [], '2026-12-01', '2026-12-27')).toEqual(['2026-12-20', '2026-12-27'].filter((d) => d >= addDays('2026-12-27', -13)));
    expect(autoDays(week, [{ date: '2026-12-18', meal: null }], '2026-12-15', '2026-12-27')).toEqual(['2026-12-27']); // remise du vendredi : dimanche couvert
    expect(autoDays({ every: 1, anchor: null, times: ['morning'] }, [{ date: '2026-12-25', meal: 'morning' }], '2026-12-24', '2026-12-26')).toEqual(['2026-12-24', '2026-12-26']);
  });
});

describe('Rythme de la ration (API)', () => {
  let F: any, base: string, lot: string, lot2: string, hay: string;
  const planOf = async (id: string) => (await F.get(`${base}/feeding/today`)).body.lots.find((l: any) => l.id === id);
  const hayStock = async () => (await F.get(`${base}/feeding/today`)).body.stock.find((s: any) => s.id === hay);
  beforeAll(async () => {
    const app = await setup(); const admin = await makeAdmin(app); F = await approvedFarmer(app, admin, 'rythme@farm.org'); base = `/api/farms/${F.farmId}`;
    lot = (await post(F, `${base}/lots`, { name: 'Agnelles' })).body.id;
    lot2 = (await post(F, `${base}/lots`, { name: 'Brebis' })).body.id;
    for (let i = 1; i <= 8; i++) await post(F, `${base}/animals`, { internal_id: `A${i}`, sex: 'F', lot_id: lot });
    for (let i = 1; i <= 4; i++) await post(F, `${base}/animals`, { internal_id: `B${i}`, sex: 'F', lot_id: lot2 });
    hay = (await post(F, `${base}/stock`, { name: 'Foin', category: 'hay', unit: 'botte', quantity: 12 })).body.id;
  });
  afterAll(async () => { await pool.end(); });

  it('1 botte le dimanche pour 7 jours : retrait d’une botte, ration en place jusqu’à la prochaine remise', async () => {
    // 1 botte de 20 kg pour 8 bêtes et 7 jours = 20 / 7 / 8 kg par bête et par jour
    const r = await put(F, `${base}/feeding/plans/${lot}`, { every_days: 7, anchor_date: today, items: [{ food: 'hay', label: 'Foin', stock_item_id: hay, qty: 20 / 7 / 8, unit_kg: 20 }] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ every_days: 7, auto: false, times: ['morning'] });
    let l = await planOf(lot);
    expect(l.plan).toMatchObject({ every_days: 7, anchor_date: today });
    expect(l.day.state).toBe('todo');
    expect((await hayStock()).rate_per_day).toBeCloseTo(1 / 7, 3);
    const g = await post(F, `${base}/feeding/give`, { lot_id: lot });
    expect(g.body.withdrawn).toEqual([expect.objectContaining({ name: 'Foin', units: 1 })]);
    l = await planOf(lot);
    expect(l.day).toMatchObject({ state: 'given', next: addDays(today, 7) });
    // pas d'extrapolation pendant la semaine couverte : 12 − 1 = 11 bottes
    expect((await hayStock()).estimated).toBe(11);
    const w = (await F.get(`${base}/feeding/week?end=${addDays(today, 3)}`)).body;
    expect(w.lots.find((x: any) => x.id === lot).days.slice(-4)).toEqual(['given', 'covered', 'covered', 'covered']);
    expect((await post(F, `${base}/feeding/give`, { lot_id: lot })).body.error).toBe('already_given');
    await del(F, `${base}/feeding/give/${g.body.batch_id}`);
  });

  it('deux repas : matin puis soir, moitié de la ration à chaque fois ; « Tout donné »', async () => {
    await put(F, `${base}/feeding/plans/${lot2}`, { times: ['morning', 'evening'], items: [{ food: 'hay', label: 'Foin', stock_item_id: hay, qty: 2.5 }] });
    const m = await post(F, `${base}/feeding/give`, { lot_id: lot2, meal: 'morning' });
    expect(m.body).toMatchObject({ meal: 'morning', withdrawn: [expect.objectContaining({ units: 0.25 })] }); // 2,5 × 4 / 2 = 5 kg = ¼ botte
    expect((await planOf(lot2)).day).toMatchObject({ state: 'partial', meals: ['morning'] });
    expect((await post(F, `${base}/feeding/give`, { lot_id: lot2, meal: 'morning' })).body.error).toBe('already_given');
    // « Tout donné » : le soir des Brebis et la semaine des Agnelles
    const all = await post(F, `${base}/feeding/give-all`, {});
    expect(all.status).toBe(200);
    expect(all.body.given.map((x: any) => [x.lot, x.meal]).sort()).toEqual([['Agnelles', null], ['Brebis', 'evening']]);
    expect((await planOf(lot2)).day.state).toBe('given');
    expect((await post(F, `${base}/feeding/give-all`, {})).body.error).toBe('nothing_to_give');
    for (const x of all.body.given) await del(F, `${base}/feeding/give/${x.batch_id}`);
    await del(F, `${base}/feeding/give/${m.body.batch_id}`);
  });

  it('ration automatique : notée toute seule aux jours prévus, rattrapage à la bonne date, annulation respectée', async () => {
    await put(F, `${base}/feeding/plans/${lot}`, { every_days: 7, anchor_date: addDays(today, -7), auto: true, items: [{ food: 'hay', label: 'Foin', stock_item_id: hay, qty: 20 / 7 / 8 }] });
    // simule une ration automatique réglée il y a 10 jours
    const uid = (await pool.query(`select id from users where email = 'rythme@farm.org'`)).rows[0].id;
    expect(await withTx(uid, async (db) => (await db.query(`update feeding_plans set auto_since = $2 where lot_id = $1`, [lot, addDays(today, -10)])).rowCount)).toBe(1);
    const t = (await F.get(`${base}/feeding/today`)).body;
    expect(t.auto_given).toBe(2); // il y a 7 jours et aujourd'hui
    const l = t.lots.find((x: any) => x.id === lot);
    expect(l.day).toMatchObject({ state: 'given', last_source: 'auto', next: addDays(today, 7) });
    const ev = (await F.get(`${base}/feeding`)).body.filter((e: any) => e.lot_id === lot && e.source === 'auto');
    expect([...new Set(ev.map((e: any) => e.start_date))].sort()).toEqual([addDays(today, -7), today]);
    // l'éleveur annule celle du jour : elle n'est pas refaite
    await del(F, `${base}/feeding/give/${l.day.last_batch}`);
    const t2 = (await F.get(`${base}/feeding/today`)).body;
    expect(t2.auto_given).toBe(0);
    expect(t2.lots.find((x: any) => x.id === lot).day.state).toBe('todo');
  });
});
