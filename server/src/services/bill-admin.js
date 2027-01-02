// Super admin only: change any bill after the fact (discount, payment), mark it unpaid again, or delete it.
// Works on paid bills and on bills of closed tables too; ordinary staff can't (see routes/super.js).
import { db } from '../db.js';
import { emit } from '../realtime.js';
import { HttpError, sessionById, broadcastTable, round2 } from './common.js';
import { discountInput, extraDiscountOf, paymentInput } from './tables.js';

async function billSession(sessionId) {
  const s = await sessionById(sessionId);
  if (!s?.bill) throw new HttpError(404, 'Bill not found');
  return s;
}
const place = (s) => (s.kind === 'parcel' ? `Parcel #${s.parcel_no}` : `Table ${s.table_no}`);
// every admin screen hears about it (Bills and Reports reload), and an open table's screens refresh
const changed = (s) => {
  emit('bill.changed', { sessionId: s.id }, ['admin']);
  if (!s.closed_at) broadcastTable(s.table_no, s.waiter_id);
};

/**
 * The bill's own figures, as they were when it was made (food, the offer then running, the GST rate and the share
 * of food that had GST), so a new discount changes only the discount, not prices or offers.
 */
function stored(b) {
  const subtotal = Number(b.subtotal);
  const offerDiscount = Number(b.offer_discount ?? b.discount);
  const discount = Number(b.discount);
  const taxableNow = b.taxable == null ? round2(subtotal - discount) : Number(b.taxable);
  const base = round2(subtotal - discount);
  const taxableShare = base > 0 ? Math.min(1, taxableNow / base) : 1;
  const taxPercent = taxableNow > 0 ? round2((Number(b.tax) / taxableNow) * 100) : null;
  return { subtotal, offerDiscount, offerText: b.offer_text, afterOffer: round2(subtotal - offerDiscount), taxableShare, taxPercent };
}

export async function billEditPreview(sessionId, taxPercentNow) {
  const s = await billSession(sessionId);
  const st = stored(s.bill);
  const extra = s.bill.extra_kind ? { kind: s.bill.extra_kind, value: Number(s.bill.extra_value), note: s.bill.extra_note } : null;
  return { ...st, taxPercent: st.taxPercent ?? taxPercentNow, extra, place: place(s), billNo: s.bill.bill_no, status: s.bill.status };
}

/** New discount on any bill: recalculates GST and total from the bill's own figures. */
export async function changeBillDiscount(sessionId, discount, taxPercentNow) {
  const s = await billSession(sessionId);
  const b = s.bill;
  const st = stored(b);
  const extra = discountInput(discount);
  const extraDiscount = extraDiscountOf(extra, st.afterOffer);
  const allOff = round2(st.offerDiscount + extraDiscount);
  const taxable = round2((st.subtotal - allOff) * st.taxableShare);
  const tax = round2((taxable * (st.taxPercent ?? taxPercentNow)) / 100);
  const total = round2(st.subtotal - allOff + tax);
  // a split payment was checked against the old total; it has to be entered again if the amount changes
  if (b.status === 'PAID' && b.payment_method === 'split' && Math.round(total) !== Math.round(Number(b.total))) {
    throw new HttpError(409, 'This bill was paid by a split payment. Mark it unpaid first, change the discount, then record the payment again.');
  }
  await db.query(
    `UPDATE bills SET discount = $2, extra_discount = $3, extra_kind = $4, extra_value = $5, extra_note = $6, taxable = $7, tax = $8, total = $9
     WHERE table_session_id = $1`,
    [s.id, allOff, extraDiscount, extra?.kind ?? null, extra?.value ?? null, extra?.note ?? null, taxable, tax, total]);
  changed(s);
  return { before: Number(b.total), after: total, billNo: b.bill_no };
}

