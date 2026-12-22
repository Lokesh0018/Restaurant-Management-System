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
    return jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
}

export const ROLES = {
  kitchen: ['CHEF', 'EXPO', 'MANAGER', 'ADMIN'],
  waiter: ['WAITER', 'MANAGER', 'ADMIN'],
  manager: ['MANAGER', 'ADMIN'],
  staff: ['CHEF', 'EXPO', 'WAITER', 'CASHIER', 'MANAGER', 'ADMIN'],
};

export function requireRole(allowed) {
  return (req, res, next) => {
    const h = req.headers.authorization || '';
    const user = verifyStaffToken(h.startsWith('Bearer ') ? h.slice(7) : '');
    if (!user) return res.status(401).json({ error: 'Please log in' });
    if (!allowed.includes(user.role)) return res.status(403).json({ error: 'Not allowed for your role' });
    req.user = user;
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
