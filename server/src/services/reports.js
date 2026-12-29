// Sales, dish, staff and kitchen reports for a date range (dates in the restaurant's time zone).
import { db } from '../db.js';
import { HttpError, getSettings, tzOffsetMinutes, paymentSplit } from './common.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function buildReport({ from, to, detail = false }) {
  if (!DAY.test(from || '') || !DAY.test(to || '')) throw new HttpError(400, 'Pick a start and end date');
  if (from > to) throw new HttpError(400, 'The start date is after the end date');
  if ((new Date(to) - new Date(from)) / 86400000 > 370) throw new HttpError(400, 'Pick at most one year');
  const st = await getSettings();
  const tz = st.timezone || 'Asia/Kolkata';
  // times are stored in UTC; $3 = minutes the restaurant's time zone is ahead of UTC
  const p = [from, to, tzOffsetMinutes(tz)];
  const local = (col) => `(${col} + INTERVAL $3 MINUTE)`;
  // a timestamp column falls in the range (local dates, both ends included)
  const inRange = (col) => `DATE(${local(col)}) BETWEEN $1 AND $2`;
  const mins = (a, b) => `TIMESTAMPDIFF(SECOND, ${a}, ${b}) / 60`;

  const summary = await db.one(
    `SELECT COUNT(*) AS bills,
            COALESCE(SUM(total), 0) AS revenue,
            COALESCE(SUM(subtotal), 0) AS food,
            COALESCE(SUM(discount), 0) AS discounts,
            COALESCE(SUM(tax), 0) AS tax,
            COALESCE(AVG(total), 0) AS avg_bill
     FROM bills WHERE status = 'PAID' AND ${inRange('paid_at')}`, p);
  const orderStats = await db.one(
    `SELECT COUNT(*) AS orders,
            SUM(status = 'CANCELLED') AS cancelled,
            SUM(status = 'REJECTED') AS rejected,
            SUM(JSON_LENGTH(sla_alerted) > 0) AS late,
            COALESCE(SUM(CASE WHEN status = 'SERVED' THEN (SELECT SUM(qty) FROM order_items oi WHERE oi.order_id = o.id) END), 0) AS items_sold
     FROM orders o WHERE ${inRange('created_at')}`, p);
  // money taken by each method; a split bill counts once under every method it used, with that part's amount
  const byMethod = await db.many(
    `SELECT COALESCE(payment_method, 'other') AS method, COUNT(*) AS bills, SUM(total) AS amount
     FROM bills WHERE status = 'PAID' AND payment_method <> 'split' AND ${inRange('paid_at')} GROUP BY 1`, p);
  const splitBills = await db.many(
    `SELECT payment_split FROM bills WHERE status = 'PAID' AND payment_method = 'split' AND ${inRange('paid_at')}`, p);
  const pay = new Map(byMethod.map((x) => [x.method, { method: x.method, bills: Number(x.bills), amount: Number(x.amount) }]));
  for (const b of splitBills) {
    const parts = paymentSplit(b.payment_split) || [];
    for (const m of new Set(parts.map((x) => x.method))) {
      const row = pay.get(m) || pay.set(m, { method: m, bills: 0, amount: 0 }).get(m);
      row.bills += 1;
      row.amount = Math.round((row.amount + parts.filter((x) => x.method === m).reduce((n, x) => n + Number(x.amount), 0)) * 100) / 100;
    }
  }
  const payments = [...pay.values()].sort((x, y) => y.amount - x.amount);
  // dine-in against takeaway
  const channels = (await db.many(
    `SELECT ts.kind, COUNT(*) AS bills, SUM(b.total) AS revenue
     FROM bills b JOIN table_sessions ts ON ts.id = b.table_session_id
     WHERE b.status = 'PAID' AND ${inRange('b.paid_at')} GROUP BY ts.kind`, p))
    .map((c) => ({ kind: c.kind, bills: Number(c.bills), revenue: Number(c.revenue) }));
  const days = await db.many(
    `SELECT DATE_FORMAT(${local('paid_at')}, '%Y-%m-%d') AS "day", COUNT(*) AS bills, SUM(total) AS revenue
     FROM bills WHERE status = 'PAID' AND ${inRange('paid_at')} GROUP BY 1 ORDER BY 1`, p);
  const hours = await db.many(
    `SELECT HOUR(${local('created_at')}) AS "hour", COUNT(*) AS orders,
            COALESCE(SUM(CASE WHEN status = 'SERVED' THEN subtotal END), 0) AS sales
     FROM orders WHERE ${inRange('created_at')} AND status NOT IN ('REJECTED', 'CANCELLED') GROUP BY 1 ORDER BY 1`, p);
  // every dish on the menu, so dishes nobody ordered show up at the bottom too
  const dishes = await db.many(
    `SELECT m.id, m.name, c.name AS category, COALESCE(x.qty, 0) AS qty, COALESCE(x.sales, 0) AS sales,
            x.avg_prep_min
     FROM menu_items m JOIN menu_categories c ON c.id = m.category_id
     LEFT JOIN (
       SELECT oi.menu_item_id, SUM(oi.qty) AS qty, SUM(oi.qty * oi.unit_price) AS sales,
              ROUND(AVG(${mins('o.preparing_at', 'o.prepared_at')}), 1) AS avg_prep_min
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.status = 'SERVED' AND ${inRange('o.created_at')}
       GROUP BY oi.menu_item_id) x ON x.menu_item_id = m.id
     WHERE NOT m.is_archived OR x.qty > 0
     ORDER BY qty DESC, sales DESC, m.name`, p);
  const waiters = await db.many(
    `SELECT s.id, s.name,
            COUNT(DISTINCT ts.id) AS "tables",
            SUM(o.status = 'SERVED') AS orders_served,
            ROUND(AVG(${mins('o.created_at', 'o.accepted_at')}), 1) AS avg_confirm_min,
            ROUND(AVG(${mins('o.ready_at', 'o.served_at')}), 1) AS avg_pickup_min,
            COALESCE(SUM(JSON_LENGTH(o.sla_alerted) > 0), 0) AS late_orders,
            (SELECT COALESCE(SUM(b.total), 0) FROM bills b JOIN table_sessions t2 ON t2.id = b.table_session_id
              WHERE t2.waiter_id = s.id AND b.status = 'PAID' AND ${inRange('b.paid_at')}) AS revenue,
            (SELECT ROUND(AVG(f.stars), 1) FROM feedback f WHERE f.waiter_id = s.id AND ${inRange('f.created_at')}) AS rating
     FROM staff s
     LEFT JOIN table_sessions ts ON ts.waiter_id = s.id AND ${inRange('ts.opened_at')}
     LEFT JOIN orders o ON o.table_session_id = ts.id
     WHERE s.role = 'WAITER'
     GROUP BY s.id HAVING COUNT(DISTINCT ts.id) > 0 OR MAX(s.is_active) ORDER BY revenue DESC, s.name`, p);
  const kitchen = await db.one(
    `SELECT ROUND(AVG(${mins('preparing_at', 'prepared_at')}), 1) AS avg_prep_min,
            ROUND(AVG(${mins('accepted_at', 'preparing_at')}), 1) AS avg_start_min,
            COALESCE(SUM(JSON_CONTAINS(sla_alerted, '"PREPARING"')), 0) AS late_in_kitchen
     FROM orders WHERE ${inRange('created_at')} AND prepared_at IS NOT NULL`, p);
  const ratings = await db.one(
    `SELECT COUNT(*) AS "count", ROUND(AVG(stars), 1) AS "avg",
            COALESCE(SUM(stars <= 2), 0) AS low
     FROM feedback WHERE ${inRange('created_at')}`, p);
  const comments = await db.many(
    `SELECT f.stars, f.comment, f.table_no, f.created_at, s.name AS waiter_name
     FROM feedback f LEFT JOIN staff s ON s.id = f.waiter_id
     WHERE ${inRange('f.created_at')} ORDER BY f.created_at DESC LIMIT 50`, p);

  // what was spent in the same dates (expense dates are already the restaurant's local dates)
  const expenseCats = await db.many(
    `SELECT category, COUNT(*) AS entries, SUM(amount) AS amount FROM expenses WHERE spent_on BETWEEN $1 AND $2
     GROUP BY category ORDER BY amount DESC`, p);
  const expenseDays = await db.many(
    `SELECT DATE_FORMAT(spent_on, '%Y-%m-%d') AS "day", SUM(amount) AS amount FROM expenses WHERE spent_on BETWEEN $1 AND $2
     GROUP BY 1 ORDER BY 1`, p);
  const spent = Math.round(expenseCats.reduce((n, c) => n + Number(c.amount), 0) * 100) / 100;
  const expenses = {
    total: spent,
    entries: expenseCats.reduce((n, c) => n + Number(c.entries), 0),
    categories: expenseCats.map((c) => ({ category: c.category, entries: Number(c.entries), amount: Number(c.amount) })),
    days: expenseDays.map((d) => ({ day: d.day, amount: Number(d.amount) })),
    profit: Math.round((Number(summary.revenue) - spent) * 100) / 100,
  };

  // the export (Excel) also gets every paid bill, every expense and each day's best-selling dish
  let details;
  if (detail) {
    const bills = await db.many(
      `SELECT b.bill_no, DATE_FORMAT(${local('b.paid_at')}, '%Y-%m-%d') AS "day", DATE_FORMAT(${local('b.paid_at')}, '%H:%i') AS "time",
              ts.kind, t.table_no, ts.parcel_no, b.subtotal, b.discount, b.tax, b.total, b.payment_method, b.payment_split, b.payment_ref,
              s.name AS recorded_by, w.name AS waiter
       FROM bills b JOIN table_sessions ts ON ts.id = b.table_session_id
       LEFT JOIN restaurant_tables t ON t.id = ts.table_id
       LEFT JOIN staff s ON s.id = b.paid_recorded_by LEFT JOIN staff w ON w.id = ts.waiter_id
       WHERE b.status = 'PAID' AND ${inRange('b.paid_at')} ORDER BY b.paid_at LIMIT 20000`, p);
    const expenseList = await db.many(
      `SELECT DATE_FORMAT(e.spent_on, '%Y-%m-%d') AS "day", e.category, e.amount, e.method, e.paid_by, e.paid_to, e.note, s.name AS added_by
       FROM expenses e LEFT JOIN staff s ON s.id = e.created_by
       WHERE e.spent_on BETWEEN $1 AND $2 ORDER BY e.spent_on, e.id`, p);
    const dayDish = await db.many(
      `SELECT DATE_FORMAT(${local('o.created_at')}, '%Y-%m-%d') AS "day", m.name, SUM(oi.qty) AS qty
       FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN menu_items m ON m.id = oi.menu_item_id
       WHERE o.status = 'SERVED' AND ${inRange('o.created_at')} GROUP BY 1, m.id ORDER BY 1, qty DESC, m.name`, p);
    const topDish = {};
    for (const d of dayDish) if (!topDish[d.day]) topDish[d.day] = { name: d.name, qty: Number(d.qty) };
    details = {
      restaurant: st.restaurant_name,
      bills: bills.map((b) => ({
        ...b, subtotal: Number(b.subtotal), discount: Number(b.discount), tax: Number(b.tax), total: Number(b.total),
        payment_split: paymentSplit(b.payment_split),
      })),
      expenseList: expenseList.map((e) => ({ ...e, amount: Number(e.amount) })),
      topDish,
    };
  }

  return { from, to, currency: st.currency, ...(details ? { details } : {}), summary: { ...summary, ...orderStats }, payments, channels, days, hours, dishes, waiters, kitchen, ratings, comments, expenses };
}