/** Record or correct the payment of any bill (paid or not, table open or closed). */
export async function setBillPayment(sessionId, body, user) {
  const s = await billSession(sessionId);
  const pay = paymentInput(s.bill.total, body);
  await db.tx(async (q) => {
    await q.query(
      `UPDATE bills SET status = 'PAID', payment_method = $2, payment_ref = $3, payment_split = $4,
         paid_at = COALESCE(paid_at, now()), paid_recorded_by = $5 WHERE table_session_id = $1`,
      [s.id, pay.method, pay.ref, pay.split, user.id]);
    if (!s.closed_at && s.status !== 'PAID') {
      await q.query(`UPDATE table_sessions SET status = 'PAID', paid_at = now(), upi_claimed_at = NULL WHERE id = $1`, [s.id]);
    }
  });
  changed(s);
  return { billNo: s.bill.bill_no, method: pay.method };
}

/** The payment was recorded by mistake: the bill is unpaid again (an open table goes back to waiting for payment). */
export async function unpayBill(sessionId) {
  const s = await billSession(sessionId);
  if (s.bill.status !== 'PAID') throw new HttpError(409, 'This bill is not paid');
  await db.tx(async (q) => {
    await q.query(
      `UPDATE bills SET status = 'ISSUED', payment_method = NULL, payment_ref = NULL, payment_split = NULL, paid_at = NULL, paid_recorded_by = NULL
       WHERE table_session_id = $1`, [s.id]);
    if (!s.closed_at) await q.query(`UPDATE table_sessions SET status = 'BILL_REQUESTED', paid_at = NULL WHERE id = $1`, [s.id]);
  });
  changed(s);
  return { billNo: s.bill.bill_no };
}

/**
 * Move the bill to another date and time. A paid bill's payment time moves by the same amount, so it stays
 * after the bill and both land on the same day in sales and reports.
 */
export async function setBillDate(sessionId, value) {
  const s = await billSession(sessionId);
  const at = new Date(String(value || ''));
  if (!value || Number.isNaN(at.getTime())) throw new HttpError(400, 'Pick a date and time for the bill');
  if (at.getTime() > Date.now() + 60_000) throw new HttpError(400, "A bill can't be dated in the future");
  if (at.getTime() < Date.now() - 3 * 365 * 864e5) throw new HttpError(400, 'That date is more than 3 years ago');
  const before = new Date(s.bill.issued_at);
  const shift = at.getTime() - before.getTime();
  const paidAt = s.bill.paid_at ? new Date(new Date(s.bill.paid_at).getTime() + shift) : null;
  // the visit's orders move too, so dishes sold, orders, busy hours and kitchen times in Reports follow the bill
  const us = shift * 1000; // microseconds
  const mv = (c) => `${c} = ${c} + INTERVAL $2 MICROSECOND`;
  await db.tx(async (q) => {
    await q.query('UPDATE bills SET issued_at = $2, paid_at = $3 WHERE table_session_id = $1', [s.id, at, paidAt]);
    await q.query(`UPDATE orders SET ${['created_at', 'accepted_at', 'preparing_at', 'prepared_at', 'ready_at', 'served_at', 'closed_at'].map(mv).join(', ')}
      WHERE table_session_id = $1`, [s.id, us]);
    await q.query(`UPDATE order_items oi JOIN orders o ON o.id = oi.order_id SET ${mv('oi.done_at')} WHERE o.table_session_id = $1`, [s.id, us]);
    if (s.closed_at) {
      await q.query(`UPDATE table_sessions SET ${['opened_at', 'activated_at', 'bill_requested_at', 'paid_at', 'closed_at'].map(mv).join(', ')}
        WHERE id = $1`, [s.id, us]);
    }
  });
  changed(s);
  return { billNo: s.bill.bill_no, before, after: at };
}

/** Set the bill's status: PAID needs the payment (method or split), ISSUED clears it. */
export async function setBillStatus(sessionId, body, user) {
  const status = String(body?.status || '').toUpperCase();
  if (status === 'ISSUED') return { ...(await unpayBill(sessionId)), status };
  if (status === 'PAID') return { ...(await setBillPayment(sessionId, body, user)), status };
  throw new HttpError(400, 'Status must be PAID or ISSUED');
}

