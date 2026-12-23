import { Router } from 'express';
import { z } from 'zod';
import { h, parse, farmAccess, zDate, zOptText, today, type Ctx } from '../http.js';
import { bad, conflict, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { sendMail, notify } from '../lib/mail.js';
import { getSetting } from '../db.js';
import { weighingStatus, gmqSeries, addDays } from '../lib/indicators.js';
import { itemEstimate } from '../lib/stockAlerts.js';
import { startPasture, endPasture, refreshPlanRates } from './feeding.js';
import { FORAGE_KEYS } from '../lib/forages.js';

export const farmsRouter = Router();
const fid = (c: Ctx) => c.req.params.farmId as string;

farmsRouter.get('/', h(async (c) => {
  const { rows } = await c.db.query(
    `select f.*, m.role from memberships m join farms f on f.id = m.farm_id where m.user_id = $1 and m.status = 'active' order by f.name`, [c.user.id]);
  return rows;
}));

farmsRouter.get('/:farmId', h(async (c) => {
  const role = await farmAccess(c, fid(c), 'read');
  const { rows } = await c.db.query(
    `select f.*, t.name_fr as territory_fr, t.name_en as territory_en, t.timezone from farms f join territories t on t.code = f.territory_code where f.id = $1`, [fid(c)]);
  if (role === 'admin_grant') await audit(c.db, { actor: c.user.id, action: 'admin.farm_data_access', resource: 'farm', resourceId: fid(c), farmId: fid(c), ip: c.ip });
  return { ...rows[0], role };
}));

farmsRouter.patch('/:farmId', h(async (c) => {
  await farmAccess(c, fid(c), 'manage');
  const b = parse(z.object({
    name: z.string().trim().min(2).max(150).optional(), locality: zOptText(150),
    objective: z.enum(['meat', 'reproduction', 'mixed']).optional(), conduct_system: zOptText(300), ede_number: zOptText(30),
  }), c.req.body);
  const { rows } = await c.db.query(
    `update farms set name = coalesce($2, name), locality = coalesce($3, locality), objective = coalesce($4, objective), conduct_system = $5,
       ede_number = case when $6::boolean then $7 else ede_number end where id = $1 returning *`,
    [fid(c), b.name ?? null, b.locality, b.objective ?? null, b.conduct_system, 'ede_number' in (c.req.body ?? {}), b.ede_number]);
  await audit(c.db, { actor: c.user.id, action: 'farm.updated', resource: 'farm', resourceId: fid(c), farmId: fid(c), ip: c.ip });
  return rows[0];
}));

// ---------- Tableau de bord & alertes ----------
farmsRouter.get('/:farmId/dashboard', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const f = fid(c);
  const counts = await c.db.query(
    `select count(*) filter (where status = 'active')::int as active,
            count(*) filter (where status = 'active' and sex = 'F')::int as females,
            count(*) filter (where status = 'active' and sex = 'M')::int as males,
            count(*)::int as total from animals where farm_id = $1`, [f]);
  const w = await c.db.query(`select count(*)::int n, max(date) last from weighings where farm_id = $1`, [f]);
  const w30 = await c.db.query(`select count(*)::int n from weighings where farm_id = $1 and date >= current_date - 30`, [f]);
  const recent = await c.db.query(
    `(select 'weighing' as kind, w.date, a.id as animal_id, coalesce(a.name, a.internal_id) as animal, w.weight_kg::text as value
        from weighings w join animals a on a.id = w.animal_id where w.farm_id = $1 order by w.date desc, w.created_at desc limit 8)
     union all
     (select 'health' as kind, h.date, a.id, coalesce(a.name, a.internal_id), h.type from health_events h join animals a on a.id = h.animal_id
       where h.farm_id = $1 order by h.date desc limit 5)
     order by date desc limit 10`, [f]);
  return { animals: counts.rows[0], weighings: { total: w.rows[0].n, last_date: w.rows[0].last, last_30_days: w30.rows[0].n },
    growth: await growthSummary(c, f), recent: recent.rows, ...(await taskBoard(c, f)) };
}));

/**
 * GMQ du troupeau : moyenne des GMQ par période (pesées consécutives) des animaux présents.
 * Série hebdomadaire sur 8 semaines (semaine = date de fin de période) et tendance 30 j vs 30 j précédents.
 * Aucune valeur n’est inventée : une semaine sans période mesurée vaut null.
 */
