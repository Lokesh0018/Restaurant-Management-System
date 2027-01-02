// Report export for a date range: a styled Excel workbook (one tab per topic) or a plain CSV with the same tables.
// Built from GET /admin/reports?detail=1, which adds every paid bill, every expense and each day's top dish.
import { catInfo } from './pages/AdminExpenses.jsx';
import { api } from './lib.js';

const INK = '#141516';
const SUN = '#F7D70A';
const SOFT = '#F3F4F4';
const GOOD = '#1F6B2A';
const BAD = '#A3261C';
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PAY = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank transfer', split: 'Split', other: 'Other' };
const BOM = String.fromCharCode(0xfeff); // so Excel reads the CSV as UTF-8 (₹)
const payName = (m) => PAY[m] || (m ? String(m).toUpperCase() : 'Other');
const n = (v) => Number(v || 0);
const r2 = (v) => Math.round(v * 100) / 100;
const asDate = (day) => new Date(`${day}T00:00:00Z`); // Excel dates carry no time zone
const nextDay = (day) => { const d = asDate(day); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const hourText = (h) => { const f = (x) => `${x % 12 || 12} ${x % 24 < 12 ? 'am' : 'pm'}`; return `${f(h)} – ${f(h + 1)}`; };

// ---------------------------------------------------------------- cells
function kit(cur) {
  const MONEY = `"${cur}"#,##0.00`;
  return {
    title: (value, span) => ({ value, fontSize: 16, fontWeight: 'bold', textColor: INK, columnSpan: span, height: 26 }),
    note: (value, span) => ({ value, textColor: '#5B6064', columnSpan: span }),
    band: (value, span) => ({ value, fontWeight: 'bold', textColor: INK, backgroundColor: SUN, columnSpan: span, height: 20 }),
    head: (value, align = 'left') => ({ value, fontWeight: 'bold', textColor: '#FFFFFF', backgroundColor: INK, align, height: 20, wrap: true }),
    text: (value, extra) => ({ value: value ?? '', type: String, ...extra }),
    num: (value, extra) => ({ value: n(value), type: Number, format: '#,##0', ...extra }),
    dec: (value, extra) => (value == null || value === '' ? { value: '–', type: String, align: 'right', ...extra } : { value: n(value), type: Number, format: '0.0', ...extra }),
    money: (value, extra) => ({ value: r2(n(value)), type: Number, format: MONEY, ...extra }),
    pct: (value, extra) => ({ value: Number.isFinite(value) ? value : 0, type: Number, format: '0.0%', ...extra }),
    date: (day, extra) => ({ value: asDate(day), type: Date, format: 'ddd, d mmm yyyy', ...extra }),
    total: { fontWeight: 'bold', backgroundColor: SOFT, topBorderColor: INK, topBorderStyle: 'thin' },
    zebra: (i) => (i % 2 ? { backgroundColor: '#FAFAFA' } : {}),
    good: { textColor: GOOD, fontWeight: 'bold' },
    bad: { textColor: BAD, fontWeight: 'bold' },
  };
}
const blank = () => [];
const fill = (cells, span) => [...cells, ...Array(Math.max(0, span - cells.length)).fill(null)];
const spanRow = (cell, span) => fill([cell], span);

// ---------------------------------------------------------------- figures
function dayTable(r) {
  const days = new Map();
  for (let d = r.from; d <= r.to; d = nextDay(d)) {
    days.set(d, { day: d, bills: 0, dine: 0, parcel: 0, food: 0, discount: 0, tax: 0, sales: 0, cash: 0, upi: 0, card: 0, other: 0, spent: 0 });
  }
  for (const b of r.details.bills) {
    const x = days.get(b.day);
    if (!x) continue;
    x.bills += 1;
    x[b.kind === 'parcel' ? 'parcel' : 'dine'] += b.total;
    x.food += b.subtotal; x.discount += b.discount; x.tax += b.tax; x.sales += b.total;
    const parts = b.payment_method === 'split' && b.payment_split ? b.payment_split : [{ method: b.payment_method, amount: b.total }];
    for (const p of parts) x[['cash', 'upi', 'card'].includes(p.method) ? p.method : 'other'] += n(p.amount);
  }
  for (const e of r.details.expenseList) { const x = days.get(e.day); if (x) x.spent += e.amount; }
  return [...days.values()].map((x) => ({ ...x, left: x.sales - x.spent, top: r.details.topDish[x.day] }));
}
function categories(dishes) {
  const m = new Map();
  for (const d of dishes) {
    const c = m.get(d.category) || m.set(d.category, { name: d.category, qty: 0, sales: 0 }).get(d.category);
    c.qty += n(d.qty); c.sales += n(d.sales);
  }
  return [...m.values()].filter((c) => c.qty).sort((a, b) => b.sales - a.sales);
}
const sum = (rows, k) => rows.reduce((t, x) => t + n(x[k]), 0);

// ---------------------------------------------------------------- the workbook model: [{ sheet, columns, data, sticky }]
export function reportSheets(r, cur = '₹') {
  const c = kit(cur);
  const s = r.summary;
  const name = r.details?.restaurant || 'Restaurant';
  const period = r.from === r.to ? r.from : `${r.from} to ${r.to}`;
  const made = new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const top = (title, span) => [spanRow(c.title(title, span), span), spanRow(c.note(`${name} · ${period} · made ${made}`, span), span), blank()];
  const days = dayTable(r);
  const sales = n(s.revenue);
  const spent = n(r.expenses?.total);
  const left = sales - spent;
  const sold = r.dishes.filter((d) => n(d.qty) > 0);
  const foodSold = sum(sold, 'sales');
  const cats = categories(r.dishes);
  const channels = r.channels || [];
  const best = days.reduce((b, d) => (d.sales > (b?.sales ?? 0) ? d : b), null);
  const peak = r.hours.reduce((b, h) => (n(h.orders) > n(b?.orders) ? h : b), null);
  const right = { align: 'right' };

  // 1. Summary
  const S = 4;
  const kv = (label, cell, extra) => fill([c.text(label, extra), { ...cell, ...extra }], S);
  const summary = [
    ...top('Sales report', S),
    spanRow(c.band('Key figures', S), S),
    kv('Sales (paid bills)', c.money(sales), { fontWeight: 'bold' }),
    kv('Food sold', c.money(s.food)),
    kv('Offers & discounts', c.money(s.discounts)),
    kv('GST collected', c.money(s.tax)),
    kv('Expenses', c.money(spent)),
    kv(left >= 0 ? 'Money left (sales − expenses)' : 'Loss (expenses − sales)', c.money(Math.abs(left)), left >= 0 ? c.good : c.bad),
    kv('Money left as share of sales', c.pct(sales ? left / sales : 0)),
    kv('Paid bills', c.num(s.bills)),
    kv('Average bill', c.money(s.avg_bill)),
    kv('Orders', c.num(s.orders)),
    kv('Dishes served', c.num(s.items_sold)),
    kv('Cancelled / rejected orders', c.text(`${n(s.cancelled)} / ${n(s.rejected)}`, right)),
    kv('Orders that ran late', c.num(s.late)),
    kv('Guest rating', c.text(r.ratings.count ? `${r.ratings.avg} ★ from ${r.ratings.count}` : '–', right)),
    kv('Best day', c.text(best?.sales ? `${best.day} (${cur}${Math.round(best.sales).toLocaleString('en-IN')})` : '–', right)),
    kv('Busiest hour', c.text(peak && n(peak.orders) ? `${hourText(peak.hour)} (${peak.orders} orders)` : '–', right)),
    kv('Top dish', c.text(sold[0] ? `${sold[0].name} (${sold[0].qty} sold)` : '–', right)),
    blank(),
    spanRow(c.band('Payments by method', S), S),
    [c.head('Method'), c.head('Bills', 'right'), c.head('Amount', 'right'), c.head('Share', 'right')],
    ...r.payments.map((p, i) => [c.text(payName(p.method), c.zebra(i)), c.num(p.bills, c.zebra(i)), c.money(p.amount, c.zebra(i)), c.pct(sales ? p.amount / sales : 0, c.zebra(i))]),
    [c.text('Total', c.total), c.text('', c.total), c.money(sum(r.payments, 'amount'), c.total), c.text('', c.total)],
    spanRow(c.note('A split bill counts once under each method it used, with that part of the amount.', S), S),
    blank(),
    spanRow(c.band('Dine-in and parcels', S), S),
    [c.head('Type'), c.head('Bills', 'right'), c.head('Sales', 'right'), c.head('Share', 'right')],
    ...channels.map((x, i) => [c.text(x.kind === 'parcel' ? 'Parcel' : 'Dine-in', c.zebra(i)), c.num(x.bills, c.zebra(i)), c.money(x.revenue, c.zebra(i)), c.pct(sales ? x.revenue / sales : 0, c.zebra(i))]),
    blank(),
    spanRow(c.band('Top 10 dishes', S), S),
    [c.head('Dish'), c.head('Sold', 'right'), c.head('Sales', 'right'), c.head('Share of food', 'right')],
    ...sold.slice(0, 10).map((d, i) => [c.text(`${i + 1}. ${d.name}`, c.zebra(i)), c.num(d.qty, c.zebra(i)), c.money(d.sales, c.zebra(i)), c.pct(foodSold ? n(d.sales) / foodSold : 0, c.zebra(i))]),
    blank(),
    spanRow(c.band('Sales by category', S), S),
    [c.head('Category'), c.head('Sold', 'right'), c.head('Sales', 'right'), c.head('Share of food', 'right')],
    ...cats.map((x, i) => [c.text(x.name, c.zebra(i)), c.num(x.qty, c.zebra(i)), c.money(x.sales, c.zebra(i)), c.pct(foodSold ? x.sales / foodSold : 0, c.zebra(i))]),
    blank(),
    spanRow(c.band('Expenses by category', S), S),
    [c.head('Category'), c.head('Entries', 'right'), c.head('Amount', 'right'), c.head('Share', 'right')],
    ...(r.expenses?.categories || []).map((x, i) => [c.text(catInfo(x.category)[0], c.zebra(i)), c.num(x.entries, c.zebra(i)), c.money(x.amount, c.zebra(i)), c.pct(spent ? x.amount / spent : 0, c.zebra(i))]),
    [c.text('Total', c.total), c.num(r.expenses?.entries, c.total), c.money(spent, c.total), c.text('', c.total)],
  ];

  // 2. Day by day
  const T = 15;
  const tl = [
    ...top('Day by day', T),
    [c.head('Date'), c.head('Bills', 'right'), c.head('Dine-in', 'right'), c.head('Parcel', 'right'), c.head('Cash', 'right'), c.head('UPI', 'right'), c.head('Card', 'right'),
      c.head('Food sold', 'right'), c.head('Discounts', 'right'), c.head('GST', 'right'), c.head('Sales', 'right'), c.head('Expenses', 'right'), c.head('Money left', 'right'),
      c.head('Top dish'), c.head('Sold', 'right')],
    ...days.map((d, i) => {
      const z = c.zebra(i);
      return [c.date(d.day, z), c.num(d.bills, z), c.money(d.dine, z), c.money(d.parcel, z), c.money(d.cash, z), c.money(d.upi, z), c.money(d.card, z),
        c.money(d.food, z), c.money(d.discount, z), c.money(d.tax, z), c.money(d.sales, { ...z, fontWeight: 'bold' }), c.money(d.spent, z),
        c.money(d.left, { ...z, ...(d.left < 0 ? c.bad : d.left > 0 ? c.good : {}) }), c.text(d.top?.name || '', z), d.top ? c.num(d.top.qty, z) : c.text('', z)];
    }),
    [c.text('Total', c.total), c.num(sum(days, 'bills'), c.total), ...['dine', 'parcel', 'cash', 'upi', 'card', 'food', 'discount', 'tax', 'sales', 'spent', 'left'].map((k) => c.money(sum(days, k), c.total)),
      c.text(sold[0]?.name || '', c.total), sold[0] ? c.num(sold[0].qty, c.total) : c.text('', c.total)],
  ];

  // 3. Every paid bill and how it was paid
  const B = 13;
  const blanks = (k) => Array.from({ length: k }, () => c.text('', c.total));
  const bills = [
    ...top('Bills and payments', B),
    [c.head('Bill no.'), c.head('Date'), c.head('Time'), c.head('Type'), c.head('Table / parcel'), c.head('Waiter'), c.head('Food', 'right'), c.head('Discount', 'right'),
      c.head('GST', 'right'), c.head('Total', 'right'), c.head('Paid by'), c.head('Payment detail'), c.head('Recorded by')],
    ...r.details.bills.map((b, i) => {
      const z = c.zebra(i);
      const detail = b.payment_split ? b.payment_split.map((p) => `${payName(p.method)} ${cur}${n(p.amount).toLocaleString('en-IN')}`).join(' + ') : (b.payment_ref || '');
      return [c.num(b.bill_no, z), c.date(b.day, z), c.text(b.time, z), c.text(b.kind === 'parcel' ? 'Parcel' : 'Dine-in', z),
        c.text(b.kind === 'parcel' ? `Parcel #${b.parcel_no ?? ''}` : `Table ${b.table_no ?? ''}`, z), c.text(b.waiter || '', z),
        c.money(b.subtotal, z), c.money(b.discount, z), c.money(b.tax, z), c.money(b.total, { ...z, fontWeight: 'bold' }),
        c.text(payName(b.payment_method), z), c.text(detail, z), c.text(b.recorded_by || '', z)];
    }),
    [c.text(`${r.details.bills.length} bills`, c.total), ...blanks(5), ...['subtotal', 'discount', 'tax', 'total'].map((k) => c.money(sum(r.details.bills, k), c.total)), ...blanks(3)],
  ];

  // 4. Every expense
  const E = 8;
  const exp = [
    ...top('Expenses', E),
    [c.head('Date'), c.head('Category'), c.head('Amount', 'right'), c.head('Paid with'), c.head('Paid by'), c.head('Paid to'), c.head('Note'), c.head('Added by')],
    ...r.details.expenseList.map((e, i) => {
      const z = c.zebra(i);
      return [c.date(e.day, z), c.text(catInfo(e.category)[0], z), c.money(e.amount, { ...z, fontWeight: 'bold' }), c.text(payName(e.method), z),
        c.text(e.paid_by || '', z), c.text(e.paid_to || '', z), c.text(e.note || '', { ...z, wrap: true }), c.text(e.added_by || '', z)];
    }),
    [c.text(`${r.details.expenseList.length} entries`, c.total), c.text('', c.total), c.money(spent, c.total), ...blanks(5)],
  ];

  // 5. Dishes, best first
  const D = 6;
  const dishes = [
    ...top('Dishes', D),
    [c.head('Rank', 'right'), c.head('Dish'), c.head('Category'), c.head('Sold', 'right'), c.head('Sales', 'right'), c.head('Avg cooking (min)', 'right')],
    ...r.dishes.map((d, i) => {
      const z = { ...c.zebra(i), ...(n(d.qty) ? {} : { textColor: '#8A8F93' }) };
      return [c.num(i + 1, z), c.text(d.name, i < 3 && n(d.qty) ? { ...z, fontWeight: 'bold' } : z), c.text(d.category, z), c.num(d.qty, z), c.money(d.sales, z), c.dec(d.avg_prep_min, z)];
    }),
    [c.text('', c.total), c.text('Total', c.total), c.text('', c.total), c.num(sum(r.dishes, 'qty'), c.total), c.money(sum(r.dishes, 'sales'), c.total), c.text('', c.total)],
  ];

  // 6. When it is busy
  const W = 4;
  const wk = Array.from({ length: 7 }, () => ({ days: 0, sales: 0, bills: 0 }));
  for (const d of days) { const x = wk[asDate(d.day).getUTCDay()]; x.days += 1; x.sales += d.sales; x.bills += d.bills; }
  const allOrders = sum(r.hours, 'orders');
  const busy = [
    ...top('When it is busy', W),
    spanRow(c.band('Orders by hour', W), W),
    [c.head('Hour'), c.head('Orders', 'right'), c.head('Sales served', 'right'), c.head('Share of orders', 'right')],
    ...r.hours.filter((h) => n(h.orders)).map((h, i) => [c.text(hourText(h.hour), c.zebra(i)), c.num(h.orders, c.zebra(i)), c.money(h.sales, c.zebra(i)), c.pct(allOrders ? n(h.orders) / allOrders : 0, c.zebra(i))]),
    blank(),
    spanRow(c.band('Average day by weekday', W), W),
    [c.head('Weekday'), c.head('Days in period', 'right'), c.head('Average sales', 'right'), c.head('Average bills', 'right')],
    ...[1, 2, 3, 4, 5, 6, 0].map((i, k) => [c.text(WEEK[i], c.zebra(k)), c.num(wk[i].days, c.zebra(k)), c.money(wk[i].days ? wk[i].sales / wk[i].days : 0, c.zebra(k)),
      { value: wk[i].days ? r2(wk[i].bills / wk[i].days) : 0, type: Number, format: '0.0', ...c.zebra(k) }]),
  ];

  // 7. Team
  const M = 9;
  const team = [
    ...top('Team', M),
    [c.head('Waiter'), c.head('Tables', 'right'), c.head('Orders served', 'right'), c.head('Sales', 'right'), c.head('Avg per table', 'right'),
      c.head('Confirms in (min)', 'right'), c.head('Picks up in (min)', 'right'), c.head('Late orders', 'right'), c.head('Rating', 'right')],
    ...[...r.waiters].sort((a, b) => b.revenue - a.revenue).map((w, i) => {
      const z = c.zebra(i);
      return [c.text(w.name, z), c.num(w.tables, z), c.num(w.orders_served, z), c.money(w.revenue, { ...z, fontWeight: 'bold' }),
        c.money(w.tables ? n(w.revenue) / w.tables : 0, z), c.dec(w.avg_confirm_min, z), c.dec(w.avg_pickup_min, z), c.num(w.late_orders, n(w.late_orders) ? { ...z, ...c.bad } : z), c.dec(w.rating, z)];
    }),
  ];

  // 8. What guests said
  const F = 5;
  const feedback = [
    ...top('Guest feedback', F),
    [c.head('When'), c.head('Table', 'right'), c.head('Waiter'), c.head('Stars', 'right'), c.head('Comment')],
    ...r.comments.map((x, i) => {
      const z = { ...c.zebra(i), ...(x.stars <= 2 ? { textColor: BAD } : {}) };
      return [c.text(new Date(x.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }), z),
        c.num(x.table_no, z), c.text(x.waiter_name || '', z), c.text('★'.repeat(x.stars) + '☆'.repeat(5 - x.stars), { ...z, align: 'right' }), c.text(x.comment || '', { ...z, wrap: true })];
    }),
  ];

  const w = (...ws) => ws.map((width) => ({ width }));
  return [
    { sheet: 'Summary', data: summary, columns: w(36, 30, 18, 16) },
    { sheet: 'Day by day', data: tl, columns: w(20, 8, 13, 13, 13, 13, 13, 13, 12, 12, 14, 13, 14, 28, 7), sticky: 4, stickyCols: 1 },
    { sheet: 'Bills & payments', data: bills, columns: w(9, 18, 8, 10, 14, 16, 12, 12, 11, 13, 10, 30, 16), sticky: 4 },
    { sheet: 'Expenses', data: exp, columns: w(18, 24, 13, 14, 18, 22, 40, 16), sticky: 4 },
    { sheet: 'Dishes', data: dishes, columns: w(7, 34, 22, 9, 14, 16), sticky: 4 },
    { sheet: 'When it is busy', data: busy, columns: w(20, 14, 16, 16) },
    { sheet: 'Team', data: team, columns: w(22, 9, 14, 14, 14, 16, 16, 12, 9), sticky: 4 },
    { sheet: 'Guest feedback', data: feedback, columns: w(22, 8, 18, 10, 60), sticky: 4 },
  ];
}

