// Offers: "Happy hour 4–6 pm: 20% off drinks", "Flat ₹100 off above ₹1,000".
// The bill takes the single best offer running when it is issued (offers don't stack).
import { db } from '../db.js';
import { HttpError, round2 } from './common.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Day of week (0 = Sunday) and minutes since midnight in the restaurant's time zone. */
export function localClock(timeZone = 'Asia/Kolkata', at = new Date()) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  } catch {
    parts = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  }
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { dow: DAYS.indexOf(get('weekday')), minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

const toMin = (t) => (t ? Number(String(t).slice(0, 2)) * 60 + Number(String(t).slice(3, 5)) : null);

/** Is the offer running at this moment? Time windows may cross midnight (e.g. 22:00–02:00). */
export function isRunning(o, clock) {
  if (!o.is_active) return false;
  if (o.days?.length && !o.days.includes(clock.dow)) return false;
  const s = toMin(o.start_time);
  const e = toMin(o.end_time);
  if (s == null || e == null) return true;
  return s <= e ? clock.minutes >= s && clock.minutes < e : clock.minutes >= s || clock.minutes < e;
}

export async function runningOffers(settings) {
  const offers = await db.many(`SELECT o.*, c.name AS category FROM offers o LEFT JOIN menu_categories c ON c.id = o.category_id
                                 WHERE o.is_active ORDER BY o.id`);
  const clock = localClock(settings.timezone);
  return offers.filter((o) => isRunning(o, clock));
}

/**
 * Best discount for these bill lines: [{ categoryId, amount }].
 * Percent offers apply to their category (or the whole bill); flat offers need the bill to reach min_bill.
 */
export function bestDiscount(offers, lines) {
  const subtotal = lines.reduce((n, l) => n + l.amount, 0);
  let best = { discount: 0, offer: null };
  for (const o of offers) {
    if (subtotal < Number(o.min_bill)) continue;
    const base = o.category_id ? lines.filter((l) => l.categoryId === o.category_id).reduce((n, l) => n + l.amount, 0) : subtotal;
    if (base <= 0) continue;
    const d = o.kind === 'percent' ? (base * Math.min(100, Number(o.value))) / 100 : Math.min(Number(o.value), base);
    if (round2(d) > best.discount) best = { discount: round2(d), offer: o };
  }
  return best;
}

export function offerInput(b = {}) {
  const title = String(b.title ?? '').trim();
  if (title.length < 3 || title.length > 80) throw new HttpError(400, 'Give the offer a title of 3 to 80 characters');
  const kind = b.kind === 'flat' ? 'flat' : 'percent';
  const value = Number(b.value);
  if (!Number.isFinite(value) || value <= 0 || (kind === 'percent' && value > 100) || value > 100000) {
    throw new HttpError(400, kind === 'percent' ? 'Percent off must be between 1 and 100' : 'Enter the amount off');
  }
  const minBill = Number(b.minBill || 0);
  if (!Number.isFinite(minBill) || minBill < 0) throw new HttpError(400, 'Minimum bill must be 0 or more');
  const days = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number))].filter((d) => d >= 0 && d <= 6).sort();
  const time = (t) => (t && /^\d{2}:\d{2}$/.test(t) ? t : null);
  const start = time(b.startTime);
  const end = time(b.endTime);
  if ((start && !end) || (!start && end)) throw new HttpError(400, 'Set both the start and end time, or neither');
  if (start && start === end) throw new HttpError(400, 'Start and end time are the same');
  const categoryId = b.categoryId ? Number(b.categoryId) : null;
  return { title, kind, value: round2(value), min_bill: round2(minBill), days, start_time: start, end_time: end,
    category_id: categoryId, is_active: b.isActive !== false };
}

export function describeOffer(o, cur = '₹') {
  const what = o.kind === 'percent' ? `${Number(o.value)}% off${o.category ? ` ${o.category}` : ''}` : `${cur}${Number(o.value)} off`;
  const min = Number(o.min_bill) > 0 ? ` on bills above ${cur}${Number(o.min_bill)}` : '';
  return `${what}${min}`;
}
