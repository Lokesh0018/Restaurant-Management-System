// Super admin: what only the owner's SUPER_ADMIN account may do (an Admin cannot).
//  - every staff account of every role: add, edit, change role, reset password, turn off / on
//  - sign a person out of every device, or everyone at once
//  - the activity log: every sign-in, wrong password and every change made by staff or guests (see audit.js)
//  - system status and a full database backup (JSON)
import os from 'node:os';
import express from 'express';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { db } from '../db.js';
import { emit, kickStaff } from '../realtime.js';
import { requireRole, ROLES, ALL_ROLES, setCutoff } from '../auth.js';
import { HttpError } from '../services/common.js';
import { logActivity } from '../audit.js';
import { getSettings } from '../services/common.js';
import { billEditPreview, changeBillDiscount, setBillPayment, unpayBill, deleteBill, setBillDate, setBillStatus, billItems, changeBillItems } from '../services/bill-admin.js';

export const superApi = express.Router();
superApi.use(requireRole(ROLES.super));
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((out) => { if (!res.headersSent) res.json(out ?? { ok: true }); }, next);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLE_LABEL = { SUPER_ADMIN: 'Super admin', ADMIN: 'Admin', MANAGER: 'Manager', CHEF: 'Chef', EXPO: 'Expo', WAITER: 'Waiter', CASHIER: 'Cashier' };

// Super admin actions get a readable line of their own (the generic request line is skipped for /super).
const audit = (req, action, detail) => logActivity({ staffId: req.user.id, action, detail, ip: req.ip, path: req.originalUrl, method: req.method, status: 200 });

/** Sign-ins of this person made before now stop working (every device). */
async function signOut(id) {
  await db.query('UPDATE staff SET tokens_after = UTC_TIMESTAMP() WHERE id = $1', [id]);
  setCutoff(id, Math.floor(Date.now() / 1000));
  kickStaff([id]);
}

function staffInput(b = {}, partial = false) {
  const v = {};
  if (!partial || b.name !== undefined) {
    const name = String(b.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 60) throw new HttpError(400, 'Name must be 2 to 60 characters');
    v.name = name;
  }
  if (!partial || b.email !== undefined) {
    const email = String(b.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 190) throw new HttpError(400, 'Enter a valid email; they sign in with it');
    v.email = email;
  }
  if (b.phone !== undefined) {
    const phone = String(b.phone || '').trim();
    if (phone && !/^\+?[\d\s-]{6,20}$/.test(phone)) throw new HttpError(400, 'Phone has 6 to 20 digits, e.g. +91 98765 43210');
    v.phone = phone || null;
  }
  if (!partial || b.role !== undefined) {
    if (!ALL_ROLES.includes(b.role)) throw new HttpError(400, 'Pick a role');
    v.role = b.role;
  }
  if (!partial || b.password) {
    const pw = String(b.password || '');
    if (pw.length < 8 || pw.length > 72) throw new HttpError(400, 'Password must be 8 to 72 characters');
    v.password_hash = bcrypt.hashSync(pw, 10);
  }
  if (b.isActive !== undefined) v.is_active = Boolean(b.isActive);
  return v;
}

async function staffById(id) {
  const s = await db.one('SELECT id, name, role, email, is_active FROM staff WHERE id = $1', [id]);
  if (!s) throw new HttpError(404, 'That staff member was not found');
  return s;
}
async function activeSuperAdmins(exceptId) {
  const r = await db.one("SELECT COUNT(*) AS n FROM staff WHERE role = 'SUPER_ADMIN' AND is_active AND id <> $1", [exceptId]);
  return Number(r.n);
}
const changed = () => emit('admin.changed', {}, ['admin']);

