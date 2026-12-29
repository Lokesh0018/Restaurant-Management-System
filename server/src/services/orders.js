// Order Service + Status Engine
import crypto from 'node:crypto';
import { db, txAs } from '../db.js';
import { emit } from '../realtime.js';
import { schedule, onJob } from '../scheduler.js';
import { HttpError, getSettings, orderById, broadcastTable, round2 } from './common.js';
import { announceWaiting } from './assignment.js';
import { autoCloseIfNothingLeft } from './tables.js';
import { pickOptions, restoreStock } from './menu-rules.js';

const WAITER_STEPS = ['ACCEPTED', 'SERVED'];
const KITCHEN_STEPS = ['PREPARING', 'PREPARED', 'READY'];

/**
 * Customer places an order from the table QR. The first order opens the table; a waiter then accepts it.
 * by: a manager/admin adding items from the Tables page. Their order skips waiter confirmation and goes
 * straight to the kitchen (ACCEPTED); it may also re-open a table whose bill was asked for but not paid.
 */
/** opts.sessionId: add to that parcel (takeaway) visit instead of the table's open visit (staff only). */
export async function placeOrder(tableNo, { items, note } = {}, by = null, opts = {}) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Your cart is empty');
  if (items.length > 40) throw new HttpError(400, 'Too many items in one order');

  const result = await txAs(by?.id ?? null, async (q) => {
    const parcel = !!(opts.sessionId && by);
    const table = parcel
      ? (await q.query(`SELECT t.* FROM restaurant_tables t JOIN table_sessions ts ON ts.table_id = t.id
           WHERE ts.id = $1 AND ts.kind = 'parcel' FOR UPDATE`, [opts.sessionId])).rows[0]
      : (await q.query("SELECT * FROM restaurant_tables WHERE table_no = $1 AND is_active AND kind = 'dine' FOR UPDATE", [tableNo])).rows[0];
    if (!table) throw new HttpError(404, parcel ? 'Parcel not found' : 'Table not found');

    let session = parcel
      ? (await q.query('SELECT * FROM table_sessions WHERE id = $1 AND closed_at IS NULL FOR UPDATE', [opts.sessionId])).rows[0]
      : (await q.query("SELECT * FROM table_sessions WHERE table_id = $1 AND closed_at IS NULL AND kind = 'dine' FOR UPDATE", [table.id])).rows[0];
    if (parcel && !session) throw new HttpError(409, 'This parcel is already closed');
    let opened = false;
    if (!session) {
      const sid = crypto.randomUUID();
      await q.query('INSERT INTO table_sessions(id, table_id) VALUES ($1, $2)', [sid, table.id]);
      session = (await q.query('SELECT * FROM table_sessions WHERE id = $1', [sid])).rows[0];
      opened = true;
    } else if (by && session.status === 'BILL_REQUESTED') {
      // staff adds food after the bill was asked for: the unpaid bill is dropped and rebuilt later
      await q.query(`DELETE FROM bills WHERE table_session_id = $1 AND status = 'ISSUED'`, [session.id]);
      await q.query(`UPDATE table_sessions SET status = 'ACTIVE', bill_requested_at = NULL WHERE id = $1`, [session.id]);
    } else if (by && session.status !== 'ACTIVE' && session.status !== 'OPENED') {
      throw new HttpError(409, parcel ? `Parcel #${session.parcel_no} has already paid. Start a new parcel.` : `Table ${tableNo} has already paid. Close it first, then start a new order.`);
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
    if (by) {
      // confirmed by the manager who took it: through the status trigger, so the history records them
      await q.query(`UPDATE orders SET status = 'ACCEPTED', confirmed_by = $2 WHERE id = $1`, [order.id, by.id]);
      await q.query(
        `UPDATE table_sessions SET status = 'ACTIVE', activated_at = COALESCE(activated_at, now())
         WHERE id = $1 AND status = 'OPENED'`, [session.id]);
    }
    return { order, session, opened, stockChanged };
  });
  if (result.stockChanged) emit('menu.changed', {}, ['admin', 'kitchen', 'customers']);

  const s = await getSettings();
  // a table nobody has accepted yet is offered to every waiter; once accepted, only that waiter hears about it
  const waiterId = result.session.waiter_id;
  const created = { orderId: result.order.id, orderNo: result.order.order_no, tableNo, opened: result.opened };
  const rooms = ['admin', `table:${tableNo}`, waiterId && `waiter:${waiterId}`];
  if (by) {
    // the kitchen hears it as already confirmed (chime + auto-print), like a waiter's confirmation
    emit('order.created', created, rooms);
    emit('order.status_changed', { orderId: result.order.id, orderNo: result.order.order_no, tableNo, from: 'PENDING', to: 'ACCEPTED', byName: by.name || 'Manager' },
      ['kitchen', ...rooms]);
  } else {
    emit('order.created', created, ['kitchen', ...rooms]);
  }
  if (by) broadcastTable(tableNo, waiterId);
  // a manager's own order needs no waiter: they serve and bill it themselves from the Tables page
  if (!waiterId && !by) {
    announceWaiting(tableNo, result.session.id);
    const { rows } = await db.query('SELECT COUNT(*) AS n FROM waiter_load');
    if (!Number(rows[0].n)) emit('alert', { level: 'warn', text: `Table ${tableNo} is waiting for a waiter, but no waiter is on shift` }, ['admin']);
  }
  if (!by) await schedule('sla', { orderId: result.order.id, status: 'PENDING' }, s.sla_pending_min * 60000);
  return orderById(result.order.id);
}

