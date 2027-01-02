import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from './config.js';

// ---- QR key: each table's QR holds /t/<no>?k=<key>; the key is an HMAC so URLs can't be guessed ----
export function tableKey(tableNo) {
  return crypto.createHmac('sha256', config.qrSecret).update(`table:${tableNo}`).digest('hex').slice(0, 16);
}

export function verifyTableKey(tableNo, k) {
  if (typeof k !== 'string' || k.length !== 16) return false;
  return crypto.timingSafeEqual(Buffer.from(tableKey(tableNo)), Buffer.from(k));
}

export function tableUrl(tableNo) {
  return `${config.publicUrl}/t/${tableNo}?k=${tableKey(tableNo)}`;
}

// ---- staff JWT ----
export function signStaff(staff) {
  return jwt.sign({ id: staff.id, name: staff.name, role: staff.role }, config.jwtSecret, { expiresIn: '14h' });
}

export function verifyStaffToken(token) {
  try {
    const user = jwt.verify(token, config.jwtSecret);
    return revoked(user) ? null : user;
  } catch {
    return null;
  }
}

// SUPER_ADMIN is in every list: it can do everything an admin can, plus the super admin section (ROLES.super).
export const ROLES = {
  kitchen: ['CHEF', 'EXPO', 'MANAGER', 'ADMIN', 'SUPER_ADMIN'],
  waiter: ['WAITER', 'MANAGER', 'ADMIN', 'SUPER_ADMIN'],
  manager: ['MANAGER', 'ADMIN', 'SUPER_ADMIN'],
  staff: ['CHEF', 'EXPO', 'WAITER', 'CASHIER', 'MANAGER', 'ADMIN', 'SUPER_ADMIN'],
  super: ['SUPER_ADMIN'],
};
export const ALL_ROLES = ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'CHEF', 'EXPO', 'WAITER', 'CASHIER'];
/** Manager-level or above (discounts, any table, any order step). */
export const isBoss = (role) => ROLES.manager.includes(role);

// ---- remote sign-out: a staff id maps to the time (seconds) before which its sign-ins stop working.
// Kept in memory and re-read from the database every minute, so it also works with several servers.
const cutoffs = new Map();
export function setCutoff(staffId, seconds) { cutoffs.set(Number(staffId), seconds); }
export async function loadCutoffs(db) {
  const rows = await db.many('SELECT id, UNIX_TIMESTAMP(tokens_after) AS t, is_active FROM staff WHERE tokens_after IS NOT NULL OR NOT is_active');
  cutoffs.clear();
  for (const r of rows) cutoffs.set(Number(r.id), r.is_active ? Number(r.t) : Infinity);
}
export function startCutoffRefresh(db) {
  const tick = () => loadCutoffs(db).catch((e) => console.warn('[auth] could not refresh sign-outs:', e.message));
  setInterval(tick, 60000).unref?.();
  return tick();
}
const revoked = (user) => { const t = cutoffs.get(Number(user.id)); return t !== undefined && !(user.iat >= t); };

export function requireRole(allowed) {
  return (req, res, next) => {
    const h = req.headers.authorization || '';
    const user = verifyStaffToken(h.startsWith('Bearer ') ? h.slice(7) : '');
    if (!user) return res.status(401).json({ error: 'Please log in' });
    req.user = user; // set first, so a refused attempt still shows who tried it in the activity log
    if (!allowed.includes(user.role)) return res.status(403).json({ error: 'Not allowed for your role' });
    next();
  };
}

// customer requests carry tableNo in the URL and k in query/body
export function requireTable(req, res, next) {
  const tableNo = Number(req.params.no);
  const k = req.query.k || req.body?.k;
  if (!Number.isInteger(tableNo) || !verifyTableKey(tableNo, k)) {
    return res.status(403).json({ error: 'Invalid table QR code. Please scan the QR on your table again.' });
  }
  req.tableNo = tableNo;
  next();
}
