// Table sessions + billing: Opened → Active → Bill requested → Paid → (close) → Inactive
import { db } from '../db.js';
import { emit } from '../realtime.js';
import { HttpError, getSettings, sessionById, openSessionForTable, broadcastTable, round2, ACTIVE_STATUSES } from './common.js';
import { runningOffers, bestDiscount } from './offers.js';

function assertOwner(session, user) {
  if (user.role === 'MANAGER' || user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') return;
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

/**
 * A discount the manager gives by hand on top of any running offer: a percent of the food after the offer,
 * or a rupee amount (never more than that food). { kind: 'percent' | 'amount', value, note } or null.
 */
export function discountInput(d) {
  if (d == null || d === '' || d.kind === 'none' || !Number(d.value)) return null;
  const kind = d.kind === 'amount' ? 'amount' : d.kind === 'percent' ? 'percent' : null;
  if (!kind) throw new HttpError(400, 'Discount must be a percent or an amount');
  const value = round2(Number(d.value));
  if (!Number.isFinite(value) || value < 0) throw new HttpError(400, 'Enter a discount of 0 or more');
  if (kind === 'percent' && value > 100) throw new HttpError(400, 'A percent discount can be at most 100%');
  if (kind === 'amount' && value > 1000000) throw new HttpError(400, 'That discount is too large');
  const note = String(d.note ?? '').trim().slice(0, 60) || null;
  return { kind, value, note };
}
export function extraDiscountOf(extra, base) {
  if (!extra || base <= 0) return 0;
  return round2(extra.kind === 'percent' ? (base * extra.value) / 100 : Math.min(extra.value, base));
}
const storedExtra = (b) => (b && b.extra_kind ? { kind: b.extra_kind, value: Number(b.extra_value), note: b.extra_note } : null);

/** What the bill comes to: food, the best running offer, the manager's discount, GST. Nothing is saved. */
async function computeBill(s, extra) {
  const served = s.orders.filter((o) => o.status === 'SERVED');
  const st = await getSettings();
  const subtotal = round2(served.reduce((sum, o) => sum + Number(o.subtotal), 0));
  // the best offer running right now (category of each line decides category offers)
  const lines = await db.many(
    `SELECT m.category_id AS categoryId, (oi.unit_price * oi.qty) AS amount, m.gst_applicable AS gst
     FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN menu_items m ON m.id = oi.menu_item_id
     WHERE o.table_session_id = $1 AND o.status = 'SERVED'`, [s.id]);
  const { discount: offerDiscount, offer } = bestDiscount(await runningOffers(st), lines.map((l) => ({ ...l, amount: Number(l.amount) })));
  const afterOffer = round2(subtotal - offerDiscount);
  const extraDiscount = extraDiscountOf(extra, afterOffer);
  const discount = round2(offerDiscount + extraDiscount);
  const taxPercent = Number(st.tax_percent);
  // GST only on dishes that have it on; discounts are shared across all food by value
  const gstFood = lines.reduce((n, l) => n + (Number(l.gst) ? Number(l.amount) : 0), 0);
  const taxableShare = subtotal > 0 ? Math.min(1, gstFood / subtotal) : 0;
  const taxable = round2((subtotal - discount) * taxableShare);
  const tax = round2((taxable * taxPercent) / 100);
  return { subtotal, offerDiscount, offerText: offer ? offer.title : null, afterOffer, extra, extraDiscount, discount, taxPercent, taxableShare, taxable, tax, total: round2(subtotal - discount + tax) };
}

function assertBillable(s, user) {
  if (!s || s.closed_at) throw new HttpError(404, 'Table session not found');
  assertOwner(s, user);
  if (!['ACTIVE', 'BILL_REQUESTED'].includes(s.status)) throw new HttpError(409, `Table is ${s.status}`);
  const open = s.orders.filter((o) => ACTIVE_STATUSES.includes(o.status));
  if (open.length) {
    throw new HttpError(409, `Serve or cancel these orders first: ${open.map((o) => `#${o.order_no} (${o.status})`).join(', ')}`);
  }
  if (!s.orders.some((o) => o.status === 'SERVED')) throw new HttpError(409, 'No served orders to bill');
}

/** The numbers the "Generate bill" dialog starts from (and the discount already on the bill, if any). */
export async function billPreview(sessionId, user) {
  const s = await sessionById(sessionId);
  if (s?.bill?.status === 'PAID') throw new HttpError(409, 'This bill is already paid');
  assertBillable(s, user);
  const c = await computeBill(s, storedExtra(s.bill));
  return { ...c, place: s.kind === 'parcel' ? `Parcel #${s.parcel_no}` : `Table ${s.table_no}`, billNo: s.bill?.bill_no ?? null };
}

/**
 * Generates (or recalculates) the bill. Every order must be served (or rejected/cancelled) first.
 * opts.discount: the manager's own discount; leave it out to keep the one already on the bill.
 */
export async function issueBill(sessionId, user, opts = {}) {
  const s = await sessionById(sessionId);
  assertBillable(s, user);
  let extra = storedExtra(s.bill);
  if (opts.discount !== undefined) {
    if (!['MANAGER', 'ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new HttpError(403, 'Only a manager can give a discount');
    extra = discountInput(opts.discount);
  }
  const c = await computeBill(s, extra);
  await db.tx(async (q) => {
    await q.query(
      `INSERT INTO bills(table_session_id, subtotal, tax, total, issued_by, discount, offer_text, offer_discount, extra_discount, extra_kind, extra_value, extra_note, taxable)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON DUPLICATE KEY UPDATE subtotal = IF(status = 'ISSUED', $2, subtotal), tax = IF(status = 'ISSUED', $3, tax),
         total = IF(status = 'ISSUED', $4, total), issued_by = IF(status = 'ISSUED', $5, issued_by),
         issued_at = IF(status = 'ISSUED', CURRENT_TIMESTAMP(6), issued_at),
         discount = IF(status = 'ISSUED', $6, discount), offer_text = IF(status = 'ISSUED', $7, offer_text),
         offer_discount = IF(status = 'ISSUED', $8, offer_discount), extra_discount = IF(status = 'ISSUED', $9, extra_discount),
         extra_kind = IF(status = 'ISSUED', $10, extra_kind), extra_value = IF(status = 'ISSUED', $11, extra_value),
         extra_note = IF(status = 'ISSUED', $12, extra_note), taxable = IF(status = 'ISSUED', $13, taxable)`,
      [sessionId, c.subtotal, c.tax, c.total, user.id, c.discount, c.offerText, c.offerDiscount, c.extraDiscount,
        extra?.kind ?? null, extra?.value ?? null, extra?.note ?? null, c.taxable]);
    await q.query(
      `UPDATE table_sessions SET status = 'BILL_REQUESTED', bill_requested_at = COALESCE(bill_requested_at, now())
       WHERE id = $1 AND status = 'ACTIVE'`, [sessionId]);
  });
  broadcastTable(s.table_no, s.waiter_id, 'bill.issued');
  broadcastTable(s.table_no, s.waiter_id);
  return sessionById(sessionId);
}

const PAY_METHODS = ['cash', 'upi', 'card'];
/**
 * Waiter records the payment: one method ({ method, ref }) or split across several
 * ({ splits: [{ method, amount, ref }] }, e.g. part cash, part UPI). Split amounts must add up to the bill total.
 */
export async function recordPayment(sessionId, body, user) {
  const s = await sessionById(sessionId);
  if (!s || s.closed_at) throw new HttpError(404, 'Table session not found');
  assertOwner(s, user);
  if (!s.bill) throw new HttpError(409, 'Generate the bill first');
  if (s.bill.status === 'PAID') return s;
  const pay = paymentInput(s.bill.total, body);
  await db.tx(async (q) => {
    await q.query(
      `UPDATE bills SET status = 'PAID', payment_method = $2, payment_ref = $3, payment_split = $5, paid_at = now(), paid_recorded_by = $4
       WHERE table_session_id = $1`, [sessionId, pay.method, pay.ref, user.id, pay.split]);
    await q.query(`UPDATE table_sessions SET status = 'PAID', paid_at = now(), upi_claimed_at = NULL WHERE id = $1`, [sessionId]);
  });
  emit('bill.changed', { sessionId: s.id }, ['admin']); // Reports reload with the new sale
  broadcastTable(s.table_no, s.waiter_id);
  return sessionById(sessionId);
}

/** Checks a payment for a bill of this total: { method, ref, split } ready to store (split is JSON text or null). */
export function paymentInput(billTotal, { method, ref, splits } = {}) {
  let split = null;
  if (Array.isArray(splits) && splits.length) {
    if (splits.length > 6) throw new HttpError(400, 'Split the payment across at most 6 parts');
    split = splits.map((p) => ({
      method: String(p?.method || ''),
      amount: round2(Number(p?.amount)),
      ref: p?.ref && p.method !== 'cash' ? String(p.ref).trim().slice(0, 80) || null : null,
    }));
    if (split.some((p) => !PAY_METHODS.includes(p.method))) throw new HttpError(400, 'Each part must be cash, upi or card');
    if (split.some((p) => !(p.amount > 0))) throw new HttpError(400, 'Each part needs an amount above zero');
    const total = Number(billTotal);
    const paid = round2(split.reduce((n, p) => n + p.amount, 0));
    // guests pay the rounded total printed on the bill; the exact figure is fine too
    if (Math.abs(paid - Math.round(total)) > 0.009 && Math.abs(paid - total) > 0.009) {
      throw new HttpError(400, `The parts add up to ${paid}, but the bill is ${Math.round(total)}`);
    }
    if (split.length === 1) { method = split[0].method; ref = split[0].ref; split = null; }
  }
  if (!split && !PAY_METHODS.includes(method)) throw new HttpError(400, 'Payment method must be cash, upi or card');
  return {
    method: split ? 'split' : method,
    ref: split ? null : (ref ? String(ref).slice(0, 80) : null),
    split: split ? JSON.stringify(split) : null,
  };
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
 * cash rounding to the nearest rupee (folded into the total; the bill shows no rounding line).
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
    // food GST was charged on, when some dishes have no GST (null: all food)
    taxable: s.bill.taxable == null || round2(Number(s.bill.subtotal) - Number(s.bill.discount)) - Number(s.bill.taxable) < 0.01 ? null : Number(s.bill.taxable),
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
    issuedAtIso: issued.toISOString(),
    status: s.bill.status,
    paymentMethod: s.bill.payment_method,
    paymentSplit: s.bill.payment_split || null,
    lines,
    itemCount: lines.length,
    qtyCount: lines.reduce((n, l) => n + l.qty, 0),
    subtotal: Number(s.bill.subtotal),
    discount: Number(s.bill.discount),
    offerDiscount: Number(s.bill.offer_discount ?? s.bill.discount),
    extraDiscount: Number(s.bill.extra_discount || 0),
    extraKind: s.bill.extra_kind || null,
    extraValue: s.bill.extra_value == null ? null : Number(s.bill.extra_value),
    extraNote: s.bill.extra_note || null,
    extraLabel: s.bill.extra_kind ? `Discount${s.bill.extra_kind === 'percent' ? ` ${+Number(s.bill.extra_value)}%` : ''}${s.bill.extra_note ? ` (${s.bill.extra_note})` : ''}` : null,
    offerText: s.bill.offer_text,
    halfRate: round2(Number(st.tax_percent) / 2),
    cgst,
    sgst: round2(tax - cgst),
    amount: total,
    rounding: round2(rounded - total),
    total: rounded,
  };
}