async function growthSummary(c: Ctx, farmId: string) {
  const { rows } = await c.db.query(
    `select coalesce(json_agg(json_build_object('date', w.date, 'weight_kg', w.weight_kg) order by w.date) filter (where w.id is not null), '[]') as ws
       from animals a left join weighings w on w.animal_id = a.id where a.farm_id = $1 and a.status = 'active' group by a.id`, [farmId]);
  const t = today();
  const periods = rows.flatMap((r) => gmqSeries(r.ws).periods);
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
  const inRange = (from: string, to: string) => periods.filter((p) => p.to > from && p.to <= to).map((p) => p.gmq);
  const weekly: { week_end: string; gmq: number | null; n: number }[] = [];
  for (let i = 7; i >= 0; i--) {
    const end = addDays(t, -7 * i), start = addDays(end, -7);
    const xs = inRange(start, end);
    weekly.push({ week_end: end, gmq: avg(xs), n: xs.length });
  }
  const last30 = inRange(addDays(t, -30), t), prev30 = inRange(addDays(t, -60), addDays(t, -30));
  const overall = rows.map((r) => gmqSeries(r.ws).overall).filter((x): x is number => x !== null);
  const cur = avg(last30), prev = avg(prev30);
  return {
    mean_overall: avg(overall), animals_measured: overall.length,
    last_30: cur, last_30_n: last30.length, trend: cur !== null && prev !== null ? cur - prev : null, weekly,
  };
}

/** Clé stable d'un rappel : sert à mémoriser la réponse de l'éleveur (plus tard, compris, pas fait, commande validée). */
export function alertKey(a: any): string {
  const day = String(a.due_date).slice(0, 10);
  if (a.type === 'weighing_overdue' || a.type === 'weighing_due') return `w:${a.animal_id}:${a.day}`;
  if (String(a.type).startsWith('stock')) return `s:${a.item_id}`;
  if (a.type === 'vet_recommendation') return `vr:${a.rec_id}:${day}`;
  return `${a.type}:${a.animal_id}:${day}`;
}

