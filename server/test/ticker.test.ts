import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { setup, makeAdmin, approvedFarmer, post, put, del } from './helpers.js';
import { summarize, fakeDaily, roundCoord, currentOf, type Daily } from '../src/lib/weather.js';

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const PNG = { mime: 'image/png', data_base64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64') };

function daily(over: Partial<Daily> = {}): Daily {
  const d = fakeDaily('2027-03-10');
  return { ...d, ...over };
}

describe('Météo : repères descriptifs', () => {
  it('semaine humide + forte pluie demain : alerte pluie et vigilance parasites', () => {
    const s = summarize(fakeDaily('2027-03-10'), '2027-03-10')!;
    expect(s.today).toMatchObject({ date: '2027-03-10', tmax: 30, rain: 4 });
    expect(s.tomorrow).toMatchObject({ date: '2027-03-11', rain: 26 });
    expect(s.rain_7d).toBe(38);
    expect(s.notes.map((n) => n.kind)).toEqual(['rain_alert', 'parasites']);
    expect(s.notes[0]).toEqual({ kind: 'rain_alert', day: 'tomorrow', mm: 26 });
  });
  it('lever et coucher du soleil (heure locale) et temps actuel pour la scène de l’accueil', () => {
    const s = summarize(fakeDaily('2027-03-10'), '2027-03-10', { code: 63, temp: 25, is_day: true })!;
    expect(s.today).toMatchObject({ sunrise: '06:12', sunset: '17:48' });
    expect(s.now).toEqual({ code: 63, temp: 25, is_day: true });
    expect(summarize(daily({ sunrise: undefined, sunset: undefined }), '2027-03-10')!.today).toMatchObject({ sunrise: null, sunset: null });
    expect(summarize(fakeDaily('2027-03-10'), '2027-03-10')!.now).toBeNull();
    // il pleut seulement si de l'eau tombe vraiment (dernier quart d'heure) ; bruine annoncée à 0 mm : pas de pluie
    expect(currentOf({ weather_code: 51, precipitation: 0 }).raining).toBe(false);
    expect(currentOf({ weather_code: 80, precipitation: 0.4 }).raining).toBe(true);
    expect(currentOf({ weather_code: 3 }).raining).toBe(false);
  });
  it('chaleur, rafales et temps sec', () => {
    const s = summarize(daily({
      precipitation_sum: [0, 0, 0.5, 0, 0, 0, 0, 0, 0.4, 0],
      temperature_2m_max: [31, 31, 32, 31, 31, 32, 32, 34, 32, 31],
      wind_gusts_10m_max: [20, 20, 20, 20, 20, 20, 20, 30, 72, 20],
    }), '2027-03-10')!;
    expect(s.notes).toEqual([{ kind: 'heat', day: 'today', t: 34 }, { kind: 'wind', day: 'tomorrow', kmh: 72 }, { kind: 'dry' }]);
  });
  it('temps calme : aucun repère', () => {
    const s = summarize(daily({ precipitation_sum: [2, 3, 1, 2, 0, 1, 2, 1, 2, 1], wind_gusts_10m_max: Array(10).fill(30) }), '2027-03-10')!;
    expect(s.notes).toEqual([]);
  });
  it('position arrondie à environ 10 km', () => {
    expect(roundCoord(14.61234, -61.04567)).toEqual({ lat: 14.6, lon: -61 });
  });
});

let app: any, admin: any, F: any;
beforeAll(async () => {
  process.env.WEATHER_FAKE = '1';
  app = await setup(); admin = await makeAdmin(app);
  F = await approvedFarmer(app, admin, 'bandeau@farm.org', 'Élevage du bandeau');
});
afterAll(async () => { await pool.end(); });

describe('Bandeau d’annonces', () => {
  let m1: string, m2: string, p1: string;
  it('seul l’administrateur gère les messages', async () => {
    expect((await post(F, '/api/admin/ticker/messages', { text: 'Pirate' })).status).toBe(403);
    expect((await post(admin, '/api/admin/ticker/messages', { text: 'Lien', link: 'javascript:alert(1)' })).status).toBe(400);
    expect((await post(admin, '/api/admin/ticker/messages', { text: 'Dates', starts_on: day(5), ends_on: day(1) })).status).toBe(400);
    m1 = (await post(admin, '/api/admin/ticker/messages', { text: '🏆 Concours des jeunes 2027 : inscrivez vos agneaux', link: '/concours', ends_on: day(30) })).body.id;
    m2 = (await post(admin, '/api/admin/ticker/messages', { text: 'Réunion éleveurs', link: 'https://exemple.org/reunion' })).body.id;
    await post(admin, '/api/admin/ticker/messages', { text: 'Message passé', ends_on: day(-1) });
    await post(admin, '/api/admin/ticker/messages', { text: 'Message futur', starts_on: day(3) });
    await post(admin, '/api/admin/ticker/messages', { text: 'Message arrêté', active: false });
    expect(m1 && m2).toBeTruthy();
  });

  it('partenaires avec logo, ordre et vitesse', async () => {
    expect((await post(admin, '/api/admin/ticker/partners', { name: 'Site', url: 'http://non-securise.org' })).status).toBe(400);
    expect((await post(admin, '/api/admin/ticker/partners', { name: 'Faux', logo: { mime: 'image/png', data_base64: Buffer.from('pas une image!!').toString('base64') } })).status).toBe(400);
    p1 = (await post(admin, '/api/admin/ticker/partners', { name: 'Coopérative agricole', url: 'https://coop.example.org', logo: PNG })).body.id;
    await post(admin, '/api/admin/ticker/partners', { name: 'Clinique vétérinaire' });
    expect((await put(admin, '/api/admin/ticker/messages-order', { ids: [m2, m1] })).status).toBe(200);
    expect((await put(F, '/api/admin/ticker/speed', { speed: 'slow' })).status).toBe(403);
    expect((await put(admin, '/api/admin/ticker/speed', { speed: 'slow' })).status).toBe(200);
  });

  it('l’éleveur voit les messages actifs du jour et les partenaires', async () => {
    const r = await F.get('/api/ticker');
    expect(r.status).toBe(200);
    expect(r.body.messages.map((m: any) => m.text)).toEqual(['Réunion éleveurs', '🏆 Concours des jeunes 2027 : inscrivez vos agneaux']);
    expect(r.body.partners.map((p: any) => [p.name, p.has_logo])).toEqual([['Coopérative agricole', true], ['Clinique vétérinaire', false]]);
    expect(r.body.speed).toBe('slow');
    const logo = await F.get(`/api/ticker/partners/${p1}/logo`);
    expect(logo.status).toBe(200);
    expect(logo.headers['content-type']).toBe('image/png');
    // Désactivation puis suppression
    await put(admin, `/api/admin/ticker/partners/${p1}`, { name: 'Coopérative agricole', url: 'https://coop.example.org', active: false });
    expect((await F.get('/api/ticker')).body.partners).toHaveLength(1);
    expect((await del(admin, `/api/admin/ticker/messages/${m2}`)).status).toBe(204);
    expect((await F.get('/api/ticker')).body.messages).toHaveLength(1);
    await put(admin, '/api/admin/ticker/speed', { speed: 'normal' });
  });

  it('point météo de la zone (position arrondie)', async () => {
    expect((await F.get('/api/ticker/weather?lat=abc&lon=1')).status).toBe(400);
    const w = await F.get('/api/ticker/weather?lat=14.6123&lon=-61.0456');
    expect(w.status).toBe(200);
    expect(w.body).toMatchObject({ available: true, source: 'Open-Meteo', today: { tmax: 30 }, tomorrow: { rain: 26 } });
    expect(w.body.notes.map((n: any) => n.kind)).toEqual(['rain_alert', 'parasites']);
  });
});
