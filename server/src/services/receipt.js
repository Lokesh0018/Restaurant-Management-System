// The bill as receipt rows (one layout for the PDF, the browser print and the network KOT printer),
// ESC/POS bytes for thermal printers, and sending them to a printer on the restaurant's network (TCP, usually port 9100).
import net from 'node:net';
import { HttpError } from './common.js';

const money = (n) => Number(n || 0).toFixed(2);
const pad = (s, n, right = false) => { s = String(s); return s.length >= n ? s.slice(0, n) : right ? s.padStart(n) : s.padEnd(n); };

/** Break text into lines of at most n characters, on spaces where possible. */
function wrap(text, n) {
  const out = [];
  for (const para of String(text || '').split(/\n/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (word.length > n) { if (line) out.push(line); for (let i = 0; i < word.length; i += n) out.push(word.slice(i, i + n)); line = ''; continue; }
      if (!line) line = word;
      else if (line.length + 1 + word.length <= n) line += ' ' + word;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
  }
  return out;
}

/** Plain ASCII for thermal printers and the PDF's built-in fonts. */
export function ascii(s) {
  return String(s ?? '')
    .replace(/₹/g, 'Rs.').replace(/[·•–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/×/g, 'x')
    .normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^ -~]/g, '?');
}

/**
 * Receipt rows for a paper of `cols` characters. Row kinds: text {s, bold, size: 'title'|'big', center}, rule, gap, total {l, r}.
 * Title and big rows are double width, so they wrap at half the columns.
 */
export function receiptRows(r, cols = 42) {
  const rows = [];
  const text = (s, o = {}) => rows.push({ kind: 'text', s: ascii(s), ...o });
  const rule = () => rows.push({ kind: 'rule' });
  const gap = () => rows.push({ kind: 'gap' });
  const pair = (l, right, o) => { right = String(right); text(pad(l, cols - right.length - 1) + ' ' + right, o); };
  const nameW = cols - 22;

  for (const l of wrap(ascii(r.restaurant.name), Math.floor(cols / 2))) text(l, { size: 'title', bold: true, center: true });
  for (const l of wrap(ascii(r.restaurant.address), cols)) text(l, { center: true });
  if (r.restaurant.phone) text(r.restaurant.phone, { center: true });
  if (r.restaurant.gstin) text(`GST : ${r.restaurant.gstin}`, { center: true });
  if (r.restaurant.fssai) text(`FSSAI : ${r.restaurant.fssai}`, { center: true });
  rule();
  pair(`Order By: ${ascii(r.issuedBy || '-')}`.slice(0, cols - 21), r.issuedAt);
  text(`BILL # ${r.billNo}`, { size: 'big', bold: true, center: true });
  rule();
  pair(`Invoice No # ${r.invoiceNo}`, r.isParcel ? `Parcel ${r.parcelNo}` : `Table${r.tableNo}`);
  if (r.isParcel && (r.customerName || r.customerPhone)) text(ascii(`Customer: ${[r.customerName, r.customerPhone].filter(Boolean).join(' ')}`).slice(0, cols));
  rule();
  text(pad('Item', nameW) + pad('Qty', 4, true) + pad('Rate', 9, true) + pad('Amount', 9, true), { bold: true });
  rule();
  for (const l of r.lines) {
    const name = wrap(ascii(l.name), nameW);
    text(pad(name[0] || '', nameW) + pad(l.qty, 4, true) + pad(money(l.rate), 9, true) + pad(money(l.amount), 9, true));
    for (const more of name.slice(1)) text(more);
  }
  rule();
  pair(`Items:${r.itemCount}`, `Qty:${r.qtyCount}`);
  rule();
  pair('SUBTOTAL', money(r.subtotal));
  if (r.offerDiscount > 0) {
    for (const l of wrap(ascii(r.offerText || ''), cols)) text(l);
    pair('Offer', '-' + money(r.offerDiscount));
  }
  if (r.extraDiscount > 0) {
    if (r.extraNote) for (const l of wrap(ascii(r.extraNote), cols)) text(l);
    pair(`Discount${r.extraKind === 'percent' ? ` ${r.extraValue}%` : ''}`, '-' + money(r.extraDiscount));
  }
  if (r.taxable != null) pair('GST charged on', money(r.taxable));
  pair(`CGST @${r.halfRate}%`, money(r.cgst));
  pair(`SGST @${r.halfRate}%`, money(r.sgst));
  if (r.rounding) pair('Cash Rounding', (r.rounding > 0 ? '+' : '') + money(r.rounding));
  pair('Amount', money(r.amount));
  gap();
  rows.push({ kind: 'total', l: 'TOTAL', r: money(r.total) });
  gap();
  rule();
  if (r.status === 'PAID') text(`PAID${r.paymentMethod ? ` - ${String(r.paymentMethod).toUpperCase()}` : ''}`, { bold: true, center: true });
  text('Thank You....Visit Again!!!!', { bold: true, center: true });
  return rows;
}

