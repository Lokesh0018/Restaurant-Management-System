// Activity log: every sign-in and every change made through the API, by staff or by guests at a table, so the
// super admin can check who did what and when (Admin → Super admin → Activity log).
import { db } from './db.js';

/** Write one line to the activity log; never fails the request it belongs to. */
export async function logActivity({ staffId = null, email = null, action, detail = null, ip = null, method = null, path = null, status = null }) {
  try {
    await db.query('INSERT INTO activity_log(staff_id, email, action, detail, method, path, status, ip) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [staffId, email, action, detail ? String(detail).slice(0, 300) : null, method, path ? String(path).slice(0, 200) : null, status,
        ip ? String(ip).slice(0, 64) : null]);
  } catch (e) {
    console.warn('[activity] not logged:', e.message);
  }
}

// What each change means, in words. :x parts of the path are filled in from it.
const ROUTES = [
  ['POST', '/public/tables/:no/orders', 'Placed an order at table :no'],
  ['POST', '/public/tables/:no/request-bill', 'Asked for the bill at table :no'],
  ['POST', '/public/tables/:no/call-waiter', 'Called a waiter to table :no'],
  ['POST', '/public/tables/:no/upi-paid', 'Said they paid by UPI at table :no'],
  ['POST', '/public/tables/:no/feedback', 'Left feedback at table :no'],
  ['POST', '/public/tables/:no/orders/:id/cancel', 'Cancelled order :id at table :no'],
  ['POST', '/orders/:id/status', 'Changed the status of order :id'],
  ['POST', '/order-items/:id/done', 'Ticked a dish done (item :id)'],
  ['POST', '/orders/:id/confirm', 'Confirmed order :id'],
  ['POST', '/orders/:id/serve', 'Served order :id'],
  ['POST', '/sessions/:id/print-bill', 'Printed the bill (session :id)'],
  ['POST', '/print/kitchen', 'Printed a kitchen slip'],
  ['POST', '/sessions/:id/claim', 'Accepted a table (session :id)'],
  ['POST', '/sessions/:id/bill', 'Made the bill (session :id)'],
  ['POST', '/sessions/:id/payment', 'Recorded a payment (session :id)'],
  ['POST', '/sessions/:id/close', 'Closed a table (session :id)'],
  ['POST', '/sessions/:id/unlock', 'Unlocked ordering (session :id)'],
  ['POST', '/shifts/clock-in', 'Clocked in'],
  ['POST', '/shifts/clock-out', 'Clocked out'],
  ['POST', '/admin/tables', 'Added a table'],
  ['PATCH', '/admin/tables/:no', 'Edited table :no'],
  ['DELETE', '/admin/tables/:no', 'Removed table :no'],
  ['POST', '/admin/parcels', 'Started a parcel order'],
  ['PATCH', '/admin/parcels/:id', 'Edited parcel :id'],
  ['POST', '/admin/parcels/:id/orders', 'Added dishes to parcel :id'],
  ['DELETE', '/admin/parcels/:id', 'Removed parcel :id'],
  ['POST', '/admin/tables/:no/orders', 'Added dishes to table :no'],
  ['PATCH', '/admin/order-items/:id', 'Changed a dish quantity (item :id)'],
  ['DELETE', '/admin/order-items/:id', 'Removed a dish from an order (item :id)'],
  ['POST', '/admin/sessions/:id/reassign', 'Reassigned the waiter (session :id)'],
  ['POST', '/admin/staff/:id/clock-in', 'Clocked in staff #:id'],
  ['POST', '/admin/staff/:id/clock-out', 'Clocked out staff #:id'],
  ['POST', '/admin/waiters', 'Added a waiter'],
  ['PATCH', '/admin/waiters/:id', 'Edited waiter #:id'],
  ['DELETE', '/admin/waiters/:id', 'Removed waiter #:id'],
  ['PUT', '/admin/settings', 'Changed restaurant settings'],
  ['POST', '/admin/printer/test', 'Printed a test page'],
  ['POST', '/admin/print-agent/download', 'Downloaded the print agent'],
  ['POST', '/admin/offers', 'Added an offer'],
  ['PUT', '/admin/offers/:id', 'Edited offer #:id'],
  ['DELETE', '/admin/offers/:id', 'Removed offer #:id'],
  ['POST', '/admin/categories', 'Added a menu category'],
  ['POST', '/admin/menu', 'Added a dish'],
  ['PATCH', '/admin/menu/:id', 'Edited dish #:id'],
  ['PUT', '/admin/menu/:id/image', 'Changed the photo of dish #:id'],
  ['DELETE', '/admin/menu/:id/image', 'Removed the photo of dish #:id'],
  ['DELETE', '/admin/menu/:id', 'Removed dish #:id'],
  ['POST', '/admin/expenses', 'Added an expense'],
  ['PATCH', '/admin/expenses/:id', 'Edited expense #:id'],
  ['DELETE', '/admin/expenses/:id', 'Removed expense #:id'],
].map(([method, pattern, text]) => {
  const names = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '/?$');
  return { method, re, names, text };
});

function describe(method, path) {
  for (const r of ROUTES) {
    if (r.method !== method) continue;
    const m = path.match(r.re);
    if (m) return r.names.reduce((t, n, i) => t.replace(':' + n, decodeURIComponent(m[i + 1])), r.text);
  }
  return `${method} ${path}`;
}

// Fields never written to the log.
const SECRET = /pass|token|secret|^k$|key|image|data/i;
function bodySummary(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) && !body.length) return '';
  try {
    const clean = JSON.stringify(body, (k, v) => (k && SECRET.test(k) ? undefined : v));
    return clean && clean !== '{}' ? clean.slice(0, 180) : '';
  } catch {
    return '';
  }
}

// Requests that are not changes by a person, or that log themselves.
const SKIP = [/^\/auth\//, /^\/print-agent\//, /^\/super\//];

/** Express middleware for /api: after each change is answered, log who made it and how it went. */
export function auditTrail(req, res, next) {
  const path = req.path; // without the query string (a table's QR key stays out of the log)
  if (req.method === 'GET' || req.method === 'HEAD') {
    // reads are not logged, except a signed-in person opening something their role may not see
    res.on('finish', () => {
      if (res.statusCode !== 403 || !req.user) return;
      logActivity({ staffId: req.user.id, action: 'change', detail: `Tried to open ${'/api' + path} (refused)`, ip: req.ip, method: req.method, path: '/api' + path, status: 403 });
    });
    return next();
  }
  if (req.method === 'OPTIONS') return next();
  if (SKIP.some((re) => re.test(path))) return next();
  const body = bodySummary(req.body);
  res.on('finish', () => {
    const user = req.user;
    const guest = !user && req.tableNo;
    if (!user && !guest) return; // refused before anyone was identified
    const text = describe(req.method, path) + (res.statusCode >= 400 ? ' (refused)' : '') + (body ? ' · ' + body : '');
    logActivity({
      staffId: user?.id ?? null,
      email: guest ? `Guest at table ${req.tableNo}` : null,
      action: guest ? 'guest' : 'change',
      detail: text, ip: req.ip, method: req.method, path: '/api' + path, status: res.statusCode,
    });
  });
  next();
}