function checkPermission(user, to, order) {
  const r = user.role;
  const boss = r === 'MANAGER' || r === 'ADMIN' || r === 'SUPER_ADMIN';
  if (WAITER_STEPS.includes(to)) {
    if (boss) return;
    if (r !== 'WAITER') throw new HttpError(403, 'Only the waiter can do this');
    if (!order.waiter_id) throw new HttpError(403, `Accept Table ${order.table_no} first`);
    if (order.waiter_id !== user.id) throw new HttpError(403, `Table ${order.table_no} is served by another waiter`);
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

const EDITABLE = ['PENDING', 'ACCEPTED', 'PREPARING']; // food not finished yet: lines can still change

/**
 * Manager changes one line of a table's order (qty 0 removes it). Portions left are adjusted, the order
 * subtotal is recalculated and the kitchen is told. Removing the last line cancels the order.
 */
export async function editOrderItem(itemId, qty, user) {
  const n = Number(qty);
  if (!Number.isInteger(n) || n < 0 || n > 50) throw new HttpError(400, 'Quantity must be 0 to 50');
  const row = await db.one('SELECT order_id FROM order_items WHERE id = $1', [itemId]);
  if (!row) throw new HttpError(404, 'Item not found');

  const out = await txAs(user.id, async (q) => {
    const o = (await q.query(
      `SELECT o.id, o.order_no, o.status, t.table_no FROM orders o JOIN restaurant_tables t ON t.id = o.table_id
       WHERE o.id = $1 FOR UPDATE`, [row.order_id])).rows[0];
    if (!EDITABLE.includes(o.status)) throw new HttpError(409, `Order #${o.order_no} is already ${o.status.toLowerCase()}; it can no longer be changed`);
    const it = (await q.query('SELECT * FROM order_items WHERE id = $1 FOR UPDATE', [itemId])).rows[0];
    const lines = (await q.query('SELECT COUNT(*) AS c FROM order_items WHERE order_id = $1', [o.id])).rows[0];
    if (n === 0 && Number(lines.c) === 1) return { cancel: o };
    const delta = n - Number(it.qty);
    if (!delta) return { o, it, stock: false };

    const m = (await q.query('SELECT id, name, stock_left FROM menu_items WHERE id = $1 FOR UPDATE', [it.menu_item_id])).rows[0];
    let stock = false;
    if (m && m.stock_left != null) {
      if (delta > m.stock_left) throw new HttpError(409, m.stock_left ? `Only ${m.stock_left} more ${m.name} left` : `${m.name} is sold out`);
      await q.query(
        `UPDATE menu_items SET is_available = (stock_left - $2) > 0, stock_left = stock_left - $2 WHERE id = $1`, [m.id, delta]);
      stock = true;
    }
    if (n === 0) await q.query('DELETE FROM order_items WHERE id = $1', [itemId]);
    // more portions of a dish the chef already ticked: it needs cooking again
    else await q.query(`UPDATE order_items SET qty = $2, is_done = IF($3, false, is_done), done_at = IF($3, NULL, done_at) WHERE id = $1`, [itemId, n, delta > 0]);
    await q.query(
      'UPDATE orders SET subtotal = (SELECT COALESCE(SUM(unit_price * qty), 0) FROM order_items WHERE order_id = $1) WHERE id = $1', [o.id]);
    return { o, it, stock };
  });

  if (out.cancel) return changeStatus(out.cancel.id, 'CANCELLED', user, { reason: 'Last item removed by manager' });
  if (out.stock) emit('menu.changed', {}, ['admin', 'kitchen', 'customers']);
  let after = await orderById(row.order_id);
  const text = n === 0 ? `removed ${out.it.name_snapshot}` : `${out.it.name_snapshot} now ×${n}`;
  emit('order.changed', { orderId: after.id, orderNo: after.order_no, tableNo: after.table_no, text, byName: user.name || 'Manager' },
    ['kitchen', 'admin', `table:${after.table_no}`, after.waiter_id && `waiter:${after.waiter_id}`]);
  if (after.status === 'PREPARING' && after.items.length && after.items.every((i) => i.isDone)) after = await changeStatus(after.id, 'PREPARED', user);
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