/** Alertes de l'exploitation. Les rappels marqués « Je ne l'ai pas fait » sont retirés, sauf avec `all`. */
export async function alerts(c: Ctx, farmId: string, opts: { all?: boolean } = {}) {
  const protocol = await getSetting<number[]>(c.db, 'weighing_protocol_days', [0, 7, 14, 21, 30, 45, 60, 90, 120]);
  const tol = await getSetting<number>(c.db, 'weighing_tolerance_days', 3);
  const t = today();
  const animals = await c.db.query(
    `select a.id, a.internal_id, a.name, a.birth_date,
            coalesce(json_agg(json_build_object('date', w.date, 'weight_kg', w.weight_kg)) filter (where w.id is not null), '[]') as ws,
            (select b.birth_weight_kg from births b where b.animal_id = a.id) as bw
       from animals a left join weighings w on w.animal_id = a.id
      where a.farm_id = $1 and a.status = 'active' group by a.id`, [farmId]);
  const out: any[] = [];
  for (const a of animals.rows) {
    // Le protocole de pesées s’applique aux jeunes (≤ 1 an)
    if (!a.birth_date || a.birth_date < addDays(t, -365)) continue;
    const st = weighingStatus(a.birth_date, a.bw ? [...a.ws, { date: a.birth_date, weight_kg: a.bw }] : a.ws, protocol, tol, t);
    for (const o of st.overdue) out.push({ type: 'weighing_overdue', animal_id: a.id, animal: a.name ?? a.internal_id, day: o.day, due_date: o.date });
    if (st.next && st.next.date <= addDays(t, 3)) out.push({ type: 'weighing_due', animal_id: a.id, animal: a.name ?? a.internal_id, day: st.next.day, due_date: st.next.date });
  }
  const follow = await c.db.query(
    `select h.id, h.animal_id, coalesce(a.name, a.internal_id) animal, h.followup_date, h.type from health_events h join animals a on a.id = h.animal_id
      where h.farm_id = $1 and h.followup_date is not null and h.followup_date <= current_date + 7
        and not exists (select 1 from health_events h2 where h2.animal_id = h.animal_id and h2.date >= h.followup_date and h2.id <> h.id)
      order by h.followup_date`, [farmId]);
  for (const r of follow.rows) out.push({ type: 'health_followup', animal_id: r.animal_id, animal: r.animal, due_date: r.followup_date });
  // Délai d'attente compté à partir de la fin du traitement (durée)
  const withdrawal = await c.db.query(
    `select h.animal_id, coalesce(a.name, a.internal_id) animal, h.product, h.date + coalesce(h.duration_days, 1) - 1 + h.withdrawal_days as until from health_events h join animals a on a.id = h.animal_id
      where h.farm_id = $1 and h.withdrawal_days > 0 and h.date + coalesce(h.duration_days, 1) - 1 + h.withdrawal_days >= current_date`, [farmId]);
  for (const r of withdrawal.rows) out.push({ type: 'withdrawal_period', animal_id: r.animal_id, animal: r.animal, product: r.product, due_date: r.until });
  const milkW = await c.db.query(
    `select h.animal_id, coalesce(a.name, a.internal_id) animal, h.product, h.date + coalesce(h.duration_days, 1) - 1 + h.withdrawal_milk_days as until from health_events h join animals a on a.id = h.animal_id
      where h.farm_id = $1 and h.withdrawal_milk_days > 0 and h.date + coalesce(h.duration_days, 1) - 1 + h.withdrawal_milk_days >= current_date`, [farmId]);
  for (const r of milkW.rows) out.push({ type: 'milk_withdrawal', animal_id: r.animal_id, animal: r.animal, product: r.product ?? '', due_date: r.until });
  // Rappel de traitement (vermifuge, vaccin…) : 7 jours avant, tant qu'aucun traitement n'a été enregistré depuis
  const recall = await c.db.query(
    `select h.animal_id, coalesce(a.name, a.internal_id) animal, coalesce(h.product, h.molecule, h.treatment) product, h.recall_date from health_events h join animals a on a.id = h.animal_id
      where h.farm_id = $1 and h.recall_date is not null and h.recall_date <= current_date + 7 and a.status = 'active'
        and not exists (select 1 from health_events h2 where h2.animal_id = h.animal_id and h2.type = 'treatment' and h2.date >= h.recall_date - 3 and h2.id <> h.id)
      order by h.recall_date`, [farmId]);
  for (const r of recall.rows) out.push({ type: 'treatment_recall', animal_id: r.animal_id, animal: r.animal, product: r.product ?? '', due_date: r.recall_date });
  // Préconisations du vétérinaire : début et rappels à venir (7 jours)
  const recs = await c.db.query(`select id, label, start_date, recall_days, animal_ids from vet_recommendations where farm_id = $1 and status = 'active'`, [farmId]);
  const horizon = addDays(t, 7);
  for (const r of recs.rows) {
    const start = typeof r.start_date === 'string' ? r.start_date : new Date(r.start_date).toISOString().slice(0, 10);
    const dates = [start, ...(r.recall_days ?? []).map((d: number) => addDays(start, d))];
    const next = dates.find((d) => d >= addDays(t, -3) && d <= horizon);
    if (next) out.push({ type: 'vet_recommendation', rec_id: r.id, animal: r.label, product: r.label, due_date: next, recall: next !== start });
  }
  const lambing = await c.db.query(
    `select r.ewe_id animal_id, coalesce(a.name, a.internal_id) animal, (coalesce(r.observed_date, r.date + (coalesce(r.end_date, r.date) - r.date) / 2) + 150) as due from repro_events r join animals a on a.id = r.ewe_id
      where r.farm_id = $1 and r.type = 'mating' and coalesce(r.observed_date, r.date + (coalesce(r.end_date, r.date) - r.date) / 2) + 150 between current_date - 5 and current_date + 21
        and not exists (select 1 from repro_events m where m.ewe_id = r.ewe_id and m.type = 'mating' and m.date > r.date)
        and not exists (select 1 from repro_events x where x.ewe_id = r.ewe_id and x.type in ('lambing','abortion') and x.date > r.date)`, [farmId]);
  for (const r of lambing.rows) out.push({ type: 'lambing_expected', animal_id: r.animal_id, animal: r.animal, due_date: r.due });
  // Agneaux nés sur l'exploitation sans numéro de boucle : à identifier (rappel dès 7 jours d'âge)
  const untagged = await c.db.query(
    `select id, coalesce(name, internal_id) animal, birth_date from animals
      where farm_id = $1 and status = 'active' and official_id is null and dam_id is not null and birth_date >= current_date - 180 order by birth_date`, [farmId]);
  for (const r of untagged.rows) out.push({ type: 'lamb_untagged', animal_id: r.id, animal: r.animal, due_date: addDays(typeof r.birth_date === 'string' ? r.birth_date : new Date(r.birth_date).toISOString().slice(0, 10), 7) });
  // Protocole de reproduction : entrée dans les 6 dernières semaines (ration) et examen parasitaire avant mise bas
  const gest = await c.db.query(
    `select r.ewe_id animal_id, coalesce(a.name, a.internal_id) animal, (coalesce(r.observed_date, r.date + (coalesce(r.end_date, r.date) - r.date) / 2) + 150) as due from repro_events r join animals a on a.id = r.ewe_id
      where r.farm_id = $1 and r.type = 'mating' and a.status = 'active'
        and coalesce(r.observed_date, r.date + (coalesce(r.end_date, r.date) - r.date) / 2) + 150 between current_date + 14 and current_date + 49
        and not exists (select 1 from repro_events x where x.ewe_id = r.ewe_id and x.type in ('lambing','abortion','mating') and x.date > r.date)`, [farmId]);
  for (const r of gest.rows) {
    const due = new Date(r.due + 'T12:00:00Z');
    const lateStart = new Date(due.getTime() - 42 * 86400000).toISOString().slice(0, 10);
    const parasite = new Date(due.getTime() - 21 * 86400000).toISOString().slice(0, 10);
    const t = new Date().toISOString().slice(0, 10);
    if (t >= lateStart && t <= new Date(due.getTime() - 35 * 86400000).toISOString().slice(0, 10)) out.push({ type: 'repro_late_feeding', animal_id: r.animal_id, animal: r.animal, due_date: lateStart });
    if (t >= new Date(due.getTime() - 28 * 86400000).toISOString().slice(0, 10) && t <= new Date(due.getTime() - 14 * 86400000).toISOString().slice(0, 10)) out.push({ type: 'repro_parasite_check', animal_id: r.animal_id, animal: r.animal, due_date: parasite });
  }
  // Stocks à commander
  const items = await c.db.query('select * from stock_items where farm_id = $1 and active', [farmId]);
  for (const it of items.rows) {
    // commande passée : pas de rappel jusqu'à la livraison prévue (il revient si elle est dépassée)
    const until = it.ordered_until ? (it.ordered_until instanceof Date ? it.ordered_until.toISOString().slice(0, 10) : String(it.ordered_until).slice(0, 10)) : null;
    if (it.ordered_on && (!until || until >= t)) continue;
    const est = await itemEstimate(c.db, it, t);
    if (est.status === 'order' || est.status === 'empty')
      out.push({ type: est.status === 'empty' ? 'stock_empty' : 'stock_low', item_id: it.id, animal: it.name, qty: est.estimated, unit: it.unit, due_date: est.rupture_date ?? t });
  }
  for (const a of out) a.key = alertKey(a);
  out.sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
  if (opts.all) return out;
  const skipped = new Set((await c.db.query(`select task_key from task_responses where farm_id = $1 and action = 'skip'`, [farmId])).rows.map((r) => r.task_key));
  return skipped.size ? out.filter((a) => !skipped.has(a.key)) : out;
}

