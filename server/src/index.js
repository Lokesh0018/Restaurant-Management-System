import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { config } from './config.js';
import { initDb, db } from './db.js';
import { seedIfEmpty, ensureSuperAdmin } from './seed.js';
import { startCutoffRefresh } from './auth.js';
import { initRealtime } from './realtime.js';
import { initScheduler, schedule } from './scheduler.js';
import { api } from './routes/api.js';
import { auditTrail } from './audit.js';
import { getSettings } from './services/common.js';
import { sweepEmptyTables } from './services/tables.js';
import { importMenuPhotos } from './import-menu-photos.js';
import { installEuphoriaMenu } from './euphoria-menu.js';
import { ensurePrintTables } from './services/print-agent.js';
import { securityHeaders, noStore, apiRateLimit, staticCacheHeaders } from './security.js';

await initDb();
await ensurePrintTables(); // print jobs for the print agent on the restaurant PC
await seedIfEmpty();
await ensureSuperAdmin(); // the owner's super admin login
await startCutoffRefresh(db); // remote sign-outs and removed staff
const catalogImport = await installEuphoriaMenu(db);
if (!catalogImport.skipped) console.log('[euphoria] PDF menu imported:', catalogImport);
// Fallback for installations that have no photos: load bundled Euphoria photos.
if (!(await db.one('SELECT 1 FROM menu_images LIMIT 1'))) {
  const r = await importMenuPhotos();
  if (r.saved) console.log(`[photos] loaded ${r.saved} dish photo(s) into the database`);
}
await initScheduler();

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.use(securityHeaders);
app.use(express.json({ limit: '100kb' }));
app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api', apiRateLimit, noStore, auditTrail, api);

// serve the built web apps (customer /t/:no, /kds, /waiter, /admin)
if (fs.existsSync(config.webDist)) {
  app.use(express.static(config.webDist, { index: false, setHeaders: staticCacheHeaders }));
  app.get(/^\/(?!api|socket\.io).*/, (req, res) => res.sendFile(path.join(config.webDist, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));
} else {
  app.get('/', (req, res) => res.send('API running. Build the web app with "npm run build" to serve the screens.'));
}

await sweepEmptyTables();

const server = http.createServer(app);
await initRealtime(server);

// In-process timer mode: re-arm SLA timers that were pending before a restart.
if (!config.redisUrl) {
  const s = await getSettings();
  const now = Date.now();
  const due = (from, min) => new Date(from).getTime() + min * 60000 - now;
  const orders = await db.many(
    `SELECT id, status, created_at, preparing_at, ready_at, sla_alerted FROM orders
     WHERE status IN ('PENDING','PREPARING','READY')`);
  for (const o of orders) {
    if (o.sla_alerted.includes(o.status)) continue;
    const [from, min] = { PENDING: [o.created_at, s.sla_pending_min], PREPARING: [o.preparing_at, s.sla_preparing_min],
      READY: [o.ready_at, s.sla_ready_min] }[o.status];
    await schedule('sla', { orderId: o.id, status: o.status }, due(from, min));
  }
}

server.listen(config.port, () => {
  console.log(`Restaurant system running on http://localhost:${config.port}`);
  console.log('  Customer QR pages: /t/<table>?k=<key>  (print them from /admin → QR codes)');
  console.log('  Kitchen display:   /kds      Waiter app: /waiter      Admin: /admin');
});

// graceful shutdown: close the database connections cleanly
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    server.close();
    await Promise.resolve().then(() => db.close()).catch(() => {});
    process.exit(0);
  });
}
