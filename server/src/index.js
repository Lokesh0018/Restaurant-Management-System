import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { config } from './config.js';
import { initDb, db } from './db.js';
import { seedIfEmpty } from './seed.js';
import { initRealtime } from './realtime.js';
import { initScheduler, schedule } from './scheduler.js';
import { api } from './routes/api.js';
import { getSettings } from './services/common.js';
import { sweepEmptyTables } from './services/tables.js';
import { importMenuPhotos } from './import-menu-photos.js';

await initDb();
await seedIfEmpty();
// First start (no dish photos in the database yet): load the bundled photos from database/menu-photos.
if (!(await db.one('SELECT 1 FROM menu_images LIMIT 1'))) {
  const r = await importMenuPhotos();
  if (r.saved) console.log(`[photos] loaded ${r.saved} dish photo(s) into the database`);
}
await initScheduler();

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.use(express.json({ limit: '100kb' }));
app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api', api);

// serve the built web apps (customer /t/:no, /kds, /waiter, /admin)
if (fs.existsSync(config.webDist)) {
  app.use(express.static(config.webDist, { index: false }));
  app.get(/^\/(?!api|socket\.io).*/, (req, res) => res.sendFile(path.join(config.webDist, 'index.html')));
} else {
  app.get('/', (req, res) => res.send('API running. Build the web app with "npm run build" to serve the screens.'));
}

await sweepEmptyTables();

const server = http.createServer(app);
await initRealtime(server);

// In-process timer mode: re-arm SLA + acknowledge timers that were pending before a restart.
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
  const acks = await db.many(
    `SELECT DISTINCT ON (wa.table_session_id) wa.id, wa.assigned_at, wa.acknowledged_at, wa.timed_out_at, wa.reason
     FROM waiter_assignments wa JOIN table_sessions ts ON ts.id = wa.table_session_id
     WHERE ts.closed_at IS NULL ORDER BY wa.table_session_id, wa.id DESC`);
  for (const a of acks) {
    if (a.acknowledged_at || a.timed_out_at || a.reason === 'manual') continue;
    await schedule('ackTimeout', { assignmentId: a.id }, due(a.assigned_at, s.ack_timeout_sec / 60));
  }
}

server.listen(config.port, () => {
  console.log(`Restaurant system running on http://localhost:${config.port}`);
  console.log('  Customer QR pages: /t/<table>?k=<key>  (print them from /admin → QR codes)');
  console.log('  Kitchen display:   /kds      Waiter app: /waiter      Admin: /admin');
});

// graceful shutdown: close the database cleanly (keeps the embedded DB safe and order numbers in sequence)
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    server.close();
    await Promise.resolve().then(() => db.close()).catch(() => {});
    process.exit(0);
  });
}