/** Characters per line: 80 mm paper takes 48 (font A), 58 mm takes 32. */
export const paperCols = (mm) => (Number(mm) === 58 ? 32 : 48);

/** ESC/POS bytes for receipt rows: works on the usual 58/80 mm network thermal (KOT) printers. */
export function escpos(rows, cols) {
  const out = [0x1b, 0x40]; // initialise
  const push = (s) => { for (const ch of ascii(s)) out.push(ch.charCodeAt(0)); };
  const style = ({ center, bold, size }) => {
    out.push(0x1b, 0x61, center ? 1 : 0); // align
    out.push(0x1b, 0x45, 1); // bold on every line: darker, clearer print
    out.push(0x1d, 0x21, size ? 0x11 : 0x00); // double width + height for title / big
  };
  for (const row of rows) {
    if (row.kind === 'text') { style(row); push(row.s); out.push(0x0a); }
    else if (row.kind === 'rule') { style({}); push('-'.repeat(cols)); out.push(0x0a); }
    else if (row.kind === 'gap') { style({}); out.push(0x0a); }
    else if (row.kind === 'total') {
      const half = Math.floor(cols / 2);
      style({ bold: true, size: 'big' });
      push(pad(row.l, half - row.r.length) + row.r);
      out.push(0x0a);
    }
  }
  style({});
  out.push(0x0a, 0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x00); // feed and cut
  return Buffer.from(out);
}

/** A printer address must be on the local network: a private IPv4 address, so the server is never pointed elsewhere. */
export function isLanAddress(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(host || ''));
  if (!m) return false;
  const [a, b] = m.slice(1, 3).map(Number);
  if (m.slice(1).some((x) => Number(x) > 255)) return false;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** Send bytes to a network printer (raw TCP, port 9100 on most). Fails within ~6 s with a readable reason. */
export function sendToPrinter(host, port, bytes) {
  if (!isLanAddress(host)) return Promise.reject(new HttpError(400, 'Set the printer\'s local IP address in Settings → Bill printer first'));
  return new Promise((resolve, reject) => {
    let done = false;
    const fail = (msg) => { if (!done) { done = true; sock.destroy(); reject(new HttpError(502, msg)); } };
    const sock = net.createConnection({ host, port: Number(port) || 9100 });
    sock.setTimeout(6000);
    sock.on('connect', () => sock.end(bytes));
    sock.on('timeout', () => fail(`The printer at ${host}:${port} did not answer. Check it is switched on and on the same network as the server.`));
    sock.on('error', (e) => fail(`Could not reach the printer at ${host}:${port} (${e.code || e.message}). Check its IP address and that it is on the same network as the server.`));
    sock.on('close', () => { if (!done) { done = true; resolve(); } });
  });
}

/** A short slip to check the printer settings. */
export function testSlip(restaurantName, cols) {
  return escpos([
    { kind: 'text', s: ascii(restaurantName), size: 'title', bold: true, center: true },
    { kind: 'rule' },
    { kind: 'text', s: 'Printer connected', bold: true, center: true },
    { kind: 'text', s: `${cols} characters per line`, center: true },
    { kind: 'text', s: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC', center: true },
    { kind: 'rule' },
  ], cols);
}