/**
 * Liste « À faire aujourd'hui » : sépare les rappels à afficher de ceux que l'éleveur a mis de côté.
 * Une commande en cours dans la Boutique vaut « Commande validée » ; une entrée en stock après la réponse la lève.
 */
export async function taskBoard(c: Ctx, farmId: string) {
  const all = await alerts(c, farmId, { all: true });
  const rs = new Map((await c.db.query(`select task_key, action, until, created_at from task_responses where farm_id = $1`, [farmId])).rows.map((r) => [r.task_key, r]));
  const pending = new Set((await c.db.query(
    `select distinct si.id from stock_items si join orders o on o.product_id = si.product_id and o.farm_id = si.farm_id
      where si.farm_id = $1 and o.status in ('requested','confirmed')`, [farmId])).rows.map((r) => `s:${r.id}`));
  const lastIn = new Map((await c.db.query(
    `select item_id, max(created_at) at from stock_movements where farm_id = $1 and type in ('in','count') group by item_id`, [farmId])).rows.map((r) => [`s:${r.item_id}`, new Date(r.at).getTime()]));
  const now = Date.now();
  const visible: any[] = [], setAside: any[] = [];
  for (const a of all) {
    const r = rs.get(a.key);
    let hold: { action: string; until: string | null; auto?: boolean } | null = null;
    if (r?.action === 'skip') hold = { action: 'skip', until: null };
    else if (r && r.until && new Date(r.until).getTime() > now && !(r.action === 'ordered' && (lastIn.get(a.key) ?? 0) > new Date(r.created_at).getTime()))
      hold = { action: r.action, until: new Date(r.until).toISOString() };
    else if (pending.has(a.key)) hold = { action: 'ordered', until: null, auto: true };
    if (hold) setAside.push({ ...hold, key: a.key, alert: a }); else visible.push(a);
  }
  return { alerts: visible, set_aside: setAside };
}