// ---- staff of every role
superApi.get('/staff', wrap(async () => {
  const staff = await db.many(`
    SELECT s.id, s.name, s.role, s.email, s.phone, s.is_active, s.created_at,
      (SELECT MAX(a.at) FROM activity_log a WHERE a.staff_id = s.id AND a.action = 'login') AS last_login,
      (SELECT COUNT(*) FROM activity_log a WHERE a.staff_id = s.id AND a.at > UTC_TIMESTAMP() - INTERVAL 1 DAY) AS actions_24h,
      EXISTS (SELECT 1 FROM shifts sh WHERE sh.staff_id = s.id AND sh.clock_out_at IS NULL) AS on_shift,
      (SELECT COUNT(*) FROM table_sessions t WHERE t.waiter_id = s.id AND t.closed_at IS NULL) AS open_tables
    FROM staff s
    ORDER BY s.is_active DESC, FIELD(s.role, 'SUPER_ADMIN','ADMIN','MANAGER','CASHIER','CHEF','EXPO','WAITER'), s.name`);
  return {
    staff: staff.map((s) => ({ ...s, on_shift: Boolean(s.on_shift), open_tables: Number(s.open_tables), actions_24h: Number(s.actions_24h) })),
    roles: ALL_ROLES,
  };
}));

superApi.post('/staff', wrap(async (req) => {
  const v = staffInput(req.body);
  if (await db.one('SELECT id FROM staff WHERE email = $1', [v.email])) throw new HttpError(409, 'Someone already signs in with that email');
  const r = await db.query('INSERT INTO staff(name, role, email, phone, password_hash) VALUES ($1,$2,$3,$4,$5)',
    [v.name, v.role, v.email, v.phone ?? null, v.password_hash]);
  await audit(req, 'staff.add', `Added ${v.name} (${v.email}) as ${ROLE_LABEL[v.role]}`);
  changed();
  return { id: r.insertId };
}));