const fileBase = (r) => `sales-report-${r.from}-to-${r.to}`;

/** Styled .xlsx: tabs, frozen headers, money and date formats. */
export async function exportXlsx(r, cur) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const sheets = reportSheets(r, cur).map((x) => ({
    sheet: x.sheet, data: x.data, columns: x.columns, showGridLines: false,
    ...(x.sticky ? { stickyRowsCount: x.sticky } : {}), ...(x.stickyCols ? { stickyColumnsCount: x.stickyCols } : {}),
  }));
  // worker: false, because the site's security policy doesn't allow workers from blob: URLs
  await writeXlsxFile(sheets, { fontFamily: 'Calibri', fontSize: 11, worker: false }).toFile(`${fileBase(r)}.xlsx`);
}

/** Plain CSV with the same tables one after another. */
export function exportCsv(r, cur) {
  const esc = (v) => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const val = (cell) => {
    if (cell == null) return '';
    if (cell.value instanceof Date) return cell.value.toISOString().slice(0, 10);
    if (typeof cell.value === 'number' && cell.format?.includes('%')) return `${(cell.value * 100).toFixed(1)}%`;
    return cell.value;
  };
  const lines = [];
  for (const sh of reportSheets(r, cur)) {
    lines.push(esc(`### ${sh.sheet}`));
    for (const row of sh.data.slice(2)) lines.push(row.map(val).map(esc).join(',').replace(/,+$/, ''));
    lines.push('');
  }
  const blob = new Blob([BOM + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${fileBase(r)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Fetches the full report (with every bill and expense) for the dates and saves it as Excel or CSV. */
export async function downloadReport({ token, from, to, cur, kind = 'xlsx' }) {
  const r = await api(`/admin/reports?from=${from}&to=${to}&detail=1&export=${kind === 'csv' ? 'csv' : 'xlsx'}`, { token });
  if (kind === 'csv') exportCsv(r, cur);
  else await exportXlsx(r, cur);
}
