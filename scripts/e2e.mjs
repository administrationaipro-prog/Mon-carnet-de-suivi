// Test de bout en bout dans un vrai navigateur (Chromium/Playwright).
// Prérequis : serveur démarré (npm start) sur BASE_URL, base accessible via DATABASE_URL.
// Usage : node scripts/e2e.mjs   (variables : BASE_URL, DATABASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, SCREENS=dossier)
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const pg = createRequire(new URL('../server/package.json', import.meta.url))('pg');
const { totp } = await import('../server/dist/lib/crypto.js');

if (existsSync('.env')) for (const l of readFileSync('.env', 'utf8').split('\n')) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const ADMIN = { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD };
const SCREENS = process.env.SCREENS ?? 'e2e-screens';
mkdirSync(SCREENS, { recursive: true });
const RUN = Date.now().toString(36);
const FARMER = { email: `eleveur-${RUN}@example.org`, password: 'Brebis-Martinique-2026' };

let step = 0; const errors = [];
const log = (m) => console.log(`✔ ${String(++step).padStart(2, '0')} ${m}`);
async function token(email) {
  const r = await db.query('select body from outbox_emails where to_email = $1 order by id desc limit 1', [email]);
  return /token=([A-Za-z0-9_-]+)/.exec(r.rows[0]?.body ?? '')?.[1];
}
function watch(page, who) {
  page.on('pageerror', (e) => errors.push(`[${who}] pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|status of 4\d\d/.test(m.text())) errors.push(`[${who}] console: ${m.text()}`); });
}
const expectText = async (page, text, timeout = 8000) => { await page.getByText(text, { exact: false }).filter({ visible: true }).first().waitFor({ timeout }); };
async function selectByText(sel, text) {
  for (let i = 0; i < 40 && !(await sel.evaluate((el, t) => [...el.options].some((o) => o.textContent.startsWith(t)), text)); i++) await new Promise((r) => setTimeout(r, 100));
  const v = await sel.evaluate((el, t) => [...el.options].find((o) => o.textContent.startsWith(t))?.value, text);
  if (!v) throw new Error('option introuvable : ' + text);
  await sel.selectOption(v);
}
/** Requête exécutée dans le contexte RLS d’un utilisateur (comme le fait l’API). */
async function asUser(email, sql, params = []) {
  const c = await db.connect();
  try {
    await c.query('begin');
    await c.query("select set_config('app.user_id', (select id::text from users where email = $1), true)", [email]);
    const r = await c.query(sql, params);
    await c.query('commit');
    return r;
  } finally { c.release(); }
}
const shot = (page, name) => page.screenshot({ path: `${SCREENS}/${name}.png`, fullPage: true });

const browser = await chromium.launch();
try {
  // ---------- Administrateur : connexion + MFA ----------
  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const admin = await adminCtx.newPage(); watch(admin, 'admin');
  await admin.goto(BASE);
  await admin.getByLabel('Adresse courriel').fill(ADMIN.email);
  await admin.getByLabel('Mot de passe').fill(ADMIN.password);
  await admin.getByRole('button', { name: 'Se connecter' }).click();
  await expectText(admin, 'Double authentification');
  const mfaEnabled = (await db.query('select mfa_enabled, mfa_secret from users where email = $1', [ADMIN.email])).rows[0];
  if (!mfaEnabled.mfa_enabled) {
    await admin.getByRole('button', { name: 'Générer la clé' }).click();
    const secret = (await admin.getByTestId('mfa-secret').innerText()).trim();
    await admin.getByLabel('Code à 6 chiffres').fill(totp(secret));
  } else {
    await admin.getByLabel('Code à 6 chiffres').fill(totp(mfaEnabled.mfa_secret));
  }
  await admin.getByRole('button', { name: 'Confirmer' }).click();
  await admin.getByRole('link', { name: /Administration/ }).first().waitFor();
  log('Administrateur connecté avec double authentification (TOTP)');

  // ---------- Nouvel éleveur : choix langue → compte → vérification → dossier ----------
  const farmerCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const farmer = await farmerCtx.newPage(); watch(farmer, 'éleveur');
  await farmer.goto(`${BASE}/register`);
  await farmer.getByRole('button', { name: 'FR', exact: true }).click();
  await farmer.getByLabel('Prénom').fill('Marie');
  await farmer.getByLabel(/^Nom/).fill('Sainte-Rose');
  await farmer.getByLabel('Adresse courriel').fill(FARMER.email);
  await farmer.getByLabel('Mot de passe').fill(FARMER.password);
  await farmer.getByRole('button', { name: 'Créer un compte' }).click();
  await expectText(farmer, 'Vérifiez votre adresse courriel');
  await farmer.goto(`${BASE}/herd`);
  await expectText(farmer, 'Vérifiez votre adresse courriel');
  log('Compte créé ; fonctions bloquées tant que l’adresse n’est pas vérifiée');
  await farmer.goto(`${BASE}/verify-email?token=${await token(FARMER.email)}`);
  await farmer.getByRole('button', { name: 'Confirmer' }).click();
  await expectText(farmer, 'Adresse vérifiée');
  await farmer.goto(BASE);
  await expectText(farmer, 'Dossier d’inscription éleveur');
  await farmer.getByLabel('Nom ou référence de l’exploitation').fill(`Habitation Bellevue ${RUN}`);
  await farmer.getByLabel('Localité / commune').fill('Le François');
  // Changement de langue : la saisie en cours est conservée
  await farmer.getByRole('button', { name: 'EN', exact: true }).click();
  await expectText(farmer, 'Farmer registration file');
  if (await farmer.getByLabel('Farm name or reference').inputValue() !== `Habitation Bellevue ${RUN}`) throw new Error('Saisie perdue au changement de langue');
  await farmer.getByRole('button', { name: 'FR', exact: true }).click();
  log('Changement de langue FR→EN→FR sans perte de la saisie en cours');
  await farmer.getByLabel('J’accepte les conditions').check();
  await farmer.getByLabel('Je déclare sur l’honneur').check();
  await farmer.getByRole('button', { name: 'Soumettre la demande' }).click();
  await expectText(farmer, 'Votre demande a été reçue');
  await shot(farmer, '01-demande-en-attente-mobile');
  log('Dossier d’inscription soumis (état « En attente »)');

  // ---------- Validation par l’administrateur ----------
  await admin.getByRole('link', { name: /Demandes/ }).first().click();
  await admin.getByRole('link', { name: 'Marie Sainte-Rose' }).first().click();
  await expectText(admin, `Habitation Bellevue ${RUN}`);
  await shot(admin, '02-examen-demande');
  await admin.getByRole('button', { name: 'Approuver' }).click();
  await expectText(admin, 'Approuvée');
  log('Demande approuvée : exploitation créée, décision tracée');

  // ---------- Éleveur approuvé : animaux, pesées, GMQ ----------
  await farmer.goto(BASE);
  await expectText(farmer, `Habitation Bellevue ${RUN}`);
  await expectText(farmer, 'À faire aujourd’hui');
  for (const a of [
    { id: 'B1', name: 'Bélier 1', birth: '2026-09-19', breed: ['Barbados Blackbelly', 'Île-de-France'], w: [['2026-10-31', '11.30'], ['2026-11-07', '12.81'], ['2026-11-14', '13.29']] },
    { id: 'B2', name: 'Bélier 2', birth: '2026-09-29', breed: ['Saint-Martin', 'Île-de-France'], w: [['2026-10-31', '9.80'], ['2026-11-07', '11.67'], ['2026-11-14', '12.32']] },
  ]) {
    await farmer.goto(`${BASE}/herd/new?full=1`);
    await farmer.getByLabel('Identifiant interne').fill(a.id);
    await farmer.getByLabel('Nom / surnom').fill(a.name);
    await farmer.getByLabel('Sexe').selectOption('M');
    await farmer.getByLabel('Date de naissance').fill(a.birth);
    // croisement : on touche les deux races, dans l'ordre
    for (const b of a.breed) await farmer.getByRole('button', { name: b, exact: true }).click();
    await expectText(farmer, a.breed.join(' × '));
    if (a.id === 'B1') await shot(farmer, '02b-race-croisement');
    await farmer.getByLabel('Poids de naissance (kg)').fill('3.4');
    await farmer.getByRole('button', { name: 'Enregistrer' }).click();
    await expectText(farmer, 'Courbe de croissance');
    for (const [date, kg] of a.w) {
      await farmer.getByRole('button', { name: /Nouvelle pesée/ }).click();
      const dlg = farmer.getByRole('dialog');
      await dlg.getByLabel(/^Date( \*)?$/).fill(date);
      await dlg.getByLabel('Poids (kg)').fill(kg);
      await dlg.getByRole('button', { name: 'Enregistrer' }).click();
      await dlg.getByText('Pesée enregistrée').waitFor();
      await dlg.getByRole('button', { name: 'Fermer' }).click();
    }
  }
  await expectText(farmer, '180'); // GMQ global Bélier 2 = 180 g/j
  await shot(farmer, '03-fiche-animale-mobile');
  log('Animaux de démonstration créés ; pesées saisies ; GMQ global de Bélier 2 = 180 g/j');

  // Règles de gestion : poids non positif, date avant naissance, doublon → confirmation
  await farmer.goto(`${BASE}/weigh`);
  await selectByText(farmer.getByLabel('Choisir un animal'), 'B1 — Bélier 1');
  await farmer.getByLabel(/^Date( \*)?$/).fill('2026-11-14');
  await farmer.getByLabel('Poids (kg)').fill('13.3');
  await farmer.getByRole('button', { name: 'Enregistrer' }).click();
  await expectText(farmer, 'une pesée existe déjà à cette date');
  await farmer.getByRole('button', { name: 'Annuler' }).first().click();
  log('Doublon de pesée signalé avec demande de confirmation');

  // ---------- Hors connexion : file d’attente puis synchronisation ----------
  await farmer.getByLabel(/^Date( \*)?$/).fill('2026-11-21');
  await farmer.getByLabel('Poids (kg)').fill('13.9');
  await farmerCtx.setOffline(true);
  await farmer.evaluate(() => window.dispatchEvent(new Event('offline')));
  await farmer.getByRole('button', { name: 'Enregistrer' }).click();
  await expectText(farmer, 'pesée mise en file d’attente');
  await expectText(farmer, '1 saisie(s) en attente');
  await shot(farmer, '04-hors-connexion');
  await farmerCtx.setOffline(false);
  await farmer.evaluate(() => window.dispatchEvent(new Event('online')));
  for (let i = 0; i < 20; i++) { if (!(await farmer.getByText('en attente de synchronisation').count())) break; await farmer.waitForTimeout(250); }
  const synced = await asUser(FARMER.email, `select count(*)::int n from weighings w join animals a on a.id = w.animal_id where w.date = '2026-11-21' and w.source = 'offline_sync' and a.internal_id = 'B1'`);
  if (synced.rows[0].n !== 1) throw new Error('Synchronisation hors connexion non effectuée');
  log('Pesée saisie hors connexion puis synchronisée une seule fois au retour du réseau');

  // ---------- Santé, alimentation, analyses, export ----------
  await farmer.goto(`${BASE}/health`);
  await expectText(farmer, 'n’établit aucun diagnostic');
  await expectText(farmer, 'Mes missions de la semaine');
  await farmer.getByRole('button', { name: 'Analyse', exact: true }).click();
  await selectByText(farmer.getByLabel('Choisir un animal'), 'B2 — Bélier 2');
  if ((await farmer.getByLabel(/^Type/).inputValue()) !== 'analysis') throw new Error('la tuile Analyse n’ouvre pas une analyse');
  await farmer.getByLabel('Analyse (ex. coproscopie)').selectOption({ label: 'Coproscopie — strongles digestifs (OPG)' });
  await farmer.getByLabel(/^Résultat/).fill('850 OPG');
  await farmer.getByLabel('Score FAMACHA (1–5)').fill('3');
  await farmer.getByRole('button', { name: 'Ajouter' }).click();
  await expectText(farmer, '850 OPG');
  log('Événement sanitaire (coproscopie, FAMACHA) enregistré');

  await farmer.goto(`${BASE}/parcels`);
  await farmer.getByPlaceholder('Nom du lot').fill('Engraissement');
  await farmer.getByRole('button', { name: 'Ajouter' }).first().click();
  await expectText(farmer, 'Engraissement');
  // Herbes des parcelles : herbe choisie, qualité selon les jours de repousse, carte de l'herbe
  {
    const ago = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const form = farmer.locator('#parcel-form');
    await form.getByLabel(/^Nom de la parcelle/).fill('Morne E2E');
    await form.getByLabel(/^Surface/).fill('0.8');
    await form.getByLabel('Herbe de la parcelle').selectOption({ label: 'Pangola' });
    await form.getByLabel(/^Occupation/).selectOption({ label: 'Au repos' });
    await form.getByLabel(/^Au repos depuis/).fill(ago(32));
    await form.getByRole('button', { name: 'Enregistrer' }).click();
    const card = farmer.getByTestId('parcel-card').filter({ hasText: 'Morne E2E' });
    await card.getByText('32 j de repousse').waitFor();
    for (const x of ['Valeur haute · Classe 1', '0,72 UFL · 112 g']) if (!(await card.innerText()).includes(x)) throw new Error(`carte parcelle : « ${x} » attendu`);
    await expectText(farmer, 'L’herbe la plus riche : Morne E2E, pangola, 32 jours de repousse');
    await shot(farmer, '04b-parcelles-herbes');
    await card.click();
    const sheet = farmer.getByRole('dialog', { name: 'Morne E2E' });
    await sheet.getByText('Petits ruminants : oui').waitFor();
    await sheet.getByLabel('Jours de repousse').fill('50');
    await sheet.getByText('Herbe âgée : moins d’énergie').waitFor();
    await sheet.getByText(/Aucun passage enregistré/).waitFor();
    await sheet.getByText(/1 000 à 1 500 kg de poids vif/).waitFor();
    await shot(farmer, '04c-fiche-parcelle');
    await sheet.getByRole('button', { name: /Voir la carte de l’herbe/ }).click();
    const pick = farmer.getByRole('dialog', { name: 'Herbe de « Morne E2E »' });
    await pick.getByRole('radio', { name: /Star grass/ }).click();
    await pick.getByText(/risquent de s’y étrangler/).waitFor();
    await pick.getByText('Pour la reconnaître').waitFor();
    await pick.getByText(/Nœuds de couleur pourpre/).waitFor();
    await shot(farmer, '04d-choisir-herbe');
    await pick.getByRole('button', { name: 'Enregistrer : Star grass' }).click();
    await farmer.getByRole('dialog', { name: 'Morne E2E' }).getByText('Petits ruminants : non').waitFor();
    await farmer.getByRole('dialog', { name: 'Morne E2E' }).getByRole('button', { name: 'Fermer' }).click();
    await card.getByText(/risquent de s’y étrangler/).waitFor();
    log('Herbes des parcelles : qualité selon la repousse, fiche, carte de l’herbe');
  }
  await farmer.goto(`${BASE}/feeding`);
  await farmer.getByRole('button', { name: /Autre distribution \(ponctuelle\)/ }).click();
  await farmer.getByLabel(/^Lot/).selectOption({ label: 'Engraissement' });
  await farmer.getByLabel('Aliment').fill('Granulé');
  await farmer.getByLabel('Quantité (kg)').fill('25');
  await farmer.getByLabel('Coût (€)').fill('18.50');
  await farmer.getByLabel('Début').fill('2026-11-01');
  await farmer.getByRole('button', { name: 'Ajouter' }).click();
  await farmer.getByLabel('Quantité (kg)').waitFor({ state: 'detached' }); // enregistré avant de changer d'onglet
  await farmer.getByRole('link', { name: /Voir la semaine/ }).click();
  await expectText(farmer, 'Granulé');
  log('Lot créé et ration enregistrée (distribuée, base brute, coût)');

  await farmerCtx.close();
  // Analyses sur grand écran
  const deskCtx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  const desk = await deskCtx.newPage(); watch(desk, 'éleveur-bureau');
  await desk.goto(BASE);
  await desk.getByLabel('Adresse courriel').fill(FARMER.email);
  await desk.getByLabel('Mot de passe').fill(FARMER.password);
  await desk.getByRole('button', { name: 'Se connecter' }).click();
  await expectText(desk, 'À faire aujourd’hui');
  await shot(desk, '05-accueil-bureau');
  // Rappels : « plus tard » les met de côté, « Remettre » les ramène
  const firstTask = desk.locator('.task-row').first();
  await firstTask.waitFor();
  const taskTitle = await firstTask.locator('.t b').innerText();
  await firstTask.getByRole('button', { name: /^Choix pour/ }).click();
  await desk.getByRole('button', { name: /Me le rappeler plus tard/ }).click();
  await desk.getByRole('button', { name: 'Demain matin' }).click();
  await desk.getByRole('button', { name: /rappel\(s\) mis de côté/ }).click();
  await desk.locator('.set-aside').getByText(/Revient le/).first().waitFor();
  await desk.locator('.set-aside').getByRole('button', { name: 'Remettre' }).first().click();
  await desk.locator('.task-row', { hasText: taskTitle }).first().waitFor();
  if (await desk.locator('.set-aside').count()) throw new Error('rappel non remis');
  log('Rappels de l’accueil : plus tard (demain matin) puis remis dans la liste');
  await desk.getByRole('link', { name: /Analyses/ }).first().click();
  await expectText(desk, 'Croissance par race / croisement');
  await expectText(desk, 'Aucune relation causale');
  await desk.waitForTimeout(400);
  await shot(desk, '06-analyses');
  await desk.getByText('Exporter les données (CSV)').click();
  const [dl] = await Promise.all([desk.waitForEvent('download'), desk.getByRole('button', { name: 'CSV weighings' }).click()]);
  const csv = readFileSync(await dl.path(), 'utf8');
  if (!csv.includes('B2;2026-11-14;12.32')) throw new Error('CSV inattendu : ' + csv.slice(0, 300));
  log('Analyses affichées avec effectifs et avertissement ; export CSV fidèle');

  await desk.goto(`${BASE}/collective`);
  await expectText(desk, 'Participation volontaire');
  await desk.getByLabel('J’ai lu ces informations').check();
  await desk.getByRole('button', { name: 'Donner mon accord' }).click();
  await expectText(desk, 'Accord actif');
  await expectText(desk, 'Exploitations participantes');
  // la cellule n’est publiée qu’au-delà du seuil : masquée tant que < 5 exploitations consentent
  const consenting = (await db.query(`select count(distinct farm_id)::int n from consents where revoked_at is null`)).rows[0].n;
  if (consenting < 5) await expectText(desk, 'Masqué (moins de 5 exploitations)');
  await shot(desk, '07-collectif');
  log('Consentement explicite enregistré ; cellule < 5 exploitations masquée');

  // ---------- Consanguinité : refus d’enregistrement, fiche et simulateur ----------
  const post = (path, body) => desk.evaluate(async ([p, b]) => {
    const r = await fetch('/api' + p, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'carnet' }, body: JSON.stringify(b) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, [path, body]);
  const patchApi = (path, body) => desk.evaluate(async ([p, b]) => {
    const r = await fetch('/api' + p, { method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'carnet' }, body: JSON.stringify(b) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, [path, body]);
  const put = (path, body) => desk.evaluate(async ([p, b]) => {
    const r = await fetch('/api' + p, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'carnet' }, body: JSON.stringify(b) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, [path, body]);
  const farmId = await desk.evaluate(async () => (await (await fetch('/api/farms', { credentials: 'same-origin' })).json())[0].id);
  const mk = (id, sex, extra = {}) => post(`/farms/${farmId}/animals`, { internal_id: id, sex, birth_date: '2024-01-01', breed_code: 'BLACKBELLY', ...extra });
  const pere = (await mk('PERE-X', 'M')).body, mere = (await mk('MERE-X', 'F')).body;
  const frere = (await mk('FRERE-X', 'M', { sire_id: pere.id, dam_id: mere.id, birth_date: '2025-01-01' })).body;
  const soeur = (await mk('SOEUR-X', 'F', { sire_id: pere.id, dam_id: mere.id, birth_date: '2025-01-01' })).body;
  const refus = await mk('AGNEAU-X', 'M', { sire_id: frere.id, dam_id: soeur.id, birth_date: '2026-01-01' });
  if (refus.status !== 400 || refus.body.error !== 'inbreeding_limit_exceeded') throw new Error('frère × sœur aurait dû être refusé : ' + JSON.stringify(refus));
  // formulaire : aperçu et blocage de l’enregistrement
  await desk.goto(`${BASE}/herd/new?full=1`);
  await desk.getByLabel('Identifiant interne').fill('AGNEAU-Y');
  const selFor = (txt) => desk.locator('select', { has: desk.locator('option', { hasText: txt }) }).first();
  await selectByText(selFor('FRERE-X'), 'FRERE-X');
  await selectByText(selFor('SOEUR-X'), 'SOEUR-X');
  await expectText(desk, 'Consanguinité de cet agneau : 25 %');
  await expectText(desk, 'Enregistrement impossible');
  if (!(await desk.getByRole('button', { name: 'Enregistrer' }).isDisabled())) throw new Error('le bouton Enregistrer aurait dû être bloqué');
  // fiche : taux calculé automatiquement
  await desk.goto(`${BASE}/herd/${frere.id}`);
  await desk.getByRole('tab', { name: 'Famille' }).click();
  await expectText(desk, 'Coefficient de consanguinité (F)');
  await expectText(desk, '0 %');
  // simulateur
  await desk.goto(`${BASE}/simulateur?ram=${frere.id}&ewe=${soeur.id}`);
  await expectText(desk, 'Saillie déconseillée');
  await expectText(desk, '25 %');
  await expectText(desk, 'Ancêtres communs');
  await expectText(desk, 'Performances observées');
  await shot(desk, '08-simulateur');
  log('Consanguinité : frère × sœur refusé (25 %), taux sur la fiche, simulateur de saillie');

  // V3 : bouton « Saisir » → feuille d’actions ; tournée de pesée enchaînée
  await desk.goto(`${BASE}/`);
  await desk.getByRole('button', { name: 'Saisir' }).first().click();
  await expectText(desk, 'Que voulez-vous noter ?');
  await desk.getByRole('dialog').getByRole('link', { name: 'Pesée' }).click();
  await desk.waitForURL(/\/weigh$/);
  await desk.goto(`${BASE}/weigh?tour=1`);
  await desk.getByRole('progressbar').waitFor();
  const before = await desk.getByRole('progressbar').getAttribute('aria-valuenow');
  await desk.getByRole('button', { name: /Passer cet animal/ }).click().catch(() => {});
  log(`Bouton « Saisir » (feuille d’actions) et tournée de pesée (progression ${before} → suivante)`);

  // ---------- Correction d’une pesée sur téléphone : suppression d’un doublon ----------
  const b1 = await desk.evaluate(async (fId) => (await (await fetch(`/api/farms/${fId}/animals?q=B1`, { credentials: 'same-origin' })).json())[0], farmId);
  const dup = await post(`/farms/${farmId}/animals/${b1.id}/weighings`, { date: '2026-11-14', weight_kg: 12.81, confirm: true });
  if (dup.status !== 200) throw new Error('doublon non créé : ' + JSON.stringify(dup));
  await desk.setViewportSize({ width: 390, height: 844 });
  await desk.goto(`${BASE}/herd/${b1.id}`);
  const ligne = desk.locator('tr', { hasText: '14/11/2026' }).filter({ hasText: '12,81' });
  await ligne.getByRole('button', { name: /^Corriger/ }).click();
  const dlg = desk.getByRole('dialog');
  if (!(await dlg.getByRole('button', { name: 'Supprimer' }).isDisabled())) throw new Error('Supprimer devrait être grisé sans motif');
  await dlg.getByRole('button', { name: 'Doublon' }).click();
  await dlg.getByRole('button', { name: 'Supprimer' }).click();
  await ligne.waitFor({ state: 'detached' });
  await expectText(desk, '13,29');
  await shot(desk, '08b-pesee-supprimee-mobile');
  await desk.setViewportSize({ width: 1366, height: 900 });
  log('Pesée en doublon supprimée depuis un téléphone (crayon visible, motif rapide)');

  // ---------- Stocks et boutique : alerte « il faut passer commande », commande, livraison ----------
  const adminPost = (path, body) => admin.evaluate(async ([p, b]) => {
    const r = await fetch('/api' + p, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'carnet' }, body: JSON.stringify(b) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, [path, body]);
  const sup = (await adminPost('/admin/shop/suppliers', { name: `Coop fourrages ${RUN}`, territory_code: 'MQ', delivery_weekdays: [6], date_mode: 'farmer' })).body;
  const prod = await adminPost('/admin/shop/products', { supplier_id: sup.id, name: `Foin pangola ${RUN}`, category: 'hay', unit: 'botte', unit_weight_kg: 20, price_eur: 9.5, reserved_quantity: 20, delivery_days: 5, territory_code: 'MQ' });
  if (prod.status !== 200) throw new Error('produit non créé : ' + JSON.stringify(prod));
  const ago14 = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
  await desk.goto(`${BASE}/stock`);
  await desk.getByRole('button', { name: 'Ajouter un article déjà en réserve' }).click();
  await desk.getByLabel(/^Article/).fill('Foin');
  await desk.getByLabel(/^Unité/).fill('botte');
  await desk.getByLabel(/^Quantité en stock/).fill('3');
  await desk.getByLabel(/^Date du comptage/).fill(ago14);
  await desk.getByLabel(/^Quantité consommée/).fill('1');
  await desk.getByLabel(/^Tous les/).fill('7');
  await desk.getByRole('button', { name: 'Enregistrer' }).click();
  await desk.locator('.sk-row.now', { hasText: 'Foin' }).getByText('≈ 7 jours').waitFor();
  await desk.locator('.sk-group.now', { hasText: 'À commander maintenant' }).waitFor();
  await desk.locator('.sk-hero', { hasText: '1 aliment à commander' }).waitFor();
  if (await desk.locator('.al-tabs .al-badge').innerText() !== '1') throw new Error('l’onglet Stock doit signaler 1 article à commander');
  const alertN = await db.query(`select count(*)::int n from notifications n join users u on u.id = n.user_id where u.email = $1 and n.kind = 'stock_low'`, [FARMER.email]);
  if (alertN.rows[0].n !== 1) throw new Error('alerte de stock attendue : ' + alertN.rows[0].n);
  await shot(desk, '08c-stocks');
  // commande depuis la fiche de l'article (menu ⋯) → boutique
  await desk.locator('.sk-row', { hasText: 'Foin' }).first().click();
  await desk.getByRole('button', { name: 'Autres actions — Foin' }).click();
  await desk.getByRole('link', { name: 'Commander dans la boutique' }).click();
  // « À commander pour vous » : l'article du stock et le produit de la boutique, quantité proposée d'après la consommation
  const fy = desk.locator('.sh-fy-card', { hasText: 'Foin' });
  await fy.getByText('Proposé : 5 bottes').waitFor(); // 1 botte / 7 jours → ≈ 30 jours = 5 bottes
  await shot(desk, '08d-boutique');
  await fy.getByRole('button', { name: /Voir et commander/ }).click();
  const shopSheet = desk.getByRole('dialog', { name: `Foin pangola ${RUN}` });
  // relier le produit à l'article « Foin » du stock (une seule fois), quantité, date souhaitée (le samedi uniquement)
  await shopSheet.getByText('C’est votre « Foin » du stock ?').waitFor();
  await shopSheet.getByRole('radio', { name: /^Oui : la livraison s’ajoute à cet article/ }).check();
  await shopSheet.getByLabel('Quantité', { exact: true }).fill('4');
  await shopSheet.getByLabel('Quantité', { exact: true }).blur();
  const wished = shopSheet.getByRole('radiogroup', { name: 'Livraison souhaitée' }).getByRole('radio');
  if (await wished.count() !== 3) throw new Error('3 dates de livraison attendues');
  for (const txt of await wished.allInnerTexts()) if (!/^sam\./.test(txt)) throw new Error('date hors des jours du fournisseur : ' + txt);
  await wished.nth(1).click();
  const wishedLabel = (await wished.nth(1).locator('b').innerText()).trim();
  await shot(desk, '08e-boutique-fiche');
  await shopSheet.getByRole('button', { name: /^Réserver 4 bottes · 38,00 €/ }).click();
  await expectText(desk, 'Commande envoyée');
  const oc = desk.getByTestId('order-card').filter({ hasText: `Foin pangola ${RUN}` });
  await oc.getByText(`Souhaitée ${wishedLabel}`).waitFor();
  await oc.getByText('En attente de confirmation').waitFor();
  // le stock passe « En commande » (rappel en pause)
  await desk.goto(`${BASE}/stock`);
  await desk.locator('.sk-row', { hasText: 'Foin' }).first().getByText(/En commande · livraison vers le/).waitFor();
  // l'administrateur confirme avec une autre date (jours du fournisseur), puis livre
  await admin.goto(`${BASE}/admin`);
  await admin.getByRole('tab', { name: 'Boutique' }).click();
  const li = admin.locator('li', { hasText: `4 × Foin pangola ${RUN}` });
  await li.getByText(/^Date souhaitée :/).waitFor();
  await li.getByRole('button', { name: 'Confirmer' }).click();
  const cf = admin.getByRole('dialog', { name: 'Confirmer la commande' });
  const opts = cf.getByRole('radiogroup', { name: 'Date de livraison' }).getByRole('radio');
  await opts.first().getByText('souhaitée').waitFor();
  await opts.nth(1).click();
  const fixedLabel = (await opts.nth(1).locator('b').innerText()).trim();
  await cf.getByText('Ce n’est pas la date qu’il a souhaitée : il en est prévenu.').waitFor();
  await cf.getByLabel('Message à l’éleveur (facultatif)').fill('Livraison le matin');
  await cf.getByRole('button', { name: 'Confirmer' }).click();
  await cf.waitFor({ state: 'detached' });
  await li.getByText(/^Livraison fixée le/).waitFor();
  const mail = await db.query(`select body from outbox_emails where to_email = $1 and subject like 'Votre commande%' order by id desc limit 1`, [FARMER.email]);
  if (!/Livraison prévue le .*\(autre que la date souhaitée\)/.test(mail.rows[0]?.body ?? '')) throw new Error('courriel de confirmation sans la date fixée : ' + mail.rows[0]?.body);
  await desk.goto(`${BASE}/boutique`);
  await oc.getByText(`Livraison ${fixedLabel}`).waitFor();
  if (await desk.getByText('Simulateur d’import de foin').count()) throw new Error('le simulateur d’import est réservé à l’administrateur');
  await oc.getByText('« Livraison le matin »').waitFor();
  await li.getByRole('button', { name: 'Marquer livrée' }).click();
  await li.getByText('Livrée').waitFor();
  // le stock de l'éleveur est crédité sur l'article relié (pas de doublon), « En commande » levé
  await desk.goto(`${BASE}/stock`);
  if (await desk.locator('.sk-row', { hasText: `Foin pangola ${RUN}` }).count()) throw new Error('doublon créé à la livraison');
  const credited = desk.locator('.sk-row', { hasText: 'Foin' }).filter({ hasNotText: 'luzerne' }).first();
  await credited.getByText('5 bottes').waitFor();
  if (await credited.getByText(/En commande/).count()) throw new Error('« En commande » non levé à la livraison');
  // « J'ai acheté » hors boutique : catalogue des aliments, conditionnement, prix, fournisseur
  await desk.getByRole('button', { name: 'J’ai acheté' }).first().click();
  const buy = desk.locator('.modal');
  await buy.getByRole('searchbox').fill('luzerne');
  await buy.getByRole('button', { name: /^Foin de luzerne/ }).click();
  await buy.getByRole('button', { name: 'balle ronde · 300 kg' }).click();
  await buy.getByRole('button', { name: '+1' }).click();
  // facture hors taxe : prix HT + taux de TVA (Martinique : 2,1 / 8,5 %) → TVA et TTC calculés
  await buy.getByRole('button', { name: 'Hors taxe (HT)' }).waitFor();
  await buy.getByLabel(/^Prix HT par balle ronde/).fill('45');
  await buy.getByRole('button', { name: '8,5 %' }).click();
  await buy.getByLabel(/^Acheté chez/).fill('Ferme voisine');
  await buy.getByText('≈ 600 kg').waitFor();
  const tot = buy.locator('.buy-total');
  await tot.getByText('90 €', { exact: true }).waitFor();
  await tot.getByText('7,65 €', { exact: true }).waitFor();
  await tot.getByText('97,65 €', { exact: true }).waitFor();
  await shot(desk, '08e-jai-achete');
  await buy.getByRole('button', { name: 'Ajouter au stock · 2 × balle ronde' }).click();
  await expectText(desk, 'Achat enregistré');
  await desk.locator('.sk-row', { hasText: 'Foin de luzerne' }).getByText('2 balles rondes').waitFor();
  const bought = await desk.evaluate(async (fid) => {
    const it = (await (await fetch(`/api/farms/${fid}/stock`, { credentials: 'same-origin' })).json()).find((i) => i.catalog_code === 'HAY_LUZ');
    return (await (await fetch(`/api/farms/${fid}/stock/${it.id}/movements`, { credentials: 'same-origin' })).json())[0];
  }, farmId);
  if (bought.type !== 'in' || bought.note !== 'Achat · Ferme voisine' || Number(bought.unit_price_ht) !== 45 || Number(bought.vat_rate) !== 8.5 || Number(bought.unit_price) !== 48.825) throw new Error('achat hors boutique mal enregistré : ' + JSON.stringify(bought));
  // second achat du même aliment : retrouvé dans « Mes articles », ajouté au même stock
  await desk.getByRole('button', { name: 'J’ai acheté' }).first().click();
  await buy.getByRole('searchbox').fill('luzer');
  await buy.getByRole('button', { name: /Foin de luzerne.*En stock/ }).click();
  if (await buy.getByRole('button', { name: '8,5 %' }).getAttribute('aria-pressed') !== 'true') throw new Error('le dernier taux de TVA de l’article doit être repris');
  await buy.getByRole('button', { name: 'TTC', exact: true }).click();
  await buy.getByLabel(/^Prix TTC par balle ronde/).fill('50');
  await tot.getByText('50 €', { exact: true }).waitFor();
  await buy.getByRole('button', { name: 'Ajouter au stock · 1 × balle ronde' }).click();
  await desk.locator('.sk-row', { hasText: 'Foin de luzerne' }).getByText('3 balles rondes').waitFor();
  // « Je n'en utilise plus » (menu ⋯ de la fiche) : retiré de la liste, « Annuler » le remet
  const lz = desk.locator('.sk-row', { hasText: 'Foin de luzerne' });
  await lz.click();
  await desk.getByRole('button', { name: 'Autres actions — Foin de luzerne' }).click();
  desk.once('dialog', (dl) => dl.accept());
  await desk.getByRole('dialog', { name: 'Foin de luzerne' }).getByRole('button', { name: 'Je n’en utilise plus' }).click();
  await desk.locator('.undo-toast', { hasText: '« Foin de luzerne » retiré de la liste' }).waitFor();
  await lz.waitFor({ state: 'detached' });
  await desk.locator('.undo-toast').getByRole('button', { name: /Annuler/ }).click();
  await desk.locator('.sk-row', { hasText: 'Foin de luzerne' }).getByText('3 balles rondes').waitFor();
  // « Modifier » : poids d'une balle ronde changé, stock inchangé
  await desk.locator('.sk-row', { hasText: 'Foin de luzerne' }).click();
  await desk.getByRole('button', { name: 'Autres actions — Foin de luzerne' }).click();
  await desk.getByRole('button', { name: 'Modifier (nom, poids, délai de livraison)' }).click();
  const kgIn = desk.getByLabel('Poids d’une unité « balle ronde » (kg, facultatif)');
  await kgIn.fill('300');
  await desk.getByRole('dialog', { name: 'Modifier — Foin de luzerne' }).getByRole('button', { name: 'Enregistrer' }).click();
  await desk.getByRole('dialog', { name: 'Modifier — Foin de luzerne' }).waitFor({ state: 'detached' });
  // la fiche revient : « Commande passée » (livraison prévue) → rappel en pause, « C'est arrivé »
  const sheet = desk.getByRole('dialog', { name: 'Foin de luzerne' });
  await sheet.getByText('≈ 900 kg').waitFor();
  await sheet.getByRole('button', { name: 'Commande passée' }).click();
  const in5 = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  await sheet.getByLabel(/^Livraison prévue le/).fill(in5);
  await sheet.getByRole('button', { name: 'Noter la commande' }).click();
  await sheet.getByText(/En commande · livraison vers le/).waitFor();
  await sheet.getByRole('button', { name: 'C’est arrivé' }).waitFor();
  await sheet.getByRole('button', { name: 'Annuler « commande passée »' }).click();
  await sheet.getByRole('button', { name: 'J’ai acheté' }).waitFor();
  await desk.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  // inventaire : tous les articles d'un coup, seul celui corrigé est enregistré, écart affiché
  await desk.getByRole('button', { name: 'Inventaire', exact: true }).click();
  const inv = desk.getByRole('dialog', { name: 'Faire l’inventaire' });
  await inv.getByRole('button', { name: 'Moins — Foin de luzerne' }).click();
  await inv.getByText('0,5 balle ronde de moins que l’estimation').waitFor();
  await inv.getByRole('button', { name: 'Moins — Foin de luzerne' }).click();
  await inv.getByText('1 balle ronde de moins que l’estimation').waitFor();
  await shot(desk, '08f-inventaire');
  await inv.getByRole('button', { name: 'Enregistrer l’inventaire (1 article)' }).click();
  await expectText(desk, 'Inventaire enregistré (1 article).');
  await desk.locator('.sk-row', { hasText: 'Foin de luzerne' }).getByText('2 balles rondes').click();
  await desk.getByRole('dialog', { name: 'Foin de luzerne' }).getByText(/: 2 balles rondes \(estimation : 3 balles rondes, soit 1 balle ronde de moins\)/).waitFor();
  await shot(desk, '08g-fiche-article');
  await desk.keyboard.press('Escape');
  const kgNow = await desk.evaluate(async (fid) => (await (await fetch(`/api/farms/${fid}/stock`, { credentials: 'same-origin' })).json()).find((i) => i.catalog_code === 'HAY_LUZ').unit_kg, farmId);
  if (Number(kgNow) !== 300) throw new Error('poids d’une unité non enregistré : ' + kgNow);
  // onglets de la rubrique : Rations | Stock | Boutique
  await desk.locator('.al-tabs').getByRole('link', { name: 'Boutique' }).click();
  await desk.waitForURL(/\/boutique$/);
  await desk.getByRole('button', { name: /^Historique des commandes/ }).click();
  await expectText(desk, 'Livrée le');
  await desk.getByRole('button', { name: 'Commander à nouveau' }).first().click();
  await desk.getByRole('dialog', { name: `Foin pangola ${RUN}` }).getByRole('button', { name: /^Réserver 4 bottes/ }).waitFor();
  await desk.keyboard.press('Escape');
  log('Stocks : autonomie, groupe « À commander maintenant », fiche (menu ⋯, commande passée), inventaire avec écart ; boutique : à commander pour vous, article relié, date souhaitée (jours du fournisseur), confirmation avec date fixée, livraison sur le bon article, commander à nouveau ; « J’ai acheté » hors boutique depuis le catalogue des aliments');

  // suppression de fournisseurs depuis l'administration
  await adminPost('/admin/shop/suppliers', { name: `Doublon ${RUN}` });
  await admin.goto(`${BASE}/admin`);
  await admin.getByRole('tab', { name: 'Boutique' }).click();
  admin.once('dialog', (dlg) => dlg.accept());
  await admin.getByRole('button', { name: `Supprimer Doublon ${RUN}` }).click();
  await expectText(admin, `« Doublon ${RUN} » a été supprimé.`);
  admin.once('dialog', (dlg) => dlg.accept());
  await admin.getByRole('button', { name: `Supprimer Coop fourrages ${RUN}` }).click();
  await expectText(admin, 'retiré de la boutique et archivé');
  await desk.goto(`${BASE}/boutique`);
  await desk.getByRole('button', { name: /^Historique des commandes/ }).click();
  await expectText(desk, 'Livrée le'); // l'historique de commande de l'éleveur est conservé
  if (await desk.getByText(`Foin pangola ${RUN}`, { exact: true }).count()) throw new Error('produit archivé encore en vente');
  log('Fournisseurs : suppression définitive (sans commande) et archivage (avec historique)');

  // ---------- Vétérinaire : compte vérifié, consultation par code, avis signé, coproscopie importée et signée ----------
  const VET = { email: `veto-${RUN}@example.org`, password: 'Veto-Martinique-2026' };
  const vetCtx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  const vetP = await vetCtx.newPage(); watch(vetP, 'vétérinaire');
  await vetP.goto(`${BASE}/register`);
  await vetP.getByLabel('Prénom').fill('Marie');
  await vetP.getByLabel(/^Nom/).fill('Laurent');
  await vetP.getByLabel('Adresse courriel').fill(VET.email);
  await vetP.getByLabel('Mot de passe').fill(VET.password);
  await vetP.getByRole('button', { name: 'Créer un compte' }).click();
  await expectText(vetP, 'Vérifiez votre adresse courriel');
  await vetP.goto(`${BASE}/verify-email?token=${await token(VET.email)}`);
  await vetP.getByRole('button', { name: 'Confirmer' }).click();
  await expectText(vetP, 'Adresse vérifiée');
  await vetP.goto(BASE);
  await vetP.getByRole('button', { name: /Je suis vétérinaire/ }).click();
  // un numéro de téléphone saisi par erreur est signalé tout de suite
  await vetP.getByLabel(/N° d’inscription à l’Ordre/).fill('0594826488');
  await expectText(vetP, 'Ce numéro ressemble à un numéro de téléphone');
  await vetP.getByLabel(/N° d’inscription à l’Ordre/).fill('27345');
  if (await vetP.getByText('Ce numéro ressemble à un numéro de téléphone').count()) throw new Error('avertissement téléphone affiché à tort');
  await vetP.getByLabel(/Clinique/).fill('Clinique vétérinaire du Lamentin');
  await vetP.getByRole('button', { name: 'Envoyer pour vérification' }).click();
  await expectText(vetP, 'En vérification');
  await admin.goto(`${BASE}/admin`);
  await admin.getByRole('tab', { name: 'Vétérinaires' }).click();
  const vetRow = admin.locator('li', { hasText: VET.email });
  if ((await vetRow.getByRole('link', { name: /Vérifier dans l’annuaire de l’Ordre/ }).getAttribute('href')) !== 'https://www.veterinaire.fr/') throw new Error('lien annuaire de l’Ordre absent');
  await vetRow.getByRole('button', { name: /Copier le nom/ }).waitFor();
  if (await vetRow.getByText('ressemble à un numéro de téléphone').count()) throw new Error('avertissement téléphone affiché à tort (admin)');
  await vetRow.getByRole('button', { name: 'Valider l’inscription' }).click();
  await admin.locator('li', { hasText: VET.email }).getByText('Vérifié').waitFor();
  // l'éleveur montre un code
  await desk.goto(`${BASE}/veterinaire`);
  await desk.getByRole('button', { name: 'Afficher un code' }).click();
  const vcode = (await desk.locator('.code-big').innerText()).trim();
  await vetP.goto(`${BASE}/veto`);
  await expectText(vetP, 'Ouvrir une consultation avec un code');
  await vetP.getByLabel('Code de consultation').fill(vcode);
  await vetP.getByRole('button', { name: 'Accéder à l’exploitation' }).click();
  await expectText(vetP, `Consultation ouverte par l’éleveur : Habitation Bellevue ${RUN}`);
  // avis signé sur les seuils ovins
  const signOn = async (page, email) => {
    await page.locator('canvas.sigpad').scrollIntoViewIfNeeded();
    const box = await page.locator('canvas.sigpad').boundingBox();
    await page.mouse.move(box.x + 30, box.y + 90); await page.mouse.down();
    for (const [dx, dy] of [[80, 30], [140, 100], [210, 40], [300, 110], [380, 60]]) await page.mouse.move(box.x + dx, box.y + dy, { steps: 6 });
    await page.mouse.up();
    await page.getByRole('button', { name: 'Recevoir le code de confirmation' }).click();
    await expectText(page, 'Code envoyé par courriel');
    const r = await db.query(`select subject from outbox_emails where to_email = $1 and subject like 'Code de signature%' order by id desc limit 1`, [email]);
    await page.getByLabel(/Code de confirmation/).fill(/(\d{6})/.exec(r.rows[0].subject)[1]);
  };
  await vetP.getByRole('link', { name: 'Donner mon avis' }).first().click();
  await vetP.getByLabel('Condition : état corporel inférieur ou égal à').fill('2.5');
  await vetP.getByLabel('Coproscopie : seuil de traitement (œufs par gramme)').fill('800');
  await vetP.getByLabel('Commentaire du vétérinaire').fill('Saison des pluies : tournées tous les 14 jours.');
  await signOn(vetP, VET.email);
  await vetP.getByRole('button', { name: 'Signer l’avis' }).click();
  await expectText(vetP, 'Seuils Ovins validés');
  await shot(vetP, '10a-veto-avis-signe');
  // l'éleveur : seuils validés, tournée d'examen
  await desk.goto(`${BASE}/parasitisme`);
  await expectText(desk, 'Seuils Ovins validés');
  await desk.goto(`${BASE}/parasitisme/tournee`);
  const tourAnimal = desk.locator('.tour-animal h2');
  for (let i = 0; i < 12; i++) {
    const name = (await tourAnimal.innerText()).trim();
    if (name === 'Bélier 1') {
      await desk.locator('.tour-animal .portrait.art svg').waitFor();
      await desk.getByRole('button', { name: '4', exact: true }).first().click();
      await desk.locator('.bcs-art button').nth(2).click();
      await shot(desk, '09c-tournee-portrait');
      await expectText(desk, 'Candidat au traitement');
      await desk.getByRole('button', { name: /Enregistrer et suivant|^Enregistrer$/ }).click();
      break;
    }
    await desk.getByRole('button', { name: /Passer cet animal/ }).click();
  }
  await desk.goto(`${BASE}/parasitisme`);
  await expectText(desk, 'Bilan de la dernière tournée');
  await desk.locator('li', { hasText: 'Bélier 1' }).getByText('À traiter').waitFor();
  // l'éleveur prépare la coproscopie (pré-remplie avec l'animal à traiter)
  await desk.getByRole('button', { name: 'Préparer une coproscopie' }).click();
  await expectText(desk, 'Animaux prélevés (1)');
  await desk.getByRole('button', { name: 'Créer le rapport' }).click();
  await expectText(desk, 'En attente du vétérinaire');
  const copro = (await asUser(FARMER.email, `select id, number from copro_reports order by created_at desc limit 1`)).rows[0];
  // le vétérinaire importe le compte rendu (lecture automatique en mode démonstration), vérifie, interprète, signe
  await vetP.goto(`${BASE}/parasitisme/copro/${copro.id}`);
  await vetP.locator('input[type=file]').first().setInputFiles({ name: 'compte-rendu-labo.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n') });
  await expectText(vetP, 'résultat(s) lu(s)', 20000);
  await expectText(vetP, 'identifiant(s) à rattacher');
  await shot(vetP, '10b-veto-import-ia');
  await vetP.locator('tr.warnrow').getByRole('button', { name: 'Supprimer' }).click();
  await vetP.getByLabel('Interprétation et conclusion du vétérinaire').fill('Infestation marquée chez Bélier 1, compatible avec une haemonchose. Traitement ciblé selon ordonnance.');
  await vetP.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expectText(vetP, 'Signature du vétérinaire');
  await vetP.locator('canvas.sigpad').waitFor();
  await signOn(vetP, VET.email);
  await vetP.getByRole('button', { name: 'Signer et valider' }).click();
  await expectText(vetP, 'Signé par Dr Marie Laurent');
  // l'éleveur : rapport signé, PDF, accusé de lecture, vérification publique
  await desk.goto(`${BASE}/parasitisme/copro/${copro.id}`);
  await expectText(desk, 'Signé par Dr Marie Laurent (n° 27345)');
  const pdfHref = await desk.getByRole('link', { name: 'Ouvrir le PDF signé' }).getAttribute('href');
  const pdfRes = await desk.request.get(BASE + pdfHref);
  if (!(pdfRes.headers()['content-type'] ?? '').includes('application/pdf') || (await pdfRes.body()).subarray(0, 5).toString() !== '%PDF-') throw new Error('PDF signé indisponible');
  await desk.getByRole('button', { name: 'J’ai pris connaissance du rapport' }).click();
  await expectText(desk, 'Pris connaissance par l’éleveur');
  await shot(desk, '10c-rapport-signe');
  const pub = await (await browser.newContext()).newPage();
  await pub.goto(`${BASE}/verifier/${copro.number}`);
  await expectText(pub, `Document authentique : rapport ${copro.number}`);
  // Santé : observation avec photo (vue par le vétérinaire), préconisation du vétérinaire, vermifuge avec rappel, complément avec durée, analyses choisies
  const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
  // « J'ai remarqué quelque chose » : la zone se touche sur le dessin du mouton de sa race
  await desk.goto(`${BASE}/health`);
  await desk.getByRole('link', { name: 'J’ai remarqué quelque chose' }).click();
  await desk.locator('.chip-btn', { hasText: 'Bélier 1' }).click();
  await desk.locator('.zone-art svg').waitFor();
  await desk.getByRole('button', { name: 'Pattes' }).click();
  await desk.getByRole('button', { name: 'Boiterie', exact: true }).click();
  await desk.getByRole('button', { name: 'Plaie entre les onglons' }).click();
  await desk.getByLabel('Photos').setInputFiles({ name: 'pied.png', mimeType: 'image/png', buffer: PNG1 });
  await desk.locator('.photo-thumb img').first().waitFor();
  await shot(desk, '10d0-jai-remarque');
  await desk.getByRole('button', { name: 'Enregistrer l’observation' }).click();
  await expectText(desk, 'Observation enregistrée dans la fiche de Bélier 1');
  await desk.goto(`${BASE}/health`);
  await expectText(desk, 'Pattes : Boiterie, Plaie entre les onglons');
  await expectText(desk, 'Troupeau plutôt en forme');
  await desk.locator('td .photo-thumb img').first().waitFor();
  await vetP.goto(`${BASE}/health`);
  await vetP.locator('td .photo-thumb img').first().waitFor();
  if (!(await vetP.locator('td .photo-thumb img').first().evaluate((i) => i.complete && i.naturalWidth > 0))) throw new Error('photo non visible par le vétérinaire');
  await vetP.getByRole('button', { name: '＋ Préconiser' }).click();
  await vetP.getByLabel('Choisir dans la liste').selectOption({ label: 'Closantel (Seponver)' });
  await vetP.locator('.rec-form').getByLabel(/^Dose/).fill('Selon le poids, voie orale');
  await vetP.locator('.rec-form').getByLabel(/Délai d’attente/).fill('28');
  await vetP.locator('.rec-form').getByLabel('1 mL pour … kg').fill('5');
  await vetP.locator('.rec-form').getByRole('button', { name: '21 j' }).click();
  await vetP.locator('.rec-form label.pick', { hasText: 'Bélier 1' }).click();
  await vetP.locator('.rec-form').getByLabel(/^Note/).fill('Haemonchus : traitement ciblé, rappel à 21 jours.');
  await vetP.getByRole('button', { name: 'Enregistrer la préconisation' }).click();
  await expectText(vetP, 'Dr Marie Laurent');
  await shot(vetP, '10d-veto-preconisation');
  await desk.goto(`${BASE}/health`);
  await expectText(desk, 'Préconisations du vétérinaire');
  // vermifuge préconisé : l'assistant calcule la dose selon le poids (posologie du vétérinaire), sans case à cocher
  await desk.getByRole('link', { name: 'Enregistrer ce qui a été fait' }).first().click();
  await expectText(desk, 'Préconisation : Closantel');
  await desk.getByLabel('Poids de Bélier 1').fill('42');
  await expectText(desk, '8,4 mL');
  await shot(desk, '10e1-vermifuge-veto');
  await desk.getByRole('button', { name: /Valider le traitement/ }).click();
  await expectText(desk, 'Traitement enregistré pour 1 animal');
  // automédication : extrait de notice, déclaration de responsabilité obligatoire
  await desk.goto(`${BASE}/health/vermifuge?animals=${b1.id}`);
  await desk.getByLabel(/^Nom commercial/).fill('Cydectine 0,1 % solution orale pour ovins');
  await expectText(desk, 'Extrait de la notice — pas un conseil');
  await desk.getByLabel('Poids de Bélier 1').fill('42');
  await expectText(desk, '8,4 mL');
  await desk.getByRole('radio', { name: 'Sur ordonnance' }).check();
  await desk.getByLabel('N° d’ordonnance').fill('ORD-2026-118');
  if (await desk.getByRole('button', { name: /Valider le traitement/ }).isEnabled()) throw new Error('validation possible sans la déclaration');
  await shot(desk, '10e2-automedication');
  await desk.locator('label.declaration input').check();
  await desk.getByRole('button', { name: /Valider le traitement/ }).click();
  await expectText(desk, 'Preuve de la déclaration');
  await desk.goto(`${BASE}/herd/${b1.id}`);
  await expectText(desk, 'Ne pas abattre avant le');
  await desk.getByRole('tab', { name: 'Santé' }).click();
  await expectText(desk, 'Automédication — sous la responsabilité de l’éleveur');
  await expectText(desk, 'Prescrit par le vétérinaire');
  // frise santé : l'observation est réglée ; photo de l'animal à la place du dessin
  await desk.getByRole('button', { name: 'C’est réglé' }).first().click();
  await expectText(desk, 'réglé le');
  if (!(await desk.locator('.animal-hero .portrait.art svg').count())) throw new Error('dessin de race absent de la fiche');
  await shot(desk, '10e3-fiche-delai-attente');
  // 📷 → « Prendre une photo » (appareil) ou « Choisir dans la galerie » (photo déjà prise)
  await desk.locator('.animal-hero').getByRole('button', { name: 'Ajouter une photo' }).click();
  const pm = desk.getByRole('menu', { name: 'Ajouter une photo' });
  if (await pm.getByLabel('Prendre une photo').getAttribute('capture') !== 'environment') throw new Error('« Prendre une photo » doit ouvrir l’appareil');
  if (await pm.getByLabel('Choisir dans la galerie').getAttribute('capture') !== null) throw new Error('la galerie ne doit pas forcer l’appareil photo');
  await shot(desk, '10e4-photo-galerie');
  await pm.getByLabel('Choisir dans la galerie').setInputFiles({ name: 'belier.png', mimeType: 'image/png', buffer: PNG1 });
  await desk.locator('.animal-hero img.portrait.photo').waitFor();
  const regRes = await desk.request.get(`${BASE}/api/farms/${farmId}/health/register.pdf`);
  if ((await regRes.body()).subarray(0, 5).toString() !== '%PDF-') throw new Error('registre des traitements indisponible');
  await desk.goto(`${BASE}/health`);
  await shot(desk, '10f-accueil-sante');
  // nom commercial connu des éleveurs → molécule remplie automatiquement
  await desk.getByRole('button', { name: 'Autre soin ou suivi' }).click();
  await desk.getByLabel(/^Type/).selectOption('treatment');
  await desk.getByLabel(/^Catégorie/).selectOption('dewormer');
  await desk.getByLabel(/^Nom commercial/).fill('Cydectine 1 %');
  if ((await desk.getByLabel(/^Molécule/).inputValue()) !== 'Moxidectine') throw new Error('molécule non déduite du nom commercial');
  await desk.getByRole('button', { name: 'Complément', exact: true }).click();
  await selectByText(desk.getByLabel('Choisir un animal'), 'B1 — ');
  if ((await desk.getByLabel(/^Catégorie/).inputValue()) !== 'supplement') throw new Error('la tuile Complément n’ouvre pas un complément');
  await desk.getByLabel(/^Complément/).fill('Calcium / phosphore');
  await desk.getByRole('button', { name: 'Ajouter' }).click();
  await expectText(desk, 'pendant 14 j');
  await desk.getByRole('button', { name: 'Choisir mes analyses' }).click();
  await desk.locator('label.pick', { hasText: 'Fièvre Q' }).click();
  await desk.getByRole('button', { name: /^Enregistrer \(/ }).click();
  await desk.getByRole('button', { name: 'Analyse', exact: true }).click();
  await desk.getByLabel('Analyse (ex. coproscopie)').locator('option', { hasText: 'Fièvre Q' }).waitFor({ state: 'attached', timeout: 8000 }).catch(() => { throw new Error('analyse choisie absente'); });
  await shot(desk, '10e-sante-photos-traitements');
  // l'éleveur retire l'accès : le vétérinaire ne voit plus l'exploitation
  await desk.goto(`${BASE}/veterinaire`);
  desk.once('dialog', (dlg) => dlg.accept());
  await desk.getByRole('button', { name: 'Retirer l’accès' }).first().click();
  await expectText(desk, 'retiré');
  const after = await vetP.evaluate(async (fid) => (await fetch(`/api/farms/${fid}/copro`)).status, copro && (await db.query('select farm_id from vet_access order by created_at desc limit 1')).rows[0].farm_id);
  if (after !== 404) throw new Error('accès vétérinaire non retiré : ' + after);
  log('Vétérinaire : compte vérifié, code de consultation, avis signé, tournée « 5 points », coproscopie importée (lecture auto), signée, PDF vérifiable, photo vue, vermifuge préconisé (dose selon le poids), automédication avec déclaration, délai d’attente sur la fiche, registre PDF, complément avec durée, analyses choisies, accès retiré');

  // ---------- Saillies entre élevages : publication, catalogue, simulation à deux, proposition acceptée ----------
  const F2 = { email: `eleveur2-${RUN}@example.org`, password: 'Brebis-Francois-2026' };
  const f2Ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  const f2 = await f2Ctx.newPage(); watch(f2, 'éleveur 2');
  await f2.goto(BASE);
  const api2 = (method, path, body) => f2.evaluate(async ([m, p, b]) => {
    const r = await fetch('/api' + p, { method: m, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'carnet' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, [method, path, body]);
  await api2('POST', '/auth/register', { email: F2.email, password: F2.password, first_name: 'Line', last_name: 'Sainte-Rose', lang: 'fr' });
  await api2('POST', '/auth/verify-email', { token: await token(F2.email) });
  const reg2 = await api2('PUT', '/registration/mine?submit=1', { territory_code: 'MQ', farm_name: `Élevage du François ${RUN}`, locality: 'Le François', production_type: 'sheep_meat', herd_size: 12, message: null, accepted_terms: true, truthful_declaration: true });
  const dec2 = await adminPost(`/registration/review/${reg2.body.id}/decision`, { action: 'approve' });
  if (dec2.status !== 200) throw new Error('éleveur 2 non approuvé : ' + JSON.stringify(dec2));
  const farm2 = dec2.body.farm_id;
  await api2('POST', `/farms/${farm2}/animals`, { internal_id: 'PERLE', name: 'Perle', sex: 'F', birth_date: '2023-03-01', breed_code: 'MARTINIK' });
  // l'éleveur 1 publie Bélier 1 depuis sa fiche (onglet Famille)
  await desk.goto(`${BASE}/herd/${b1.id}`);
  await desk.getByRole('tab', { name: 'Famille' }).click();
  await desk.getByRole('button', { name: /Partager pour une saillie/ }).click();
  await desk.getByLabel('Conditions (facultatif)').fill('Lutte libre 30 jours, tarif à convenir.');
  await desk.getByRole('button', { name: 'Publier dans le catalogue' }).click();
  await expectText(desk, 'Publié dans le catalogue des saillies');
  // l'éleveur 2 le trouve dans le catalogue, simule avec Perle et envoie une proposition
  await f2.goto(`${BASE}/saillies`);
  const brCard = f2.locator('.br-card', { hasText: `Habitation Bellevue ${RUN}` });
  await brCard.waitFor();
  await brCard.getByText('Compatible avec vos 1 animaux').waitFor();
  await shot(f2, '11a-catalogue-saillies');
  await brCard.getByRole('link', { name: 'Simuler' }).click();
  await expectText(f2, 'Consanguinité attendue de l’agneau');
  await expectText(f2, 'Ce que l’agneau peut donner');
  await f2.getByLabel('Message').fill('Saillie souhaitée en janvier ?');
  await shot(f2, '11b-simulation-a-deux');
  await f2.getByRole('button', { name: 'Envoyer la proposition' }).click();
  await f2.getByText('En attente').first().waitFor();
  // l'éleveur 1 reçoit la proposition et l'accepte
  await desk.goto(`${BASE}/saillies?tab=mine`);
  await desk.locator('.task', { hasText: 'Perle' }).first().click();
  await expectText(desk, 'Saillie souhaitée en janvier ?');
  await desk.getByRole('button', { name: 'Accepter' }).click();
  await desk.getByText('Acceptée').first().waitFor();
  await f2.goto(`${BASE}/saillies?tab=mine`);
  await f2.getByText('Acceptée').first().waitFor();
  log('Saillies entre élevages : publication depuis la fiche, catalogue (compatibilité), simulation à deux, proposition acceptée');

  // ---------- Reproduction : une seule page (suivi, tester un couple, carrières) ----------
  const fr = (iso) => iso.split('-').reverse().join('/');
  const ago = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const d40 = ago(40), d30 = ago(30), d10 = ago(10);
  await desk.goto(`${BASE}/repro`);
  await desk.getByRole('tab', { name: /Suivi/ }).waitFor();
  await expectText(desk, 'Aucun bélier en lutte en ce moment.');
  // 1) mise en lutte : la parenté s'affiche dès le choix du bélier
  await desk.getByRole('link', { name: 'Mettre en lutte', exact: true }).click();
  await desk.locator('.pick-card', { hasText: 'PERE-X' }).click();
  await desk.locator('.ewe-row', { hasText: 'MERE-X' }).locator('.lvl.ok').waitFor();
  await desk.locator('.ewe-row', { hasText: 'SOEUR-X' }).locator('.lvl.refused').waitFor();
  if (!(await desk.getByRole('checkbox', { name: 'SOEUR-X', exact: true }).isDisabled())) throw new Error('la fille du bélier devrait être bloquée');
  await desk.getByRole('checkbox', { name: 'MERE-X', exact: true }).check();
  await desk.getByLabel(/^Bélier mis le/).fill(d40);
  await expectText(desk, 'Mises bas attendues du');
  await shot(desk, '12a0-mise-en-lutte');
  await desk.getByRole('button', { name: /Mettre 1 brebis en lutte/ }).click();
  // 2) lutte en cours : saillie vue d'un toucher, puis retrait du bélier
  await expectText(desk, 'avec 1 brebis · depuis 40 j');
  await desk.locator('.lutte-box').getByRole('button', { name: 'MERE-X', exact: true }).click();
  await desk.getByLabel(/Jour de la saillie constatée/).fill(d30);
  await desk.locator('.lutte-box').getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expectText(desk, `✓ MERE-X · vue ${fr(d30).slice(0, 5)}`);
  await shot(desk, '12a-lutte-en-cours');
  await desk.getByRole('button', { name: /Retirer le bélier/ }).click();
  await desk.getByLabel('Fin de la lutte').fill(d10);
  await desk.getByRole('button', { name: /Confirmer/ }).click();
  await expectText(desk, 'Aucun bélier en lutte en ce moment.');
  const due30 = new Date(Date.parse(d30 + 'T12:00:00Z') + 150 * 86400000).toISOString().slice(0, 10);
  await expectText(desk, `Saillie vue le ${fr(d30)}`);
  await expectText(desk, `prévue le ${fr(due30)}`);
  // lutte mal datée : la saillie vue tombe avant le début noté ; l'éleveur accepte d'avancer le début de la lutte
  const d43 = ago(43);
  await desk.getByRole('button', { name: 'Modifier le jour de saillie — MERE-X' }).click();
  await desk.locator('.gest-row').getByLabel(/Jour de la saillie constatée/).fill(d43);
  await desk.locator('.gest-row').getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expectText(desk, `est avant le début de la lutte notée (${fr(d40)})`);
  await shot(desk, '12a1-saillie-hors-lutte');
  await desk.getByRole('button', { name: `Avancer le début de la lutte au ${fr(d43)}` }).click();
  await expectText(desk, `Saillie vue le ${fr(d43)}`);
  // 3) échographie en un geste
  await desk.getByRole('button', { name: /Noter l’échographie/ }).first().click();
  await desk.getByRole('button', { name: 'MERE-X est pleine' }).click();
  await desk.getByRole('group', { name: 'Combien d’agneaux pour MERE-X ?' }).getByRole('button', { name: '2 agneau(x)' }).click();
  await expectText(desk, 'gestation confirmée · 2 agneau(x)');
  await shot(desk, '12b-suivi-gestation');
  // protocole alimentation + vermifuges, daté sur la gestation
  await desk.getByRole('button', { name: 'Voir le protocole' }).first().click();
  await expectText(desk, 'albendazole est contre-indiqué');
  await desk.getByRole('link', { name: 'Protocole alimentation et vermifuges' }).first().click();
  await expectText(desk, 'Lactation (8 premières semaines)');
  await expectText(desk, 'ce n’est pas une prescription');
  await shot(desk, '12c-protocole-guide');
  // 4) mise bas : 2 agneaux créés dans le cheptel avec mère et père
  await desk.goto(`${BASE}/repro`);
  await desk.getByRole('link', { name: 'Mise bas', exact: true }).click();
  await desk.locator('.ewe-pick', { hasText: 'MERE-X' }).click();
  await expectText(desk, 'gestante de PERE-X');
  await desk.getByRole('button', { name: 'Plus — Nés vivants' }).click();
  const cards = desk.locator('.lamb-card');
  await cards.nth(0).getByRole('button', { name: /Mâle/ }).click();
  await cards.nth(1).getByRole('button', { name: /Femelle/ }).click();
  await desk.getByLabel('Poids de l’agneau 1 (kg)').fill('3,4');
  await desk.getByLabel('Numéro de boucle de l’agneau 1').fill(`FR972${RUN}`);
  await expectText(desk, 'Les 2 agneau(x) seront ajoutés');
  await shot(desk, '12d-mise-bas');
  await desk.getByRole('button', { name: /Enregistrer la mise bas/ }).click();
  await expectText(desk, '2 agneau(x) ajouté(s) à « Mon cheptel »');
  await desk.getByRole('link', { name: /MERE-X-\d{4}-1/ }).click();
  await desk.getByRole('tab', { name: 'Famille' }).click();
  await expectText(desk, 'PERE-X');
  // 5) mise bas sans réseau : gardée sur l'appareil puis envoyée
  await desk.goto(`${BASE}/repro/mise-bas`);
  await desk.getByLabel('Une autre brebis').selectOption({ label: 'SOEUR-X' });
  await desk.getByRole('button', { name: 'Continuer' }).click();
  await desk.locator('.lamb-card').first().getByRole('button', { name: /Femelle/ }).click();
  await desk.context().setOffline(true);
  await desk.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expectText(desk, 'hors connexion ✓');
  await desk.getByRole('button', { name: /Enregistrer la mise bas/ }).click();
  await expectText(desk, 'Pas de réseau : la mise bas');
  await desk.context().setOffline(false);
  await desk.evaluate(() => window.dispatchEvent(new Event('online')));
  let lambSynced = 0;
  for (let i = 0; i < 20 && !lambSynced; i++) {
    await desk.waitForTimeout(300);
    lambSynced = await desk.evaluate(async (fid) => (await (await fetch(`/api/farms/${fid}/repro`, { credentials: 'same-origin' })).json()).filter((r) => r.type === 'lambing' && r.ewe_internal_id === 'SOEUR-X').length, farmId);
  }
  if (lambSynced !== 1) throw new Error('mise bas hors connexion non synchronisée : ' + lambSynced);
  // 6) carrières et tester un couple
  await desk.goto(`${BASE}/repro?tab=carrieres`);
  await expectText(desk, 'Agneaux nés vivants par mise bas');
  await desk.locator('.ewe-pick', { hasText: 'MERE-X' }).click();
  await expectText(desk, 'agneaux par portée');
  await shot(desk, '12e-carrieres');
  await desk.goto(`${BASE}/simulateur?ram=${pere.id}&ewe=${mere.id}`);
  await desk.getByRole('tab', { name: /Tester un couple/, selected: true }).waitFor();
  await expectText(desk, 'Bon couple');
  await desk.getByRole('link', { name: /Mettre ce couple en lutte/ }).waitFor();
  await shot(desk, '12f-tester-un-couple');
  if (await desk.locator('nav').getByText('Simulateur de saillie').count()) throw new Error('le simulateur ne devrait plus être dans le menu');
  await desk.goto(`${BASE}/account`);
  await desk.getByRole('button', { name: 'Sombre', exact: true }).click();
  if ((await desk.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') throw new Error('thème sombre non appliqué');
  await desk.reload(); await desk.waitForTimeout(300);
  if ((await desk.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') throw new Error('thème non mémorisé');
  await desk.getByRole('button', { name: 'Clair', exact: true }).click();
  if ((await desk.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(20, 13, 19)') throw new Error('thème clair non appliqué');
  await desk.getByRole('button', { name: 'Automatique', exact: true }).click();
  // 7) productivité des mères : carrière, brebis à examiner, critères, indicateurs par campagne
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const vieille = (await mk('VIEILLE-X', 'F', { birth_date: '2015-03-01' })).body;
  await post(`/farms/${farmId}/repro`, { ewe_id: vieille.id, ram_id: pere.id, type: 'mating', date: daysAgo(430), end_date: daysAgo(400) });
  await desk.goto(`${BASE}/herd/${mere.id}?tab=career`);
  await expectText(desk, 'L’essentiel');
  await expectText(desk, '2 sous la mère');
  await shot(desk, '12g-carriere');
  await desk.goto(`${BASE}/repro/brebis`);
  const vCard = desk.locator('.pm-card', { hasText: 'VIEILLE-X' });
  await vCard.getByText(/Aucun agneau sevré depuis 14 mois/).waitFor();
  await shot(desk, '12h-brebis-a-examiner');
  await vCard.getByRole('button', { name: 'Garder…' }).click();
  await vCard.getByRole('button', { name: '12 mois' }).click();
  await vCard.getByLabel('Pourquoi ? (facultatif)').fill('On attend l’échographie');
  await vCard.getByRole('button', { name: 'Confirmer' }).click();
  await desk.getByRole('button', { name: 'Gardées · 1' }).waitFor();
  if (await desk.locator('.pm-card', { hasText: 'VIEILLE-X' }).count()) throw new Error('brebis gardée encore dans la liste');
  await desk.getByRole('link', { name: 'Régler mes critères' }).click();
  const ageCrit = desk.locator('.pm-crit', { hasText: 'Brebis âgée' });
  await ageCrit.getByRole('switch').check();
  await ageCrit.getByText('1 brebis').waitFor();
  await ageCrit.getByRole('button', { name: 'Plus' }).click();
  await ageCrit.locator('output', { hasText: '8' }).waitFor();
  await shot(desk, '12i-mes-criteres');
  await desk.getByRole('button', { name: /Enregistrer · \d+ brebis à examiner/ }).click();
  // un critère nouveau (âge) fait revenir la brebis gardée
  await desk.locator('.pm-card', { hasText: 'VIEILLE-X' }).getByText('11 ans').waitFor();
  await desk.goto(`${BASE}/analytics?tab=repro`);
  await expectText(desk, 'AGNEAUX SEVRÉS PAR BREBIS MISE À LA LUTTE');
  await desk.getByRole('button', { name: /Voir les brebis qui n’ont pas mis bas/ }).click();
  await desk.getByRole('link', { name: 'VIEILLE-X' }).waitFor();
  await shot(desk, '12j-indicateurs-reproduction');
  // la mère indiquée sur la fiche d'un agneau reçoit sa mise bas (déduite), visible sur sa fiche
  const eveX = (await mk(`EVE-${RUN}`, 'F', { birth_date: '2020-02-01' })).body;
  await mk(`MARIE-${RUN}`, 'F', { birth_date: daysAgo(90), dam_id: eveX.id });
  await desk.goto(`${BASE}/herd/${eveX.id}`);
  await desk.getByRole('tab', { name: 'Repro', exact: true }).click();
  await expectText(desk, `déduite de la fiche de l’agneau : MARIE-${RUN}`);
  await shot(desk, '12k-mise-bas-deduite');
  log('Reproduction : mise en lutte avec parenté 🟢🔴, saillie vue, bélier retiré, échographie, mise bas (agneaux créés, hors connexion), carrières, tester un couple, productivité des mères (carrière, brebis à examiner gardée puis revenue sur un critère nouveau, critères réglés, indicateurs de la campagne), mise bas déduite de la fiche d’un agneau ; thème Clair / Sombre / Automatique mémorisé');

  // ---------- Mon cheptel : catégories, portées, recherche par fin de boucle, actions groupées, ajout, sortie ----------
  await post(`/farms/${farmId}/lots`, { name: 'Brebis pleines' });
  await desk.goto(`${BASE}/herd`);
  await expectText(desk, 'MERE-X · 2 né(s) le');
  await expectText(desk, 'à boucler');
  await desk.getByRole('button', { name: /Choisir plusieurs/ }).click();
  await desk.locator('.herd-card', { hasText: 'PERE-X' }).click();
  await desk.locator('.herd-card', { hasText: 'MERE-X' }).first().click();
  await expectText(desk, '2 choisi(s)');
  await shot(desk, '13a-cheptel-actions-groupees');
  await desk.locator('.sel-bar').getByRole('button', { name: /Changer de lot/ }).click();
  // « + Nouveau lot » sans quitter la fenêtre : créé puis choisi d'office
  await desk.getByRole('dialog').getByRole('button', { name: /Nouveau lot/ }).click();
  await desk.getByLabel('Nom du nouveau lot').fill('Agnelles e2e');
  await desk.getByRole('dialog').getByRole('button', { name: 'Créer', exact: true }).click();
  await desk.getByRole('dialog').locator('.pick-card.on', { hasText: 'Agnelles e2e' }).waitFor();
  await desk.getByRole('dialog').getByRole('button', { name: /Brebis pleines/ }).click();
  await desk.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await desk.getByRole('button', { name: 'Lot / parcelle', exact: true }).click();
  await desk.locator('.herd-sec', { hasText: 'Brebis pleines' }).locator('.herd-card', { hasText: 'PERE-X' }).waitFor();
  // Bergerie par lots : une case par lot sur l'accueil, placée par l'éleveur
  await desk.goto(`${BASE}/`);
  await desk.locator('.sc-penlbl', { hasText: 'Brebis pleines' }).waitFor();
  await desk.getByRole('button', { name: /Placer mes lots/ }).click();
  const bdlg = desk.getByRole('dialog');
  await bdlg.getByRole('button', { name: /^＋/ }).click();
  await bdlg.getByLabel('Nom de la case vide').fill('Couloir');
  await bdlg.getByRole('button', { name: 'Déplacer « Couloir » vers la gauche' }).click();
  await bdlg.getByRole('group', { name: 'Largeur de la case « Brebis pleines »' }).getByRole('button', { name: 'Large' }).click();
  // Couloir juste après Brebis pleines si elle est première : on la ramène en tête puis on enregistre
  while (await bdlg.getByRole('button', { name: 'Déplacer « Brebis pleines » vers la gauche' }).isEnabled()) await bdlg.getByRole('button', { name: 'Déplacer « Brebis pleines » vers la gauche' }).click();
  await bdlg.getByRole('button', { name: 'Enregistrer la disposition' }).click();
  await bdlg.waitFor({ state: 'detached' });
  // disposition enregistrée : le grand bouton laisse la place au crayon dans le coin de la scène
  await desk.locator('.barn-arrange').waitFor({ state: 'detached' });
  await desk.locator('.sc-arrange').click();
  if ((await bdlg.getByLabel('Nom de la case vide').inputValue()) !== 'Couloir') throw new Error('case vide non retrouvée');
  await desk.keyboard.press('Escape');
  await bdlg.waitFor({ state: 'detached' });
  const penNames = await desk.locator('.sc-penlbl b').allTextContents();
  if (penNames[0] !== 'Brebis pleines') throw new Error('case « Brebis pleines » pas à gauche : ' + penNames.join(', '));
  const barnLay = await (await desk.request.get(`${BASE}/api/farms/${farmId}/barn-layout`)).json();
  if (barnLay.slots[0].width !== 'wide' || !barnLay.slots.some((x) => x.kind === 'empty' && x.label === 'Couloir')) throw new Error('disposition non enregistrée');
  await desk.locator('.sc-penlbl', { hasText: 'Brebis pleines' }).click();
  await desk.getByRole('dialog').getByText('PERE-X').waitFor();
  await desk.getByRole('dialog').getByRole('link', { name: 'Voir dans Mon cheptel' }).click();
  await desk.waitForURL(/\/herd\?lot=/);
  await desk.locator('.herd-card', { hasText: 'PERE-X' }).first().waitFor();
  log('Bergerie par lots : cases dessinées par lot, « Placer mes lots » (ordre, largeur, couloir) enregistré, fiche de la case → Mon cheptel filtré');
  // plusieurs à la fois : 10 brebis achetées, boucles FR 972 0101 → 0110
  await desk.goto(`${BASE}/herd/new`);
  await desk.getByRole('button', { name: /Plusieurs à la fois/ }).click();
  await desk.getByRole('button', { name: 'Barbados Blackbelly', exact: true }).click();
  await desk.getByLabel('Âge', { exact: true }).fill('2');
  await desk.getByLabel('Vendeur').fill('GAEC Rivière');
  await desk.getByLabel('Du n°').fill('0101');
  await desk.getByLabel('au n°').fill('0110');
  await expectText(desk, '= 10 brebis');
  await shot(desk, '13b-ajout-groupe');
  await desk.getByRole('button', { name: 'Ajouter les 10 brebis' }).click();
  await expectText(desk, '10 animaux ajoutés au cheptel.');
  // recherche « comme on lit la boucle » : les derniers chiffres suffisent
  await desk.getByRole('button', { name: 'Compact', exact: true }).click();
  await desk.getByLabel('Nom ou fin de boucle (ex. 0042)').fill('0105');
  await expectText(desk, '1 animal(aux) trouvé(s) par la fin de la boucle');
  if (await desk.locator('.herd-row mark').count() !== 1) throw new Error('la fin de boucle cherchée devrait être surlignée');
  await shot(desk, '13c-recherche-fin-de-boucle');
  await desk.getByRole('button', { name: 'Compact', exact: true }).click();
  // un animal en 3 étapes
  await desk.goto(`${BASE}/herd/new`);
  await desk.getByRole('button', { name: '♀ Une femelle' }).click();
  await desk.getByRole('button', { name: /Martinik/ }).first().click();
  await shot(desk, '13d-ajout-3-etapes');
  await desk.getByRole('button', { name: /Continuer → boucle et nom/ }).click();
  await desk.getByLabel('N° de boucle').fill('FR 972 0042');
  await expectText(desk, '« 0042 »');
  await desk.getByLabel('Nom / surnom').fill('Câline');
  await desk.getByRole('button', { name: /Continuer → parents/ }).click();
  await desk.getByRole('button', { name: 'Enregistrer l’animal' }).click();
  await desk.getByRole('link', { name: /Sortie/ }).click();
  // sortie : morte, cause versée à l'historique santé
  await desk.getByRole('button', { name: 'Morte' }).click();
  await desk.getByRole('button', { name: 'Prédateur / chien' }).click();
  await shot(desk, '13e-sortie');
  await desk.getByRole('button', { name: /Enregistrer la sortie/ }).click();
  await desk.locator('.herd-card', { hasText: 'Câline' }).getByText('Mort').first().waitFor();
  const caline = await desk.evaluate(async (fid) => (await (await fetch(`/api/farms/${fid}/animals?status=all&q=0042`, { credentials: 'same-origin' })).json())[0], farmId);
  if (caline.status !== 'dead') throw new Error('Câline devrait être sortie (morte) : ' + caline.status);
  await desk.goto(`${BASE}/herd/${caline.id}`);
  await desk.getByRole('tab', { name: 'Santé' }).click();
  await expectText(desk, 'prédateur / chien');
  // peser à la suite les animaux choisis
  await desk.goto(`${BASE}/herd`);
  await desk.getByRole('button', { name: /Choisir plusieurs/ }).click();
  await desk.locator('.herd-card', { hasText: 'PERE-X' }).click();
  await desk.locator('.sel-bar').getByRole('button', { name: /Peser à la suite/ }).click();
  await expectText(desk, '1 / 1');
  log('Mon cheptel : agneaux sous leur mère, lot changé pour 2 animaux, 10 brebis ajoutées en série, recherche par fin de boucle, ajout en 3 étapes, sortie (morte, cause versée à la santé), pesée à la suite');

  // ---------- Registre des entrées et sorties ----------
  await desk.goto(`${BASE}/herd`);
  await desk.getByRole('link', { name: /Registre/ }).first().click();
  await expectText(desk, 'Registre du cheptel');
  await desk.locator('.rg-mv', { hasText: 'Câline' }).filter({ hasText: 'prédateur / chien' }).waitFor();
  await desk.locator('.rg-mv', { hasText: '10 brebis' }).filter({ hasText: 'GAEC Rivière' }).click();
  await desk.locator('.rg-list').getByRole('link', { name: /0105/ }).waitFor();
  await desk.getByRole('button', { name: '🐣 Naissances' }).click();
  if (await desk.locator('.rg-mv', { hasText: 'Câline' }).count()) throw new Error('le filtre Naissances ne devrait pas montrer la sortie de Câline');
  await desk.getByRole('button', { name: 'Inventaire', exact: true }).click();
  await expectText(desk, 'Effectif de l’année');
  const rg = await desk.evaluate(async (fid) => (await fetch(`/api/farms/${fid}/register`, { credentials: 'same-origin' })).json(), farmId);
  if (rg.opening + rg.entries - rg.exits !== rg.closing) throw new Error("effectif du registre incohérent : " + JSON.stringify(rg));
  await desk.locator('.rg-eq .res', { hasText: String(rg.closing) }).waitFor();
  await desk.getByRole('button', { name: 'Imprimer', exact: true }).click();
  const [pdf] = await Promise.all([desk.waitForEvent('download'), desk.getByRole('button', { name: /Registre \d{4} \(PDF\)/ }).click()]);
  if (!/registre-entrees-sorties-\d{4}\.pdf/.test(pdf.suggestedFilename())) throw new Error('nom du PDF du registre : ' + pdf.suggestedFilename());
  log(`Registre : ${rg.entries} entrées et ${rg.exits} sorties reprises des fiches, effectif cohérent (${rg.opening} + ${rg.entries} − ${rg.exits} = ${rg.closing}), filtres, inventaire, PDF`);

  // ---------- Ergonomie : recherche depuis l'en-tête, « Annuler » ----------
  await desk.goto(`${BASE}/`);
  if (await desk.getByText('Ne saisissez pas de données sensibles').count()) throw new Error('le bandeau de test ne devrait plus être en haut des pages');
  await desk.locator('.top-search').click();
  await desk.getByLabel('Boucle ou nom…').fill('0105');
  await expectText(desk, 'les derniers chiffres de la boucle suffisent');
  await desk.locator('.se-res mark', { hasText: '105' }).first().waitFor();
  await desk.locator('.se-acts').getByRole('button', { name: /Peser/ }).click();
  await desk.getByLabel('Poids (kg)').fill('45');
  await desk.getByRole('button', { name: 'Enregistrer la pesée' }).click();
  await desk.locator('.undo-toast', { hasText: 'Pesée enregistrée' }).waitFor();
  await shot(desk, '15a-annuler-pesee');
  const w105 = async () => (await desk.evaluate(async (fid) => (await (await fetch(`/api/farms/${fid}/animals?status=all&q=0105`, { credentials: 'same-origin' })).json())[0], farmId)).weighings_count;
  if (await w105() !== 1) throw new Error('la pesée de 0105 devrait être enregistrée');
  await desk.locator('.undo-toast').getByRole('button', { name: /Annuler/ }).click();
  await desk.locator('.undo-toast', { hasText: 'Annulé' }).waitFor();
  if (await w105() !== 0) throw new Error('« Annuler » devrait retirer la pesée');
  // sortie annulée : l'animal revient dans le cheptel
  const a106 = await desk.evaluate(async (fid) => (await (await fetch(`/api/farms/${fid}/animals?q=0106`, { credentials: 'same-origin' })).json())[0], farmId);
  await desk.goto(`${BASE}/herd/sortie?ids=${a106.id}`);
  await desk.getByRole('button', { name: 'Morte' }).click();
  await desk.getByRole('button', { name: /Enregistrer la sortie/ }).click();
  await desk.locator('.undo-toast', { hasText: 'Sortie enregistrée' }).getByRole('button', { name: /Annuler/ }).click();
  await desk.waitForURL(/\/herd$/);
  const back = await desk.evaluate(async (id) => (await (await fetch(`/api/farms/${id[0]}/animals/${id[1]}`, { credentials: 'same-origin' })).json()), [farmId, a106.id]);
  if (back.status !== 'active') throw new Error('la sortie annulée devrait remettre l’animal au cheptel : ' + back.status);
  log('Ergonomie : bandeau de test retiré du haut des pages, animal trouvé par la fin de boucle depuis l’en-tête, pesée puis sortie annulées d’un geste');

  // ---------- Alimentation : ration habituelle, « Donné » d'un toucher, stock retiré (facultatif), pâturage ----------
  await desk.setViewportSize({ width: 390, height: 860 });
  const outs = async () => desk.evaluate(async (fid) => {
    const items = await (await fetch(`/api/farms/${fid}/stock`, { credentials: 'same-origin' })).json();
    const hay = items.find((x) => x.name === 'Foin');
    const mv = await (await fetch(`/api/farms/${fid}/stock/${hay.id}/movements`, { credentials: 'same-origin' })).json();
    return { n: mv.filter((m) => m.type === 'out' && (m.note ?? '').startsWith('Distribution')).length };
  }, farmId);
  await desk.goto(`${BASE}/feeding`);
  const bp = desk.locator('.fd-lot', { hasText: 'Brebis pleines' });
  await bp.getByRole('button', { name: 'Régler la ration' }).click();
  const fdlg = desk.getByRole('dialog');
  // aliments : ceux du stock, et « Autre aliment » pour ce qui n'y est pas (banane verte produite sur place)
  await fdlg.locator('.fd-picks').first().getByRole('button', { name: /^Foin [\d,]+ bottes?$/ }).click();
  await fdlg.getByRole('button', { name: /Autre aliment/ }).click();
  await fdlg.locator('.fd-other-box .fd-pick', { hasText: 'Bananes vertes' }).click();
  if (!(await fdlg.locator('.fd-pick', { hasText: 'Bananes vertes' }).first().locator('svg').count())) throw new Error('la banane verte doit être dessinée (pas l’émoji jaune)');
  if (await fdlg.getByLabel('Poids d’1 botte :').count()) await fdlg.getByLabel('Poids d’1 botte :').fill('20');
  // quantité pour tout le lot, en bottes : ½ botte tapée → 10 kg, 5 kg par bête : signalé très au-dessus de l'appétit
  const foinRow = fdlg.locator('.fd-row', { hasText: 'Foin' });
  await foinRow.getByRole('group', { name: 'Foin pour tout le lot' }).locator('output').click();
  await foinRow.getByRole('textbox', { name: 'Foin pour tout le lot' }).fill('0,5');
  await foinRow.getByRole('textbox', { name: 'Foin pour tout le lot' }).press('Enter');
  await foinRow.locator('output', { hasText: /^½ botte$/ }).waitFor();
  await foinRow.getByText('≈ 10 kg · 5 kg par bête').waitFor();
  await fdlg.locator('.fd-check-line.high').waitFor();
  // estimation de l'éleveur : 1 botte de 20 kg dure 5 jours pour 2 bêtes → 2 kg par bête et par jour
  await foinRow.locator('summary', { hasText: 'Plus de précision' }).click();
  await foinRow.getByRole('button', { name: /combien de jours dure 1 botte/ }).click();
  const calc = foinRow.getByRole('group', { name: 'Je sais combien de temps ça dure' });
  if (await calc.getByLabel('Poids d’une unité').inputValue() !== '20') throw new Error('le poids de la botte doit être repris');
  if (await calc.getByLabel('Nombre de bêtes').inputValue() !== '2') throw new Error('le nombre de bêtes du lot doit être repris');
  await calc.getByLabel('Nombre de jours').fill('5');
  await calc.getByText('2 kg par bête et par jour').waitFor();
  await calc.getByRole('button', { name: 'Utiliser ce calcul' }).click();
  await foinRow.getByText('≈ 4 kg · 2 kg par bête').waitFor();
  await foinRow.getByRole('button', { name: 'en kg' }).click();
  await foinRow.locator('output', { hasText: /^4 kg$/ }).waitFor();
  await fdlg.locator('.fd-check-line.high').waitFor({ state: 'detached' });
  await fdlg.getByRole('button', { name: /Soir/ }).click();
  await fdlg.getByText(/Les 2 bêtes reçoivent/).waitFor();
  await shot(desk, '16b-ration-habituelle');
  await fdlg.getByRole('button', { name: 'Enregistrer la ration' }).click();
  // aujourd'hui : un bouton par repas
  await bp.getByRole('button', { name: 'Matin · Donné' }).waitFor();
  await bp.getByText('Foin · 0,2 botte pour le lot').waitFor();
  await shot(desk, '16a-alimentation-aujourdhui');
  await bp.getByRole('button', { name: 'Matin · Donné' }).click();
  await desk.locator('.undo-toast', { hasText: 'Brebis pleines : repas du matin noté' }).getByText(/Retiré du stock : 0,1 botte foin/).waitFor();
  if ((await outs()).n !== 1) throw new Error('« Donné » doit retirer le foin du stock');
  await bp.getByRole('button', { name: /Matin donné/ }).waitFor();
  await desk.locator('.undo-toast').getByRole('button', { name: /Annuler/ }).click();
  await desk.locator('.undo-toast', { hasText: 'Annulé' }).waitFor();
  if ((await outs()).n !== 0) throw new Error('« Annuler » doit remettre le foin en stock');
  // menu ⋯ → ration changée ce jour : foin donné mais pas pris dans le stock (ex. foin coupé sur place), bananes non données
  await bp.getByRole('button', { name: 'Autres actions — Brebis pleines' }).click();
  await desk.getByRole('dialog', { name: 'Brebis pleines' }).getByRole('button', { name: /Changer aujourd’hui/ }).click();
  const ch = desk.getByRole('dialog');
  await ch.locator('.fd-row', { hasText: 'Foin' }).getByLabel('Retirer du stock à chaque « Donné »').uncheck();
  await ch.locator('.fd-row', { hasText: 'Bananes vertes' }).getByRole('checkbox').first().uncheck();
  await ch.getByRole('button', { name: /Donné/ }).click();
  await desk.locator('.undo-toast', { hasText: 'Rien retiré du stock' }).waitFor();
  if ((await outs()).n !== 0) throw new Error('le foin décoché ne doit pas être retiré du stock');
  await bp.getByRole('button', { name: /Soir donné/ }).waitFor();
  await desk.locator('.fd-hero', { hasText: 'Tout est donné' }).waitFor();
  // pâturage depuis le menu ⋯ : la ration est en pause, rien n'est retiré
  await bp.getByRole('button', { name: 'Autres actions — Brebis pleines' }).click();
  const lm = desk.getByRole('dialog', { name: 'Brebis pleines' });
  await lm.getByRole('button', { name: /Mettre le lot au pré Choisir/ }).click();
  await lm.getByRole('button', { name: '🌿 Mettre le lot au pré' }).click();
  await bp.getByText('Au pré depuis 1 jour(s)').waitFor();
  await desk.getByRole('link', { name: /Voir la semaine/ }).click();
  await desk.locator('.fd-cell.given').first().waitFor();
  await shot(desk, '16c-alimentation-semaine');
  await desk.getByRole('button', { name: /Aujourd’hui/ }).click();
  // changer de parcelle en une fois : la plus reposée est proposée, l'ancienne passe au repos
  await desk.evaluate(async (fid) => {
    const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'carnet' };
    const d40 = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10);
    for (const b of [{ name: 'Prairie E2E', area_ha: 0.5, occupation: 'rest', rest_since: d40 }, { name: 'Morne E2E', area_ha: 1, occupation: 'rest', rest_since: new Date().toISOString().slice(0, 10) }])
      await fetch(`/api/farms/${fid}/parcels`, { method: 'POST', headers: H, credentials: 'same-origin', body: JSON.stringify(b) });
  }, farmId);
  await desk.reload();
  await bp.getByRole('button', { name: /Changer de parcelle/ }).click();
  if (!/Prairie E2E/.test(await bp.getByLabel('Aller sur').locator('option:checked').innerText())) throw new Error('la parcelle la plus reposée doit être proposée');
  await bp.getByRole('button', { name: 'Confirmer' }).click();
  await bp.getByText('Prairie E2E').waitFor();
  await bp.getByRole('button', { name: /Rentrer le lot/ }).click();
  await bp.getByText('Au pré depuis').waitFor({ state: 'detached' });
  // ration pour 7 jours, remise aujourd'hui, automatique : notée toute seule, une botte retirée pour la semaine
  // (la distribution changée de ce matin est d'abord annulée depuis le menu ⋯)
  await bp.getByRole('button', { name: 'Autres actions — Brebis pleines' }).click();
  await desk.getByRole('dialog', { name: 'Brebis pleines' }).getByRole('button', { name: /Annuler la dernière distribution/ }).click();
  await bp.getByRole('button', { name: 'Matin · Donné' }).waitFor();
  await bp.getByRole('button', { name: 'Autres actions — Brebis pleines' }).click();
  await desk.getByRole('dialog', { name: 'Brebis pleines' }).getByRole('button', { name: /Modifier la ration habituelle/ }).click();
  const wk = desk.getByRole('dialog');
  await wk.getByRole('button', { name: 'Plusieurs jours' }).click();
  if (await wk.getByRole('button', { name: '7 jours' }).getAttribute('aria-pressed') !== 'true') throw new Error('7 jours doit être proposé');
  await wk.getByText(/Prochaine fois : aujourd’hui, puis tous les 7 jours/).waitFor();
  const wf = wk.locator('.fd-row', { hasText: 'Foin' });
  await wf.getByRole('button', { name: 'en bottes' }).click();
  await wf.getByRole('group', { name: 'Foin pour tout le lot' }).locator('output').click();
  await wf.getByRole('textbox', { name: 'Foin pour tout le lot' }).fill('1');
  await wf.getByRole('textbox', { name: 'Foin pour tout le lot' }).press('Enter');
  await wf.getByText('≈ 20 kg · 1,43 kg par bête et par jour').waitFor();
  await wk.getByRole('switch', { name: 'Ration automatique' }).check();
  await wk.getByText(/de quoi tenir 7 jours/).waitFor();
  await shot(desk, '16b2-ration-semaine-auto');
  await wk.getByRole('button', { name: 'Enregistrer la ration' }).click();
  await bp.getByText(/Ration automatique · noté/).waitFor();
  await bp.getByText('Foin · 1 botte pour 7 jours').waitFor();
  await shot(desk, '16a2-ration-automatique');
  const outs7 = await desk.evaluate(async (fid) => {
    const items = await (await fetch(`/api/farms/${fid}/stock`, { credentials: 'same-origin' })).json();
    const hay = items.find((x) => x.name === 'Foin');
    return (await (await fetch(`/api/farms/${fid}/stock/${hay.id}/movements`, { credentials: 'same-origin' })).json()).filter((m) => (m.note ?? '').includes('(7 jours)')).map((m) => Number(m.quantity));
  }, farmId);
  if (outs7.length !== 1 || outs7[0] !== 1) throw new Error('la ration de la semaine doit retirer 1 botte : ' + JSON.stringify(outs7));
  // annulée depuis le menu ⋯ : elle n'est pas refaite toute seule, le bouton revient
  await bp.getByRole('button', { name: 'Autres actions — Brebis pleines' }).click();
  await desk.getByRole('dialog', { name: 'Brebis pleines' }).getByRole('button', { name: /Annuler la dernière distribution/ }).click();
  await bp.getByRole('button', { name: 'Donné (pour 7 jours)' }).waitFor();
  await desk.reload();
  await bp.getByRole('button', { name: 'Donné (pour 7 jours)' }).waitFor();
  // « Tout donné comme prévu » en un geste, puis annulé
  await desk.locator('.fd-hero').getByRole('button', { name: /Tout donné comme prévu/ }).click();
  await desk.locator('.undo-toast', { hasText: /Rations notées/ }).waitFor();
  await bp.getByText(/Remis aujourd’hui · prochaine fois/).waitFor();
  await desk.locator('.undo-toast').getByRole('button', { name: /Annuler/ }).click();
  await bp.getByRole('button', { name: 'Donné (pour 7 jours)' }).waitFor();
  // quantité très loin de l'appétit (100 g de foin par bête) : signalé sur la carte, « C'est voulu » le masque
  const bpLot = (await (await desk.request.get(`${BASE}/api/farms/${farmId}/lots`)).json()).find((l) => l.name === 'Brebis pleines');
  await put(`/farms/${farmId}/feeding/plans/${bpLot.id}`, { items: [{ food: 'hay', label: 'Foin', qty: 0.1 }] });
  await desk.reload();
  await bp.locator('.fd-warn', { hasText: /très en dessous de l’appétit estimé/ }).waitFor();
  await shot(desk, '16a3-alerte-quantite');
  await bp.getByRole('button', { name: 'C’est voulu' }).click();
  await bp.locator('.fd-warn').waitFor({ state: 'detached' });
  // barre du bas : Registre et Alimentation (Rations · Stock · Boutique) au pouce, plus de doublon du menu ☰
  const tb = desk.locator('.tabbar');
  await desk.goto(`${BASE}/boutique`);
  if (!(await tb.getByRole('link', { name: 'Alimentation' }).getAttribute('class'))?.includes('active')) throw new Error('Alimentation doit rester active sur la Boutique');
  await tb.getByRole('link', { name: 'Alimentation' }).click();
  await desk.waitForURL(/\/feeding$/);
  await tb.getByRole('link', { name: 'Registre' }).click();
  await desk.waitForURL(/\/registre$/);
  if (await tb.getByText('Plus', { exact: true }).count()) throw new Error('« Plus » ne doit plus doubler le menu ☰');
  await shot(desk, '16d-barre-du-bas');
  // Guide d'utilisation : menu ☰ → Guide, maquettes avec repères, images chargées
  await desk.locator('.menu-btn').click();
  await desk.getByRole('link', { name: 'Guide d’utilisation' }).click();
  await desk.waitForURL(/\/guide$/);
  await desk.getByRole('heading', { name: 'Bien démarrer avec le Carnet de suivi' }).waitFor();
  if (await desk.locator('.guide .chap').count() !== 13) throw new Error('le guide doit compter 13 chapitres');
  if (!(await desk.locator('.guide .pin').count())) throw new Error('les repères numérotés doivent être posés sur les maquettes');
  const broken = await desk.evaluate(async () => { document.querySelectorAll('.guide img').forEach((i) => { i.loading = 'eager'; }); await new Promise((r) => setTimeout(r, 2500)); return [...document.querySelectorAll('.guide img')].filter((i) => !i.naturalWidth).length; });
  if (broken) throw new Error(`${broken} capture(s) du guide introuvable(s)`);
  if (await desk.evaluate(() => document.documentElement.scrollWidth) > 392) throw new Error('le guide ne doit pas déborder sur téléphone');
  await shot(desk, '16e-guide');
  await desk.setViewportSize({ width: 1366, height: 900 });
  log('Alimentation : ration réglée pour tout le lot (bottes ou kg, banane verte), repas matin / soir, « Donné » retire le foin du stock, annulé, menu ⋯ (changer, pâturage), ration de 7 jours automatique, « Tout donné », alerte de quantité ; barre du bas : Registre et Alimentation ; Guide d’utilisation depuis le menu');

  // ---------- Ration par adulte et par jeune : part de chacun estimée, valeur nutritive, fiche de l'agneau ----------
  await desk.setViewportSize({ width: 390, height: 860 });
  {
    const day0 = new Date().toISOString().slice(0, 10);
    const d85 = new Date(Date.now() - 85 * 864e5).toISOString().slice(0, 10);
    const nursery = (await post(`/farms/${farmId}/lots`, { name: 'Nursery E2E' })).body;
    const lambIds = [], damIds = [];
    for (const i of [1, 2]) {
      const m = (await post(`/farms/${farmId}/animals`, { internal_id: `MERE-N${i}`, sex: 'F', birth_date: '2023-01-01', breed_code: 'BLACKBELLY', lot_id: nursery.id })).body;
      await post(`/farms/${farmId}/animals/${m.id}/weighings`, { date: day0, weight_kg: 45 });
      const a = (await post(`/farms/${farmId}/animals`, { internal_id: `AGN-N${i}`, sex: 'M', birth_date: d85, breed_code: 'BLACKBELLY', lot_id: nursery.id, dam_id: m.id })).body;
      await post(`/farms/${farmId}/animals/${a.id}/weighings`, { date: day0, weight_kg: 15 });
      lambIds.push(a.id); damIds.push(m.id);
    }
    await desk.goto(`${BASE}/feeding`);
    const nl = desk.locator('.fd-lot', { hasText: 'Nursery E2E' });
    await nl.getByRole('button', { name: 'Régler la ration' }).click();
    const nd = desk.getByRole('dialog');
    await nd.locator('.fd-picks').first().getByRole('button', { name: /^Foin [\d,]+ bottes?$/ }).click();
    await nd.getByRole('button', { name: /Autre aliment/ }).click();
    await nd.locator('.fd-other-box .fd-pick', { hasText: 'Granulé' }).click();
    // foin pour tout le lot : 1 botte de 20 kg dure 5 jours pour les 4 → partagé selon l'appétit
    const fr = nd.locator('.fd-row', { hasText: 'Foin' });
    await fr.locator('summary', { hasText: 'Plus de précision' }).click();
    await fr.getByRole('button', { name: /combien de jours dure 1 botte/ }).click();
    const c2 = fr.getByRole('group', { name: 'Je sais combien de temps ça dure' });
    if (await c2.getByLabel('Nombre de bêtes').inputValue() !== '4') throw new Error('les 4 bêtes du lot doivent être reprises');
    await c2.getByLabel('Nombre de jours').fill('5');
    await c2.getByRole('button', { name: 'Utiliser ce calcul' }).click();
    const share = fr.locator('.fd-share');
    await share.getByText('≈ 1,57 kg / jour').waitFor(); // brebis qui allaite : 3 % de 45 kg
    await share.getByText('≈ 435 g / jour').waitFor();   // agneau de 3 mois sous la mère : 2,5 % de 15 kg
    // valeur nutritive du foin : foin de luzerne (repère des tables)
    await fr.getByRole('button', { name: /Valeur nutritive/ }).click();
    await fr.getByRole('combobox', { name: 'Valeur nutritive' }).selectOption({ label: 'Foin de luzerne' });
    await fr.getByText(/^0,65 UFL · 17 % protéines/).waitFor();
    await fr.getByRole('button', { name: 'Utiliser cette valeur' }).click();
    await fr.locator('.fd-nutri-on', { hasText: 'Foin de luzerne' }).waitFor();
    // granulés : 500 g par adulte, 250 g pour les 2 jeunes
    const gr = nd.locator('.fd-row', { hasText: 'Granulé' });
    await gr.locator('summary', { hasText: 'Plus de précision' }).click();
    await gr.getByRole('button', { name: 'Adultes / Jeunes' }).click();
    await gr.getByRole('group', { name: 'Granulé par adulte et par jour' }).locator('output').click();
    await gr.getByRole('textbox', { name: 'Granulé par adulte et par jour' }).fill('500');
    await gr.getByRole('button', { name: 'OK' }).click();
    await gr.getByRole('button', { name: 'pour les 2' }).click();
    await gr.getByRole('group', { name: 'Granulé pour les jeunes, par jour' }).locator('output').click();
    await gr.getByRole('textbox', { name: 'Granulé pour les jeunes, par jour' }).fill('250');
    await gr.getByRole('button', { name: 'OK' }).click();
    await gr.getByText('soit 125 g par jeune').waitFor();
    await gr.getByRole('button', { name: /Valeur nutritive/ }).click();
    await gr.getByRole('combobox', { name: 'Valeur nutritive' }).selectOption({ label: 'Orge' });
    await gr.getByRole('button', { name: 'Utiliser cette valeur' }).click();
    await nd.getByText(/Les 4 bêtes reçoivent/).waitFor();
    await shot(desk, '16f-ration-adultes-jeunes');
    await nd.getByRole('button', { name: 'Enregistrer la ration' }).click();
    await nl.getByRole('button', { name: /Donné/ }).first().waitFor();
    // fiche de l'agneau : sa part estimée, sa mère, l'énergie apportée (le lait complète)
    await desk.goto(`${BASE}/herd/${lambIds[0]}`);
    const rc = desk.locator('.card', { has: desk.getByRole('heading', { name: 'Sa ration du jour (estimée)' }) });
    await rc.locator('.rc-items li', { hasText: 'Foin' }).getByText('≈ 435 g').waitFor();
    await rc.locator('.rc-items li', { hasText: 'Granulé' }).getByText('≈ 125 g').waitFor();
    await rc.getByText('sous la mère').waitFor();
    await rc.getByRole('link', { name: 'MERE-N1' }).waitFor();
    await rc.getByText(/Le lait de sa mère apporte le reste/).waitFor();
    await rc.scrollIntoViewIfNeeded();
    await shot(desk, '16g-fiche-ration-agneau');
    // fiche de la mère : énergie apportée face au besoin estimé
    await desk.goto(`${BASE}/herd/${damIds[0]}`);
    const rm = desk.locator('.card', { has: desk.getByRole('heading', { name: 'Sa ration du jour (estimée)' }) });
    await rm.getByText('allaite 1 petit(s)').waitFor();
    await rm.locator('.rc-cover').getByText(/\d+ %/).waitFor();
    await rm.getByText(/du besoin estimé/).waitFor();
    await rm.scrollIntoViewIfNeeded();
    await shot(desk, '16h-fiche-ration-mere');
    // brebis gestante (jumeaux, 6 dernières semaines) : le supplément de gestation entre dans le besoin
    const gl = (await post(`/farms/${farmId}/lots`, { name: 'Gestantes E2E' })).body;
    const gx = (await post(`/farms/${farmId}/animals`, { internal_id: `GEST-${RUN}`, sex: 'F', birth_date: '2022-01-01', breed_code: 'BLACKBELLY', lot_id: gl.id })).body;
    await post(`/farms/${farmId}/animals/${gx.id}/weighings`, { date: day0, weight_kg: 45 });
    await put(`/farms/${farmId}/feeding/plans/${gl.id}`, { items: [{ food: 'hay', label: 'Foin', qty: 1.2, split: 'lot', nutri: { ref: 'HAY', ms: 85, ufl: 0.65, mat: 100 } }] });
    const ago2 = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    await post(`/farms/${farmId}/repro`, { ewe_id: gx.id, type: 'mating', date: ago2(122), end_date: ago2(118) });
    await post(`/farms/${farmId}/repro`, { ewe_id: gx.id, type: 'pregnancy_check', date: ago2(60), result: 'positive:2' });
    await desk.goto(`${BASE}/herd/${gx.id}`);
    const rg = desk.locator('.card', { has: desk.getByRole('heading', { name: 'Sa ration du jour (estimée)' }) });
    await rg.getByText('Gestante · 6 dernières semaines · 2 agneau(x)').waitFor();
    await rg.getByText(/Besoin de gestation ajouté/).waitFor();
    await rg.scrollIntoViewIfNeeded();
    await shot(desk, '16h1-fiche-ration-gestante');
    // depuis la fiche : changer de lot / parcelle ; une parcelle libre reçoit un nouveau lot au pré
    const pz = `Savane ${RUN}`;
    const pzId = (await post(`/farms/${farmId}/parcels`, { name: pz, area_ha: 1.2, occupation: 'free' })).body.id;
    await desk.getByRole('button', { name: 'Changer de lot (actuellement Gestantes E2E)' }).click();
    const lp = desk.getByRole('dialog');
    await lp.getByRole('button', { name: `${pz} : créer un lot ici` }).click();
    await lp.getByText(`Un lot « ${pz} » sera créé`).waitFor();
    await shot(desk, '16h2-changer-lot-parcelle');
    await lp.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await desk.getByRole('button', { name: `Changer de lot (actuellement ${pz})` }).waitFor();
    await rg.getByText(`Au pâturage avec le lot ${pz}`).waitFor();
    // Alimentation : ajouter des animaux à un lot depuis sa carte
    await desk.goto(`${BASE}/feeding`);
    await desk.getByRole('button', { name: 'Autres actions — Nursery E2E' }).click();
    await desk.getByRole('dialog', { name: 'Nursery E2E' }).getByRole('button', { name: /Ajouter des animaux/ }).click();
    const ad = desk.getByRole('dialog');
    await ad.getByRole('searchbox').fill(`GEST-${RUN}`);
    await ad.locator('.lp-row', { hasText: `GEST-${RUN}` }).locator('input').check();
    await shot(desk, '16h3-ajouter-animaux-lot');
    await ad.getByRole('button', { name: /Ajouter 1 animal\(aux\) à Nursery E2E/ }).click();
    await desk.locator('.fd-lot', { hasText: 'Nursery E2E' }).getByText('5 têtes').waitFor();
    await patchApi(`/farms/${farmId}/animals/lot`, { ids: [gx.id], lot_id: gl.id });
    // remise en état pour la suite (une seule parcelle au pâturage dans la scène)
    await put(`/farms/${farmId}/parcels/${pzId}`, { name: pz, area_ha: 1.2, notes: null, occupation: 'free', lot_id: null });
    // ---------- Poids, race et protocole du vétérinaire ----------
    const d30 = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    await post(`/farms/${farmId}/animals/${lambIds[0]}/weighings`, { date: d30, weight_kg: 12.5 });
    await desk.goto(`${BASE}/herd/${lambIds[0]}`);
    const wt = desk.locator('.card', { has: desk.getByRole('heading', { name: 'Tendance de poids' }) });
    await wt.getByText('83 g/j').waitFor();
    await wt.getByText(/Sous la mère : le lait complète/).waitFor();
    await wt.getByRole('img', { name: /Pesées de l’animal/ }).waitFor();
    await wt.scrollIntoViewIfNeeded();
    await shot(desk, '16i-tendance-poids');
    if (await wt.getByRole('button', { name: 'Demander un protocole' }).isDisabled()) throw new Error('demande de protocole indisponible');
    await wt.getByRole('link', { name: 'Repères de la race' }).click();
    await desk.waitForURL(/\/feeding\/races$/);
    await desk.locator('.br-table tr', { hasText: 'Blackbelly' }).getByText('≈ 40 kg').waitFor();
    await desk.getByRole('button', { name: 'Agneau' }).click();
    await desk.locator('.br-table tr', { hasText: 'Martinik' }).getByText('150–180 g/j').waitFor();
    if (await desk.locator('.br-table button', { hasText: 'Modifier' }).count()) throw new Error('l’éleveur ne doit pas modifier les repères');
    await shot(desk, '16j-reperes-race');
    // sans vétérinaire « Alimentation », la demande est refusée ; on lui ouvre l'accès
    const k = await post(`/farms/${farmId}/vet-access/code`, { scopes: ['herd', 'feeding'], hours: 24 });
    await vetP.evaluate(async (code) => { await fetch('/api/vet/redeem', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'carnet' }, body: JSON.stringify({ code }) }); }, k.body.code);
    await desk.goto(`${BASE}/herd/${lambIds[0]}`);
    await wt.getByRole('button', { name: 'Demander un protocole' }).click();
    const rq = desk.getByRole('dialog');
    await rq.getByRole('button', { name: 'Tout un lot' }).click();
    await rq.getByLabel(/^Lot/).selectOption({ label: 'Nursery E2E' });
    await rq.getByLabel(/^Message au vétérinaire/).fill('Agneaux à finir avant la vente.');
    await rq.getByRole('button', { name: 'Envoyer la demande' }).click();
    await rq.getByText('Demande envoyée à votre vétérinaire.').waitFor();
    await rq.getByRole('button', { name: 'Fermer' }).last().click();
    // le vétérinaire rédige et signe le protocole
    await vetP.setViewportSize({ width: 390, height: 860 });
    await vetP.goto(`${BASE}/feeding`);
    await vetP.getByRole('link', { name: 'Rédiger le protocole' }).click();
    await expectText(vetP, 'Agneaux à finir avant la vente.');
    await vetP.locator('.pr-step').first().getByLabel('Nom de l’étape').fill('Transition');
    await vetP.getByRole('textbox', { name: 'kg par tête et par jour', exact: true }).first().fill('0.6');
    await vetP.getByRole('button', { name: 'Ajouter une étape' }).click();
    const s1 = vetP.locator('.pr-step').first();
    await s1.getByRole('textbox', { name: 'à', exact: true }).fill('3');
    const s2 = vetP.locator('.pr-step').nth(1);
    await s2.getByRole('textbox', { name: 'Semaine', exact: true }).fill('4');
    await s2.getByLabel('Nom de l’étape').fill('Finition');
    await s2.getByRole('combobox', { name: 'Aliment', exact: true }).selectOption({ label: 'Granulé' });
    await s2.getByRole('textbox', { name: 'kg par tête et par jour', exact: true }).fill('0.2');
    await s2.getByRole('textbox', { name: 'jusqu’à (kg/j)' }).fill('0.4');
    await vetP.getByLabel(/Poids visé/).fill('28');
    await shot(vetP, '16k-protocole-redaction');
    await vetP.getByRole('button', { name: 'Signer et envoyer à l’éleveur' }).click();
    await vetP.waitForURL(/\/feeding\/protocoles\/[0-9a-f-]{36}$/);
    await expectText(vetP, 'Protocole signé par Dr Marie Laurent (n° 27345)');
    // l'éleveur suit le protocole et l'applique au lot
    await desk.goto(`${BASE}/feeding`);
    await desk.locator('.pr-row', { hasText: 'Nursery E2E' }).click();
    await expectText(desk, 'Semaine 1 sur 8');
    await expectText(desk, 'Foin 0,6 kg');
    await desk.getByRole('button', { name: 'Appliquer cette ration au lot Nursery E2E' }).click();
    await expectText(desk, 'Cette ration remplace la ration habituelle du lot.');
    await shot(desk, '16l-protocole-suivi');
    await desk.goto(`${BASE}/feeding`);
    await desk.locator('.fd-lot', { hasText: 'Nursery E2E' }).getByText(/Foin/).first().waitFor();
  }
  await desk.setViewportSize({ width: 1366, height: 900 });
  log('Ration par adulte et par jeune : foin pour tout le lot partagé selon l’appétit (brebis qui allaite / agneau sous la mère), granulés 500 g par adulte et 250 g pour les 2 jeunes, valeur nutritive (foin de luzerne, orge) ; fiche de l’agneau et de la mère ; tendance de poids (83 g/j), repères de la race, demande de protocole, protocole rédigé et signé par le vétérinaire, appliqué au lot');

  // ---------- Fiche de cession : vente puis fiche pour l'acheteur depuis le registre et la fiche ----------
  await desk.setViewportSize({ width: 390, height: 860 });
  const a107 = await desk.evaluate(async (fid) => (await (await fetch(`/api/farms/${fid}/animals?q=0107`, { credentials: 'same-origin' })).json())[0], farmId);
  await desk.goto(`${BASE}/herd/sortie?ids=${a107.id}`);
  await desk.getByRole('button', { name: 'Vendue pour l’élevage' }).click();
  await desk.getByRole('textbox', { name: /^Acheteur/ }).fill('GAEC des Mornes');
  await desk.getByRole('button', { name: /Enregistrer la sortie/ }).click();
  await desk.waitForURL(/\/herd(\?|$)/);
  await desk.goto(`${BASE}/registre`);
  await desk.locator('.rg-mv', { hasText: 'GAEC des Mornes' }).click();
  await desk.getByRole('button', { name: /Fiche pour l’acheteur/ }).click();
  const csd = desk.getByRole('dialog');
  if ((await csd.getByLabel('Acheteur', { exact: true }).inputValue()) !== 'GAEC des Mornes') throw new Error('l’acheteur doit être repris de la sortie');
  if (await csd.getByLabel(/Prix de vente/).isChecked()) throw new Error('le prix doit rester privé par défaut');
  await csd.getByLabel(/Message pour l’acheteur/).fill('Brebis calme.');
  await shot(desk, '17a-fiche-cession-choix');
  const [cpdf] = await Promise.all([desk.waitForEvent('download'), csd.getByRole('button', { name: /PDF/ }).click()]);
  if (!/^fiche-cession-.*0107\.pdf$/.test(cpdf.suggestedFilename())) throw new Error('nom de la fiche de cession : ' + cpdf.suggestedFilename());
  const head = (await import('node:fs')).readFileSync(await cpdf.path()).subarray(0, 4).toString();
  if (head !== '%PDF') throw new Error('la fiche de cession doit être un PDF');
  await csd.getByRole('button', { name: 'Fermer' }).click();
  await desk.goto(`${BASE}/herd/${a107.id}`);
  await desk.locator('.cs-cta').waitFor();
  if (await desk.getByRole('button', { name: 'Nouvelle pesée' }).count()) throw new Error('un animal vendu ne doit plus proposer « Nouvelle pesée »');
  await shot(desk, '17b-fiche-cession-animal');
  await desk.setViewportSize({ width: 1366, height: 900 });
  log('Fiche de cession : vente enregistrée, fiche pour l’acheteur ouverte depuis le registre (acheteur repris, prix privé par défaut), PDF téléchargé ; bouton sur la fiche de l’animal');

  // ---------- Concours des jeunes : inscription, suivi, fiche complète, contrôles, publication ----------
  const dayIso = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const contest = await adminPost('/admin/contests', { name: `Concours des jeunes ${RUN}`, species: 'ovine', birth_from: dayIso(-200), birth_to: dayIso(0), close_date: dayIso(30) });
  if (contest.status !== 200) throw new Error('concours non créé : ' + JSON.stringify(contest));
  const kid = contest.body.id;
  const lambC = (await post(`/farms/${farmId}/animals`, { internal_id: `PERLE-${RUN.slice(-4)}`, name: 'Perle-2027-2', sex: 'M', birth_date: dayIso(-8), breed_code: 'BLACKBELLY', birth: { litter_size: 2, birth_weight_kg: 4.1 } })).body;
  if (!lambC.id) throw new Error('agneau non créé : ' + JSON.stringify(lambC));
  await desk.setViewportSize({ width: 390, height: 860 });
  await desk.goto(`${BASE}/herd/${lambC.id}`);
  await expectText(desk, `Concours des jeunes ${RUN}`);
  const cc = desk.locator('.ct-card', { hasText: `Concours des jeunes ${RUN}` });
  await cc.getByText('Ovin · Mâle · Naissance double').waitFor();
  await shot(desk, '18a-concours-inscription');
  if (!(await cc.getByRole('button', { name: /Inscrire au concours/ }).isDisabled())) throw new Error('inscription possible sans l’accord de l’éleveur');
  await cc.getByLabel(/J’accepte que l’organisateur du concours/).check();
  await cc.getByRole('button', { name: /Inscrire au concours/ }).click();
  await expectText(desk, 'Croissance depuis la naissance');
  await expectText(desk, 'Le classement reste caché');
  // 85 jours plus tard (dates décalées en base, dans le contexte RLS de l'éleveur)
  await asUser(FARMER.email, 'update animals set birth_date = birth_date - 85 where id = $1', [lambC.id]);
  await asUser(FARMER.email, 'update contest_entries set entry_birth_date = entry_birth_date - 85 where animal_id = $1', [lambC.id]);
  const jpg = await desk.screenshot({ type: 'jpeg', quality: 60, clip: { x: 0, y: 0, width: 240, height: 180 } });
  const jpgB64 = jpg.toString('base64');
  await desk.reload();
  await desk.locator('input[aria-label="Prendre la photo"]').setInputFiles({ name: 'naissance.jpg', mimeType: 'image/jpeg', buffer: jpg });
  await desk.getByText('Photo de naissance à ajouter').waitFor({ state: 'detached' });
  for (const [d, kg] of [[-63, 13.2], [-33, 22.4]]) {
    const w = (await post(`/farms/${farmId}/animals/${lambC.id}/weighings`, { date: dayIso(d), weight_kg: kg, confirm: true, diet: d === -63 ? ['milk', 'concentrate'] : ['milk', 'concentrate', 'hay'] })).body;
    const ph = (await post(`/farms/${farmId}/weighings/${w.id}/photo`, { name: 'p.jpg', mime: 'image/jpeg', data_base64: jpgB64 })).body;
    if (!ph.file_id) throw new Error('photo de pesée refusée : ' + JSON.stringify(ph));
  }
  // pesée J90 depuis la fiche : photo et alimentation demandées
  await desk.reload();
  await desk.getByRole('button', { name: 'Nouvelle pesée', exact: true }).click();
  const wd = desk.getByRole('dialog');
  await wd.getByText('Concours : photo et alimentation').waitFor();
  await wd.locator('input[aria-label="Photo de l’agneau"]').setInputFiles({ name: 'j90.jpg', mimeType: 'image/jpeg', buffer: jpg });
  await wd.getByRole('button', { name: /Photo prête/ }).waitFor();
  for (const k of ['🌾 Grain, granulés', '🌿 Foin', 'Sevré']) await wd.getByRole('button', { name: k }).click();
  await wd.getByLabel('Poids (kg)').first().fill('33,5');
  await shot(desk, '18b-concours-pesee-photo');
  await wd.getByRole('button', { name: /Enregistrer la pesée/ }).click();
  await expectText(desk, 'Pesée enregistrée');
  await wd.getByRole('button', { name: 'Fermer' }).click();
  // vermifuge J45 avec n° de lot et photo du produit
  const tr = (await post(`/farms/${farmId}/health/treatments`, { decided_by: 'farmer', date: dayIso(-48), product: 'Cydectine 0,1 % solution orale pour ovins', kg_per_ml: 5, delivery: 'prescription', prescription_ref: 'ORD-27',
    product_lot: 'L24-118', animals: [{ animal_id: lambC.id, weight_kg: 16 }], declaration_accepted: true, declaration_version: '2026-12-v1' })).body;
  await post(`/farms/${farmId}/health/batches/${tr.batch_id}/product`, { photo: { name: 'flacon.jpg', mime: 'image/jpeg', data_base64: jpgB64 } });
  await desk.reload();
  await expectText(desk, '(J45) ✓');
  await expectText(desk, '316 g/j');
  await cc.scrollIntoViewIfNeeded();
  await shot(desk, '18c-concours-suivi-eleveur');
  // l'organisateur : classement en direct, fiche complète, validateurs
  const addVal = await adminPost(`/admin/contests/${kid}/validators`, { email: VET.email, kind: 'vet' });
  if (addVal.status !== 200) throw new Error('validateur non ajouté : ' + JSON.stringify(addVal));
  await admin.goto(`${BASE}/admin/concours/${kid}`);
  await expectText(admin, 'Perle-2027-2');
  await expectText(admin, 'pesée à contrôler');
  if (!(await admin.getByRole('button', { name: /Publier les résultats/ }).isDisabled())) throw new Error('publication possible sans contrôle');
  await shot(admin, '18d-concours-admin-classement');
  await admin.getByRole('link', { name: /Perle-2027-2/ }).click();
  await expectText(admin, 'Cydectine');
  await expectText(admin, 'lot L24-118');
  await admin.locator('.ct-thumbs img').first().waitFor();
  if ((await admin.locator('.ct-thumbs img').count()) < 5) throw new Error('photos manquantes dans la fiche');
  await expectText(admin, '🌾 Grain, granulés dès J30');
  await shot(admin, '18e-concours-admin-fiche');
  // le vétérinaire du concours : pesée de contrôle puis contrôle santé
  const sign = async (pg) => { await pg.locator('.sigpad').last().scrollIntoViewIfNeeded(); const box = await pg.locator('.sigpad').last().boundingBox(); await pg.mouse.move(box.x + 20, box.y + 30); await pg.mouse.down(); await pg.mouse.move(box.x + 120, box.y + 50, { steps: 8 }); await pg.mouse.move(box.x + 200, box.y + 20, { steps: 8 }); await pg.mouse.up(); };
  await vetP.goto(`${BASE}/concours`);
  await expectText(vetP, `Contrôles à faire — Concours des jeunes ${RUN}`);
  await vetP.getByRole('button', { name: /Pesée de contrôle/ }).click();
  const cd = vetP.getByRole('dialog');
  await cd.getByLabel('Poids (kg)').fill('33.2');
  await cd.getByLabel(/Boucle vérifiée/).check();
  await cd.locator('input[aria-label="Photo du contrôle"]').setInputFiles({ name: 'ctrl.jpg', mimeType: 'image/jpeg', buffer: jpg });
  await cd.getByRole('button', { name: /Photo prête/ }).waitFor();
  await sign(vetP);
  await shot(vetP, '18f-concours-pesee-controle');
  await cd.getByRole('button', { name: /Valider la pesée/ }).click();
  await cd.waitFor({ state: 'detached' });
  await vetP.getByRole('button', { name: /Contrôle santé/ }).click();
  const hd = vetP.getByRole('dialog');
  await hd.getByLabel('FAMACHA (1–5)').fill('2');
  await hd.getByLabel('État corporel (1–5)').fill('3.5');
  for (const z of ['État général', 'Yeux, muqueuses', 'Parasites', 'Aplombs, pattes']) await hd.locator('.ct-zones > div', { hasText: z }).getByRole('button', { name: 'Normal', exact: true }).click();
  await hd.getByLabel('Animal en bonne santé').check();
  await sign(vetP);
  await shot(vetP, '18g-concours-controle-sante');
  await hd.getByRole('button', { name: /Valider le contrôle santé/ }).click();
  await hd.waitFor({ state: 'detached' });
  // publication puis résultats visibles par l'éleveur
  await admin.goto(`${BASE}/admin/concours/${kid}`);
  await expectText(admin, 'bonne santé');
  admin.once('dialog', (dlg) => dlg.accept());
  await admin.getByRole('button', { name: /Publier les résultats/ }).click();
  await expectText(admin, 'Résultats publiés le');
  await desk.goto(`${BASE}/concours`);
  await expectText(desk, 'Perle-2027-2 · vous');
  await shot(desk, '18h-concours-resultats');
  await desk.setViewportSize({ width: 1366, height: 900 });
  log('Concours des jeunes : inscription depuis la fiche (accord de l’éleveur), pesées avec photo et alimentation, vermifuge avec lot et photo, classement caché à l’éleveur, fiche complète pour l’organisateur, pesée de contrôle et contrôle santé par le vétérinaire, publication');

  // ---------- Bandeau d'annonces : message de l'administrateur, météo de la zone, partenaires ----------
  const adminDel = (path) => admin.evaluate(async (p) => (await fetch('/api' + p, { method: 'DELETE', credentials: 'same-origin', headers: { 'x-requested-with': 'carnet' } })).status, path);
  await admin.goto(`${BASE}/admin`);
  await admin.getByRole('tab', { name: 'Bandeau' }).click();
  await admin.getByRole('button', { name: '＋ Ajouter un message' }).click();
  await admin.getByLabel('Texte').fill(`🏆 Concours des jeunes ${RUN} : inscrivez vos agneaux`);
  await admin.getByLabel('Lien (facultatif)').selectOption({ label: 'Page Concours' });
  await admin.getByLabel('Fin (facultatif)').fill(dayIso(30));
  await admin.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expectText(admin, `Concours des jeunes ${RUN} : inscrivez vos agneaux`);
  const partner = (await adminPost('/admin/ticker/partners', { name: `Coopérative ${RUN.slice(-4)}`, url: 'https://exemple.org', logo: { mime: 'image/png', data_base64: PNG1.toString('base64') } })).body;
  await admin.reload(); await admin.getByRole('tab', { name: 'Bandeau' }).click();
  await expectText(admin, `Coopérative ${RUN.slice(-4)}`);
  await shot(admin, '19a-admin-bandeau');
  await deskCtx.grantPermissions(['geolocation'], { origin: BASE });
  await deskCtx.setGeolocation({ latitude: 14.6161, longitude: -61.0588 });
  await desk.setViewportSize({ width: 390, height: 860 });
  await desk.goto(`${BASE}/`);
  const tkr = desk.locator('.hero .tk');
  await tkr.waitFor();
  await tkr.getByText(`Concours des jeunes ${RUN}`).first().waitFor();
  await tkr.getByText('Météo · ma zone').first().waitFor({ timeout: 10000 });
  await tkr.getByText('Alerte pluie demain').first().waitFor();
  await tkr.getByText(`Coopérative ${RUN.slice(-4)}`).first().waitFor();
  // scène du troupeau à la place du fond uni : aucun lot au pré (le lot est rentré) → tous en box, un dessin par animal
  const scene = desk.locator('[data-testid=herd-scene]');
  await scene.locator('.sc-sp').first().waitFor();
  const sc = await scene.evaluate((e) => ({ mode: e.dataset.mode, phase: e.dataset.phase, n: e.querySelectorAll('.sc-sp').length }));
  const nAct = (await asUser(FARMER.email, `select count(*)::int n from animals a join memberships m on m.farm_id = a.farm_id join users u on u.id = m.user_id where u.email = $1 and a.status = 'active'`, [FARMER.email])).rows[0].n;
  if (sc.mode !== 'barn' || sc.n !== Math.min(nAct, 16) || !['dawn', 'day', 'dusk', 'night'].includes(sc.phase)) throw new Error('scène du troupeau : ' + JSON.stringify(sc) + ' / ' + nAct);
  // plusieurs lots en bergerie : une case par lot (sinon « En box · N »)
  await scene.locator('.sc-penlbl').or(scene.getByText(/En box · \d+/)).first().waitFor();
  await desk.getByText(/Scène du troupeau : 0 au pré/).waitFor({ state: 'attached' });
  // stock saisi dans la rubrique Stocks : quantité affichée dans le grenier de la bergerie
  const hayItems = (await asUser(FARMER.email, `select count(*)::int n from stock_items s join memberships m on m.farm_id = s.farm_id join users u on u.id = m.user_id where u.email = $1 and s.active and s.category = 'hay'`, [FARMER.email])).rows[0].n;
  if (hayItems) await scene.locator('.sc-stag', { hasText: '🌾' }).waitFor();
  // litière : fiche ouverte depuis l'accueil, paillage enregistré → litière propre, étincelles dans la scène
  await desk.locator('.litter-cta').click();
  await desk.locator('.litter-sheet').getByText('Risques d’une litière sale').waitFor();
  await desk.locator('.litter-sheet').getByText('Part de chaque animal').waitFor();
  await desk.getByRole('button', { name: /J’ai paillé/ }).click();
  await desk.locator('.litter-sheet').waitFor({ state: 'detached' });
  await desk.locator('.litter-cta', { hasText: 'Propre (0 %)' }).waitFor();
  await scene.locator('.sc-litter.clean').waitFor();
  if (!(await scene.evaluate((e) => e.classList.contains('cleaned')))) throw new Error('pas d’étincelles après le nettoyage');
  if (await desk.evaluate(() => getComputedStyle(document.querySelector('.tk-run')).animationName) !== 'tk-scroll') throw new Error('le bandeau ne défile pas');
  await desk.waitForTimeout(600);
  await shot(desk, '19b-accueil-bandeau');
  for (const k of ['c', 'd', 'e']) { await desk.waitForTimeout(5000); await desk.locator('.hero').screenshot({ path: `${SCREENS}/19${k}-bandeau-defile.png` }); }
  await tkr.locator('.tk-seq').first().getByRole('link', { name: new RegExp(`Concours des jeunes ${RUN}`) }).evaluate((el) => el.click());
  await desk.waitForURL(/\/concours$/);
  // animations réduites : une annonce à la fois, sans défilement
  await desk.emulateMedia({ reducedMotion: 'reduce' });
  await desk.goto(`${BASE}/`); await desk.locator('.hero .tk-rot').waitFor();
  if (await desk.locator('.hero .tk-run').count()) throw new Error('défilement malgré « réduire les animations »');
  if (await desk.locator('.sc .hs .body').first().evaluate((e) => getComputedStyle(e).animationName) !== 'none') throw new Error('scène animée malgré « réduire les animations »');
  await desk.emulateMedia({ reducedMotion: null });
  await desk.setViewportSize({ width: 1366, height: 900 });
  const msgs = (await admin.evaluate(async () => (await fetch('/api/admin/ticker', { credentials: 'same-origin' })).json())).messages;
  for (const m of msgs.filter((x) => x.text.includes(RUN))) await adminDel(`/admin/ticker/messages/${m.id}`);
  await adminDel(`/admin/ticker/partners/${partner.id}`);
  log('Bandeau d’annonces : message créé par l’administrateur (lien vers le concours), météo de la zone de l’éleveur avec alerte pluie, partenaire avec logo ; défilement, clic vers le concours, mode « animations réduites » ; scène du troupeau (en box, un dessin par animal, foin du grenier)');

  // ---------- Bouton retour (application installée) : rubriques non empilées, double appui pour quitter ----------
  await desk.setViewportSize({ width: 390, height: 860 });
  await desk.evaluate(() => localStorage.setItem('carnet.force_standalone', '1'));
  await desk.goto(`${BASE}/`); await desk.locator('.hero').waitFor();
  const navTo = async (name) => { await desk.getByRole('link', { name, exact: true }).filter({ visible: true }).first().click(); };
  await navTo('Mon cheptel'); await desk.waitForURL(/\/herd$/);
  await desk.getByRole('link').filter({ visible: true }).filter({ hasText: /Bélier 1/ }).first().click(); await desk.waitForURL(/\/herd\/[0-9a-f-]{36}$/);
  await desk.goBack(); await desk.waitForURL(/\/herd$/);
  await navTo('Registre'); await desk.waitForURL(/\/registre$/);
  await navTo('Alimentation'); await desk.waitForURL(/\/feeding$/);
  await desk.goBack(); await desk.waitForURL((u) => new URL(u).pathname === '/');
  await desk.locator('.hero').waitFor();
  await desk.waitForFunction(() => history.state?.exitGuard === true);
  await desk.goBack();
  await expectText(desk, 'Appuyez encore sur retour pour quitter');
  await desk.waitForFunction(() => history.state?.idx === 0 && location.pathname === '/');
  await shot(desk, '20a-retour-quitter');
  // sans second appui : message retiré, garde remise
  await desk.waitForFunction(() => history.state?.exitGuard === true && !document.querySelector('.exit-toast'), null, { timeout: 6000 });
  await desk.evaluate(() => localStorage.removeItem('carnet.force_standalone'));
  await desk.setViewportSize({ width: 1366, height: 900 });
  log('Bouton retour : d’une rubrique à l’autre, « retour » ramène à l’accueil ; sur l’accueil, « Appuyez encore une fois pour quitter », puis le second appui ferme l’application');

  // ---------- Mes comptes : tableau de bord économique ----------
  await desk.setViewportSize({ width: 390, height: 860 });
  await desk.goto(`${BASE}/comptes`);
  await desk.locator('.fi-hero').waitFor();
  await desk.getByRole('button', { name: '＋ Dépense / recette' }).click();
  await desk.getByLabel('Montant TTC').fill('85');
  await desk.getByRole('button', { name: 'Santé & vétérinaire' }).click();
  await desk.getByLabel('Fournisseur').fill('Clinique du Lamentin');
  await desk.getByLabel('Libellé').fill(`Visite vétérinaire ${RUN}`);
  await desk.getByLabel('Dont TVA (facultatif)').fill('6.68');
  // facture : photo directe ou image de la galerie (sans « capture »)
  if (await desk.locator('.fi-photo input[capture]').count() !== 1) throw new Error('bouton « Prendre une photo » absent');
  await desk.locator('.fi-photo', { hasText: 'Choisir dans la galerie' }).locator('input:not([capture])').setInputFiles({ name: 'facture.png', mimeType: 'image/png', buffer: PNG1 });
  await expectText(desk, 'Facture jointe');
  await desk.locator('.fi-photo').first().scrollIntoViewIfNeeded();
  await desk.screenshot({ path: `${SCREENS}/21b-comptes-saisie.png` });
  await desk.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expectText(desk, `Visite vétérinaire ${RUN}`);
  await desk.locator('.fi-cat', { hasText: 'Santé & vétérinaire' }).first().click();
  await desk.locator('.fi-ops').first().waitFor();
  await shot(desk, '21a-comptes');
  const exp = await desk.evaluate(async (fid) => { const today = new Date().toISOString().slice(0, 10); const y = today.slice(0, 4);
    const r = await fetch(`/api/farms/${fid}/finance/export.csv?from=${y}-01-01&to=${y}-12-31`); const p = await fetch(`/api/farms/${fid}/finance/export.pdf?from=${y}-01-01&to=${y}-12-31`);
    return [r.status, (await r.text()).includes('Visite vétérinaire'), p.status]; }, farmId);
  if (!(await desk.locator('.fi-receipt').count())) throw new Error('facture non jointe à la dépense');
  if (exp[0] !== 200 || !exp[1] || exp[2] !== 200) throw new Error('export des comptes : ' + JSON.stringify(exp));
  await desk.setViewportSize({ width: 1366, height: 900 });
  log('Mes comptes : résultat de l’année, dépense saisie (poste, fournisseur, TVA), détail par poste, exports tableur et PDF');

  // ---------- L'argent par lot : marge d'un lot, rapport d'un animal vendu, objectifs ----------
  {
    const ago = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const lotName = `Engraissement ${RUN}`;
    const lot = (await post(`/farms/${farmId}/lots`, { name: lotName })).body;
    const ag1 = (await mk(`AGN-A-${RUN}`, 'M', { birth_date: ago(200), lot_id: lot.id })).body;
    const ag2 = (await mk(`AGN-B-${RUN}`, 'M', { birth_date: ago(200), lot_id: lot.id })).body;
    for (const a of [ag1, ag2]) {
      await post(`/farms/${farmId}/animals/${a.id}/weighings`, { date: ago(60), weight_kg: 22 });
      await post(`/farms/${farmId}/animals/${a.id}/weighings`, { date: ago(4), weight_kg: 33 });
    }
    // 100 € d'aliment donné au lot, les deux agneaux présents : 50 € chacun
    await post(`/farms/${farmId}/feeding`, { lot_id: lot.id, feed: 'Granulés', quantity_kg: 80, start_date: ago(3), end_date: ago(3), cost_eur: 100 });
    await post(`/farms/${farmId}/animals/exit`, { ids: [ag1.id], kind: 'sale_slaughter', date: ago(2), buyer: 'Boucherie', price: 210 });
    await desk.setViewportSize({ width: 390, height: 860 });
    await desk.goto(`${BASE}/comptes`);
    await desk.getByRole('tab', { name: 'Par lot' }).click();
    const lotCard = desk.locator('.mg-lot', { hasText: lotName });
    await lotCard.getByText('+110 €').waitFor();
    await shot(desk, '21c-argent-par-lot');
    await lotCard.click();
    await desk.getByRole('tab', { name: 'Animaux vendus · 1' }).waitFor();
    await desk.locator('.mg-wf-total', { hasText: '+160 €' }).waitFor();
    await desk.locator('.mg-present', { hasText: 'Encore dans le lot : 1' }).waitFor();
    await shot(desk, '21d-marge-du-lot');
    await desk.getByRole('tab', { name: 'Tout le lot' }).click();
    await desk.locator('.mg-wf-total', { hasText: '+110 €' }).waitFor();
    await desk.getByRole('tab', { name: 'Animaux vendus · 1' }).click();
    await desk.locator('.mg-row', { hasText: `AGN-A-${RUN}` }).click();
    await desk.getByRole('tab', { name: 'Rapport' }).waitFor();
    await desk.locator('.mg-wf-total', { hasText: '+160 €' }).waitFor();
    await expectText(desk, '33 kg · 6,36 € le kg · Boucherie');
    await shot(desk, '21e-rapport-animal-vendu');
    // l'agneau encore présent change de lot : le changement est retenu pour la suite
    await desk.request.fetch(`${BASE}/api/farms/${farmId}/animals/lot`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-requested-with': 'carnet' }, data: JSON.stringify({ ids: [ag2.id], lot_id: null }) });
    await desk.goto(`${BASE}/analytics?tab=goals`);
    await desk.locator('.mg-hero').waitFor();
    await desk.getByRole('link', { name: 'Régler' }).click();
    const gMargin = desk.locator('.pm-crit', { hasText: 'Marge par animal vendu' });
    await gMargin.getByRole('button', { name: 'Plus' }).click();
    await gMargin.locator('output', { hasText: '160 €' }).waitFor();
    const gFarm = desk.locator('.pm-crit', { hasText: 'Marge de tout l’élevage' });
    await gFarm.getByRole('switch').check();
    await shot(desk, '21f-regler-objectifs');
    await desk.getByRole('button', { name: /Enregistrer · 7 objectif/ }).click();
    await desk.getByRole('tab', { name: 'Objectifs', selected: true }).waitFor();
    await expectText(desk, 'objectif 160 €');
    await shot(desk, '21g-objectifs');
    const goals = await (await desk.request.get(`${BASE}/api/farms/${farmId}/goals`)).json();
    if (goals.goals.find((g) => g.code === 'margin_per_sold').target !== 160) throw new Error('objectif non enregistré');
    await desk.setViewportSize({ width: 1366, height: 900 });
    await desk.goto(`${BASE}/comptes`);
    await desk.locator(".fi-hero").waitFor();
  }
  log('L’argent par lot : marge du lot (ventes − aliment partagé par jour de présence), animaux vendus et lot entier, rapport de l’agneau vendu comparé au lot, objectifs réglés et suivis');

  // Lire une facture (lecteur de démonstration) : vérification, une ligne au stock, enregistrement
  await desk.setViewportSize({ width: 390, height: 860 });
  await desk.getByRole('button', { name: /Lire une facture/ }).click();
  await expectText(desk, 'Avant la lecture');
  await desk.locator('.inv-pick', { hasText: 'Galerie ou PDF' }).locator('input').setInputFiles({ name: 'facture.png', mimeType: 'image/png', buffer: PNG1 });
  await expectText(desk, 'Vérifiez la facture');
  await expectText(desk, 'Les lignes font bien le total de la facture');
  if (!(await desk.locator('.inv-stock-btn.on').count())) throw new Error('ligne d’aliment non proposée au stock');
  await shot(desk, '21c-facture-verifier');
  await desk.getByRole('button', { name: /^Enregistrer les 3 ligne/ }).click();
  await expectText(desk, 'Facture enregistrée');
  await desk.getByRole('button', { name: 'Voir mes comptes' }).click();
  await desk.getByText('lue sur facture').first().waitFor();
  // relire le justificatif de la visite vétérinaire saisie plus haut : l'opération est complétée
  await desk.getByRole('button', { name: /Relire mes justificatifs \(1\)/ }).click();
  await desk.locator('.modal .fi-op-btn', { hasText: `Visite vétérinaire ${RUN}` }).click();
  await expectText(desk, 'Vérifiez la facture');
  await desk.getByRole('button', { name: /^Enregistrer les/ }).click();
  // même n° que la facture précédente (lecteur de démonstration) : doublon signalé
  await expectText(desk, 'Cette facture est peut-être déjà enregistrée');
  await desk.getByRole('button', { name: 'Enregistrer quand même' }).click();
  await expectText(desk, 'Facture enregistrée');
  await desk.getByRole('button', { name: 'Voir mes comptes' }).click();
  await desk.locator('.fi-hero').waitFor();
  await desk.getByRole('button', { name: /Relire mes justificatifs/ }).waitFor({ state: 'detached', timeout: 5000 }).catch(() => { throw new Error('justificatif toujours à relire'); });
  await desk.setViewportSize({ width: 1366, height: 900 });
  log('Lire une facture : lecture, vérification (total, stock), enregistrement, justificatif relu');

  // ---------- Documents de l'animal et transfert à la vente vers un autre éleveur de l'application ----------
  await desk.setViewportSize({ width: 390, height: 860 });
  const trA = (await post(`/farms/${farmId}/animals`, { internal_id: `TR-${RUN.slice(-5)}`, name: 'Tonnerre', sex: 'M', birth_date: '2024-06-01', breed_code: 'MARTINIK' })).body;
  await desk.goto(`${BASE}/herd/${trA.id}`);
  const tdCard = desk.locator('.td-card'); await tdCard.waitFor();
  await tdCard.getByRole('button', { name: 'Généalogie', exact: true }).click();
  const PDF1 = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
  await tdCard.locator('label', { hasText: 'Fichier PDF' }).locator('input').setInputFiles({ name: 'pedigree.pdf', mimeType: 'application/pdf', buffer: PDF1 });
  await tdCard.locator('.td-item', { hasText: 'Généalogie' }).waitFor();
  await tdCard.getByRole('button', { name: 'Facture', exact: true }).click();
  await tdCard.locator('label', { hasText: 'Galerie' }).locator('input').setInputFiles({ name: 'facture.png', mimeType: 'image/png', buffer: PNG1 });
  await tdCard.locator('.td-item', { hasText: 'aussi dans Mes comptes' }).waitFor();
  await tdCard.scrollIntoViewIfNeeded();
  await desk.screenshot({ path: `${SCREENS}/22a-documents-animal.png` });
  // vente pour l'élevage : l'acheteur utilise l'application
  await desk.goto(`${BASE}/herd/sortie?ids=${trA.id}`);
  await desk.getByRole('button', { name: 'Vendu pour l’élevage' }).click();
  await desk.getByRole('textbox', { name: /^Acheteur/ }).fill('Élevage du François');
  await desk.getByLabel(/^Prix \(€\)/).fill('380');
  await desk.locator('.tr-opt-head input').check();
  await desk.locator('.tr-inc label', { hasText: 'Prix de vente' }).locator('input').check();
  await desk.locator('.tr-opt').scrollIntoViewIfNeeded();
  await desk.screenshot({ path: `${SCREENS}/22b-vente-transfert.png` });
  await desk.getByRole('button', { name: 'Enregistrer la vente et créer le transfert' }).click();
  const codeEl = desk.locator('.tr-code'); await codeEl.waitFor();
  await desk.locator('.tr-qr').waitFor();
  const trCode = (await codeEl.textContent()).replace('-', '');
  await shot(desk, '22c-transfert-code');
  await desk.getByRole('button', { name: 'Terminé' }).click();
  await desk.waitForURL(/\/herd\?f=exited/);
  // l'acheteur ouvre le lien du QR code, voit l'animal et accepte
  await f2.setViewportSize({ width: 390, height: 860 });
  await f2.goto(`${BASE}/transfert/${trCode}`);
  await f2.locator('.tr-banner', { hasText: `Habitation Bellevue ${RUN}` }).waitFor();
  await expectText(f2, 'prix : 380');
  await shot(f2, '22d-transfert-acheteur');
  await f2.getByRole('button', { name: /Accepter/ }).click();
  await f2.waitForURL(/\/herd\/[0-9a-f-]{36}$/);
  await f2.locator('.td-item', { hasText: 'reçu par transfert' }).first().waitFor();
  await expectText(f2, 'Tonnerre');
  await shot(f2, '22e-animal-recu');
  // chez le vendeur : l'animal reste vendu, le transfert est marqué repris
  await desk.goto(`${BASE}/herd/${trA.id}`);
  await expectText(desk, 'Repris par l’acheteur');
  await f2.setViewportSize({ width: 1180, height: 820 });
  await desk.setViewportSize({ width: 1366, height: 900 });
  log('Documents de l’animal (généalogie en PDF, facture depuis la galerie) ; vente avec transfert : code + QR, l’acheteur accepte, l’animal arrive avec ses documents ; chez le vendeur il reste vendu');

  // ---------- Aucune page ne doit déborder horizontalement sur un petit téléphone ----------
  await desk.setViewportSize({ width: 360, height: 740 });
  const overflowing = [];
  for (const path of ['/', '/herd', '/herd?f=exited', `/herd/${b1.id}`, '/herd/new', '/herd/new?full=1', `/herd/sortie?ids=${b1.id}`, '/weigh', '/analytics', '/feeding', '/stock', '/boutique', '/health', '/repro', '/repro?tab=test', '/repro?tab=carrieres', '/repro/lutte', '/repro/mise-bas', '/repro/echographie', '/repro/journal', '/parcels', '/members', '/collective', '/account', '/notifications', '/installer', '/parasitisme', '/parasitisme/tournee', '/parasitisme/seuils/ovine', '/veterinaire', '/saillies', '/saillies?tab=mine', '/registre', '/concours', '/comptes', '/comptes?vue=lots', '/analytics?tab=goals', '/analytics/objectifs', '/transfert', `/herd/${trA.id}`]) {
    await desk.goto(BASE + path); await desk.waitForTimeout(400);
    const extra = await desk.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (extra > 1) overflowing.push(`${path} (+${extra}px)`);
    if (path === '/herd') await shot(desk, '13f-cheptel-telephone');
    if (path === '/') {
      await shot(desk, '15b-accueil-telephone');
      await desk.locator('.top-search').click(); await desk.getByLabel('Boucle ou nom…').fill('0105'); await desk.locator('.se-acts').waitFor();
      const x = await desk.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (x > 1) overflowing.push(`recherche (+${x}px)`);
      await shot(desk, '15c-recherche-telephone'); await desk.keyboard.press('Escape');
    }
    if (path === '/account') await shot(desk, '15d-compte-affichage');
    if (path === '/herd/new') await shot(desk, '13g-ajout-telephone');
    if (path.startsWith('/herd/sortie')) await shot(desk, '13h-sortie-telephone');
    if (path === '/registre') {
      await shot(desk, '14a-registre-mouvements');
      await desk.getByRole('button', { name: 'Inventaire', exact: true }).click(); await desk.waitForTimeout(400); await shot(desk, '14b-registre-inventaire');
      await desk.getByRole('button', { name: 'Imprimer', exact: true }).click(); await desk.waitForTimeout(200); await shot(desk, '14c-registre-imprimer');
      for (const tab of ['Inventaire', 'Imprimer']) { await desk.getByRole('button', { name: tab, exact: true }).click(); const x = await desk.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (x > 1) overflowing.push(`/registre ${tab} (+${x}px)`); }
    }
  }
  await desk.setViewportSize({ width: 1366, height: 900 });
  if (overflowing.length) throw new Error('Pages qui débordent sur téléphone : ' + overflowing.join(', '));
  log('Aucune page ne déborde horizontalement sur un téléphone de 360 px');

  // langue et taille du texte : réglées dans « Mon compte »
  await desk.goto(`${BASE}/account`);
  await desk.getByRole('button', { name: 'Texte très grand' }).click();
  if ((await desk.evaluate(() => document.documentElement.dataset.text)) !== 'xl') throw new Error('taille du texte non appliquée');
  await desk.getByRole('button', { name: 'Texte normal' }).click();
  await desk.getByRole('button', { name: 'English', exact: true }).click();
  await desk.goto(`${BASE}/herd`);
  await expectText(desk, 'My flock');
  await desk.getByRole('button', { name: 'Table', exact: true }).click();
  await expectText(desk, 'Overall ADG');
  await shot(desk, '08-cheptel-en');
  log('Interface en anglais (catalogue central)');

  // Journal d’audit côté administrateur
  await admin.goto(`${BASE}/admin`);
  await admin.getByRole('tab', { name: 'Paramètres' }).click();
  await expectText(admin, 'Limite de refus de consanguinité');
  await admin.getByRole('tab', { name: 'Journal d’audit' }).click();
  await expectText(admin, 'registration.approve');
  await shot(admin, '09-audit');
  log('Journal d’audit consultable par l’administrateur');

  // Suivi des inscriptions : éleveur qui n’a pas vérifié son adresse
  const lateEmail = `retard-${RUN}@example.org`;
  const reg = await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'carnet' },
    body: JSON.stringify({ email: lateEmail, password: 'Mouton-Retard-2026', first_name: 'Paul', last_name: 'Retard', lang: 'fr' }) });
  if (!reg.ok) throw new Error('inscription impossible : ' + reg.status);
  await admin.goto(`${BASE}/admin`);
  await admin.getByRole('tab', { name: 'Utilisateurs' }).click();
  await admin.getByLabel('Rechercher').fill('retard-' + RUN);
  const row = admin.locator('tr', { hasText: lateEmail });
  await row.getByText('Adresse non vérifiée').waitFor();
  await row.getByText(/Lien envoyé le/).waitFor();
  await row.getByRole('button', { name: 'Renvoyer le lien' }).click();
  await expectText(admin, 'Nouveau lien de vérification envoyé');
  admin.once('dialog', (d) => d.accept('Adresse confirmée par téléphone'));
  await row.getByRole('button', { name: 'Valider l’adresse' }).click();
  await row.getByText('Dossier non commencé').waitFor();
  await shot(admin, '10-suivi-inscriptions');
  const ver = await db.query('select email_verified_at from users where email = $1', [lateEmail]);
  if (!ver.rows[0].email_verified_at) throw new Error('adresse non validée');
  log('Administration : adresse non vérifiée signalée, lien renvoyé, validation manuelle tracée');

  // Exploitation propre de l’administrateur
  await admin.goto(BASE);
  await admin.getByText('À faire aujourd’hui').or(admin.getByRole('button', { name: /Créer mon exploitation/ })).first().waitFor();
  const hasFarm = await admin.getByText('À faire aujourd’hui').count();
  if (!hasFarm) {
    await admin.getByRole('button', { name: /Créer mon exploitation/ }).click();
    await admin.getByLabel(/^Nom ou référence/).fill(`Ferme admin ${RUN}`);
    await admin.getByLabel(/^Localité/).fill('Sainte-Anne');
    await admin.getByRole('button', { name: 'Créer mon exploitation' }).click();
    await expectText(admin, 'À faire aujourd’hui');
  }
  await admin.getByRole('link', { name: /Mon cheptel/ }).first().waitFor();
  await admin.getByRole('link', { name: /Administration/ }).first().waitFor();
  await shot(admin, '11-admin-exploitation');
  log('Administrateur : « Créer mon exploitation » → espace éleveur + administration');
  // Simulateur d'import de foin : dans la boutique, pour l'administrateur seulement
  await admin.goto(`${BASE}/boutique`);
  await admin.getByRole('button', { name: 'Ouvrir le simulateur' }).click();
  {
    const sim = admin.getByRole('dialog', { name: 'Simulateur d’import de foin' });
    const res = sim.getByTestId('hi-result');
    await res.getByText('8 406 €').waitFor(); // 20 pieds, 10 palettes de 750 kg à 324 € TTC
    await res.getByText('Livré en Martinique · 7,5 t · 300 bottes').waitFor();
    await sim.getByRole('radio', { name: '40 pieds' }).click();
    await res.getByText('Livré en Martinique · 15 t · 600 bottes').waitFor();
    await sim.getByLabel('Octroi de mer + régional').fill('5');
    await sim.getByText('Octroi de mer (5 %)').waitFor();
    await sim.getByLabel('Prix du foin local').fill('1.2');
    await res.getByText(/de moins que le foin local \(18\s000\s€ pour le même poids\)/).waitFor();
    await shot(admin, '11b-simulateur-import-foin');
    await sim.getByRole('button', { name: 'Remettre les valeurs par défaut' }).click();
    await res.getByText('Livré en Martinique · 15 t · 600 bottes').waitFor();
    await sim.getByRole('button', { name: 'Fermer' }).click();
  }
  log('Administrateur : simulateur d’import de foin dans la boutique (20 / 40 pieds, octroi de mer, comparaison)');

  // Application installable (PWA) + page d’aide accessible sans compte
  const instCtx = await browser.newContext();
  const inst = await instCtx.newPage(); watch(inst, 'installation');
  await inst.goto(BASE); await inst.waitForTimeout(2000); await inst.reload(); await inst.waitForTimeout(1000);
  const cdp = await instCtx.newCDPSession(inst);
  const ie = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors;
  if (ie.length) throw new Error('Application non installable : ' + JSON.stringify(ie));
  await inst.getByRole('link', { name: /Installer l’application/ }).click();
  await expectText(inst, 'Android (Samsung');
  await expectText(inst, 'iPhone et iPad — Safari');
  await instCtx.close();
  log('Application reconnue installable par Chrome ; bouton et page d’aide à l’installation');

  if (errors.length) throw new Error('Erreurs navigateur :\n' + errors.join('\n'));
  console.log(`\nE2E : ${step} étapes réussies, aucune erreur JavaScript. Captures : ${SCREENS}/`);
} catch (e) {
  console.error('\n✘ ÉCHEC E2E :', e.message);
  if (errors.length) console.error(errors.join('\n'));
  for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${SCREENS}/echec-${Math.random().toString(36).slice(2, 6)}.png`, fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  await db.end();
}
