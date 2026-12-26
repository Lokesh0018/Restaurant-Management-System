// The bill as receipt rows (one layout for the PDF, the browser print and the network KOT printer),
// ESC/POS bytes for thermal printers, and sending them to a printer on the restaurant's network (TCP, usually port 9100).
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT } from '../config.js';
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
  if (payQrBitmap(cols)) {
    rows.push({ kind: 'image', name: 'payqr' });
    text('Scan & pay', { bold: true, center: true, size: 'big' });
    for (const l of wrap('PhonePe, Google Pay, Paytm or any UPI app', cols)) text(l, { center: true });
    rule();
  }
  gap();
  text('Thank You!', { bold: true, center: true, size: 'big' });
  text('Visit Again :)', { bold: true, center: true, size: 'big' });
  return rows;
}

// ---------------------------------------------------------------- UPI pay QR for thermal printers
// The same picture the web bill shows (web/src/assets/pay-qr.png), turned into a 1-bit raster once per paper width.
const PAY_QR_FILE = path.join(ROOT, 'web', 'src', 'assets', 'pay-qr.png');
const payQrCache = new Map();

/** Decode an 8-bit, non-interlaced PNG (grey, RGB, grey+alpha or RGBA) into luminance on white, 0-255 per pixel. */
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let off = 8; let width = 0; let height = 0; let depth = 0; let ctype = 0; let interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off); const type = buf.toString('latin1', off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; ctype = body[9]; interlace = body[12]; }
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[ctype];
  if (depth !== 8 || !channels || interlace) throw new Error('unsupported PNG (needs 8-bit, non-interlaced, no palette)');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = Buffer.alloc(stride * height);
  for (let yy = 0; yy < height; yy++) {
    const f = raw[yy * (stride + 1)];
    const line = raw.subarray(yy * (stride + 1) + 1, (yy + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[yy * stride + x - channels] : 0;
      const b = yy ? px[(yy - 1) * stride + x] : 0;
      const c = x >= channels && yy ? px[(yy - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[yy * stride + x] = v & 255;
    }
  }
  const lum = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const p = px.subarray(i * channels, i * channels + channels);
    const grey = channels >= 3 ? (p[0] * 299 + p[1] * 587 + p[2] * 114) / 1000 : p[0];
    const alpha = channels === 2 ? p[1] : channels === 4 ? p[3] : 255;
    lum[i] = Math.round(255 - (255 - grey) * alpha / 255); // composite on white paper
  }
  return { width, height, lum };
}

/** The pay QR as rows of 1-bit pixels (8 per byte, 1 = black) about half the paper wide; null if the file is missing. */
export function payQrBitmap(cols) {
  if (payQrCache.has(cols)) return payQrCache.get(cols);
  let bmp = null;
  try {
    const img = decodePng(fs.readFileSync(PAY_QR_FILE));
    const width = cols <= 32 ? 256 : 320; // dots: 58 mm paper prints 384 across, 80 mm prints 576
    const height = Math.round(width * img.height / img.width);
    const data = Buffer.alloc((width / 8) * height);
    for (let yy = 0; yy < height; yy++) {
      const y0 = Math.floor(yy * img.height / height); const y1 = Math.max(y0 + 1, Math.floor((yy + 1) * img.height / height));
      for (let x = 0; x < width; x++) {
        const x0 = Math.floor(x * img.width / width); const x1 = Math.max(x0 + 1, Math.floor((x + 1) * img.width / width));
        let sum = 0; let n = 0;
        for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) { sum += img.lum[sy * img.width + sx]; n++; }
        if (sum / n < 128) data[yy * (width / 8) + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    bmp = { width, height, data };
  } catch (e) {
    console.warn('[receipt] pay QR not printed on thermal bills:', e.message);
  }
  payQrCache.set(cols, bmp);
  return bmp;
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
    else if (row.kind === 'image' && row.name === 'payqr') {
      const bmp = payQrBitmap(cols);
      if (bmp) {
        style({ center: true });
        const wb = bmp.width / 8;
        // GS v 0: raster bit image, normal density
        out.push(0x1d, 0x76, 0x30, 0x00, wb & 255, wb >> 8, bmp.height & 255, bmp.height >> 8);
        for (const b of bmp.data) out.push(b);
        out.push(0x0a);
      }
    }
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
