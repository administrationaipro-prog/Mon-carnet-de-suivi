import { Router } from 'express';
import { z } from 'zod';
import { h, parse, requirePlatform, today, zDate } from '../http.js';
import { bad, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { forecast, summarize, roundCoord } from '../lib/weather.js';

const isUuid = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);
// Lien d'un message : aucun, une page de l'application (« /concours ») ou un site extérieur en https
const zLink = z.string().trim().max(300).nullable().optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\/[A-Za-z0-9/_-]*$/.test(v) || /^https:\/\/[^\s<>"]+$/.test(v), { message: 'link_invalid' });
const zUrl = z.string().trim().max(300).nullable().optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https:\/\/[^\s<>"]+$/.test(v), { message: 'url_invalid' });

const partnerCols = 'id, name, url, active, position, (logo is not null) as has_logo, extract(epoch from updated_at)::bigint as v';

// ---------- Lecture (tous les utilisateurs connectés) ----------
export const tickerRouter = Router();

tickerRouter.get('/', h(async (c) => {
  const d = today();
  const messages = (await c.db.query(
    `select id, text, link from ticker_messages where active and (starts_on is null or starts_on <= $1) and (ends_on is null or ends_on >= $1)
     order by position, created_at`, [d])).rows;
  const partners = (await c.db.query(`select ${partnerCols} from ticker_partners where active order by position, created_at`)).rows;
  const speed = (await c.db.query(`select value from settings where key = 'ticker_speed'`)).rows[0]?.value ?? 'normal';
  return { messages, partners, speed };
}));

tickerRouter.get('/partners/:id/logo', h(async (c) => {
  if (!isUuid(c.req.params.id)) throw notFound();
  const f = (await c.db.query('select logo, logo_mime from ticker_partners where id = $1', [c.req.params.id])).rows[0];
  if (!f?.logo) throw notFound();
  c.res.setHeader('Content-Type', f.logo_mime);
  c.res.setHeader('Cache-Control', 'private, max-age=604800');
  c.res.setHeader('X-Content-Type-Options', 'nosniff');
  c.res.end(f.logo);
}));

// Point météo de la zone de l'utilisateur (position arrondie à ~10 km, jamais enregistrée)
const zPos = z.object({ lat: z.coerce.number().min(-90).max(90), lon: z.coerce.number().min(-180).max(180) });
tickerRouter.get('/weather', h(async (c) => {
  const q = parse(zPos, c.req.query);
  const p = roundCoord(q.lat, q.lon);
  const f = await forecast(p.lat, p.lon);
  const s = f && summarize(f.daily, f.today, f.now);
  if (!s) return { available: false };
  return { available: true, ...s, source: 'Open-Meteo' };
}));

// ---------- Administration ----------
export const adminTickerRouter = Router();

adminTickerRouter.get('/', h(async (c) => {
  requirePlatform(c, 'admin');
  const messages = (await c.db.query('select id, text, link, starts_on, ends_on, active, position from ticker_messages order by position, created_at')).rows;
  const partners = (await c.db.query(`select ${partnerCols} from ticker_partners order by position, created_at`)).rows;
  const speed = (await c.db.query(`select value from settings where key = 'ticker_speed'`)).rows[0]?.value ?? 'normal';
  return { messages, partners, speed };
}));

const zMessage = z.object({
  text: z.string().trim().min(1).max(200), link: zLink, starts_on: zDate.nullable().optional(), ends_on: zDate.nullable().optional(), active: z.boolean().default(true),
}).refine((v) => !v.starts_on || !v.ends_on || v.ends_on >= v.starts_on, { message: 'end_before_start', path: ['ends_on'] });

adminTickerRouter.post('/messages', h(async (c) => {
  requirePlatform(c, 'admin');
  const b = parse(zMessage, c.req.body);
  const r = (await c.db.query(
    `insert into ticker_messages (text, link, starts_on, ends_on, active, position, created_by)
     values ($1,$2,$3,$4,$5,(select coalesce(max(position), -1) + 1 from ticker_messages),$6) returning id`,
    [b.text, b.link, b.starts_on ?? null, b.ends_on ?? null, b.active, c.user.id])).rows[0];
  await audit(c.db, { actor: c.user.id, action: 'ticker.message_created', resource: 'ticker_message', resourceId: r.id, ip: c.ip });
  return r;
}));

adminTickerRouter.put('/messages/:id', h(async (c) => {
  requirePlatform(c, 'admin');
  if (!isUuid(c.req.params.id)) throw notFound();
  const b = parse(zMessage, c.req.body);
  const r = await c.db.query('update ticker_messages set text = $2, link = $3, starts_on = $4, ends_on = $5, active = $6 where id = $1',
    [c.req.params.id, b.text, b.link, b.starts_on ?? null, b.ends_on ?? null, b.active]);
  if (!r.rowCount) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'ticker.message_updated', resource: 'ticker_message', resourceId: c.req.params.id, ip: c.ip });
  return { ok: true };
}));