/** Every dish on the bill, line by line (only served orders count), and the menu to add more from. */
export async function billItems(sessionId) {
  const s = await billSession(sessionId);
  const items = await db.many(
    `SELECT oi.id, oi.menu_item_id AS menuItemId, oi.name_snapshot AS name, oi.unit_price AS unitPrice, oi.qty, oi.options, o.order_no AS orderNo
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.table_session_id = $1 AND o.status = 'SERVED' ORDER BY o.created_at, oi.id`, [s.id]);
  const menu = await db.many(
    `SELECT m.id, m.name, m.price, c.name AS category FROM menu_items m JOIN menu_categories c ON c.id = m.category_id
     WHERE NOT m.is_archived ORDER BY c.sort_order, c.id, m.name`);
  return {
    billNo: s.bill.bill_no, status: s.bill.status, place: place(s),
    items: items.map((i) => ({ ...i, unitPrice: Number(i.unitPrice), options: (typeof i.options === 'string' ? JSON.parse(i.options) : i.options || []).map((x) => x.label || x) })),
    menu: menu.map((m) => ({ ...m, price: Number(m.price) })),
  };
}

const qtyOf = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 50) throw new HttpError(400, 'Quantity must be 0 to 50');
  return n;
};

/**
 * Change the dishes on any bill: new quantities (0 removes a line) and dishes added at today's menu price.
 * Recalculates the bill from its own figures: the offer keeps its share of the food, the manager's discount is
 * worked out again (a percent stays a percent), GST at the bill's rate on the dishes that have it.
 * Kitchen stock is not touched: this corrects a bill, it doesn't cook anything.
 */