const zTaskResp = z.object({
  keys: z.array(z.string().min(1).max(200)).min(1).max(100),
  action: z.enum(['snooze', 'ack', 'skip', 'ordered', 'clear']),
  until: z.string().datetime({ offset: true }).optional(),
});
/** L'éleveur répond à un rappel : plus tard, compris, pas fait, commande validée ou remettre dans la liste. */
farmsRouter.post('/:farmId/tasks/respond', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(zTaskResp, c.req.body);
  const f = fid(c);
  if (b.action === 'clear') {
    await c.db.query('delete from task_responses where farm_id = $1 and task_key = any($2)', [f, b.keys]);
    return { ok: true };
  }
  const now = Date.now();
  let until: Date | null = null;
  if (b.action === 'snooze') {
    if (!b.until) throw bad('until_required');
    until = new Date(b.until);
    if (until.getTime() <= now || until.getTime() > now + 31 * 86400000) throw bad('until_out_of_range');
  } else if (b.action === 'ack') {
    // jusqu'au lendemain : l'heure donnée par l'appareil (minuit local), sinon 24 h
    until = b.until ? new Date(b.until) : new Date(now + 86400000);
    if (until.getTime() <= now || until.getTime() > now + 2 * 86400000) until = new Date(now + 86400000);
  } else if (b.action === 'ordered') {
    if (b.keys.some((k) => !k.startsWith('s:'))) throw bad('ordered_stock_only');
    until = new Date(now + 15 * 86400000);
  }
  for (const k of b.keys)
    await c.db.query(
      `insert into task_responses (farm_id, task_key, action, until, user_id) values ($1,$2,$3,$4,$5)
       on conflict (farm_id, task_key) do update set action = excluded.action, until = excluded.until, user_id = excluded.user_id, created_at = now()`,
      [f, k, b.action, until, c.user.id]);
  return { ok: true };
}));

farmsRouter.get('/:farmId/alerts', h(async (c) => { await farmAccess(c, fid(c), 'read'); return alerts(c, fid(c)); }));

// ---------- Membres & invitations ----------
farmsRouter.get('/:farmId/members', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const m = await c.db.query(
    `select u.id as user_id, u.first_name, u.last_name, u.email, m.role, m.status, m.created_at from memberships m join users u on u.id = m.user_id
      where m.farm_id = $1 order by m.status, m.role, u.last_name`, [fid(c)]);
  const i = await c.db.query(`select id, email, role, status, created_at from invitations where farm_id = $1 and status = 'pending'`, [fid(c)]);
  return { members: m.rows, invitations: i.rows };
}));

farmsRouter.post('/:farmId/invitations', h(async (c) => {
  await farmAccess(c, fid(c), 'manage');
  const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), role: z.enum(['collaborator', 'referent']) }), c.req.body);
  const already = await c.db.query(`select 1 from memberships m join users u on u.id = m.user_id where m.farm_id = $1 and u.email = $2 and m.status = 'active'`, [fid(c), b.email]);
  if (already.rowCount) throw conflict('already_member');
  const { rows } = await c.db.query(`insert into invitations (farm_id, email, role, invited_by) values ($1,$2,$3,$4) returning id`, [fid(c), b.email, b.role, c.user.id]);
  const farm = await c.db.query('select name from farms where id = $1', [fid(c)]);
  const target = await c.db.query('select id, lang from users where email = $1', [b.email]);
  const lang = target.rows[0]?.lang ?? c.user.lang;
  await sendMail(c.db, b.email, lang, 'invitation', { farm: farm.rows[0].name, role: b.role === 'collaborator' ? (lang === 'fr' ? 'collaborateur' : 'collaborator') : (lang === 'fr' ? 'référent technique' : 'technical referent') });
  if (target.rows[0]) await notify(c.db, target.rows[0].id, 'invitation', { farm: farm.rows[0].name, role: b.role });
  await audit(c.db, { actor: c.user.id, action: 'farm.member_invited', resource: 'invitation', resourceId: rows[0].id, farmId: fid(c), details: { role: b.role }, ip: c.ip });
  return { id: rows[0].id };
}));

farmsRouter.delete('/:farmId/invitations/:id', h(async (c) => {
  await farmAccess(c, fid(c), 'manage');
  await c.db.query(`update invitations set status = 'cancelled' where id = $1 and farm_id = $2`, [c.req.params.id, fid(c)]);
}));

farmsRouter.patch('/:farmId/members/:userId', h(async (c) => {
  await farmAccess(c, fid(c), 'manage');
  const b = parse(z.object({ role: z.enum(['owner', 'collaborator', 'referent']).optional(), status: z.enum(['active', 'revoked']).optional() }), c.req.body);
  if (c.req.params.userId === c.user.id) throw bad('cannot_change_self');
  const { rowCount } = await c.db.query(
    `update memberships set role = coalesce($3, role), status = coalesce($4, status), revoked_at = case when $4 = 'revoked' then now() else revoked_at end
      where farm_id = $1 and user_id = $2`, [fid(c), c.req.params.userId, b.role ?? null, b.status ?? null]);
  if (!rowCount) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'farm.member_rights_changed', resource: 'membership', resourceId: c.req.params.userId as string, farmId: fid(c), details: b, ip: c.ip });
  return { ok: true };
}));

