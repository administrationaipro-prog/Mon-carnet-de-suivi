import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSession, csrf, errorHandler, vetScopeGuard } from './http.js';
import { vetRouter, farmVetRouter, adminVetRouter, publicVerifyRouter } from './routes/vet.js';
import { parasiteRouter } from './routes/parasite.js';
import { breedingRouter, farmBreedingRouter } from './routes/breeding.js';
import { authRouter } from './routes/auth.js';
import { registrationRouter } from './routes/registration.js';
import { farmsRouter, invitationsRouter } from './routes/farms.js';
import { animalsRouter } from './routes/animals.js';
import { healthPlusRouter } from './routes/healthPlus.js';
import { reproRouter } from './routes/repro.js';
import { ewesRouter } from './routes/ewes.js';
import { marginsRouter } from './routes/margins.js';
import { herdRouter } from './routes/herd.js';
import { registerRouter } from './routes/register.js';
import { feedingRouter } from './routes/feeding.js';
import { nutritionRouter } from './routes/nutrition.js';
import { analyticsRouter, collectiveRouter } from './routes/analytics.js';
import { matingRouter } from './routes/mating.js';
import { stockRouter } from './routes/stock.js';
import { shopRouter, adminShopRouter } from './routes/shop.js';
import { adminRouter, refRouter } from './routes/admin.js';
import { farmContestRouter, contestRouter, validatorRouter, adminContestRouter } from './routes/contest.js';
import { tickerRouter, adminTickerRouter } from './routes/ticker.js';
import { financeRouter } from './routes/finance.js';
import { documentsRouter, transferRouter, transferPublicRouter } from './routes/transfer.js';
import { pool } from './db.js';
import { config } from './config.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], styleSrc: ["'self'", "'unsafe-inline'"], scriptSrc: ["'self'"], connectSrc: ["'self'"], workerSrc: ["'self'"], manifestSrc: ["'self'"],
        upgradeInsecureRequests: config.cookieSecure ? [] : null },
    },
    crossOriginEmbedderPolicy: false,
    strictTransportSecurity: config.cookieSecure,
  }));
  // Gros corps JSON (fichier encodé) réservé à l'import du compte rendu de laboratoire
  const bigJson = express.json({ limit: '30mb' }), smallJson = express.json({ limit: '1mb' });
  const photoJson = express.json({ limit: '5mb' });
  app.use((req, res, next) => (/\/(copro\/[0-9a-f-]{36}\/import|animals\/[0-9a-f-]{36}\/documents|finance\/invoices\/read)$/.test(req.path) ? bigJson : /\/(health\/[0-9a-f-]{36}\/photos|animals\/[0-9a-f-]{36}\/(photo|birth-photo)|weighings\/[0-9a-f-]{36}\/photo|health\/batches\/[0-9a-f-]{36}\/product|contests\/validate\/[0-9a-f-]{36}\/(weighing|health)|admin\/ticker\/partners(\/[0-9a-f-]{36})?|finance\/entries(\/[0-9a-f-]{36})?)$/.test(req.path) ? photoJson : smallJson)(req, res, next));
  app.use(cookieParser());

  const api = express.Router();
  api.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  api.use(loadSession);
  api.use(csrf);
  api.get('/health', async (_req, res) => {
    await pool.query('select 1');
    res.json({ status: 'ok', time: new Date().toISOString() });
  });
  api.use('/auth', authRouter);
  api.use('/ref', refRouter);
  api.use('/registration', registrationRouter);
  api.use('/invitations', invitationsRouter);
  api.use('/farms/:farmId', vetScopeGuard);
  api.use('/farms/:farmId', healthPlusRouter);
  api.use('/farms/:farmId', herdRouter);
  api.use('/farms/:farmId', registerRouter);
  api.use('/farms/:farmId', feedingRouter);
  api.use('/farms/:farmId', nutritionRouter);
  api.use('/farms/:farmId', ewesRouter);
  api.use('/farms/:farmId', reproRouter);
  api.use('/farms/:farmId', animalsRouter);
  api.use('/farms/:farmId', parasiteRouter);
  api.use('/farms/:farmId', farmVetRouter);
  api.use('/farms/:farmId', farmBreedingRouter);
  api.use('/breeding', breedingRouter);
  api.use('/vet', vetRouter);
  api.use('/admin/vets', adminVetRouter);
  api.use('/public', publicVerifyRouter);
  api.use('/farms/:farmId', analyticsRouter);
  api.use('/farms/:farmId', matingRouter);
  api.use('/farms/:farmId', stockRouter);
  api.use('/farms/:farmId', farmContestRouter);
  api.use('/farms/:farmId', marginsRouter);
  api.use('/farms/:farmId', financeRouter);
  api.use('/farms/:farmId', documentsRouter);
  api.use('/farms/:farmId', transferRouter);
  api.use('/transfers', transferPublicRouter);
  api.use('/contests/validate', validatorRouter);
  api.use('/contests', contestRouter);
  api.use('/admin/contests', adminContestRouter);
  api.use('/ticker', tickerRouter);
  api.use('/admin/ticker', adminTickerRouter);
  api.use('/shop', shopRouter);
  api.use('/admin/shop', adminShopRouter);
  api.use('/farms', farmsRouter);
  api.use('/collective', collectiveRouter);
  api.use('/admin', adminRouter);
  api.use((_req, res) => { res.status(404).json({ error: 'not_found' }); });
  api.use(errorHandler);
  app.use('/api', api);

  // Interface PWA compilée
  const here = dirname(fileURLToPath(import.meta.url));
  const dist = [resolve(here, '../../client/dist'), resolve(process.cwd(), 'client/dist'), resolve(process.cwd(), '../client/dist')].find((p) => existsSync(p));
  if (dist) {
    app.use(express.static(dist, {
      index: false,
      setHeaders: (res, p) => {
        if (p.endsWith('sw.js') || p.endsWith('.html') || p.endsWith('manifest.webmanifest')) res.setHeader('Cache-Control', 'no-cache');
        else if (p.includes('/assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    app.get(/^\/(?!api\/).*/, (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(join(dist, 'index.html')); });
  }
  return app;
}
