// Table sessions + billing: Opened → Active → Bill requested → Paid → (close) → Inactive
import { db } from '../db.js';
import { emit } from '../realtime.js';
import { HttpError, getSettings, sessionById, openSessionForTable, broadcastTable, round2, ACTIVE_STATUSES } from './common.js';
import { runningOffers, bestDiscount } from './offers.js';

function assertOwner(session, user) {
  if (user.role === 'MANAGER' || user.role === 'ADMIN') return;
  if (!session.waiter_id) throw new HttpError(403, `Accept Table ${session.table_no} first`);
  if (session.waiter_id !== user.id) throw new HttpError(403, `Table ${session.table_no} is served by ${session.waiter_name || 'another waiter'}`);
}

/** Customer taps "Request bill" on the QR page. */
export async function requestBill(tableNo) {
  const s = await openSessionForTable(tableNo);
  if (!s) throw new HttpError(409, 'This table has no open orders');
  if (s.status === 'BILL_REQUESTED' || s.status === 'PAID') return s;
  if (!s.orders.some((o) => o.status !== 'REJECTED' && o.status !== 'CANCELLED')) {
    throw new HttpError(409, 'Nothing to bill yet');
  }
  await db.query(`UPDATE table_sessions SET status = 'BILL_REQUESTED', bill_requested_at = now() WHERE id = $1`, [s.id]);
  emit('table.bill_requested', { tableNo }, ['admin', s.waiter_id ? `waiter:${s.waiter_id}` : 'waiters']);
  broadcastTable(tableNo, s.waiter_id);
  return sessionById(s.id);
}

