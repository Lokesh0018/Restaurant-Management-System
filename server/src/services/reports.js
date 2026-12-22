// Sales, dish, staff and kitchen reports for a date range (dates in the restaurant's time zone).
import { db } from '../db.js';
import { HttpError, getSettings } from './common.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function buildReport({ from, to }) {
  if (!DAY.test(from || '') || !DAY.test(to || '')) throw new HttpError(400, 'Pick a start and end date');
  if (from > to) throw new HttpError(400, 'The start date is after the end date');
  if ((new Date(to) - new Date(from)) / 86400000 > 370) throw new HttpError(400, 'Pick at most one year');
  const st = await getSettings();
  const tz = st.timezone || 'Asia/Kolkata';
  const p = [from, to, tz];
  // a timestamp column falls in the range (local dates, both ends included)
  const inRange = (col) => `(${col} AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date`;

  const summary = await db.one(
    `SELECT COUNT(*)::int AS bills,
            COALESCE(SUM(total), 0)::float AS revenue,
            COALESCE(SUM(subtotal), 0)::float AS food,
            COALESCE(SUM(discount), 0)::float AS discounts,
            COALESCE(SUM(tax), 0)::float AS tax,
            COALESCE(AVG(total), 0)::float AS avg_bill
     FROM bills WHERE status = 'PAID' AND ${inRange('paid_at')}`, p);
  const orderStats = await db.one(
    `SELECT COUNT(*)::int AS orders,
            COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
            COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
            COUNT(*) FILTER (WHERE cardinality(sla_alerted) > 0)::int AS late,
            COALESCE(SUM((SELECT SUM(qty) FROM order_items oi WHERE oi.order_id = o.id)) FILTER (WHERE status = 'SERVED'), 0)::int AS items_sold
     FROM orders o WHERE ${inRange('created_at')}`, p);
  const payments = await db.many(
    `SELECT COALESCE(payment_method, 'other') AS method, COUNT(*)::int AS bills, SUM(total)::float AS amount
     FROM bills WHERE status = 'PAID' AND ${inRange('paid_at')} GROUP BY 1 ORDER BY amount DESC`, p);
  const days = await db.many(
    `SELECT to_char((paid_at AT TIME ZONE $3)::date, 'YYYY-MM-DD') AS day, COUNT(*)::int AS bills, SUM(total)::float AS revenue
     FROM bills WHERE status = 'PAID' AND ${inRange('paid_at')} GROUP BY 1 ORDER BY 1`, p);
  const hours = await db.many(
    `SELECT EXTRACT(HOUR FROM created_at AT TIME ZONE $3)::int AS hour, COUNT(*)::int AS orders,
            COALESCE(SUM(subtotal) FILTER (WHERE status = 'SERVED'), 0)::float AS sales
     FROM orders WHERE ${inRange('created_at')} AND status NOT IN ('REJECTED', 'CANCELLED') GROUP BY 1 ORDER BY 1`, p);
  // every dish on the menu, so dishes nobody ordered show up at the bottom too
  const dishes = await db.many(
    `SELECT m.id, m.name, c.name AS category, COALESCE(x.qty, 0)::int AS qty, COALESCE(x.sales, 0)::float AS sales,
            x.avg_prep_min
     FROM menu_items m JOIN menu_categories c ON c.id = m.category_id
     LEFT JOIN (
       SELECT oi.menu_item_id, SUM(oi.qty) AS qty, SUM(oi.qty * oi.unit_price) AS sales,
              ROUND(AVG(EXTRACT(EPOCH FROM (o.prepared_at - o.preparing_at)) / 60)::numeric, 1)::float AS avg_prep_min
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.status = 'SERVED' AND ${inRange('o.created_at')}
       GROUP BY oi.menu_item_id) x ON x.menu_item_id = m.id
     WHERE NOT m.is_archived OR x.qty > 0
     ORDER BY qty DESC, sales DESC, m.name`, p);
  const waiters = await db.many(
    `SELECT s.id, s.name,
            COUNT(DISTINCT ts.id)::int AS tables,
            COUNT(o.id) FILTER (WHERE o.status = 'SERVED')::int AS orders_served,
            ROUND(AVG(EXTRACT(EPOCH FROM (o.accepted_at - o.created_at)) / 60)::numeric, 1)::float AS avg_confirm_min,
            ROUND(AVG(EXTRACT(EPOCH FROM (o.served_at - o.ready_at)) / 60)::numeric, 1)::float AS avg_pickup_min,
            COUNT(o.id) FILTER (WHERE cardinality(o.sla_alerted) > 0)::int AS late_orders,
            (SELECT COALESCE(SUM(b.total), 0) FROM bills b JOIN table_sessions t2 ON t2.id = b.table_session_id
              WHERE t2.waiter_id = s.id AND b.status = 'PAID' AND ${inRange('b.paid_at')})::float AS revenue,
            (SELECT ROUND(AVG(f.stars)::numeric, 1) FROM feedback f WHERE f.waiter_id = s.id AND ${inRange('f.created_at')})::float AS rating
     FROM staff s
     LEFT JOIN table_sessions ts ON ts.waiter_id = s.id AND ${inRange('ts.opened_at')}
     LEFT JOIN orders o ON o.table_session_id = ts.id
     WHERE s.role = 'WAITER'
     GROUP BY s.id HAVING COUNT(DISTINCT ts.id) > 0 OR bool_or(s.is_active) ORDER BY revenue DESC, s.name`, p);
  const kitchen = await db.one(
    `SELECT ROUND(AVG(EXTRACT(EPOCH FROM (prepared_at - preparing_at)) / 60)::numeric, 1)::float AS avg_prep_min,
            ROUND(AVG(EXTRACT(EPOCH FROM (preparing_at - accepted_at)) / 60)::numeric, 1)::float AS avg_start_min,
            COUNT(*) FILTER (WHERE 'PREPARING' = ANY(sla_alerted))::int AS late_in_kitchen
     FROM orders WHERE ${inRange('created_at')} AND prepared_at IS NOT NULL`, p);
  const ratings = await db.one(
    `SELECT COUNT(*)::int AS count, ROUND(AVG(stars)::numeric, 1)::float AS avg,
            COUNT(*) FILTER (WHERE stars <= 2)::int AS low
     FROM feedback WHERE ${inRange('created_at')}`, p);
  const comments = await db.many(
    `SELECT f.stars, f.comment, f.table_no, f.created_at, s.name AS waiter_name
     FROM feedback f LEFT JOIN staff s ON s.id = f.waiter_id
     WHERE ${inRange('f.created_at')} ORDER BY f.created_at DESC LIMIT 50`, p);

  return { from, to, currency: st.currency, summary: { ...summary, ...orderStats }, payments, days, hours, dishes, waiters, kitchen, ratings, comments };
}
