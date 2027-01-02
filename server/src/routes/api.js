import express from 'express';
import { config } from '../config.js';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import { db, txAs } from '../db.js';
import { emit } from '../realtime.js';
import { requireRole, requireTable, signStaff, tableUrl, ROLES, setCutoff } from '../auth.js';
import { superApi } from './super.js';
import { expensesApi } from './expenses.js';
import { logActivity } from '../audit.js';
import {
  HttpError, getSettings, ordersWhere, orderById, sessionsWhere, sessionById, openSessionForTable, ACTIVE_STATUSES, tzOffsetMinutes, isLocalToday, paymentSplit,
} from '../services/common.js';import { placeOrder, changeStatus, tickItem, cancelByCustomer, editOrderItem } from '../services/orders.js';
import { requestBill, issueBill, billPreview, recordPayment, closeTable, reassignManually, unlockOrdering, claimUpiPaid, billReceipt } from '../services/tables.js';
import { cleanOptions } from '../services/menu-rules.js';
import { receiptRows, escpos, paperCols, isLanAddress, testSlip, testRows } from '../services/receipt.js';
import {
  agentStatus, newAgentScript, requireAgent, agentPoll, agentResult, queueJob, waitForJob, kitchenDest, cleanSlip, kitchenSlipBytes, billJob,
} from '../services/print-agent.js';
import { runningOffers, offerInput, describeOffer } from '../services/offers.js';
import { buildReport } from '../services/reports.js';
import { salesTrends } from '../services/sales.js';
import { waiterPerformance } from '../services/waiter-performance.js';
import { claimTable, releaseTablesOf } from '../services/assignment.js';
import { saveMenuImage, deleteMenuImage, readMenuImage, MAX_IMAGE_BYTES } from '../services/menu-images.js';

export const api = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((out) => res.json(out ?? { ok: true }), next);

// small in-memory rate limit for public order endpoints (per table)
const hits = new Map();
function rateLimit(req, res, next) {
  const key = `${req.tableNo}:${Math.floor(Date.now() / 60000)}`;
  const n = (hits.get(key) || 0) + 1;
  hits.set(key, n);
  if (hits.size > 5000) hits.clear();
  if (n > 20) return res.status(429).json({ error: 'Too many requests, please wait a minute' });
  next();
}

// ================= public / customer (QR) =================
api.get('/public/info', wrap(async () => {
  const s = await getSettings();
  return {
    restaurantName: s.restaurant_name, tagline: s.tagline, currency: s.currency, taxPercent: Number(s.tax_percent), demo: config.demoMode,
    address: s.address, phone: s.phone, gstin: s.gstin, fssai: s.fssai, upi: !!s.upi_id, googleReviewUrl: s.google_review_url || null,
  };
}));

// Offers running right now, for the banner on the menu.
api.get('/public/offers', wrap(async () => {
  const s = await getSettings();
  return (await runningOffers(s)).map((o) => ({ id: o.id, title: o.title, detail: describeOffer(o, s.currency) }));
}));

api.get('/public/menu', wrap(async () => {
  const cats = await db.many('SELECT id, name FROM menu_categories ORDER BY sort_order, id');
  const items = await db.many(`SELECT m.id, m.category_id, m.name, m.description, m.price, m.is_veg, m.is_available, m.options, m.stock_left,
      FLOOR(UNIX_TIMESTAMP(im.updated_at)) AS image_v, im.credit AS image_credit, im.source_url AS image_source,
      COALESCE(pop.qty, 0) AS ordered   -- how many were ordered in the last 60 days ("Popular right now")
    FROM menu_items m
    LEFT JOIN menu_images im ON im.menu_item_id = m.id
    LEFT JOIN (SELECT oi.menu_item_id, SUM(oi.qty) AS qty FROM order_items oi JOIN orders o ON o.id = oi.order_id
               WHERE o.created_at > UTC_TIMESTAMP(6) - INTERVAL 60 DAY AND o.status NOT IN ('REJECTED', 'CANCELLED')
               GROUP BY oi.menu_item_id) pop ON pop.menu_item_id = m.id
    WHERE NOT m.is_archived ORDER BY m.id`);
  return cats.map((c) => ({ ...c, items: items.filter((i) => i.category_id === c.id) })).filter((c) => c.items.length);
}));

// Dish photo, straight from the database. The URL carries ?v=<last change>, so browsers may cache it for a year.
api.get('/public/menu/:id/image', async (req, res, next) => {
  try {
    const img = await readMenuImage(Number(req.params.id));
    if (!img) return res.status(404).json({ error: 'No photo' });
    const etag = `"img-${Number(req.params.id)}-${img.v}"`;
    res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', ETag: etag, 'X-Content-Type-Options': 'nosniff' });
    if (req.get('If-None-Match') === etag) return res.status(304).end();
    return res.type(img.mime).send(img.data);
  } catch (e) {
    return next(e);
  }
});

api.get('/public/tables/:no', requireTable, wrap(async (req) => {
  const s = await openSessionForTable(req.tableNo);
  if (!s) return { tableNo: req.tableNo, status: 'INACTIVE', orders: [] };
  return {
    tableNo: req.tableNo, status: s.status, sessionId: s.id, waiterName: s.waiter_name,
    orders: s.orders, bill: s.bill, upiClaimedAt: s.upi_claimed_at,
  };
}));

api.post('/public/tables/:no/orders', requireTable, rateLimit, wrap((req) => placeOrder(req.tableNo, req.body)));
api.post('/public/tables/:no/request-bill', requireTable, rateLimit, wrap(async (req) => {
  await requestBill(req.tableNo);
}));
api.post('/public/tables/:no/call-waiter', requireTable, rateLimit, wrap(async (req) => {
  const s = await openSessionForTable(req.tableNo);
  if (!s) throw new HttpError(409, 'Place an order first');
  emit('table.call_waiter', { tableNo: req.tableNo }, ['admin', s.waiter_id ? `waiter:${s.waiter_id}` : 'waiters']);
}));
// UPI payment link + QR for the exact bill amount (paid straight to the restaurant's UPI ID, no gateway).
api.get('/public/tables/:no/upi', requireTable, wrap(async (req) => {
  const st = await getSettings();
  if (!st.upi_id) throw new HttpError(404, 'UPI payment is not set up');
  const s = await openSessionForTable(req.tableNo);
  if (!s?.bill || s.bill.status !== 'ISSUED') throw new HttpError(409, 'There is no unpaid bill on this table');
  const params = new URLSearchParams({
    pa: st.upi_id, pn: st.upi_name || st.restaurant_name, am: Number(s.bill.total).toFixed(2), cu: 'INR',
    tn: `Bill ${s.bill.bill_no} Table ${req.tableNo}`,
  });
  const link = `upi://pay?${params.toString().replace(/\+/g, '%20')}`;
  return { link, qr: await QRCode.toDataURL(link, { margin: 1, width: 320 }), upiId: st.upi_id, payee: st.upi_name || st.restaurant_name };
}));
api.post('/public/tables/:no/upi-paid', requireTable, rateLimit, wrap((req) => claimUpiPaid(req.tableNo)));