// Acceptation d’une invitation (par l’utilisateur invité)
export const invitationsRouter = Router();
invitationsRouter.post('/:id/accept', h(async (c) => {
  const { rows } = await c.db.query(`select * from invitations where id = $1 and status = 'pending' and lower(email) = $2`, [c.req.params.id, c.user.email]);
  if (!rows[0]) throw notFound();
  await c.db.query(
    `insert into memberships (user_id, farm_id, role) values ($1,$2,$3)
     on conflict (user_id, farm_id) do update set role = excluded.role, status = 'active', revoked_at = null`, [c.user.id, rows[0].farm_id, rows[0].role]);
  await c.db.query(`update invitations set status = 'accepted' where id = $1`, [rows[0].id]);
  await audit(c.db, { actor: c.user.id, action: 'farm.invitation_accepted', resource: 'invitation', resourceId: rows[0].id, farmId: rows[0].farm_id, ip: c.ip });
  return { farm_id: rows[0].farm_id };
}));
invitationsRouter.post('/:id/decline', h(async (c) => {
  await c.db.query(`update invitations set status = 'cancelled' where id = $1 and lower(email) = $2`, [c.req.params.id, c.user.email]);
}));

// ---------- Lots & parcelles ----------
farmsRouter.get('/:farmId/lots', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const { rows } = await c.db.query(
    `select l.*, (select count(*)::int from animals a where a.lot_id = l.id and a.status = 'active') as animals,
            coalesce((select f.pasture from feeding_plans f where f.farm_id = l.farm_id and f.lot_id = l.id), false) as pasture
       from lots l where l.farm_id = $1 order by l.name`, [fid(c)]);
  return rows;
}));
farmsRouter.post('/:farmId/lots', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(z.object({ name: z.string().trim().min(1).max(100), conduct_system: zOptText(300) }), c.req.body);
  const { rows } = await c.db.query('insert into lots (farm_id, name, conduct_system) values ($1,$2,$3) returning *', [fid(c), b.name, b.conduct_system]);
  return rows[0];
}));
farmsRouter.delete('/:farmId/lots/:id', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  await c.db.query('update animals set lot_id = null where lot_id = $1 and farm_id = $2', [c.req.params.id, fid(c)]);
  await c.db.query('update parcels set lot_id = null where lot_id = $1 and farm_id = $2', [c.req.params.id, fid(c)]);
  await c.db.query('delete from lots where id = $1 and farm_id = $2', [c.req.params.id, fid(c)]);
}));

const zParcel = z.object({
  name: z.string().trim().min(1).max(100), area_ha: z.number().positive().max(100000).nullable().optional(),
  occupation: z.enum(['free', 'occupied', 'rest']).default('free'), rest_since: zDate.nullable().optional(),
  lot_id: z.string().uuid().nullable().optional(), notes: zOptText(),
  herb: z.enum(FORAGE_KEYS).nullable().optional(), // herbe qui domine la parcelle (repères INRA – Cemagref)
});
farmsRouter.get('/:farmId/parcels', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const { rows } = await c.db.query(
    `select p.*, l.name as lot_name, case when p.rest_since is not null then current_date - p.rest_since end as rest_days
       from parcels p left join lots l on l.id = p.lot_id where p.farm_id = $1 order by p.name`, [fid(c)]);
  return rows;
}));
/**
 * Parcelles et pâturage restent d'accord : marquer une parcelle « occupée » par un lot met ce lot au pré
 * (ou le fait changer de parcelle) ; la libérer ou la mettre au repos fait rentrer le lot.
 */
async function syncParcel(c: Ctx, parcelId: string, prev: any | null, b: z.infer<typeof zParcel>) {
  const t = today();
  const wasLot = prev?.occupation === 'occupied' ? prev.lot_id as string | null : null;
  const nowLot = b.occupation === 'occupied' ? b.lot_id ?? null : null;
  if (wasLot && wasLot !== nowLot) {
    const plan = (await c.db.query('select pasture, parcel_id from feeding_plans where farm_id = $1 and lot_id = $2', [fid(c), wasLot])).rows[0];
    if (plan?.pasture && plan.parcel_id === parcelId) await endPasture(c, { id: wasLot }, t);
  }
  if (nowLot && nowLot !== wasLot) {
    if (!(await c.db.query('select 1 from lots where id = $1 and farm_id = $2', [nowLot, fid(c)])).rowCount) throw bad('lot_not_found');
    const plan = (await c.db.query('select pasture, parcel_id from feeding_plans where farm_id = $1 and lot_id = $2', [fid(c), nowLot])).rows[0];
    if (plan?.pasture) await endPasture(c, { id: nowLot }, t);
    await c.db.query(`update parcels set occupation = 'free', lot_id = null where id = $1`, [parcelId]);
    await startPasture(c, { id: nowLot }, parcelId, t);
  }
  if (wasLot !== nowLot) await refreshPlanRates(c);
}

