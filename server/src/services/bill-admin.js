// Super admin only: change any bill after the fact (discount, payment), mark it unpaid again, or delete it.
// Works on paid bills and on bills of closed tables too; ordinary staff can't (see routes/super.js).
import { db } from '../db.js';
import { HttpError, sessionById, broadcastTable, round2 } from './common.js';
import { discountInput, extraDiscountOf, paymentInput } from './tables.js';

async function billSession(sessionId) {
  const s = await sessionById(sessionId);
  if (!s?.bill) throw new HttpError(404, 'Bill not found');
  return s;
}
const place = (s) => (s.kind === 'parcel' ? `Parcel #${s.parcel_no}` : `Table ${s.table_no}`);
const changed = (s) => { if (!s.closed_at) broadcastTable(s.table_no, s.waiter_id); };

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