// Star rating from the thank-you screen: belongs to this table's visit that closed in the last 3 hours.
api.post('/public/tables/:no/feedback', requireTable, rateLimit, wrap(async (req) => {
  const stars = Number(req.body?.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new HttpError(400, 'Tap 1 to 5 stars');
  const comment = String(req.body?.comment || '').trim().slice(0, 500) || null;
  const visit = await db.one(
    `SELECT ts.id, ts.waiter_id FROM table_sessions ts JOIN restaurant_tables t ON t.id = ts.table_id
     WHERE t.table_no = $1 AND ts.closed_at > UTC_TIMESTAMP(6) - INTERVAL 3 HOUR
       AND EXISTS (SELECT 1 FROM bills b WHERE b.table_session_id = ts.id AND b.status = 'PAID')
     ORDER BY ts.closed_at DESC LIMIT 1`, [req.tableNo]);
  if (!visit) throw new HttpError(409, 'Thanks! There is no recent visit on this table to rate.');
  const saved = await db.query(
    `INSERT IGNORE INTO feedback(table_session_id, table_no, waiter_id, stars, comment) VALUES ($1,$2,$3,$4,$5)`,
    [visit.id, req.tableNo, visit.waiter_id, stars, comment]);
  if (!saved.rowCount) throw new HttpError(409, 'You already rated this visit. Thank you!');
  emit('feedback', { tableNo: req.tableNo, stars }, ['admin']);
  if (stars <= 2) {
    emit('alert', { level: 'warn', text: `Table ${req.tableNo} rated their visit ${stars}★${comment ? `: "${comment.slice(0, 80)}"` : ''}` }, ['admin']);
  }
}));

api.post('/public/tables/:no/orders/:id/cancel', requireTable, wrap(async (req) => {
  await cancelByCustomer(req.tableNo, req.params.id);
}));

// ================= staff auth =================
// Wrong-password limits, so a password can't be guessed by trying many:
// 5 wrong tries for one email, or 20 from one device / network, lock for 15 minutes.
const LOCK_MS = 15 * 60000;
const failures = new Map(); // key -> { n, until, first }
function lockedFor(key) {
  const f = failures.get(key);
  if (!f) return 0;
  if (f.until > Date.now()) return f.until - Date.now();
  if (Date.now() - f.first > LOCK_MS) failures.delete(key);
  return 0;
}
function failed(key, max) {
  const now = Date.now();
  const f = failures.get(key);
  const cur = f && now - f.first < LOCK_MS ? f : { n: 0, until: 0, first: now };
  cur.n++;
  if (cur.n >= max) cur.until = now + LOCK_MS;
  failures.set(key, cur);
  if (failures.size > 10000) failures.clear();
}

/** "Edge on Windows", "Euphoria app on Android"… from the browser's user agent, for the activity log. */
function deviceName(ua = '') {
  const app = /EuphoriaDesktop\//.test(ua) ? 'Euphoria Windows app' : /EuphoriaApp\//.test(ua) ? 'Euphoria app'
    : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome'
      : /Safari\//.test(ua) ? 'Safari' : /curl\//.test(ua) ? 'curl' : 'a browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${app} on ${os}` : app;
}

api.post('/auth/login', wrap(async (req) => {
  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 190);
  const password = String(req.body?.password || '');
  if (!email || !password) throw new HttpError(400, 'Enter your email and password');
  const keys = [[`email:${email}`, 5], [`ip:${req.ip}`, 20]];
  const wait = Math.max(...keys.map(([key]) => lockedFor(key)));
  if (wait) throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.ceil(wait / 60000)} min.`);
  const s = await db.one('SELECT * FROM staff WHERE email = $1 AND is_active', [email]);
  if (!s || !bcrypt.compareSync(password, s.password_hash || '')) {
    for (const [key, max] of keys) failed(key, max);
    logActivity({ staffId: s?.id ?? null, email, action: 'login_failed', detail: s ? 'Wrong password' : 'No active account with this email', ip: req.ip, method: 'POST', path: '/api/auth/login', status: 401 });
    throw new HttpError(401, 'Wrong email or password');
  }
  failures.delete(`email:${email}`);
  logActivity({ staffId: s.id, email, action: 'login', detail: `Signed in on ${deviceName(req.headers['user-agent'])}`, ip: req.ip, method: 'POST', path: '/api/auth/login', status: 200 });
  return { token: signStaff(s), user: { id: s.id, name: s.name, role: s.role } };
}));

// sign-out: only logged, the token simply stops being used by the browser
api.post('/auth/logout', requireRole(ROLES.staff), wrap(async (req) => {
  logActivity({ staffId: req.user.id, action: 'logout', detail: `Signed out on ${deviceName(req.headers['user-agent'])}`, ip: req.ip, method: 'POST', path: '/api/auth/logout', status: 200 });
  return { ok: true };
}));

// ================= kitchen (KDS) =================
api.get('/kitchen/orders', requireRole(ROLES.kitchen), wrap(() =>
  ordersWhere('o.status IN ($1)', [ACTIVE_STATUSES])));

api.post('/orders/:id/status', requireRole(ROLES.staff), wrap((req) =>
  changeStatus(req.params.id, String(req.body.to), req.user, { reason: req.body.reason, expectedFrom: req.body.expectedFrom })));

api.post('/order-items/:id/done', requireRole(ROLES.kitchen), wrap((req) =>
  tickItem(Number(req.params.id), req.body.done !== false, req.user)));

// ================= waiter =================
api.get('/waiter/board', requireRole(ROLES.waiter), wrap(async (req) => {
  const mine = req.user.role === 'WAITER';
  const sessions = mine
    ? await sessionsWhere("ts.closed_at IS NULL AND ts.waiter_id = $1 AND ts.kind = 'dine'", [req.user.id])
    : await sessionsWhere("ts.closed_at IS NULL AND ts.kind = 'dine'", []);
  // tables nobody has accepted yet: any waiter may take one
  const waiting = mine ? await sessionsWhere("ts.closed_at IS NULL AND ts.waiter_id IS NULL AND ts.kind = 'dine'", []) : [];
  const shift = await db.one('SELECT * FROM shifts WHERE staff_id = $1 AND clock_out_at IS NULL', [req.user.id]);
  const st = await getSettings();
  return { onShift: !!shift, shiftSince: shift ? shift.clock_in_at : null, sessions, waiting, currency: st.currency, taxPercent: Number(st.tax_percent), restaurantName: st.restaurant_name,
    details: { restaurantName: st.restaurant_name, tagline: st.tagline, address: st.address, phone: st.phone, gstin: st.gstin, fssai: st.fssai } };
}));

api.post('/orders/:id/confirm', requireRole(ROLES.waiter), wrap((req) =>
  changeStatus(req.params.id, 'ACCEPTED', req.user, { expectedFrom: 'PENDING' })));
api.post('/orders/:id/serve', requireRole(ROLES.waiter), wrap(async (req) => {
  const boss = ROLES.manager.includes(req.user.role);
  let o = await orderById(req.params.id);
  if (!o) throw new HttpError(404, 'Order not found');
  // a manager can serve food the kitchen has not marked ready yet: walk it through the kitchen steps
  if (boss) {
    for (const [from, to] of [['PENDING', 'ACCEPTED'], ['ACCEPTED', 'PREPARING'], ['PREPARING', 'PREPARED'], ['PREPARED', 'READY']]) {
      if (o.status === from) o = await changeStatus(o.id, to, req.user, { expectedFrom: from });
    }
  }
  o = await changeStatus(o.id, 'SERVED', req.user, { expectedFrom: 'READY' });
  if (!boss) return o;
  // a manager serving the table's last open order gets the bill made straight away
  // (never printed here, even with "Print every new bill" on: they press Print on the bill)
  const s = await sessionById(o.table_session_id);
  const waiting = s.orders.some((x) => ACTIVE_STATUSES.includes(x.status));
  if (waiting || !['ACTIVE', 'BILL_REQUESTED'].includes(s.status) || s.bill?.status === 'PAID') return { ...o, billed: false };
  const after = await issueBill(s.id, req.user);
  return { ...o, billed: true, billNo: after.bill?.bill_no };
}));
// the bill laid out for the PDF / printed receipt (42 columns, like an 80 mm slip)
api.get('/sessions/:id/receipt', requireRole(ROLES.waiter), wrap(async (req) => {
  const r = await billReceipt(req.params.id);
  return { ...r, rows: receiptRows(r, 42) };
}));
// every bill made in a date range (restaurant's local dates), newest first, with totals for the page header
api.get('/admin/bills', requireRole(ROLES.manager), wrap(async (req) => {
  const st = await getSettings();
  const tz = tzOffsetMinutes(st.timezone);
  const day = (s, fallback) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : fallback);
  const today = new Date(Date.now() + tz * 60000).toISOString().slice(0, 10);
  const from = day(req.query.from, today);
  const to = day(req.query.to, from);
  const bills = await db.many(
    `SELECT b.id, b.bill_no, b.table_session_id AS session_id, b.status, b.subtotal, b.discount, b.offer_text, b.extra_discount, b.tax, b.total,
            b.issued_at, b.paid_at, b.payment_method, b.payment_ref, b.payment_split, t.table_no, ts.status AS session_status,
            ts.kind, ts.parcel_no, ts.customer_name, ts.customer_phone,
            ts.closed_at IS NULL AS table_open, ib.name AS issued_by, pb.name AS paid_by,
            (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
              WHERE o.table_session_id = b.table_session_id AND o.status = 'SERVED') AS items
     FROM bills b
     JOIN table_sessions ts ON ts.id = b.table_session_id
     JOIN restaurant_tables t ON t.id = ts.table_id
     LEFT JOIN staff ib ON ib.id = b.issued_by
     LEFT JOIN staff pb ON pb.id = b.paid_recorded_by
     WHERE DATE(b.issued_at + INTERVAL $1 MINUTE) BETWEEN $2 AND $3
     ORDER BY b.issued_at DESC LIMIT 1000`, [tz, from, to]);
  for (const b of bills) { b.table_open = !!b.table_open; b.payment_split = paymentSplit(b.payment_split); }
  return { from, to, currency: st.currency, printer: !!st.printer_host, bills };
}));
// ---- printing through the print agent on the restaurant PC (bill printer wired to it, kitchen printer on its network) ----
async function queueBill(sessionId, by) {
  const st = await getSettings();
  const cols = paperCols(st.bill_paper);
  const r = await billReceipt(sessionId);
  const job = await billJob(receiptRows(r, cols), cols, st, r);
  const id = await queueJob({ target: 'bill', dest: st.bill_printer || '', label: `Bill #${r.billNo}`, ...job, by });
  return { id, billNo: r.billNo };
}
// the Print button: the bill goes straight to the bill printer (409 PRINT_OFFLINE: the page opens the print window)
api.post('/sessions/:id/print-bill', requireRole(ROLES.waiter), wrap(async (req) => {
  const { id, billNo } = await queueBill(req.params.id, req.user.id);
  return { billNo, ...(await waitForJob(id, 15000)) }; // drawing the bill page takes a few seconds on the PC
}));
// the Kitchen slip buttons: the slip goes straight to the kitchen (KOT) printer
api.post('/print/kitchen', requireRole(ROLES.waiter), wrap(async (req) => {
  const slip = cleanSlip(req.body);
  const dest = kitchenDest(await getSettings());
  const id = await queueJob({ target: 'kitchen', dest, label: `Kitchen slip ${slip.place}`, bytes: await kitchenSlipBytes(slip), by: req.user.id });
  return waitForJob(id);
}));
/** When "print every new bill" is on: send it to the bill printer, but never fail the request because it is off. */
async function autoPrintBill(sessionId) {
  const st = await getSettings();
  if (!st.printer_auto) return null;
  try {
    await queueBill(sessionId, null);
    return true;
  } catch (e) {
    emit('alert', { level: 'warn', text: `Bill not printed: ${e.message}` }, ['admin']);
    return false;
  }
}
// First waiter to accept a waiting table serves it for the whole visit.
api.post('/sessions/:id/claim', requireRole(['WAITER']), wrap((req) => claimTable(req.params.id, req.user)));
// the numbers the Generate-bill dialog starts from (managers add their own discount there)
api.get('/sessions/:id/bill-preview', requireRole(ROLES.manager), wrap((req) => billPreview(req.params.id, req.user)));
api.post('/sessions/:id/bill', requireRole(ROLES.waiter), wrap(async (req) => {
  const s = await issueBill(req.params.id, req.user, req.body && 'discount' in req.body ? { discount: req.body.discount } : {});
  return { ...s, printed: await autoPrintBill(s.id) };
}));
api.post('/sessions/:id/payment', requireRole(ROLES.waiter), wrap((req) => recordPayment(req.params.id, req.body || {}, req.user)));
api.post('/sessions/:id/close', requireRole(ROLES.waiter), wrap((req) => closeTable(req.params.id, req.user)));
api.post('/sessions/:id/unlock', requireRole(ROLES.waiter), wrap((req) => unlockOrdering(req.params.id, req.user)));

async function clockIn(staffId) {
  await db.query(
    `INSERT INTO shifts(staff_id) SELECT $1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM shifts WHERE staff_id = $1 AND clock_out_at IS NULL)`,
    [staffId]);
  emit('admin.changed', {}, ['admin']);
}
async function clockOut(staffId, { byManager = false } = {}) {
  // the waiter who accepted a table serves it to the end: they finish their tables (or a manager moves them) first
  if (!byManager) {
    const { rows } = await db.query('SELECT COUNT(*) AS n FROM table_sessions WHERE waiter_id = $1 AND closed_at IS NULL', [staffId]);
    const n = Number(rows[0].n);
    if (n) throw new HttpError(409, `You still have ${n} open table${n > 1 ? 's' : ''}. Close ${n > 1 ? 'them' : 'it'}, or ask the manager to move ${n > 1 ? 'them' : 'it'} to another waiter.`);
  }
  await db.query('UPDATE shifts SET clock_out_at = now() WHERE staff_id = $1 AND clock_out_at IS NULL', [staffId]);
  await releaseTablesOf(staffId);
  emit('admin.changed', {}, ['admin']);
}
api.post('/shifts/clock-in', requireRole(ROLES.staff), wrap((req) => clockIn(req.user.id)));
api.post('/shifts/clock-out', requireRole(ROLES.staff), wrap((req) => clockOut(req.user.id)));

// ================= admin / manager =================
api.get('/admin/overview', requireRole(ROLES.manager), wrap(async () => {
  const st = await getSettings();
  const tz = tzOffsetMinutes(st.timezone);
  const tables = await db.many(
    'SELECT t.table_no, t.seats FROM restaurant_tables t WHERE t.is_active ORDER BY t.table_no');
  const sessions = await sessionsWhere("ts.closed_at IS NULL AND ts.kind = 'dine'", []);
  const waiters = await db.many(
    `SELECT s.id, s.name, s.email, s.phone,
            EXISTS (SELECT 1 FROM shifts sh WHERE sh.staff_id = s.id AND sh.clock_out_at IS NULL) AS on_shift,
            COALESCE(wl.active_orders, 0) AS active_orders, COALESCE(wl.ready_not_served, 0) AS ready_not_served,
            (SELECT COUNT(*) FROM table_sessions ts WHERE ts.waiter_id = s.id AND ts.closed_at IS NULL) AS open_tables,
            (SELECT COUNT(DISTINCT wa.table_session_id) FROM waiter_assignments wa
              WHERE wa.waiter_id = s.id AND ${isLocalToday('wa.assigned_at', 1)}) AS tables_today
     FROM staff s LEFT JOIN waiter_load wl ON wl.waiter_id = s.id
     WHERE s.role = 'WAITER' AND s.is_active ORDER BY s.name`, [tz]);
  for (const w of waiters) w.on_shift = !!w.on_shift;
  const today = await db.one(
    `SELECT COUNT(*) AS orders,
            ROUND(COALESCE(AVG(TIMESTAMPDIFF(SECOND, preparing_at, prepared_at)) / 60, 0), 1) AS avg_prep_min,
            (SELECT COALESCE(SUM(total), 0) FROM bills WHERE status = 'PAID' AND ${isLocalToday('paid_at', 1)}) AS revenue
     FROM orders WHERE ${isLocalToday('created_at', 1)}`, [tz]);
  return {
    tables: tables.map((t) => ({ ...t, session: sessions.find((s) => s.table_no === t.table_no) || null })),
    waiters, today, currency: st.currency, printer: !!st.printer_host,
  };
}));

api.get('/admin/qr', requireRole(ROLES.manager), wrap(async () => {
  const tables = await db.many('SELECT table_no FROM restaurant_tables WHERE is_active ORDER BY table_no');
  return Promise.all(tables.map(async ({ table_no }) => {
    const url = tableUrl(table_no);
    return { tableNo: table_no, url, qr: await QRCode.toDataURL(url, { margin: 1, width: 360 }) };
  }));
}));

// ---- tables: add, change seats or number, remove ----
// A removed table is switched off, not deleted, so past visits, orders and bills keep their table;
// adding the same number again switches it back on. A table with guests at it cannot be renumbered or removed.
const tablesChanged = () => emit('tables.changed', {}, ['admin', 'waiters']);
function tableInput(body = {}, partial = false) {
  const out = {};
  if (!partial || body.tableNo !== undefined) {
    const n = Number(body.tableNo);
    if (!Number.isInteger(n) || n < 1 || n > 999) throw new HttpError(400, 'Table number must be a whole number from 1 to 999');
    out.table_no = n;
  }
  if (!partial || body.seats !== undefined) {
    const s = Number(body.seats ?? 4);
    if (!Number.isInteger(s) || s < 1 || s > 40) throw new HttpError(400, 'Seats must be a whole number from 1 to 40');
    out.seats = s;
  }
  return out;
}
const activeTable = (no) => db.one('SELECT id, table_no, seats FROM restaurant_tables WHERE table_no = $1 AND is_active', [Number(no)]);
const hasGuests = async (id) => !!(await db.one('SELECT id FROM table_sessions WHERE table_id = $1 AND closed_at IS NULL LIMIT 1', [id]));

api.post('/admin/tables', requireRole(ROLES.manager), wrap(async (req) => {
  const t = tableInput(req.body);
  const old = await db.one('SELECT id, is_active, kind FROM restaurant_tables WHERE table_no = $1', [t.table_no]);
  if (old?.kind === 'parcel') throw new HttpError(409, `Number ${t.table_no} is kept for parcels. Pick another table number.`);
  if (old?.is_active) throw new HttpError(409, `Table ${t.table_no} already exists`);
  if (old) await db.query('UPDATE restaurant_tables SET seats = $2, is_active = true WHERE id = $1', [old.id, t.seats]);
  else await db.query('INSERT INTO restaurant_tables(table_no, seats) VALUES ($1, $2)', [t.table_no, t.seats]);
  tablesChanged();
  return activeTable(t.table_no);
}));
api.patch('/admin/tables/:no', requireRole(ROLES.manager), wrap(async (req) => {
  const cur = await activeTable(req.params.no);
  if (!cur) throw new HttpError(404, 'Table not found');
  const t = tableInput(req.body, true);
  if (t.table_no !== undefined && t.table_no !== cur.table_no) {
    if (await hasGuests(cur.id)) throw new HttpError(409, `Table ${cur.table_no} has guests right now. Change its number once they have left.`);
    const other = await db.one('SELECT is_active FROM restaurant_tables WHERE table_no = $1', [t.table_no]);
    if (other?.is_active) throw new HttpError(409, `Table ${t.table_no} already exists`);
    if (other) throw new HttpError(409, `Table ${t.table_no} was removed earlier and keeps its past bills. Add it back instead of renumbering.`);
  }
  await db.query('UPDATE restaurant_tables SET table_no = $2, seats = $3 WHERE id = $1',
    [cur.id, t.table_no ?? cur.table_no, t.seats ?? cur.seats]);
  tablesChanged();
  return activeTable(t.table_no ?? cur.table_no);
}));
api.delete('/admin/tables/:no', requireRole(ROLES.manager), wrap(async (req) => {
  const cur = await activeTable(req.params.no);
  if (!cur) throw new HttpError(404, 'Table not found');
  if (await hasGuests(cur.id)) throw new HttpError(409, `Table ${cur.table_no} has guests right now. Close their visit before removing it.`);
  await db.query('UPDATE restaurant_tables SET is_active = false WHERE id = $1', [cur.id]);
  tablesChanged();
  return { tableNo: cur.table_no };
}));

// ---------- parcels (takeaway): the admin takes the order, the kitchen cooks it, the admin bills it ----------
/** The hidden table that holds every parcel visit (made on first use, with a number no real table has). */
async function parcelTable() {
  const t = await db.one("SELECT id, table_no FROM restaurant_tables WHERE kind = 'parcel' LIMIT 1");
  if (t) return t;
  const used = new Set((await db.many('SELECT table_no FROM restaurant_tables')).map((r) => r.table_no));
  let no = 999;
  while (used.has(no) && no > 1) no--;
  await db.query("INSERT INTO restaurant_tables(table_no, seats, is_active, kind) VALUES ($1, 1, false, 'parcel')", [no]);
  return db.one("SELECT id, table_no FROM restaurant_tables WHERE kind = 'parcel' LIMIT 1");
}
const parcelInput = (b = {}) => {
  const name = String(b.name ?? '').trim().slice(0, 80);
  const phone = String(b.phone ?? '').replace(/[^\d+ -]/g, '').trim().slice(0, 20);
  if (phone && phone.replace(/\D/g, '').length < 6) throw new HttpError(400, 'Enter a full phone number, or leave it empty');
  return { name: name || null, phone: phone || null };
};
async function parcelById(id) {
  const s = await sessionById(id);
  if (!s || s.kind !== 'parcel') throw new HttpError(404, 'Parcel not found');
  return s;
}
const parcelsChanged = () => emit('admin.changed', {}, ['admin']);

// open parcels plus the ones closed on the chosen day (restaurant's local date; today by default)
api.get('/admin/parcels', requireRole(ROLES.manager), wrap(async (req) => {
  const st = await getSettings();
  const tz = tzOffsetMinutes(st.timezone);
  const today = new Date(Date.now() + tz * 60000).toISOString().slice(0, 10);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? String(req.query.day) : today;
  const list = await sessionsWhere(
    `ts.kind = 'parcel' AND ((ts.closed_at IS NULL AND $3 = $2) OR DATE(ts.opened_at + INTERVAL $1 MINUTE) = $2)`, [tz, day, today]);
  list.sort((a, b) => new Date(b.opened_at) - new Date(a.opened_at));
  return { day, today, currency: st.currency, printer: !!st.printer_host, parcels: list };
}));
api.post('/admin/parcels', requireRole(ROLES.manager), wrap(async (req) => {
  const p = parcelInput(req.body);
  const t = await parcelTable();
  const id = crypto.randomUUID();
  await txAs(req.user.id, async (q) => {
    await q.query('SELECT id FROM restaurant_tables WHERE id = $1 FOR UPDATE', [t.id]); // one number per parcel
    const { rows } = await q.query("SELECT COALESCE(MAX(parcel_no), 0) + 1 AS n FROM table_sessions WHERE kind = 'parcel'");
    await q.query(
      `INSERT INTO table_sessions(id, table_id, kind, parcel_no, customer_name, customer_phone) VALUES ($1, $2, 'parcel', $3, $4, $5)`,
      [id, t.id, rows[0].n, p.name, p.phone]);
  });
  parcelsChanged();
  return sessionById(id);
}));
api.patch('/admin/parcels/:id', requireRole(ROLES.manager), wrap(async (req) => {
  const s = await parcelById(req.params.id);
  const p = parcelInput({ name: s.customer_name, phone: s.customer_phone, ...req.body });
  await db.query('UPDATE table_sessions SET customer_name = $2, customer_phone = $3 WHERE id = $1', [s.id, p.name, p.phone]);
  parcelsChanged();
  return sessionById(s.id);
}));
api.post('/admin/parcels/:id/orders', requireRole(ROLES.manager), wrap(async (req) => {
  const s = await parcelById(req.params.id);
  const o = await placeOrder(s.table_no, req.body || {}, req.user, { sessionId: s.id });
  parcelsChanged();
  return o;
}));
// a parcel with nothing ordered (or only cancelled dishes) can be dropped
api.delete('/admin/parcels/:id', requireRole(ROLES.manager), wrap(async (req) => {
  const s = await parcelById(req.params.id);
  if (s.closed_at) return { ok: true };
  if (s.orders.some((o) => !['REJECTED', 'CANCELLED'].includes(o.status))) {
    throw new HttpError(409, `Parcel #${s.parcel_no} has dishes on it. Remove them first, or bill it.`);
  }
  await db.query(`UPDATE table_sessions SET status = 'CLOSED', closed_at = now(), closed_by = $2 WHERE id = $1`, [s.id, req.user.id]);
  parcelsChanged();
  return { ok: true };
}));

// manager/admin adds dishes to a table from the Tables page; the order goes straight to the kitchen
api.post('/admin/tables/:no/orders', requireRole(ROLES.manager), wrap(async (req) => {
  const no = Number(req.params.no);
  if (!Number.isInteger(no) || no < 1) throw new HttpError(400, 'Choose a table');
  return placeOrder(no, req.body || {}, req.user);
}));
// manager changes the quantity of one line (0 removes it); the kitchen board updates live
api.patch('/admin/order-items/:id', requireRole(ROLES.manager), wrap((req) => editOrderItem(Number(req.params.id), req.body?.qty, req.user)));
api.delete('/admin/order-items/:id', requireRole(ROLES.manager), wrap((req) => editOrderItem(Number(req.params.id), 0, req.user)));
api.post('/admin/sessions/:id/reassign', requireRole(ROLES.manager), wrap((req) =>
  reassignManually(req.params.id, Number(req.body.waiterId), req.user)));
api.post('/admin/staff/:id/clock-in', requireRole(ROLES.manager), wrap((req) => clockIn(Number(req.params.id))));
api.post('/admin/staff/:id/clock-out', requireRole(ROLES.manager), wrap((req) => clockOut(Number(req.params.id), { byManager: true })));

// ---- waiters: add, edit and remove (removing keeps the row, so past orders and ratings keep their waiter) ----
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
function waiterInput(b = {}, { partial = false } = {}) {
  const v = {};
  if (!partial || b.name !== undefined) {
    const name = String(b.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 60) throw new HttpError(400, 'Name must be 2 to 60 characters');
    v.name = name;
  }
  if (!partial || b.email !== undefined) {
    const email = String(b.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 190) throw new HttpError(400, 'Enter a valid email; the waiter signs in with it');
    v.email = email;
  }
  if (b.phone !== undefined) {
    const phone = String(b.phone || '').trim();
    if (phone && !/^\+?[\d\s-]{6,20}$/.test(phone)) throw new HttpError(400, 'Phone has 6 to 20 digits, e.g. +91 98765 43210');
    v.phone = phone || null;
  }
  if (!partial || b.password) {
    const pw = String(b.password || '');
    if (pw.length < 8 || pw.length > 72) throw new HttpError(400, 'Password must be 8 to 72 characters');
    v.password_hash = bcrypt.hashSync(pw, 10);
  }
  return v;
}
const staffChanged = () => emit('admin.changed', {}, ['admin']);
async function waiterById(id) {
  const w = await db.one("SELECT id, name, email FROM staff WHERE id = $1 AND role = 'WAITER' AND is_active", [id]);
  if (!w) throw new HttpError(404, 'That waiter was not found. It may have been removed already.');
  return w;
}

api.post('/admin/waiters', requireRole(ROLES.manager), wrap(async (req) => {
  const v = waiterInput(req.body);
  const same = await db.one('SELECT id, role, is_active FROM staff WHERE email = $1', [v.email]);
  if (same && (same.is_active || same.role !== 'WAITER')) throw new HttpError(409, 'Someone already signs in with that email');
  if (same) { // a removed waiter coming back: same account, new details
    await db.query('UPDATE staff SET name = $2, phone = $3, password_hash = $4, is_active = true WHERE id = $1',
      [same.id, v.name, v.phone ?? null, v.password_hash]);
    staffChanged();
    return { id: same.id, restored: true };
  }
  const r = await db.query("INSERT INTO staff(name, role, email, phone, password_hash) VALUES ($1, 'WAITER', $2, $3, $4)",
    [v.name, v.email, v.phone ?? null, v.password_hash]);
  staffChanged();
  return { id: r.insertId };
}));

api.patch('/admin/waiters/:id', requireRole(ROLES.manager), wrap(async (req) => {
  const w = await waiterById(Number(req.params.id));
  const v = waiterInput(req.body, { partial: true });
  if (v.email && v.email !== w.email && await db.one('SELECT id FROM staff WHERE email = $1 AND id <> $2', [v.email, w.id])) {
    throw new HttpError(409, 'Someone already signs in with that email');
  }
  const cols = Object.keys(v);
  if (!cols.length) return { id: w.id };
  await db.query(`UPDATE staff SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [w.id, ...cols.map((c) => v[c])]);
  staffChanged();
  return { id: w.id };
}));

api.delete('/admin/waiters/:id', requireRole(ROLES.manager), wrap(async (req) => {
  const w = await waiterById(Number(req.params.id));
  const { rows } = await db.query('SELECT COUNT(*) AS n FROM table_sessions WHERE waiter_id = $1 AND closed_at IS NULL', [w.id]);
  const n = Number(rows[0].n);
  if (n) throw new HttpError(409, `${w.name} still serves ${n} open table${n > 1 ? 's' : ''}. Move ${n > 1 ? 'them' : 'it'} with Reassign waiter on the Tables tab first.`);
  await db.query('UPDATE shifts SET clock_out_at = now() WHERE staff_id = $1 AND clock_out_at IS NULL', [w.id]);
  await db.query('UPDATE staff SET is_active = false WHERE id = $1', [w.id]);
  setCutoff(w.id, Infinity); // their signed-in phone stops working now
  staffChanged();
  return { id: w.id };
}));

// ---- restaurant settings (details on the bill, UPI, tax) ----
const SETTING_FIELDS = { restaurantName: 'restaurant_name', tagline: 'tagline', address: 'address', phone: 'phone', gstin: 'gstin', fssai: 'fssai',
  upiId: 'upi_id', upiName: 'upi_name', googleReviewUrl: 'google_review_url', taxPercent: 'tax_percent',
  printerHost: 'printer_host', printerPort: 'printer_port', printerPaper: 'printer_paper', printerAuto: 'printer_auto',
  billPrinter: 'bill_printer', billPaper: 'bill_paper', billMode: 'bill_mode' };
api.get('/admin/settings', requireRole(ROLES.manager), wrap(async () => {
  const s = await getSettings();
  const out = Object.fromEntries(Object.entries(SETTING_FIELDS).map(([k, col]) => [k, s[col] ?? '']));
  out.printerAuto = !!s.printer_auto;
  return out;
}));
// Printer settings are the only ones an admin or manager may change; the rest (name, address, tax, GSTIN, UPI,
// review link) only the super admin.
const PRINTER_SETTINGS = ['printerHost', 'printerPort', 'printerPaper', 'printerAuto', 'billPrinter', 'billPaper', 'billMode'];
api.put('/admin/settings', requireRole(ROLES.manager), wrap(async (req) => {
  const b = req.body || {};
  const v = {};
  const owner = req.user.role === 'SUPER_ADMIN';
  const text = (k, max) => { if (b[k] !== undefined) v[SETTING_FIELDS[k]] = String(b[k] || '').trim().slice(0, max) || null; };
  text('tagline', 150); text('address', 200); text('phone', 40); text('gstin', 20); text('fssai', 20); text('upiId', 80); text('upiName', 60); text('googleReviewUrl', 300);
  if (b.restaurantName !== undefined) {
    const n = String(b.restaurantName).trim();
    if (n.length < 2 || n.length > 60) throw new HttpError(400, 'Restaurant name must be 2 to 60 characters');
    v.restaurant_name = n;
  }
  if (v.gstin && !/^[0-9A-Z]{15}$/i.test(v.gstin)) throw new HttpError(400, 'GSTIN is 15 letters and digits, e.g. 29ABCDE1234F1Z5');
  if (v.gstin) v.gstin = v.gstin.toUpperCase();
  if (v.fssai && !/^\d{14}$/.test(v.fssai)) throw new HttpError(400, 'FSSAI licence number is 14 digits');
  if (v.upi_id && !/^[\w.\-]{2,256}@[a-zA-Z][a-zA-Z0-9.]{1,64}$/.test(v.upi_id)) throw new HttpError(400, 'UPI ID looks like name@bank, e.g. myrestaurant@okhdfcbank');
  if (v.google_review_url) {
    // Only Google's own review / Maps links, so the guest page never sends people somewhere else.
    let u;
    try { u = new URL(v.google_review_url); } catch { u = null; }
    const googleHost = /^(g\.page|goo\.gl|maps\.app\.goo\.gl|(www\.|search\.|maps\.)?google\.[a-z.]{2,6})$/i;
    if (!u || u.protocol !== 'https:' || !googleHost.test(u.hostname)) {
      throw new HttpError(400, 'Paste the review link from your Google Business Profile, e.g. https://g.page/r/…/review');
    }
    v.google_review_url = u.toString();
  }
  // bill printer: a private (LAN) IPv4 address only, so the server is never pointed at outside hosts
  if (b.printerHost !== undefined) {
    const h = String(b.printerHost || '').trim();
    if (h && !isLanAddress(h)) throw new HttpError(400, 'Printer IP must be a local network address, e.g. 192.168.1.50');
    v.printer_host = h || null;
  }
  if (b.printerPort !== undefined) {
    const p = Number(b.printerPort || 9100);
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new HttpError(400, 'Printer port is a number from 1 to 65535 (usually 9100)');
    v.printer_port = p;
  }
  if (b.printerPaper !== undefined) {
    if (![58, 80].includes(Number(b.printerPaper))) throw new HttpError(400, 'Paper width is 58 or 80 mm');
    v.printer_paper = Number(b.printerPaper);
  }
  if (b.printerAuto !== undefined) v.printer_auto = !!b.printerAuto;
  // bill printer: a printer installed on the PC that runs the print agent (empty: that PC's default printer)
  if (b.billPrinter !== undefined) v.bill_printer = String(b.billPrinter || '').trim().slice(0, 120) || null;
  if (b.billPaper !== undefined) {
    if (![58, 80].includes(Number(b.billPaper))) throw new HttpError(400, 'Paper width is 58 or 80 mm');
    v.bill_paper = Number(b.billPaper);
  }
  if (b.billMode !== undefined) {
    if (!['driver', 'raw'].includes(b.billMode)) throw new HttpError(400, 'Choose how bills are printed');
    v.bill_mode = b.billMode;
  }
  if (b.taxPercent !== undefined) {
    const t = Number(b.taxPercent);
    if (!Number.isFinite(t) || t < 0 || t > 40) throw new HttpError(400, 'Tax must be between 0 and 40%');
    v.tax_percent = t;
  }
  if (!owner) {
    // Values sent unchanged are fine (the page sends the whole form); a real change outside the printer settings is refused.
    const s = await getSettings();
    const printerCols = new Set(PRINTER_SETTINGS.map((k) => SETTING_FIELDS[k]));
    const same = (col) => (typeof v[col] === 'number' ? Number(s[col]) === v[col] : String(v[col] ?? '') === String(s[col] ?? ''));
    const changed = Object.keys(v).filter((col) => !printerCols.has(col) && !same(col));
    if (changed.length) throw new HttpError(403, 'Only the super admin can change the restaurant details, tax, UPI and review link. You can change the printer settings.');
    for (const col of Object.keys(v)) if (!printerCols.has(col)) delete v[col];
  }
  const cols = Object.keys(v);
  if (cols.length) await db.query(`UPDATE settings SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE id = 1`, cols.map((c) => v[c]));
  emit('menu.changed', {}, ['admin', 'kitchen', 'customers']);
  return { ok: true };
}));

// print a test slip on the kitchen or bill printer, with the details typed in Settings (saved or not)
api.post('/admin/printer/test', requireRole(ROLES.manager), wrap(async (req) => {
  const st = await getSettings();
  const b = req.body || {};
  const bill = b.target === 'bill';
  const cols = paperCols(b.paper ?? (bill ? st.bill_paper : st.printer_paper));
  const dest = bill ? String(b.printer ?? st.bill_printer ?? '').trim().slice(0, 120) : kitchenDest(st, b.host ?? st.printer_host, b.port ?? st.printer_port);
  const label = `Test slip (${bill ? 'bill' : 'kitchen'} printer)`;
  let job = { bytes: testSlip(st.restaurant_name, cols) };
  if (bill) job = await billJob(testRows(st.restaurant_name, cols), cols, { ...st, bill_mode: b.mode ?? st.bill_mode });
  const id = await queueJob({ target: bill ? 'bill' : 'kitchen', dest, label, ...job, by: req.user.id });
  return waitForJob(id, bill ? 15000 : 9000);
}));

// the print agent: status for Settings, and downloading it (a new key each time: an older copy stops working)
api.get('/admin/print-agent', requireRole(ROLES.manager), wrap(async () => {
  const jobs = await db.many(`SELECT id, target, label, status, error, created_at FROM print_jobs ORDER BY id DESC LIMIT 8`);
  return { ...(await agentStatus()), jobs };
}));
api.post('/admin/print-agent/download', requireRole(ROLES.manager), wrap(async (req) => {
  const local = /localhost|127\.0\.0\.1/.test(config.publicUrl);
  const server = local ? `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}` : config.publicUrl;
  return { filename: 'EuphoriaPrintAgent.ps1', script: await newAgentScript(server) };
}));
// the agent's own calls (its key, not a staff login)
api.post('/print-agent/poll', requireAgent, wrap((req) => agentPoll(req)));
api.post('/print-agent/jobs/:id/result', requireAgent, wrap((req) => agentResult(req.params.id, req.body)));

// ---- offers ----
const offersChanged = () => emit('menu.changed', {}, ['admin', 'customers']);
api.get('/admin/offers', requireRole(ROLES.manager), wrap(async () => {
  const s = await getSettings();
  const running = new Set((await runningOffers(s)).map((o) => o.id));
  const list = await db.many(`SELECT o.*, c.name AS category FROM offers o LEFT JOIN menu_categories c ON c.id = o.category_id ORDER BY o.is_active DESC, o.id DESC`);
  return list.map((o) => ({ ...o, running: running.has(o.id), detail: describeOffer(o, s.currency) }));
}));
const OFFER_COLS = ['title', 'kind', 'value', 'min_bill', 'days', 'start_time', 'end_time', 'category_id', 'is_active'];
api.post('/admin/offers', requireRole(ROLES.manager), wrap(async (req) => {
  const o = offerInput(req.body);
  const ins = await db.query(`INSERT INTO offers(${OFFER_COLS.join(', ')}) VALUES (${OFFER_COLS.map((_, i) => `$${i + 1}`).join(', ')})`,
    OFFER_COLS.map((c) => (c === 'days' ? JSON.stringify(o[c]) : o[c])));
  const r = await db.one('SELECT * FROM offers WHERE id = $1', [ins.insertId]);
  offersChanged();
  return r;
}));
api.put('/admin/offers/:id', requireRole(ROLES.manager), wrap(async (req) => {
  const o = offerInput(req.body);
  const upd = await db.query(`UPDATE offers SET ${OFFER_COLS.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`,
    [Number(req.params.id), ...OFFER_COLS.map((c) => (c === 'days' ? JSON.stringify(o[c]) : o[c]))]);
  const r = upd.rowCount ? await db.one('SELECT * FROM offers WHERE id = $1', [Number(req.params.id)]) : null;
  if (!r) throw new HttpError(404, 'Offer not found');
  offersChanged();
  return r;
}));
api.delete('/admin/offers/:id', requireRole(ROLES.manager), wrap(async (req) => {
  const r = await db.query('DELETE FROM offers WHERE id = $1', [Number(req.params.id)]);
  if (!r.rowCount) throw new HttpError(404, 'Offer not found');
  offersChanged();
}));

// ---- reports ----
api.get('/admin/waiters/performance', requireRole(ROLES.manager), wrap((req) => waiterPerformance(Number(req.query.days || 7))));
api.get('/admin/reports', requireRole(ROLES.manager), wrap(async (req) => {
  const from = String(req.query.from || ''); const to = String(req.query.to || '');
  const r = await buildReport({ from, to, detail: req.query.detail === '1' });
  // an export carries every bill and expense, so the super admin sees who took one
  if (req.query.detail === '1') {
    const kind = req.query.export === 'csv' ? 'CSV' : 'Excel';
    logActivity({ staffId: req.user.id, action: 'export', detail: `Exported the report as ${kind} (${from || 'start'} to ${to || 'today'})`, ip: req.ip, method: 'GET', path: '/api/admin/reports', status: 200 });
  }
  return r;
}));
// daily / weekly / monthly / yearly sales with the period before each
api.get('/admin/sales', requireRole(ROLES.manager), wrap((req) => salesTrends(String(req.query.by || 'day'))));

// ---- menu management (manager adds / edits / removes; chef can mark sold out) ----
const STATIONS = ['kitchen', 'bar'];
const menuChanged = () => emit('menu.changed', {}, ['admin', 'kitchen', 'customers']);

/** Validate the item form. partial = only check the fields that were sent (for edits). */
function menuItemInput(b = {}, partial = false) {
  const has = (k) => b[k] !== undefined;
  const out = {};
  if (!partial || has('name')) {
    const name = String(b.name ?? '').trim();
    if (name.length < 2 || name.length > 60) throw new HttpError(400, 'Name must be 2 to 60 characters');
    out.name = name;
  }
  if (!partial || has('categoryId')) {
    out.category_id = Number(b.categoryId);
    if (!Number.isInteger(out.category_id)) throw new HttpError(400, 'Pick a category');
  }
  if (!partial || has('price')) {
    const price = Number(b.price);
    if (!Number.isFinite(price) || price < 0 || price > 100000) throw new HttpError(400, 'Enter a valid price');
    out.price = Math.round(price * 100) / 100;
  }
  if (has('description')) out.description = String(b.description || '').trim().slice(0, 200) || null;
  if (has('isVeg')) out.is_veg = Boolean(b.isVeg);
  if (has('gstApplicable')) out.gst_applicable = Boolean(b.gstApplicable);
  if (has('isAvailable')) out.is_available = Boolean(b.isAvailable);
  if (has('station')) {
    if (!STATIONS.includes(b.station)) throw new HttpError(400, 'Station must be kitchen or bar');
    out.station = b.station;
  }
  if (has('options')) out.options = JSON.stringify(cleanOptions(b.options));
  if (has('stockLeft')) {
    if (b.stockLeft === null || b.stockLeft === '') out.stock_left = null;
    else {
      out.stock_left = Number(b.stockLeft);
      if (!Number.isInteger(out.stock_left) || out.stock_left < 0 || out.stock_left > 10000) throw new HttpError(400, 'Portions left must be 0 to 10000, or empty for no limit');
      // setting a count decides availability: 0 = sold out, more = back on
      if (!has('isAvailable')) out.is_available = out.stock_left > 0;
    }
  }
  if (has('prepMinutes')) {
    out.prep_minutes = Number(b.prepMinutes);
    if (!Number.isInteger(out.prep_minutes) || out.prep_minutes < 1 || out.prep_minutes > 180) throw new HttpError(400, 'Prep time must be 1 to 180 minutes');
  }
  return out;
}

async function assertCategory(id) {
  if (id !== undefined && !(await db.one('SELECT 1 FROM menu_categories WHERE id = $1', [id]))) throw new HttpError(400, 'Category not found');
}

api.get('/admin/menu', requireRole([...ROLES.manager, 'CHEF']), wrap(() =>
  db.many(`SELECT m.*, c.name AS category, FLOOR(UNIX_TIMESTAMP(im.updated_at)) AS image_v
           FROM menu_items m JOIN menu_categories c ON c.id = m.category_id
           LEFT JOIN menu_images im ON im.menu_item_id = m.id
           WHERE NOT m.is_archived ORDER BY c.sort_order, c.id, m.name`)));

api.get('/admin/categories', requireRole([...ROLES.manager, 'CHEF']), wrap(() =>
  db.many(`SELECT c.id, c.name, c.sort_order, SUM(CASE WHEN m.id IS NOT NULL AND NOT m.is_archived THEN 1 ELSE 0 END) AS items
           FROM menu_categories c LEFT JOIN menu_items m ON m.category_id = c.id GROUP BY c.id ORDER BY c.sort_order, c.id`)));

api.post('/admin/categories', requireRole(ROLES.manager), wrap(async (req) => {
  const name = String(req.body?.name ?? '').trim();
  if (name.length < 2 || name.length > 40) throw new HttpError(400, 'Category name must be 2 to 40 characters');
  if (await db.one('SELECT 1 FROM menu_categories WHERE lower(name) = lower($1)', [name])) throw new HttpError(409, `${name} already exists`);
  const { next } = await db.one('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM menu_categories');
  const ins = await db.query('INSERT INTO menu_categories(name, sort_order) VALUES ($1, $2)', [name, next]);
  const c = await db.one('SELECT * FROM menu_categories WHERE id = $1', [ins.insertId]);
  menuChanged();
  return c;
}));

api.post('/admin/menu', requireRole(ROLES.manager), wrap(async (req) => {
  const f = { is_veg: true, gst_applicable: true, is_available: true, station: 'kitchen', prep_minutes: 15, description: null, options: '[]', stock_left: null, ...menuItemInput(req.body) };
  await assertCategory(f.category_id);
  if (await db.one('SELECT 1 FROM menu_items WHERE lower(name) = lower($1) AND NOT is_archived', [f.name])) {
    throw new HttpError(409, `${f.name} is already on the menu`);
  }
  const ins = await db.query(`INSERT INTO menu_items(category_id, name, description, price, is_veg, gst_applicable, prep_minutes, station, is_available, options, stock_left)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [f.category_id, f.name, f.description, f.price, f.is_veg, f.gst_applicable, f.prep_minutes, f.station, f.is_available, f.options, f.stock_left]);
  const m = await db.one('SELECT * FROM menu_items WHERE id = $1', [ins.insertId]);
  menuChanged();
  return m;
}));

// Editing a dish (name, price, category, options…) is for the super admin only. Admins, managers and chefs may only
// mark it sold out / back on and set the portions left, which service needs all day.
const SERVICE_FIELDS = ['isAvailable', 'stockLeft'];
api.patch('/admin/menu/:id', requireRole([...ROLES.manager, 'CHEF']), wrap(async (req) => {
  const b = req.body || {};
  const limited = req.user.role !== 'SUPER_ADMIN';
  if (limited && req.user.role !== 'CHEF' && Object.keys(b).some((k) => !SERVICE_FIELDS.includes(k))) {
    throw new HttpError(403, 'Only the super admin can edit a dish. You can mark it sold out or set the portions left.');
  }
  const f = menuItemInput(limited ? { isAvailable: b.isAvailable, stockLeft: b.stockLeft } : b, true);
  if (!Object.keys(f).length) throw new HttpError(400, 'Nothing to change');
  await assertCategory(f.category_id);
  if (f.name && await db.one('SELECT 1 FROM menu_items WHERE lower(name) = lower($1) AND id <> $2 AND NOT is_archived', [f.name, Number(req.params.id)])) {
    throw new HttpError(409, `${f.name} is already on the menu`);
  }
  const cols = Object.keys(f);
  const upd = await db.query(
    `UPDATE menu_items SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1 AND NOT is_archived`,
    [Number(req.params.id), ...cols.map((c) => f[c])]);
  const m = upd.rowCount ? await db.one('SELECT * FROM menu_items WHERE id = $1', [Number(req.params.id)]) : null;
  if (!m) throw new HttpError(404, 'Item not found');
  menuChanged();
  return m;
}));

// Dish photo upload: the raw image file is the request body (the admin page shrinks it first).
api.put('/admin/menu/:id/image', requireRole(ROLES.manager),
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: MAX_IMAGE_BYTES }),
  wrap(async (req) => {
    // a dish's first photo can be added by an admin or manager; changing an existing one is for the super admin
    if (req.user.role !== 'SUPER_ADMIN' && await db.one('SELECT 1 FROM menu_images WHERE menu_item_id = $1', [Number(req.params.id)])) {
      throw new HttpError(403, 'This dish already has a photo. Only the super admin can change it.');
    }
    const r = await saveMenuImage(Number(req.params.id), req.body);
    menuChanged();
    return r;
  }));

api.delete('/admin/menu/:id/image', requireRole(ROLES.super), wrap(async (req) => {
  const r = await deleteMenuImage(Number(req.params.id));
  menuChanged();
  return r;
}));

// Remove from the menu. Archived, not deleted, so past orders and bills keep their item.
api.delete('/admin/menu/:id', requireRole(ROLES.manager), wrap(async (req) => {
  const m = await db.one('SELECT id, name FROM menu_items WHERE id = $1 AND NOT is_archived', [Number(req.params.id)]);
  if (m) await db.query('UPDATE menu_items SET is_archived = true, is_available = false WHERE id = $1', [m.id]);
  if (!m) throw new HttpError(404, 'Item not found');
  menuChanged();
  return m;
}));

// ================= errors =================
// ================= super admin (owner only) =================
api.use('/super', superApi);
// ================= expenses (admin, manager, super admin) =================
api.use('/admin/expenses', expensesApi);

api.use((err, req, res, _next) => {
  const status = err.status || 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Something went wrong' : err.message,
    ...(status < 500 && err instanceof HttpError && err.code ? { code: err.code } : {}) });
});