farmsRouter.post('/:farmId/parcels', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(zParcel, c.req.body);
  const occ = b.occupation === 'occupied' && b.lot_id ? 'free' : b.occupation;
  const { rows } = await c.db.query(
    `insert into parcels (farm_id, name, area_ha, occupation, rest_since, lot_id, notes, herb) values ($1,$2,$3,$4,$5,null,$6,$7) returning *`,
    [fid(c), b.name, b.area_ha ?? null, occ, occ === 'rest' ? b.rest_since ?? null : null, b.notes, b.herb ?? null]);
  await syncParcel(c, rows[0].id, null, b);
  return (await c.db.query('select * from parcels where id = $1', [rows[0].id])).rows[0];
}));
farmsRouter.put('/:farmId/parcels/:id', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(zParcel, c.req.body);
  if (!/^[0-9a-f-]{36}$/i.test(c.req.params.id as string)) throw notFound();
  const prev = (await c.db.query('select * from parcels where id = $1 and farm_id = $2 for update', [c.req.params.id, fid(c)])).rows[0];
  if (!prev) throw notFound();
  await c.db.query(`update parcels set name = $2, area_ha = $3, notes = $4, herb = case when $5 then $6 else herb end where id = $1`,
    [prev.id, b.name, b.area_ha ?? null, b.notes, b.herb !== undefined, b.herb ?? null]);
  await syncParcel(c, prev.id, prev, b);
  // état demandé (le repos peut être daté à la main) quand aucun lot ne l'occupe
  if (b.occupation !== 'occupied' || !b.lot_id) {
    await c.db.query(`update parcels set occupation = $2, rest_since = $3, lot_id = null where id = $1`,
      [prev.id, b.occupation, b.occupation === 'rest' ? b.rest_since ?? today() : null]);
  }
  return (await c.db.query('select * from parcels where id = $1', [prev.id])).rows[0];
}));
/** Herbe de la parcelle seule (fiche parcelle). */
farmsRouter.put('/:farmId/parcels/:id/herb', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  const b = parse(z.object({ herb: z.enum(FORAGE_KEYS).nullable() }), c.req.body);
  if (!/^[0-9a-f-]{36}$/i.test(c.req.params.id as string)) throw notFound();
  const { rows } = await c.db.query('update parcels set herb = $3 where id = $1 and farm_id = $2 returning *', [c.req.params.id, fid(c), b.herb]);
  if (!rows[0]) throw notFound();
  return rows[0];
}));
/**
 * Passage en cours, sinon le dernier, sur une parcelle : lot, jours de présence, têtes et poids vif estimé
 * (dernière pesée de chaque animal du lot aujourd'hui ; les animaux sans pesée comptent pour la moyenne des autres).
 */
farmsRouter.get('/:farmId/parcels/:id/grazing', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  if (!/^[0-9a-f-]{36}$/i.test(c.req.params.id as string)) throw notFound();
  const p = (await c.db.query('select * from parcels where id = $1 and farm_id = $2', [c.req.params.id, fid(c)])).rows[0];
  if (!p) throw notFound();
  const t = today();
  const isoD = (v: any) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
  const span = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;
  let pass: { lot_id: string; current: boolean; start: string | null; end: string | null } | null = null;
  if (p.occupation === 'occupied' && p.lot_id) {
    const plan = (await c.db.query('select pasture_since from feeding_plans where farm_id = $1 and lot_id = $2 and pasture and parcel_id = $3', [fid(c), p.lot_id, p.id])).rows[0];
    pass = { lot_id: p.lot_id, current: true, start: isoD(plan?.pasture_since), end: null };
  } else {
    const ev = (await c.db.query(
      `select lot_id, start_date, end_date from feeding_events where farm_id = $1 and source = 'pasture' and note = $2 and lot_id is not null
        order by start_date desc limit 1`, [fid(c), p.name])).rows[0];
    if (ev) pass = { lot_id: ev.lot_id, current: false, start: isoD(ev.start_date), end: isoD(ev.end_date) };
  }
  if (!pass) return { pass: null };
  const lot = (await c.db.query('select name from lots where id = $1 and farm_id = $2', [pass.lot_id, fid(c)])).rows[0];
  const ws = (await c.db.query(
    `select a.id, (select w.weight_kg from weighings w where w.animal_id = a.id and w.farm_id = a.farm_id order by w.date desc limit 1) as kg
       from animals a where a.farm_id = $1 and a.lot_id = $2 and a.status = 'active'`, [fid(c), pass.lot_id])).rows;
  const known = ws.filter((x) => x.kg !== null).map((x) => Number(x.kg));
  const kg = known.length ? Math.round((known.reduce((s, x) => s + x, 0) / known.length) * ws.length) : null;
  const area = p.area_ha === null ? null : Number(p.area_ha);
  const days = pass.start ? span(pass.start, pass.end ?? t) : null;
  return { pass: { lot_name: lot?.name ?? null, current: pass.current, start: pass.start, end: pass.end, days, heads: ws.length,
    live_kg: kg, weighed: known.length, kg_ha: kg !== null && area ? Math.round(kg / area) : null, heads_ha: area ? Math.round((ws.length / area) * 10) / 10 : null } };
}));
farmsRouter.delete('/:farmId/parcels/:id', h(async (c) => {
  await farmAccess(c, fid(c), 'write');
  if (!/^[0-9a-f-]{36}$/i.test(c.req.params.id as string)) throw notFound();
  // un lot au pré sur cette parcelle reste au pré, sans parcelle
  await c.db.query('update feeding_plans set parcel_id = null where farm_id = $1 and parcel_id = $2', [fid(c), c.req.params.id]);
  await c.db.query('delete from parcels where id = $1 and farm_id = $2', [c.req.params.id, fid(c)]);
}));

