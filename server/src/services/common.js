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

const ORDER_SELECT = `
  SELECT o.id, o.order_no, o.status, o.customer_note, o.subtotal, o.status_reason, o.sla_alerted,
         o.created_at, o.accepted_at, o.preparing_at, o.prepared_at, o.ready_at, o.served_at, o.closed_at,
         o.table_session_id, t.table_no, ts.waiter_id, ts.status AS session_status,
         w.name AS waiter_name, cb.name AS confirmed_by_name,
         COALESCE((SELECT json_agg(json_build_object(
              'id', oi.id, 'name', oi.name_snapshot, 'qty', oi.qty, 'note', oi.note,
              'isDone', oi.is_done, 'unitPrice', oi.unit_price, 'station', oi.station, 'options', oi.options) ORDER BY oi.id)
           FROM order_items oi WHERE oi.order_id = o.id), '[]'::json) AS items
  FROM orders o
  JOIN table_sessions ts ON ts.id = o.table_session_id
  JOIN restaurant_tables t ON t.id = o.table_id
  LEFT JOIN staff w ON w.id = ts.waiter_id
  LEFT JOIN staff cb ON cb.id = o.confirmed_by`;

export async function ordersWhere(where, params, q = db) {
  const { rows } = await q.query(`${ORDER_SELECT} WHERE ${where} ORDER BY o.created_at`, params);
  return rows;
}

export async function orderById(id, q = db) {
  return (await ordersWhere('o.id = $1', [id], q))[0] || null;
}

const SESSION_SELECT = `
  SELECT ts.*, t.table_no, t.section_id, s.name AS section_name, w.name AS waiter_name,
         (SELECT row_to_json(b) FROM bills b WHERE b.table_session_id = ts.id) AS bill,
         (SELECT row_to_json(a) FROM (
            SELECT wa.id, wa.waiter_id, wa.acknowledged_at, wa.assigned_at FROM waiter_assignments wa
            WHERE wa.table_session_id = ts.id ORDER BY wa.id DESC LIMIT 1) a) AS assignment
  FROM table_sessions ts
  JOIN restaurant_tables t ON t.id = ts.table_id
  LEFT JOIN sections s ON s.id = t.section_id
  LEFT JOIN staff w ON w.id = ts.waiter_id`;

export async function sessionsWhere(where, params, q = db) {
  const sessions = (await q.query(`${SESSION_SELECT} WHERE ${where} ORDER BY t.table_no`, params)).rows;
  if (!sessions.length) return [];
  const orders = await ordersWhere('o.table_session_id = ANY($1::uuid[])', [sessions.map((s) => s.id)], q);
  for (const s of sessions) s.orders = orders.filter((o) => o.table_session_id === s.id);
  return sessions;
}

export async function sessionById(id, q = db) {
  return (await sessionsWhere('ts.id = $1', [id], q))[0] || null;
}

export async function openSessionForTable(tableNo, q = db) {
  return (await sessionsWhere('t.table_no = $1 AND ts.closed_at IS NULL', [tableNo], q))[0] || null;
}

/** Tell every screen that cares about this table to refresh. */
export function broadcastTable(tableNo, waiterId, event = 'table.changed', extra = {}) {
  emit(event, { tableNo, ...extra }, ['kitchen', 'admin', `table:${tableNo}`, waiterId && `waiter:${waiterId}`]);
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}
