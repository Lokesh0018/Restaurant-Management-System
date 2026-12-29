import { db } from '../db.js';
import { emit } from '../realtime.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const ACTIVE_STATUSES = ['PENDING', 'ACCEPTED', 'PREPARING', 'PREPARED', 'READY'];
export const FINAL_STATUSES = ['SERVED', 'REJECTED', 'CANCELLED'];

export async function getSettings(q = db) {
  const { rows } = await q.query('SELECT * FROM settings WHERE id = 1');
  return rows[0];
}

/** Minutes the restaurant's time zone is ahead of UTC right now (Asia/Kolkata → 330). Used for "today" and reports. */
export function tzOffsetMinutes(timeZone = 'Asia/Kolkata', at = new Date()) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(at).map((x) => [x.type, x.value]));
    const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    return Math.round((local - Math.floor(at.getTime() / 60000) * 60000) / 60000);
  } catch {
    return -at.getTimezoneOffset();
  }
}

/** SQL for "this UTC time column falls on today's local date"; $n is the offset in minutes. */
export const isLocalToday = (col, n) => `DATE(${col} + INTERVAL $${n} MINUTE) = DATE(UTC_TIMESTAMP(6) + INTERVAL $${n} MINUTE)`;

const ORDER_SELECT = `
  SELECT o.id, o.order_no, o.status, o.customer_note, o.subtotal, o.status_reason, o.sla_alerted,
         o.created_at, o.accepted_at, o.preparing_at, o.prepared_at, o.ready_at, o.served_at, o.closed_at,
         o.table_session_id, t.table_no, ts.waiter_id, ts.status AS session_status,
         ts.kind AS session_kind, ts.parcel_no, ts.customer_name,
         w.name AS waiter_name, cb.name AS confirmed_by_name
  FROM orders o
  JOIN table_sessions ts ON ts.id = o.table_session_id
  JOIN restaurant_tables t ON t.id = o.table_id
  LEFT JOIN staff w ON w.id = ts.waiter_id
  LEFT JOIN staff cb ON cb.id = o.confirmed_by`;

export async function ordersWhere(where, params, q = db) {
  const { rows } = await q.query(`${ORDER_SELECT} WHERE ${where} ORDER BY o.created_at, o.order_no`, params);
  if (!rows.length) return rows;
  const items = (await q.query(
    `SELECT id, order_id, name_snapshot AS name, qty, note, is_done AS isDone, unit_price AS unitPrice, station, options
     FROM order_items WHERE order_id IN ($1) ORDER BY id`, [rows.map((o) => o.id)])).rows;
  for (const o of rows) {
    o.items = items.filter((i) => i.order_id === o.id).map(({ order_id, ...i }) => i);
  }
  return rows;
}

export async function orderById(id, q = db) {
  return (await ordersWhere('o.id = $1', [id], q))[0] || null;
}

const SESSION_SELECT = `
  SELECT ts.id, ts.table_id, ts.status, ts.waiter_id, ts.opened_at, ts.activated_at, ts.bill_requested_at,
         ts.paid_at, ts.closed_at, ts.closed_by, ts.upi_claimed_at,
         ts.kind, ts.parcel_no, ts.customer_name, ts.customer_phone,
         t.table_no, w.name AS waiter_name
  FROM table_sessions ts
  JOIN restaurant_tables t ON t.id = ts.table_id
  LEFT JOIN staff w ON w.id = ts.waiter_id`;

/** A bill paid by more than one method: [{ method, amount, ref }] (null for one method). MariaDB hands JSON back as text. */
export function paymentSplit(v) {
  if (v == null || v === '') return null;
  try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) && a.length ? a : null; } catch { return null; }
}

export async function sessionsWhere(where, params, q = db) {
  const sessions = (await q.query(`${SESSION_SELECT} WHERE ${where} ORDER BY t.table_no`, params)).rows;
  if (!sessions.length) return [];
  const ids = sessions.map((s) => s.id);
  const orders = await ordersWhere('o.table_session_id IN ($1)', [ids], q);
  const bills = (await q.query('SELECT * FROM bills WHERE table_session_id IN ($1)', [ids])).rows;
  // latest assignment of each session
  const assignments = (await q.query(
    `SELECT wa.id, wa.table_session_id, wa.waiter_id, wa.acknowledged_at, wa.assigned_at FROM waiter_assignments wa
     WHERE wa.id IN (SELECT MAX(id) FROM waiter_assignments WHERE table_session_id IN ($1) GROUP BY table_session_id)`, [ids])).rows;
  for (const s of sessions) {
    s.orders = orders.filter((o) => o.table_session_id === s.id);
    s.bill = bills.find((b) => b.table_session_id === s.id) || null;
    if (s.bill) s.bill.payment_split = paymentSplit(s.bill.payment_split);
    const a = assignments.find((x) => x.table_session_id === s.id);
    s.assignment = a ? { id: a.id, waiter_id: a.waiter_id, acknowledged_at: a.acknowledged_at, assigned_at: a.assigned_at } : null;
  }
  return sessions;
}

export async function sessionById(id, q = db) {
  return (await sessionsWhere('ts.id = $1', [id], q))[0] || null;
}

export async function openSessionForTable(tableNo, q = db) {
  return (await sessionsWhere("t.table_no = $1 AND ts.closed_at IS NULL AND ts.kind = 'dine'", [tableNo], q))[0] || null;
}

/** Tell every screen that cares about this table to refresh. A table nobody has accepted yet goes to every waiter. */
export function broadcastTable(tableNo, waiterId, event = 'table.changed', extra = {}) {
  emit(event, { tableNo, ...extra }, ['kitchen', 'admin', `table:${tableNo}`, waiterId ? `waiter:${waiterId}` : 'waiters']);
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}