// ---------- Consentements ----------
farmsRouter.get('/:farmId/consents', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const { rows } = await c.db.query(
    `select c.*, u.first_name || ' ' || u.last_name as granted_by_name from consents c join users u on u.id = c.granted_by where c.farm_id = $1 order by c.granted_at desc`, [fid(c)]);
  return { consents: rows, policy_version: await getSetting(c.db, 'consent_policy_version', 'v1'), min_farms: await getSetting(c.db, 'aggregation_min_farms', 5) };
}));
farmsRouter.post('/:farmId/consents', h(async (c) => {
  await farmAccess(c, fid(c), 'manage');
  const b = parse(z.object({
    purpose: z.literal('collective_stats'),
    categories: z.array(z.enum(['growth', 'health', 'feeding', 'reproduction'])).min(1),
    scope: z.enum(['territory', 'all']).default('territory'),
    duration_months: z.number().int().min(1).max(60).nullable().optional(),
    acknowledged: z.literal(true),
  }), c.req.body);
  const active = await c.db.query(`select 1 from consents where farm_id = $1 and purpose = $2 and revoked_at is null and (expires_at is null or expires_at > now())`, [fid(c), b.purpose]);
  if (active.rowCount) throw conflict('consent_already_active');
  const version = await getSetting(c.db, 'consent_policy_version', 'v1');
  const { rows } = await c.db.query(
    `insert into consents (farm_id, purpose, categories, scope, policy_version, granted_by, expires_at)
     values ($1,$2,$3,$4,$5,$6, case when $7::int is null then null else now() + ($7::int || ' months')::interval end) returning *`,
    [fid(c), b.purpose, b.categories, b.scope, version, c.user.id, b.duration_months ?? null]);
  await audit(c.db, { actor: c.user.id, action: 'consent.granted', resource: 'consent', resourceId: rows[0].id, farmId: fid(c), details: { categories: b.categories, scope: b.scope }, ip: c.ip });
  return rows[0];
}));
farmsRouter.post('/:farmId/consents/:id/revoke', h(async (c) => {
  await farmAccess(c, fid(c), 'manage');
  const { rows } = await c.db.query(`update consents set revoked_at = now(), revoked_by = $3 where id = $1 and farm_id = $2 and revoked_at is null returning id`, [c.req.params.id, fid(c), c.user.id]);
  if (!rows[0]) throw notFound();
  await audit(c.db, { actor: c.user.id, action: 'consent.revoked', resource: 'consent', resourceId: rows[0].id, farmId: fid(c), ip: c.ip });
  return { ok: true };
}));

// ---------- Historique des corrections ----------
farmsRouter.get('/:farmId/history', h(async (c) => {
  await farmAccess(c, fid(c), 'read');
  const { rows } = await c.db.query(
    `select h.*, u.first_name || ' ' || u.last_name as actor_name from record_history h left join users u on u.id = h.actor_id
      where h.farm_id = $1 ${c.req.query.record ? 'and h.record_id = $2' : ''} order by h.at desc limit 300`,
    c.req.query.record ? [fid(c), c.req.query.record] : [fid(c)]);
  return rows;
}));

export { gmqSeries };
