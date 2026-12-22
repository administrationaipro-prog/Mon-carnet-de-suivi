import { withTx, getSetting } from '../db.js';

/**
 * Rattrapage unique : crée les mises bas manquantes des mères dont des agneaux sont reliés par leur fiche
 * (lien « mère » saisi sans passer par Reproduction → Mise bas). Ensuite, des déclencheurs tiennent tout à jour.
 */
export async function backfillDerivedLambings(force = false) {
  return withTx(null, async (db) => {
    if (!force && (await getSetting(db, 'derived_lambings_v1', null))) return 0;
    const { rows } = await db.query('select distinct dam_id from animals where dam_id is not null and birth_date is not null');
    for (const r of rows) await db.query('select app_sync_lambings($1)', [r.dam_id]);
    await db.query(`insert into settings (key, value) values ('derived_lambings_v1', to_jsonb(now())) on conflict (key) do update set value = excluded.value`);
    return rows.length;
  }, 'lambing_sync');
}