superApi.patch('/staff/:id', wrap(async (req) => {
  const s = await staffById(Number(req.params.id));
  const v = staffInput(req.body, true);
  const self = s.id === req.user.id;
  if (self && v.role && v.role !== s.role) throw new HttpError(400, 'You cannot change your own role');
  if (self && v.is_active === false) throw new HttpError(400, 'You cannot turn off your own account');
  const losesSuper = s.role === 'SUPER_ADMIN' && s.is_active && ((v.role && v.role !== 'SUPER_ADMIN') || v.is_active === false);
  if (losesSuper && !(await activeSuperAdmins(s.id))) throw new HttpError(400, 'Keep at least one active super admin');
  if (v.email && v.email !== s.email && await db.one('SELECT id FROM staff WHERE email = $1 AND id <> $2', [v.email, s.id])) {
    throw new HttpError(409, 'Someone already signs in with that email');
  }
  if (v.is_active === false) {
    const open = await db.one('SELECT COUNT(*) AS n FROM table_sessions WHERE waiter_id = $1 AND closed_at IS NULL', [s.id]);
    if (Number(open.n)) throw new HttpError(409, `${s.name} still serves ${open.n} open table(s). Move them with Reassign waiter on the Tables tab first.`);
    await db.query('UPDATE shifts SET clock_out_at = now() WHERE staff_id = $1 AND clock_out_at IS NULL', [s.id]);
  }
  const cols = Object.keys(v);
  if (!cols.length) return { id: s.id };
  await db.query(`UPDATE staff SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [s.id, ...cols.map((c) => v[c])]);
  // a new password, a new role or a turned-off account ends the person's current sign-ins
  if (!self && (v.password_hash || (v.role && v.role !== s.role) || v.is_active === false)) await signOut(s.id);
  if (v.is_active === false) { setCutoff(s.id, Infinity); kickStaff([s.id]); }
  if (v.is_active === true && !s.is_active) await signOut(s.id); // back on: a fresh sign-in is needed
  const what = [
    v.name && v.name !== s.name && `name → ${v.name}`, v.email && v.email !== s.email && `email → ${v.email}`, v.phone !== undefined && 'phone',
    v.role && v.role !== s.role && `role ${ROLE_LABEL[s.role]} → ${ROLE_LABEL[v.role]}`, v.password_hash && 'password reset',
    v.is_active === false && 'turned off', v.is_active === true && !s.is_active && 'turned on',
  ].filter(Boolean).join(', ');
  await audit(req, 'staff.edit', `${s.name}: ${what || 'no change'}`);
  changed();
  return { id: s.id };
}));

superApi.post('/staff/:id/signout', wrap(async (req) => {
  const s = await staffById(Number(req.params.id));
  if (s.id === req.user.id) throw new HttpError(400, 'Use Log out to sign yourself out');
  await signOut(s.id);
  await audit(req, 'signout', `${s.name} signed out of every device`);
  return { id: s.id };
}));

superApi.post('/signout-all', wrap(async (req) => {
  await db.query('UPDATE staff SET tokens_after = UTC_TIMESTAMP() WHERE id <> $1', [req.user.id]);
  const now = Math.floor(Date.now() / 1000);
  const others = await db.many('SELECT id, is_active FROM staff WHERE id <> $1', [req.user.id]);
  for (const r of others) setCutoff(r.id, r.is_active ? now : Infinity);
  kickStaff(others.map((r) => r.id));
  await audit(req, 'signout', 'Everyone else signed out of every device');
  return { ok: true };
}));

// ---- activity log: every sign-in and every change, by anyone
const KINDS = {
  logins: "a.action IN ('login','login_failed','logout')",
  failed: "(a.action = 'login_failed' OR a.status >= 400)",
  staff: "a.staff_id IS NOT NULL AND a.action NOT IN ('login','login_failed')",
  guests: "a.action = 'guest'",
  super: "a.action IN ('staff.add','staff.edit','signout','backup','bill_edit','bill_payment','bill_unpaid','bill_delete')",
  team: "s.role IN ('ADMIN','MANAGER')",
  admins: "s.role = 'ADMIN'",
  managers: "s.role = 'MANAGER'",
};
superApi.get('/activity', wrap(async (req) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 300, 1), 2000);
  const where = [KINDS[String(req.query.kind)] || '1=1'];
  const params = [];
  if (req.query.staffId) { params.push(Number(req.query.staffId)); where.push(`a.staff_id = $${params.length}`); }
  // from / to: ISO times (the browser turns its local day into UTC times)
  const time = (v) => { const d = new Date(String(v || '')); return v && !Number.isNaN(d.getTime()) ? d : null; };
  const from = time(req.query.from); const to = time(req.query.to);
  if (from) { params.push(from); where.push(`a.at >= $${params.length}`); }
  if (to) { params.push(to); where.push(`a.at < $${params.length}`); }
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (q) {
    params.push(`%${q}%`);
    const n = params.length;
    where.push(`(a.detail LIKE $${n} OR a.path LIKE $${n} OR a.email LIKE $${n} OR s.name LIKE $${n} OR a.ip LIKE $${n})`);
  }
  return db.many(`SELECT a.id, a.at, a.action, a.detail, a.method, a.path, a.status, a.ip, a.staff_id,
      COALESCE(s.email, a.email) AS email, s.name, s.role
    FROM activity_log a LEFT JOIN staff s ON s.id = a.staff_id
    WHERE ${where.join(' AND ')} ORDER BY a.at DESC, a.id DESC LIMIT ${limit}`, params);
}));

// ---- system status
const started = Date.now();
superApi.get('/system', wrap(async () => {
  const count = async (sql) => Number((await db.one(sql)).n);
  const ver = await db.one('SELECT VERSION() AS v');
  const size = await db.one('SELECT COALESCE(SUM(data_length + index_length), 0) AS n FROM information_schema.tables WHERE table_schema = DATABASE()');
  return {
    server: { node: process.version, platform: `${os.type()} ${os.arch()}`, uptimeSec: Math.round((Date.now() - started) / 1000), memoryMb: Math.round(process.memoryUsage().rss / 1048576) },
    database: { version: ver.v, sizeMb: Math.round(Number(size.n) / 104857.6) / 10 },
    config: { publicUrl: config.publicUrl, demoMode: config.demoMode, redis: Boolean(config.redisUrl), production: process.env.NODE_ENV === 'production' },
    counts: {
      staff: await count('SELECT COUNT(*) AS n FROM staff WHERE is_active'),
      tables: await count('SELECT COUNT(*) AS n FROM restaurant_tables'),
      menuItems: await count('SELECT COUNT(*) AS n FROM menu_items'),
      orders: await count('SELECT COUNT(*) AS n FROM orders'),
      bills: await count('SELECT COUNT(*) AS n FROM bills'),
      openTables: await count('SELECT COUNT(*) AS n FROM table_sessions WHERE closed_at IS NULL'),
      actions24h: await count('SELECT COUNT(*) AS n FROM activity_log WHERE at > UTC_TIMESTAMP() - INTERVAL 1 DAY'),
      failedLogins24h: await count("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'login_failed' AND at > UTC_TIMESTAMP() - INTERVAL 1 DAY"),
    },
  };
}));

// ---- backup: every table as JSON (dish photos and password hashes left out)
superApi.get('/backup', async (req, res, next) => {
  try {
    const tables = await db.many("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name");
    const out = { app: 'euphoria', made_at: new Date().toISOString(), tables: {} };
    for (const { t } of tables) {
      const cols = await db.many('SELECT column_name AS c, data_type AS d FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = $1 ORDER BY ordinal_position', [t]);
      const keep = cols.filter(({ c, d }) => !/blob|binary/i.test(d) && c !== 'password_hash').map(({ c }) => '`' + c + '`');
      out.tables[t] = keep.length ? await db.many(`SELECT ${keep.join(', ')} FROM \`${t}\``) : [];
    }
    await audit(req, 'backup', `Backup downloaded (${tables.length} tables)`);
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="euphoria-backup-${day}.json"`);
    res.send(JSON.stringify(out, null, 1));
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------- bills: change any bill after the fact
const taxNow = async () => Number((await getSettings()).tax_percent);
superApi.get('/bills/:sessionId/preview', wrap(async (req) => billEditPreview(req.params.sessionId, await taxNow())));
superApi.patch('/bills/:sessionId', wrap(async (req) => {
  const r = await changeBillDiscount(req.params.sessionId, req.body?.discount ?? null, await taxNow());
  audit(req, 'bill_edit', `Changed the discount on bill #${r.billNo}: total ${r.before} → ${r.after}`);
  return r;
}));
superApi.post('/bills/:sessionId/payment', wrap(async (req) => {
  const r = await setBillPayment(req.params.sessionId, req.body || {}, req.user);
  audit(req, 'bill_payment', `Set the payment of bill #${r.billNo} to ${r.method}`);
  return r;
}));
superApi.post('/bills/:sessionId/unpay', wrap(async (req) => {
  const r = await unpayBill(req.params.sessionId);
  audit(req, 'bill_unpaid', `Marked bill #${r.billNo} as unpaid`);
  return r;
}));
superApi.patch('/bills/:sessionId/date', wrap(async (req) => {
  const r = await setBillDate(req.params.sessionId, req.body?.issuedAt);
  const fmt = (d) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  audit(req, 'bill_edit', `Changed the date of bill #${r.billNo}: ${fmt(r.before)} → ${fmt(r.after)}`);
  return r;
}));
superApi.post('/bills/:sessionId/status', wrap(async (req) => {
  const r = await setBillStatus(req.params.sessionId, req.body || {}, req.user);
  audit(req, r.status === 'PAID' ? 'bill_payment' : 'bill_unpaid',
    r.status === 'PAID' ? `Set bill #${r.billNo} to paid (${r.method})` : `Set bill #${r.billNo} to unpaid`);
  return r;
}));
superApi.get('/bills/:sessionId/items', wrap(async (req) => billItems(req.params.sessionId)));
superApi.put('/bills/:sessionId/items', wrap(async (req) => {
  const r = await changeBillItems(req.params.sessionId, req.body || {}, await taxNow());
  audit(req, 'bill_edit', `Changed the dishes on bill #${r.billNo} (${r.what.join(', ')}): total ${r.before} → ${r.after}`);
  return r;
}));
superApi.delete('/bills/:sessionId', wrap(async (req) => {
  const r = await deleteBill(req.params.sessionId);
  audit(req, 'bill_delete', `Deleted bill #${r.billNo} (${r.place}, ${r.total}, ${r.status === 'PAID' ? 'paid' : 'unpaid'})`);
  return r;
}));