adminTickerRouter.delete('/messages/:id', h(async (c) => {
  requirePlatform(c, 'admin');
  if (!isUuid(c.req.params.id)) throw notFound();
  const r = await c.db.query('delete from ticker_messages where id = $1', [c.req.params.id]);
  if (!r.rowCount) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'ticker.message_deleted', resource: 'ticker_message', resourceId: c.req.params.id, ip: c.ip });
}));

const zLogo = z.object({ mime: z.enum(['image/jpeg', 'image/png', 'image/webp']), data_base64: z.string().min(10).max(1_500_000) });
function decodeLogo(p: z.infer<typeof zLogo>) {
  const data = Buffer.from(p.data_base64, 'base64');
  if (data.length > 1024 * 1024) throw bad('file_too_large');
  const magic = data.subarray(0, 4).toString('hex');
  const ok = p.mime === 'image/png' ? magic === '89504e47' : p.mime === 'image/jpeg' ? magic.startsWith('ffd8ff') : data.subarray(8, 12).toString() === 'WEBP';
  if (!ok) throw bad('file_type_mismatch');
  return data;
}
const zPartner = z.object({ name: z.string().trim().min(1).max(80), url: zUrl, active: z.boolean().default(true), logo: zLogo.nullable().optional() });

adminTickerRouter.post('/partners', h(async (c) => {
  requirePlatform(c, 'admin');
  const b = parse(zPartner, c.req.body);
  const logo = b.logo ? decodeLogo(b.logo) : null;
  const r = (await c.db.query(
    `insert into ticker_partners (name, url, active, logo, logo_mime, position)
     values ($1,$2,$3,$4,$5,(select coalesce(max(position), -1) + 1 from ticker_partners)) returning id`,
    [b.name, b.url, b.active, logo, logo ? b.logo!.mime : null])).rows[0];
  await audit(c.db, { actor: c.user.id, action: 'ticker.partner_created', resource: 'ticker_partner', resourceId: r.id, ip: c.ip });
  return r;
}));

// logo absent : inchangé ; logo null : supprimé
adminTickerRouter.put('/partners/:id', h(async (c) => {
  requirePlatform(c, 'admin');
  if (!isUuid(c.req.params.id)) throw notFound();
  const b = parse(zPartner, c.req.body);
  const r = await c.db.query('update ticker_partners set name = $2, url = $3, active = $4, updated_at = now() where id = $1', [c.req.params.id, b.name, b.url, b.active]);
  if (!r.rowCount) throw notFound();
  if (b.logo !== undefined) {
    const logo = b.logo ? decodeLogo(b.logo) : null;
    await c.db.query('update ticker_partners set logo = $2, logo_mime = $3 where id = $1', [c.req.params.id, logo, logo ? b.logo!.mime : null]);
  }
  await audit(c.db, { actor: c.user.id, action: 'ticker.partner_updated', resource: 'ticker_partner', resourceId: c.req.params.id, ip: c.ip });
  return { ok: true };
}));

adminTickerRouter.delete('/partners/:id', h(async (c) => {
  requirePlatform(c, 'admin');
  if (!isUuid(c.req.params.id)) throw notFound();
  const r = await c.db.query('delete from ticker_partners where id = $1', [c.req.params.id]);
  if (!r.rowCount) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'ticker.partner_deleted', resource: 'ticker_partner', resourceId: c.req.params.id, ip: c.ip });
}));

// Nouvel ordre : liste complète des identifiants
const zOrder = z.object({ ids: z.array(z.string().uuid()).max(200) });
for (const [path, table] of [['messages', 'ticker_messages'], ['partners', 'ticker_partners']] as const) {
  adminTickerRouter.put(`/${path}-order`, h(async (c) => {
    requirePlatform(c, 'admin');
    const { ids } = parse(zOrder, c.req.body);
    for (const [i, id] of ids.entries()) await c.db.query(`update ${table} set position = $2 where id = $1`, [id, i]);
    return { ok: true };
  }));
}

adminTickerRouter.put('/speed', h(async (c) => {
  requirePlatform(c, 'admin');
  const { speed } = parse(z.object({ speed: z.enum(['normal', 'slow']) }), c.req.body);
  await c.db.query(`insert into settings (key, value) values ('ticker_speed', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify(speed)]);
  return { ok: true };
}));
