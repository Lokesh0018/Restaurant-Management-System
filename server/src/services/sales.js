// Sales trends for Reports and the dashboard: paid bills grouped by day, week, month or year (restaurant's local
// dates), each period next to the one before it, split into dine-in and parcels.
import { db } from '../db.js';
import { HttpError, getSettings, tzOffsetMinutes } from './common.js';

const SPANS = { day: 30, week: 12, month: 12, year: 5 };
const iso = (d) => d.toISOString().slice(0, 10);
const utcDay = (s) => new Date(`${s}T00:00:00Z`);
const shiftDays = (s, n) => { const d = utcDay(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const mondayOf = (s) => { const d = utcDay(s); return shiftDays(s, -((d.getUTCDay() + 6) % 7)); };
const shiftMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return iso(d).slice(0, 7); };
const lastOfMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return iso(new Date(Date.UTC(y, m, 0))); };

/** The bucket a local date belongs to, and every bucket [from, to] for the chosen grouping, oldest first. */
function buckets(by, today, count) {
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    if (by === 'day') { const d = shiftDays(today, -i); out.push({ key: d, from: d, to: d }); }
    else if (by === 'week') { const f = shiftDays(mondayOf(today), -7 * i); out.push({ key: f, from: f, to: shiftDays(f, 6) }); }
    else if (by === 'month') { const ym = shiftMonths(today.slice(0, 7), -i); out.push({ key: ym, from: `${ym}-01`, to: lastOfMonth(ym) }); }
    else { const y = String(Number(today.slice(0, 4)) - i); out.push({ key: y, from: `${y}-01-01`, to: `${y}-12-31` }); }
  }
  return out;
}
const keyOf = (by, d) => (by === 'day' ? d : by === 'week' ? mondayOf(d) : by === 'month' ? d.slice(0, 7) : d.slice(0, 4));
/** The period a bucket is compared with: the one just before it (day before, week before, month before, year before). */
const prevKey = (by, key) => (by === 'day' ? shiftDays(key, -1) : by === 'week' ? shiftDays(key, -7) : by === 'month' ? shiftMonths(key, -1) : String(Number(key) - 1));

const blank = () => ({ revenue: 0, bills: 0, dine: 0, parcel: 0, parcels: 0, tax: 0, discount: 0, orders: 0 });

export async function salesTrends(by) {
  if (!SPANS[by]) throw new HttpError(400, 'Group sales by day, week, month or year');
  const st = await getSettings();
  const tz = tzOffsetMinutes(st.timezone);
  const today = iso(new Date(Date.now() + tz * 60000));
  const count = SPANS[by];
  // the shown periods plus as many before them, for "previous period"
  const all = buckets(by, today, count * 2);
  const start = all[0].from;
  const bills = await db.many(
    `SELECT DATE(b.paid_at + INTERVAL $1 MINUTE) AS d, ts.kind, COUNT(*) AS bills, SUM(b.total) AS revenue,
            SUM(b.tax) AS tax, SUM(b.discount) AS discount
     FROM bills b JOIN table_sessions ts ON ts.id = b.table_session_id
     WHERE b.status = 'PAID' AND b.paid_at >= (CAST($2 AS DATETIME) - INTERVAL $1 MINUTE)
     GROUP BY d, ts.kind`, [tz, start]);
  const orders = await db.many(
    `SELECT DATE(created_at + INTERVAL $1 MINUTE) AS d, COUNT(*) AS n FROM orders
     WHERE status NOT IN ('REJECTED', 'CANCELLED') AND created_at >= (CAST($2 AS DATETIME) - INTERVAL $1 MINUTE)
     GROUP BY d`, [tz, start]);
  const day = (v) => (v instanceof Date ? iso(v) : String(v).slice(0, 10));
  const map = new Map(all.map((b) => [b.key, { ...b, ...blank() }]));
  for (const r of bills) {
    const b = map.get(keyOf(by, day(r.d)));
    if (!b) continue;
    const amt = Number(r.revenue);
    b.revenue += amt; b.bills += Number(r.bills); b.tax += Number(r.tax); b.discount += Number(r.discount);
    if (r.kind === 'parcel') { b.parcel += amt; b.parcels += Number(r.bills); } else b.dine += amt;
  }
  for (const r of orders) { const b = map.get(keyOf(by, day(r.d))); if (b) b.orders += Number(r.n); }
  const round = (b) => ({ ...b, revenue: Math.round(b.revenue), dine: Math.round(b.dine), parcel: Math.round(b.parcel),
    tax: Math.round(b.tax * 100) / 100, discount: Math.round(b.discount), avg: b.bills ? Math.round(b.revenue / b.bills) : 0 });
  const shown = all.slice(count).map((b) => {
    const cur = round(map.get(b.key));
    const p = map.get(prevKey(by, b.key));
    return { ...cur, prev: p ? round(p).revenue : 0, prevKey: prevKey(by, b.key), current: b.to >= today };
  });
  const sum = (list) => { const t = list.reduce((a, b) => { for (const k of Object.keys(blank())) a[k] += b[k]; return a; }, blank()); return round(t); };
  const totals = sum(shown);
  const previous = sum(all.slice(0, count).map((b) => map.get(b.key)));
  const best = shown.reduce((x, b) => (b.revenue > (x?.revenue ?? 0) ? b : x), null);
  return { by, today, currency: st.currency, buckets: shown, totals, previous, best: best && best.revenue > 0 ? best.key : null };
}
