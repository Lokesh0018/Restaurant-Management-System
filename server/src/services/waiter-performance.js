// Per-waiter performance for the last N days (local dates, today included): time worked, tables, orders served, speed, sales and guest ratings.
import { db } from '../db.js';
import { HttpError, getSettings, tzOffsetMinutes } from './common.js';

export const PERF_DAYS = [1, 7, 30];

export async function waiterPerformance(days) {
  if (!PERF_DAYS.includes(days)) throw new HttpError(400, `Pick ${PERF_DAYS.join(', ')} days`);
  const st = await getSettings();
  // times are stored in UTC; $1 = minutes the restaurant's time zone is ahead of UTC, $2 = days back (0 = today only)
  const p = [tzOffsetMinutes(st.timezone || 'Asia/Kolkata'), days - 1];
  const inRange = (col) => `DATE(${col} + INTERVAL $1 MINUTE) >= DATE(UTC_TIMESTAMP() + INTERVAL $1 MINUTE) - INTERVAL $2 DAY`;
  const rows = await db.many(
    `SELECT s.id, s.name,
            (SELECT COUNT(*) FROM shifts sh WHERE sh.staff_id = s.id AND ${inRange('sh.clock_in_at')}) AS shifts,
            (SELECT COALESCE(SUM(TIMESTAMPDIFF(SECOND, sh.clock_in_at, COALESCE(sh.clock_out_at, now(6)))), 0) / 60
               FROM shifts sh WHERE sh.staff_id = s.id AND ${inRange('sh.clock_in_at')}) AS worked_min,
            (SELECT COUNT(*) FROM table_sessions ts WHERE ts.waiter_id = s.id AND ${inRange('ts.opened_at')}) AS tables_served,
            (SELECT COUNT(*) FROM orders o JOIN table_sessions ts ON ts.id = o.table_session_id
               WHERE ts.waiter_id = s.id AND o.status = 'SERVED' AND ${inRange('o.served_at')}) AS orders_served,
            (SELECT ROUND(AVG(TIMESTAMPDIFF(SECOND, o.ready_at, o.served_at)) / 60, 1) FROM orders o JOIN table_sessions ts ON ts.id = o.table_session_id
               WHERE ts.waiter_id = s.id AND o.status = 'SERVED' AND o.ready_at IS NOT NULL AND ${inRange('o.served_at')}) AS avg_pickup_min,
            (SELECT COALESCE(SUM(b.total), 0) FROM bills b JOIN table_sessions ts ON ts.id = b.table_session_id
               WHERE ts.waiter_id = s.id AND b.status = 'PAID' AND ${inRange('b.paid_at')}) AS revenue,
            (SELECT ROUND(AVG(f.stars), 1) FROM feedback f WHERE f.waiter_id = s.id AND ${inRange('f.created_at')}) AS rating,
            (SELECT COUNT(*) FROM feedback f WHERE f.waiter_id = s.id AND ${inRange('f.created_at')}) AS ratings
     FROM staff s WHERE s.role = 'WAITER' AND s.is_active ORDER BY s.name`, p);
  const num = (v) => (v == null ? null : Number(v));
  return {
    days,
    currency: st.currency,
    waiters: rows.map((r) => ({
      id: r.id, name: r.name, shifts: num(r.shifts), worked_min: Math.round(num(r.worked_min) || 0), tables_served: num(r.tables_served),
      orders_served: num(r.orders_served), avg_pickup_min: num(r.avg_pickup_min), revenue: num(r.revenue), rating: num(r.rating), ratings: num(r.ratings),
    })),
  };
}