/** Waiter generates the bill. Every order must be served (or rejected/cancelled) first. */
export async function issueBill(sessionId, user) {
  const s = await sessionById(sessionId);
  if (!s || s.closed_at) throw new HttpError(404, 'Table session not found');
  assertOwner(s, user);
  if (!['ACTIVE', 'BILL_REQUESTED'].includes(s.status)) throw new HttpError(409, `Table is ${s.status}`);
  const open = s.orders.filter((o) => ACTIVE_STATUSES.includes(o.status));
  if (open.length) {
    throw new HttpError(409, `Serve or cancel these orders first: ${open.map((o) => `#${o.order_no} (${o.status})`).join(', ')}`);
  }
  const served = s.orders.filter((o) => o.status === 'SERVED');
  if (!served.length) throw new HttpError(409, 'No served orders to bill');

  const st = await getSettings();
  const subtotal = round2(served.reduce((sum, o) => sum + Number(o.subtotal), 0));
  // the best offer running right now (category of each line decides category offers)
  const lines = await db.many(
    `SELECT m.category_id AS categoryId, (oi.unit_price * oi.qty) AS amount
     FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN menu_items m ON m.id = oi.menu_item_id
     WHERE o.table_session_id = $1 AND o.status = 'SERVED'`, [sessionId]);
  const { discount, offer } = bestDiscount(await runningOffers(st), lines);
  const tax = round2(((subtotal - discount) * Number(st.tax_percent)) / 100);
  await db.tx(async (q) => {
    await q.query(
      `INSERT INTO bills(table_session_id, subtotal, tax, total, issued_by, discount, offer_text) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON DUPLICATE KEY UPDATE subtotal = IF(status = 'ISSUED', $2, subtotal), tax = IF(status = 'ISSUED', $3, tax),
         total = IF(status = 'ISSUED', $4, total), issued_by = IF(status = 'ISSUED', $5, issued_by),
         issued_at = IF(status = 'ISSUED', CURRENT_TIMESTAMP(6), issued_at),
         discount = IF(status = 'ISSUED', $6, discount), offer_text = IF(status = 'ISSUED', $7, offer_text)`,
      [sessionId, subtotal, tax, round2(subtotal - discount + tax), user.id, discount, offer ? offer.title : null]);
    await q.query(
      `UPDATE table_sessions SET status = 'BILL_REQUESTED', bill_requested_at = COALESCE(bill_requested_at, now())
       WHERE id = $1 AND status = 'ACTIVE'`, [sessionId]);
  });
  broadcastTable(s.table_no, s.waiter_id, 'bill.issued');
  broadcastTable(s.table_no, s.waiter_id);
  return sessionById(sessionId);
}

/** Waiter records the payment (cash / UPI / card). */
export async function recordPayment(sessionId, { method, ref }, user) {
  const s = await sessionById(sessionId);
  if (!s || s.closed_at) throw new HttpError(404, 'Table session not found');
  assertOwner(s, user);
  if (!s.bill) throw new HttpError(409, 'Generate the bill first');
  if (s.bill.status === 'PAID') return s;
  if (!['cash', 'upi', 'card'].includes(method)) throw new HttpError(400, 'Payment method must be cash, upi or card');
  await db.tx(async (q) => {
    await q.query(
      `UPDATE bills SET status = 'PAID', payment_method = $2, payment_ref = $3, paid_at = now(), paid_recorded_by = $4
       WHERE table_session_id = $1`, [sessionId, method, ref ? String(ref).slice(0, 80) : null, user.id]);
    await q.query(`UPDATE table_sessions SET status = 'PAID', paid_at = now(), upi_claimed_at = NULL WHERE id = $1`, [sessionId]);
  });
  broadcastTable(s.table_no, s.waiter_id);
  return sessionById(sessionId);
}

/** Waiter closes the table → it becomes Inactive and the QR starts a fresh visit next time. */
export async function closeTable(sessionId, user) {
  const s = await sessionById(sessionId);
  if (!s || s.closed_at) throw new HttpError(404, 'Table session not found');
  assertOwner(s, user);
  const billable = s.orders.some((o) => o.status !== 'REJECTED' && o.status !== 'CANCELLED');
  if (s.status !== 'PAID' && billable) throw new HttpError(409, 'Record the payment before closing the table');
  await db.query(`UPDATE table_sessions SET status = 'CLOSED', closed_at = now(), closed_by = $2 WHERE id = $1`, [sessionId, user.id]);
  broadcastTable(s.table_no, s.waiter_id, 'table.closed');
  broadcastTable(s.table_no, s.waiter_id);
  return { ok: true };
}

/** Guests want more food after asking for the bill: waiter re-opens ordering (unpaid bill is discarded). */
export async function unlockOrdering(sessionId, user) {
  const s = await sessionById(sessionId);
  if (!s || s.closed_at) throw new HttpError(404, 'Table session not found');
  assertOwner(s, user);
  if (s.status !== 'BILL_REQUESTED') throw new HttpError(409, `Table is ${s.status}`);
  await db.tx(async (q) => {
    await q.query(`DELETE FROM bills WHERE table_session_id = $1 AND status = 'ISSUED'`, [sessionId]);
    await q.query(`UPDATE table_sessions SET status = 'ACTIVE', bill_requested_at = NULL WHERE id = $1`, [sessionId]);
  });
  broadcastTable(s.table_no, s.waiter_id);
  return sessionById(sessionId);
}

/** Guest tapped "I've paid by UPI". The waiter still checks the money arrived before recording it. */
export async function claimUpiPaid(tableNo) {
  const s = await openSessionForTable(tableNo);
  if (!s?.bill || s.bill.status !== 'ISSUED') throw new HttpError(409, 'There is no unpaid bill on this table');
  await db.query('UPDATE table_sessions SET upi_claimed_at = now() WHERE id = $1', [s.id]);
  emit('table.upi_paid', { tableNo, amount: Number(s.bill.total) }, ['admin', s.waiter_id && `waiter:${s.waiter_id}`]);
  broadcastTable(tableNo, s.waiter_id);
}

/** Manager drag-drop / manual re-assign. */
export async function reassignManually(sessionId, waiterId, user) {
  const { assignInTx, afterAssign } = await import('./assignment.js');
  const s = await sessionById(sessionId);
  if (!s || s.closed_at) throw new HttpError(404, 'Table session not found');
  const w = await db.one(`SELECT id FROM staff WHERE id = $1 AND role = 'WAITER' AND is_active`, [waiterId]);
  if (!w) throw new HttpError(400, 'Choose a waiter');
  const id = await db.tx((q) => assignInTx(q, sessionId, waiterId, 'manual', null, user.id));
  await afterAssign({ assignmentId: id, sessionId, tableNo: s.table_no, waiterId, previousWaiterId: s.waiter_id, reason: 'manual' });
  return sessionById(sessionId);
}

const NOTHING_LEFT = `
  EXISTS (SELECT 1 FROM orders o WHERE o.table_session_id = ts.id)
  AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.table_session_id = ts.id AND o.status NOT IN ('REJECTED', 'CANCELLED'))`;

/**
 * Every order of the visit was rejected or cancelled, so there is nothing to serve or bill:
 * the table closes by itself and shows as Inactive. The guests can simply order again,
 * which opens the table afresh. Returns true if the table was closed.
 */
export async function autoCloseIfNothingLeft(sessionId, actorId = null) {
  const closed = await db.tx(async (q) => {
    // lock the table row first, like placeOrder does, so a new order can't slip in while we close
    const t = (await q.query(
      `SELECT rt.id, rt.table_no FROM table_sessions ts JOIN restaurant_tables rt ON rt.id = ts.table_id
       WHERE ts.id = $1 FOR UPDATE`, [sessionId])).rows[0];
    if (!t) return null;
    const r = await q.query(
      `UPDATE table_sessions ts SET status = 'CLOSED', closed_at = now(), closed_by = $2
       WHERE ts.id = $1 AND ts.closed_at IS NULL AND ${NOTHING_LEFT}`, [sessionId, actorId]);
    if (!r.rowCount) return null;
    const s = (await q.query(
      `SELECT ts.waiter_id, ts.kind, ts.parcel_no,
         EXISTS (SELECT 1 FROM orders o WHERE o.table_session_id = ts.id AND o.status = 'REJECTED') AS rejected
       FROM table_sessions ts WHERE ts.id = $1`, [sessionId])).rows[0];
    return { tableNo: t.table_no, waiterId: s.waiter_id, rejected: !!s.rejected, parcelNo: s.kind === 'parcel' ? s.parcel_no : null };
  });
  if (!closed) return false;
  const text = `${closed.parcelNo ? `Parcel #${closed.parcelNo}` : `Table ${closed.tableNo}`} closed automatically: all its orders were rejected or cancelled`;
  broadcastTable(closed.tableNo, closed.waiterId, 'table.closed', { auto: true, rejected: closed.rejected });
  broadcastTable(closed.tableNo, closed.waiterId);
  emit('alert', { level: 'info', text }, ['admin', closed.waiterId && `waiter:${closed.waiterId}`]);
  return true;
}

/** On start-up: close tables left open with only rejected / cancelled orders. */
export async function sweepEmptyTables() {
  const open = await db.many(`SELECT ts.id FROM table_sessions ts WHERE ts.closed_at IS NULL AND ${NOTHING_LEFT}`);
  let n = 0;
  for (const s of open) if (await autoCloseIfNothingLeft(s.id)) n++;
  if (n) console.log(`[tables] closed ${n} table(s) that only had rejected / cancelled orders`);
}

/**
 * Everything the printed bill needs, laid out like a thermal-printer receipt: restaurant header, who issued it and
 * when (restaurant time zone), served dishes merged by name/options/price, CGST + SGST halves of the tax and the
 * cash rounding to the nearest rupee.
 */
export async function billReceipt(sessionId) {
  const s = await sessionById(sessionId);
  if (!s) throw new HttpError(404, 'Table session not found');
  if (!s.bill) throw new HttpError(409, 'Generate the bill first');
  const st = await getSettings();
  const by = s.bill.issued_by ? await db.one('SELECT name FROM staff WHERE id = $1', [s.bill.issued_by]) : null;

  const merged = new Map();
  for (const o of s.orders.filter((x) => x.status === 'SERVED')) {
    for (const i of o.items) {
      const opts = (i.options || []).map((x) => x.label || x).join(', ');
      const key = `${i.name}|${opts}|${Number(i.unitPrice)}`;
      const m = merged.get(key) || { name: opts ? `${i.name} (${opts})` : i.name, qty: 0, rate: Number(i.unitPrice) };
      m.qty += Number(i.qty);
      merged.set(key, m);
    }
  }
  const lines = [...merged.values()].map((l) => ({ ...l, amount: round2(l.qty * l.rate) }));

  const issued = new Date(s.bill.issued_at);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: st.timezone || 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(issued).map((p) => [p.type, p.value]));
  const tax = Number(s.bill.tax);
  const cgst = round2(tax / 2);
  const total = Number(s.bill.total);
  const rounded = Math.round(total);
  return {
    restaurant: { name: st.restaurant_name, tagline: st.tagline, address: st.address, phone: st.phone, gstin: st.gstin, fssai: st.fssai, upi: !!st.upi_id, upiName: st.upi_name || st.upi_id || null },
    sessionId: s.id,
    sessionStatus: s.status,
    tableOpen: !s.closed_at,
    paidAt: s.bill.paid_at,
    taxPercent: Number(st.tax_percent),
    tax,
    billNo: s.bill.bill_no,
    invoiceNo: `${parts.day}${parts.month}${parts.year.slice(2)}-${s.kind === 'parcel' ? `P${s.parcel_no}` : s.table_no}-${s.bill.bill_no}`,
    tableNo: s.table_no,
    isParcel: s.kind === 'parcel',
    parcelNo: s.parcel_no,
    customerName: s.customer_name,
    customerPhone: s.customer_phone,
    place: s.kind === 'parcel' ? `Parcel #${s.parcel_no}` : `Table ${s.table_no}`,
    issuedBy: by?.name || s.waiter_name || null,
    issuedAt: `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`,
    status: s.bill.status,
    paymentMethod: s.bill.payment_method,
    lines,
    itemCount: lines.length,
    qtyCount: lines.reduce((n, l) => n + l.qty, 0),
    subtotal: Number(s.bill.subtotal),
    discount: Number(s.bill.discount),
    offerText: s.bill.offer_text,
    halfRate: round2(Number(st.tax_percent) / 2),
    cgst,
    sgst: round2(tax - cgst),
    amount: total,
    rounding: round2(rounded - total),
    total: rounded,
  };
}