export async function changeBillItems(sessionId, body, taxPercentNow) {
  const s = await billSession(sessionId);
  const b = s.bill;
  const st = stored(b);
  const edits = Array.isArray(body?.items) ? body.items : [];
  const adds = Array.isArray(body?.add) ? body.add : [];
  if (!edits.length && !adds.length) throw new HttpError(400, 'Nothing to change');
  if (edits.length > 200 || adds.length > 50) throw new HttpError(400, 'Too many changes at once');

  const r = await db.tx(async (q) => {
    const served = (await q.query(
      `SELECT oi.id, oi.qty, oi.order_id, oi.name_snapshot FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.table_session_id = $1 AND o.status = 'SERVED' FOR UPDATE`, [s.id])).rows;
    const byId = new Map(served.map((i) => [String(i.id), i]));
    const touched = new Set();
    const what = [];
    for (const e of edits) {
      const it = byId.get(String(e?.id));
      if (!it) throw new HttpError(404, 'A dish on this bill was not found. Reload the bill and try again.');
      const n = qtyOf(e.qty);
      if (n === Number(it.qty)) continue;
      if (n === 0) await q.query('DELETE FROM order_items WHERE id = $1', [it.id]);
      else await q.query('UPDATE order_items SET qty = $2 WHERE id = $1', [it.id, n]);
      touched.add(it.order_id);
      what.push(n === 0 ? `removed ${it.name_snapshot}` : `${it.name_snapshot} ×${it.qty} → ×${n}`);
    }
    if (adds.length) {
      // added dishes go on the visit's last served order
      const last = (await q.query(
        `SELECT id FROM orders WHERE table_session_id = $1 AND status = 'SERVED' ORDER BY created_at DESC LIMIT 1`, [s.id])).rows[0];
      if (!last) throw new HttpError(409, 'This bill has no served order to add dishes to');
      for (const a of adds) {
        const n = qtyOf(a?.qty);
        if (!n) continue;
        const m = (await q.query('SELECT id, name, price, station FROM menu_items WHERE id = $1 AND NOT is_archived', [Number(a?.menuItemId)])).rows[0];
        if (!m) throw new HttpError(404, 'That dish is not on the menu');
        await q.query(
          `INSERT INTO order_items(order_id, menu_item_id, name_snapshot, unit_price, qty, station, options, is_done, done_at)
           VALUES ($1,$2,$3,$4,$5,$6,'[]',true,now())`, [last.id, m.id, m.name, m.price, n, m.station]);
        touched.add(last.id);
        what.push(`added ${m.name} ×${n}`);
      }
    }
    if (!what.length) throw new HttpError(400, 'Nothing changed');
    for (const id of touched) {
      await q.query('UPDATE orders SET subtotal = (SELECT COALESCE(SUM(unit_price * qty), 0) FROM order_items WHERE order_id = $1) WHERE id = $1', [id]);
    }
    const lines = (await q.query(
      `SELECT (oi.unit_price * oi.qty) AS amount, m.gst_applicable AS gst
       FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN menu_items m ON m.id = oi.menu_item_id
       WHERE o.table_session_id = $1 AND o.status = 'SERVED'`, [s.id])).rows;
    if (!lines.length) throw new HttpError(409, 'A bill needs at least one dish. To remove every dish, delete the bill instead.');
    // an order left with no dishes is cancelled, so it doesn't show as an empty order
    for (const id of touched) {
      const left = (await q.query('SELECT COUNT(*) AS c FROM order_items WHERE order_id = $1', [id])).rows[0];
      if (!Number(left.c)) await q.query(`UPDATE orders SET status = 'CANCELLED', status_reason = 'All dishes removed from the bill by the super admin' WHERE id = $1`, [id]);
    }

    const subtotal = round2(lines.reduce((n, l) => n + Number(l.amount), 0));
    const gstFood = lines.reduce((n, l) => n + (Number(l.gst) ? Number(l.amount) : 0), 0);
    const share = subtotal > 0 ? Math.min(1, gstFood / subtotal) : 0;
    const offerDiscount = st.subtotal > 0 ? Math.min(subtotal, round2((st.offerDiscount * subtotal) / st.subtotal)) : 0;
    const extra = b.extra_kind ? { kind: b.extra_kind, value: Number(b.extra_value), note: b.extra_note } : null;
    const extraDiscount = extraDiscountOf(extra, round2(subtotal - offerDiscount));
    const discount = round2(offerDiscount + extraDiscount);
    const taxable = round2((subtotal - discount) * share);
    const tax = round2((taxable * (st.taxPercent ?? taxPercentNow)) / 100);
    const total = round2(subtotal - discount + tax);
    if (b.status === 'PAID' && b.payment_method === 'split' && Math.round(total) !== Math.round(Number(b.total))) {
      throw new HttpError(409, 'This bill was paid by a split payment. Mark it unpaid first, change the dishes, then record the payment again.');
    }
    await q.query(
      `UPDATE bills SET subtotal = $2, offer_discount = $3, extra_discount = $4, discount = $5, taxable = $6, tax = $7, total = $8
       WHERE table_session_id = $1`, [s.id, subtotal, offerDiscount, extraDiscount, discount, taxable, tax, total]);
    return { what, total };
  });
  changed(s);
  return { billNo: b.bill_no, before: Number(b.total), after: r.total, what: r.what };
}

/**
 * Delete a bill. The dishes stay on the visit; an open table goes back to ordering (a new bill can be made),
 * a closed one simply has no bill, so it leaves sales and reports.
 */
export async function deleteBill(sessionId) {
  const s = await billSession(sessionId);
  await db.tx(async (q) => {
    await q.query('DELETE FROM bills WHERE table_session_id = $1', [s.id]);
    if (!s.closed_at) await q.query(`UPDATE table_sessions SET status = 'ACTIVE', bill_requested_at = NULL, paid_at = NULL WHERE id = $1`, [s.id]);
  });
  changed(s);
  return { billNo: s.bill.bill_no, total: Number(s.bill.total), place: place(s), status: s.bill.status };
}
