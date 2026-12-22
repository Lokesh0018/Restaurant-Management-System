// Order Service + Status Engine
import crypto from 'node:crypto';
import { db, txAs } from '../db.js';
import { emit } from '../realtime.js';
import { schedule, onJob } from '../scheduler.js';
import { HttpError, getSettings, orderById, broadcastTable, round2 } from './common.js';
import { pickWaiter, assignInTx, afterAssign } from './assignment.js';
import { autoCloseIfNothingLeft } from './tables.js';
import { pickOptions, restoreStock } from './menu-rules.js';

const WAITER_STEPS = ['ACCEPTED', 'SERVED'];
const KITCHEN_STEPS = ['PREPARING', 'PREPARED', 'READY'];

/** Customer places an order from the table QR. The first order opens the table and assigns a waiter. */
export async function placeOrder(tableNo, { items, note }) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Your cart is empty');
  if (items.length > 40) throw new HttpError(400, 'Too many items in one order');

  const result = await db.tx(async (q) => {
    const table = (await q.query('SELECT * FROM restaurant_tables WHERE table_no = $1 AND is_active FOR UPDATE', [tableNo])).rows[0];
    if (!table) throw new HttpError(404, 'Table not found');

    let session = (await q.query('SELECT * FROM table_sessions WHERE table_id = $1 AND closed_at IS NULL FOR UPDATE', [table.id])).rows[0];
    let opened = false;
    if (!session) {
      const sid = crypto.randomUUID();
      await q.query('INSERT INTO table_sessions(id, table_id) VALUES ($1, $2)', [sid, table.id]);
      session = (await q.query('SELECT * FROM table_sessions WHERE id = $1', [sid])).rows[0];
      opened = true;
    } else if (!['OPENED', 'ACTIVE'].includes(session.status)) {
      throw new HttpError(409, 'The bill for this table is already requested. Please ask your waiter to add items.');
    }

    const ids = [...new Set(items.map((i) => Number(i.menuItemId)))];
    // FOR UPDATE: two tables ordering the last portion at once can't both get it
    const menu = (await q.query('SELECT * FROM menu_items WHERE id IN ($1) ORDER BY id FOR UPDATE', [ids])).rows;
    const byId = new Map(menu.map((m) => [m.id, m]));
    let subtotal = 0;
    const lines = items.map((i) => {
      const m = byId.get(Number(i.menuItemId));
      const qty = Number(i.qty);
      if (!m || m.is_archived) throw new HttpError(409, `${m ? m.name : 'An item in your cart'} is no longer on the menu. Please remove it.`);
      if (!m.is_available) throw new HttpError(409, `${m.name} is sold out right now`);
      if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw new HttpError(400, `Invalid quantity for ${m.name}`);
      const { picked, extra } = pickOptions(m, i.options);
      const unit = round2(Number(m.price) + extra);
      subtotal += unit * qty;
      return { m, qty, unit, picked, note: i.note ? String(i.note).slice(0, 200) : null };
    });

    // portions left: check the whole order first, then take them
    const wanted = new Map();
    for (const l of lines) wanted.set(l.m.id, (wanted.get(l.m.id) || 0) + l.qty);
    for (const [id, n] of wanted) {
      const m = byId.get(id);
      if (m.stock_left != null && n > m.stock_left) {
        throw new HttpError(409, m.stock_left ? `Only ${m.stock_left} ${m.name} left. Please lower the quantity.` : `${m.name} is sold out right now`);
      }
    }
    let stockChanged = false;
    for (const [id, n] of wanted) {
      if (byId.get(id).stock_left == null) continue;
      await q.query(
        `UPDATE menu_items SET is_available = (stock_left - $2) > 0, stock_left = stock_left - $2 WHERE id = $1`, [id, n]);
      stockChanged = true;
    }

    const orderId = crypto.randomUUID();
    await q.query(
      `INSERT INTO orders(id, table_session_id, table_id, customer_note, subtotal) VALUES ($1,$2,$3,$4,$5)`,
      [orderId, session.id, table.id, note ? String(note).slice(0, 300) : null, round2(subtotal)]);
    const order = (await q.query('SELECT id, order_no FROM orders WHERE id = $1', [orderId])).rows[0];
    for (const l of lines) {
      await q.query(
        `INSERT INTO order_items(order_id, menu_item_id, name_snapshot, unit_price, qty, note, station, options)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [order.id, l.m.id, l.m.name, l.unit, l.qty, l.note, l.m.station, JSON.stringify(l.picked)]);
    }

    let assignment = null;
    if (opened || !session.waiter_id) {
      const w = await pickWaiter(q, table.section_id);
      if (w) {
        assignment = { id: await assignInTx(q, session.id, w.waiter_id, 'auto', w.score), waiterId: w.waiter_id };
      }
    }
    return { order, session, opened, assignment, stockChanged };
  });
  if (result.stockChanged) emit('menu.changed', {}, ['admin', 'kitchen', 'customers']);

  const s = await getSettings();
  const waiterId = result.assignment?.waiterId ?? result.session.waiter_id;
  emit('order.created', { orderId: result.order.id, orderNo: result.order.order_no, tableNo, opened: result.opened },
    ['kitchen', 'admin', `table:${tableNo}`, waiterId && `waiter:${waiterId}`]);
  if (result.assignment) {
    await afterAssign({ assignmentId: result.assignment.id, sessionId: result.session.id, tableNo,
      waiterId: result.assignment.waiterId, reason: 'auto' });
  } else if (!waiterId) {
    emit('alert', { level: 'warn', text: `Table ${tableNo} opened but no waiter is on shift` }, ['admin']);
  }
  await schedule('sla', { orderId: result.order.id, status: 'PENDING' }, s.sla_pending_min * 60000);
  return orderById(result.order.id);
}

function checkPermission(user, to, order) {
  const r = user.role;
  const boss = r === 'MANAGER' || r === 'ADMIN';
  if (WAITER_STEPS.includes(to)) {
    if (boss) return;
    if (r !== 'WAITER') throw new HttpError(403, 'Only the waiter can do this');
    if (order.waiter_id !== user.id) throw new HttpError(403, `Table ${order.table_no} is assigned to another waiter`);
    return;
  }
  if (KITCHEN_STEPS.includes(to)) {
    if (boss || r === 'CHEF' || r === 'EXPO') return;
    throw new HttpError(403, 'Only the kitchen can do this');
  }
  if (to === 'REJECTED' && (boss || r === 'CHEF')) return;
  if (to === 'CANCELLED' && (boss || (r === 'WAITER' && order.waiter_id === user.id && order.status === 'PENDING'))) return;
  throw new HttpError(403, 'Not allowed');
}

/** The single entry point for every status change. */
export async function changeStatus(orderId, to, user, { reason, expectedFrom } = {}) {
  const before = await orderById(orderId);
  if (!before) throw new HttpError(404, 'Order not found');
  checkPermission(user, to, before);
  if (expectedFrom && before.status !== expectedFrom) {
    throw new HttpError(409, `Order #${before.order_no} is already ${before.status}`);
  }
  if (to === 'PREPARING' && before.status === 'PENDING') {
    throw new HttpError(409, 'Wait for the waiter to confirm this order before cooking');
  }

  const s = await getSettings();
  const autoReady = to === 'PREPARED' && !s.expo_enabled;
  let activated = false;
  let stockBack = false;

  try {
    await txAs(user?.id, async (q) => {
      const cur = (await q.query('SELECT status FROM orders WHERE id = $1 FOR UPDATE', [orderId])).rows[0];
      if (cur.status !== before.status) throw new HttpError(409, `Order #${before.order_no} was just changed to ${cur.status}`);
      await q.query(
        `UPDATE orders SET status = $2,
           confirmed_by = CASE WHEN $2 = 'ACCEPTED' THEN $3 ELSE confirmed_by END,
           status_reason = COALESCE($4, status_reason)
         WHERE id = $1`, [orderId, to, user?.id ?? null, reason ?? null]);
      if (to === 'PREPARED') {
        await q.query('UPDATE order_items SET is_done = true, done_at = COALESCE(done_at, now()) WHERE order_id = $1', [orderId]);
      }
      if (autoReady) await q.query(`UPDATE orders SET status = 'READY' WHERE id = $1`, [orderId]);
      if (to === 'CANCELLED' || to === 'REJECTED') stockBack = await restoreStock(q, orderId);
      if (user?.role === 'WAITER') {
        // any action by the assigned waiter on this table counts as acknowledging the assignment
        await q.query(
          `UPDATE waiter_assignments SET acknowledged_at = now()
           WHERE table_session_id = $1 AND waiter_id = $2 AND acknowledged_at IS NULL`,
          [before.table_session_id, user.id]);
      }
      if (to === 'ACCEPTED') {
        // waiter's first confirmation opens the table as ACTIVE
        const r = await q.query(
          `UPDATE table_sessions SET status = 'ACTIVE', activated_at = now()
           WHERE id = $1 AND status = 'OPENED'`, [before.table_session_id]);
        activated = r.rowCount > 0;
      }
    });
  } catch (e) {
    if (e.code === '23514') throw new HttpError(409, `Cannot move order from ${before.status} to ${to}`);
    throw e;
  }

  const after = await orderById(orderId);
  if (stockBack) emit('menu.changed', {}, ['admin', 'kitchen', 'customers']);
  emit('order.status_changed', { orderId, orderNo: after.order_no, tableNo: after.table_no, from: before.status, to: after.status },
    ['kitchen', 'admin', `table:${after.table_no}`, after.waiter_id && `waiter:${after.waiter_id}`]);
  if (activated) broadcastTable(after.table_no, after.waiter_id);
  if (after.status === 'READY' && after.waiter_id) {
    emit('order.ready', { orderId, orderNo: after.order_no, tableNo: after.table_no }, [`waiter:${after.waiter_id}`]);
  }
  if (after.status === 'PREPARING') await schedule('sla', { orderId, status: 'PREPARING' }, s.sla_preparing_min * 60000);
  if (after.status === 'READY') await schedule('sla', { orderId, status: 'READY' }, s.sla_ready_min * 60000);
  if (after.status === 'REJECTED' || after.status === 'CANCELLED') await autoCloseIfNothingLeft(before.table_session_id, user?.id ?? null);
  return after;
}

/** Chef ticks one item; when every item is ticked the order becomes PREPARED automatically. */
export async function tickItem(itemId, done, user) {
  const item = await db.one('SELECT order_id FROM order_items WHERE id = $1', [itemId]);
  if (!item) throw new HttpError(404, 'Item not found');
  await db.query(
    `UPDATE order_items SET is_done = $2, done_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = $1`, [itemId, !!done]);
  const o = await orderById(item.order_id);
  if (o.status === 'PREPARING' && o.items.every((i) => i.isDone)) {
    return changeStatus(o.id, 'PREPARED', user);
  }
  emit('order.status_changed', { orderId: o.id, tableNo: o.table_no, from: o.status, to: o.status }, ['kitchen']);
  return o;
}

export async function cancelByCustomer(tableNo, orderId) {
  const o = await orderById(orderId);
  if (!o || o.table_no !== tableNo || o.session_status === 'CLOSED') throw new HttpError(404, 'Order not found');
  if (o.status !== 'PENDING') throw new HttpError(409, 'This order is already confirmed. Please ask your waiter.');
  const stockBack = await txAs(null, async (q) => {
    await q.query(`UPDATE orders SET status = 'CANCELLED', status_reason = 'Cancelled by customer' WHERE id = $1`, [orderId]);
    return restoreStock(q, orderId);
  });
  if (stockBack) emit('menu.changed', {}, ['admin', 'kitchen', 'customers']);
  emit('order.status_changed', { orderId, tableNo, from: 'PENDING', to: 'CANCELLED' },
    ['kitchen', 'admin', `table:${tableNo}`, o.waiter_id && `waiter:${o.waiter_id}`]);
  await autoCloseIfNothingLeft(o.table_session_id);
}

// ---- SLA alerts (delayed jobs; idempotent: only fire if the order is still in that status) ----
onJob('sla', async ({ orderId, status }) => {
  const o = await orderById(orderId);
  if (!o || o.status !== status || o.sla_alerted.includes(status)) return;
  await db.query("UPDATE orders SET sla_alerted = JSON_ARRAY_APPEND(sla_alerted, '$', $2) WHERE id = $1", [orderId, status]);
  const text = {
    PENDING: `Table ${o.table_no} order #${o.order_no} is waiting for waiter confirmation`,
    PREPARING: `Table ${o.table_no} order #${o.order_no} is taking too long in the kitchen`,
    READY: `Table ${o.table_no} order #${o.order_no} is ready but not served`,
  }[status];
  emit('alert', { level: 'warn', text, orderId }, ['admin', status === 'PREPARING' && 'kitchen', o.waiter_id && `waiter:${o.waiter_id}`]);
  emit('order.status_changed', { orderId, tableNo: o.table_no, from: status, to: status }, ['kitchen', 'admin']);
});
