// The bill as a PDF and as a print from this device, styled like the bill card on the Settings page:
// white header with the black logo and tagline, the restaurant's details, dashed dividers, dishes, tax and a bold total.
// Built by hand (no library): one page, Helvetica, with the logo embedded as a JPEG.
import logoUrl from './assets/bill-logo.webp';
import payQrUrl from './assets/pay-qr.png';

const PT = 72 / 25.4; // points per mm
const W = 80 * PT; // 80 mm wide: fits phones, A4 and thermal paper alike
const PAD = 6 * PT;
const INK = '0.078 0.082 0.086';
const MUTED = '0.078 0.082 0.086'; // was grey: every line prints near-black so the bill reads clearly
const RULE = '0.35 0.36 0.37'; // dashed dividers: dark enough to show on paper

// Helvetica / Helvetica-Bold advance widths for ASCII 32-126 (1/1000 em), for centring and right-aligning text
const WIDTHS = {
  F1: '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584'.split(' ').map(Number),
  F2: '278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584'.split(' ').map(Number),
};
const ascii = (s) => String(s ?? '').replace(/₹/g, 'Rs ').replace(/[·•–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/×/g, 'x')
  .normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^ -~]/g, '?');
const textW = (s, font, size) => [...ascii(s)].reduce((n, c) => n + (WIDTHS[font][c.charCodeAt(0) - 32] || 556), 0) * size / 1000;
const pdfStr = (s) => ascii(s).replace(/[\\()]/g, (c) => '\\' + c);
const rs = (n) => 'Rs ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function wrapW(text, font, size, maxW) {
  const out = [];
  for (const para of String(text || '').split(/\n/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? line + ' ' + word : word;
      if (!line || textW(next, font, size) <= maxW) line = next;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
  }
  return out;
}

/** The logo drawn on the white header, as JPEG bytes (null if it cannot be loaded). */
async function logoJpeg() {
  try {
    const img = new Image();
    img.src = logoUrl;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 600; c.height = Math.round(600 * img.naturalHeight / img.naturalWidth);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const b64 = c.toDataURL('image/jpeg', 0.92).split(',')[1];
    return { bin: atob(b64), w: c.width, h: c.height };
  } catch { return null; }
}

/** The UPI pay QR on white, as JPEG bytes (null if it cannot be loaded). Drawn large so every module stays sharp. */
async function payQrJpeg() {
  try {
    const img = new Image();
    img.src = payQrUrl;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth * 2; c.height = img.naturalHeight * 2;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, c.width, c.height);
    const b64 = c.toDataURL('image/jpeg', 0.95).split(',')[1];
    return { bin: atob(b64), w: c.width, h: c.height };
  } catch { return null; }
}

/** Build the PDF (a Blob) for one receipt from GET /api/sessions/:id/receipt. */
export async function receiptPdf(r) {
  const [logo, qr] = await Promise.all([logoJpeg(), payQrJpeg()]);
  const R = r.restaurant || {};
  const inner = W - PAD * 2;
  const ops = [];
  // layout pass collects draw calls with y measured from the top; flipped once the page height is known
  const items = [];
  let y = 0;
  const put = (s, { font = 'F2', size = 8, color = INK, align = 'left', x } = {}) => {
    y += size * 1.18;
    const w = textW(s, font, size);
    const at = x ?? (align === 'center' ? (W - w) / 2 : align === 'right' ? W - PAD - w : PAD);
    items.push({ t: 'text', s, font, size, color, x: at, y });
    y += size * 0.32;
  };
  const row = (l, rgt, o = {}) => {
    const size = o.size || 8;
    y += size * 1.18;
    items.push({ t: 'text', s: l, font: o.lfont || 'F2', size, color: o.lcolor || MUTED, x: PAD, y });
    items.push({ t: 'text', s: rgt, font: o.rfont || 'F2', size, color: INK, x: W - PAD - textW(rgt, o.rfont || 'F2', size), y });
    y += size * 0.32 + (o.after || 0);
  };
  const dash = (gapTop = 5, gapBottom = 6) => { y += gapTop; items.push({ t: 'dash', y }); y += gapBottom; };

  // white header: black logo + tagline, a dashed line under it
  const headTop = y;
  y += 14;
  if (logo) {
    const lw = 60 * PT; const lh = lw * logo.h / logo.w;
    items.push({ t: 'logo', x: (W - lw) / 2, y: y + lh, w: lw, h: lh });
    y += lh + 6;
  } else {
    put(R.name, { font: 'F2', size: 15, align: 'center' });
  }
  for (const l of wrapW(R.tagline, 'F2', 7.6, inner)) put(l, { size: 7.6, align: 'center' });
  void headTop;
  dash(6, 0);

  // restaurant details
  y += 10;
  put(R.name, { font: 'F2', size: 10.5, align: 'center' });
  y += 2;
  for (const l of wrapW(R.address, 'F2', 8.4, inner)) put(l, { size: 8.4, color: MUTED, align: 'center' });
  if (R.phone) put(`Phone ${R.phone}`, { size: 8.4, color: MUTED, align: 'center' });
  // GSTIN and FSSAI each on their own line
  if (R.gstin) put(`GSTIN ${R.gstin}`, { size: 7.8, color: MUTED, align: 'center' });
  if (R.fssai) put(`FSSAI ${R.fssai}`, { size: 7.8, color: MUTED, align: 'center' });

  // bill details
  dash(8, 3);
  const place = r.place || `Table ${r.tableNo}`;
  row(`Bill #${r.billNo}`, place, { lfont: 'F2', lcolor: INK, size: 8.5 });
  if (r.isParcel && (r.customerName || r.customerPhone)) row(`For ${[r.customerName, r.customerPhone].filter(Boolean).join(' - ')}`, '', { size: 7.6, lcolor: INK });
  row(r.issuedAt, '', { size: 7.8 });
  row(`Invoice ${r.invoiceNo}`, '', { size: 7.2 });

  // dishes
  dash(5, 3);
  for (const l of r.lines) {
    const amount = rs(l.amount);
    const name = wrapW(l.name, 'F2', 8.6, inner - textW(amount, 'F2', 8.2) - 8);
    row(name[0] || '', amount, { size: 8.6, lcolor: INK });
    for (const more of name.slice(1)) put(more, { size: 8.6 });
    put(`${l.qty} x ${rs(l.rate)}`, { size: 7.8, color: MUTED });
    y += 1.5;
  }

  // totals
  dash(4, 3);
  row('Food', rs(r.subtotal), { size: 8.4 });
  if (r.offerDiscount > 0) row(r.offerText ? `Offer: ${r.offerText}`.slice(0, 40) : 'Offer', '-' + rs(r.offerDiscount), { size: 8.4 });
  if (r.extraDiscount > 0) row(String(r.extraLabel || 'Discount').slice(0, 40), '-' + rs(r.extraDiscount), { size: 8.4 });
  row(`GST ${r.taxPercent}%${r.taxable != null ? ` on ${rs(r.taxable)}` : ''}`, rs(r.tax), { size: 8.4 });
  dash(4, 4);
  row('Total', rs(r.total), { size: 12, lfont: 'F2', lcolor: INK });

  // UPI pay QR
  if (qr) {
    dash(7, 8);
    const qw = 40 * PT; const qh = qw * qr.h / qr.w;
    items.push({ t: 'qr', x: (W - qw) / 2, y: y + qh, w: qw, h: qh });
    y += qh + 4;
    put('Scan & pay', { size: 10, align: 'center' });
    put('PhonePe, Google Pay, Paytm or any UPI app', { size: 7.4, align: 'center' });
  }

  // thank-you note: a drawn smiley (the built-in PDF fonts have no emoji), then big bold text
  dash(7, 10);
  items.push({ t: 'smile', cx: W / 2, cy: y + 12, r: 12 });
  y += 26;
  put('Thank You!', { size: 17, align: 'center' });
  y += 1;
  put('Visit Again', { size: 12, align: 'center' });
  y += PAD + 2;

  const H = Math.ceil(y);
  const fy = (v) => (H - v).toFixed(2);
  const roundRect = (x, yb, w, h, rad) => {
    const k = rad * 0.5523;
    return `${(x + rad).toFixed(2)} ${yb.toFixed(2)} m ${(x + w - rad).toFixed(2)} ${yb.toFixed(2)} l `
      + `${(x + w - rad + k).toFixed(2)} ${yb.toFixed(2)} ${(x + w).toFixed(2)} ${(yb + rad - k).toFixed(2)} ${(x + w).toFixed(2)} ${(yb + rad).toFixed(2)} c `
      + `${(x + w).toFixed(2)} ${(yb + h - rad).toFixed(2)} l ${(x + w).toFixed(2)} ${(yb + h - rad + k).toFixed(2)} ${(x + w - rad + k).toFixed(2)} ${(yb + h).toFixed(2)} ${(x + w - rad).toFixed(2)} ${(yb + h).toFixed(2)} c `
      + `${(x + rad).toFixed(2)} ${(yb + h).toFixed(2)} l ${(x + rad - k).toFixed(2)} ${(yb + h).toFixed(2)} ${x.toFixed(2)} ${(yb + h - rad + k).toFixed(2)} ${x.toFixed(2)} ${(yb + h - rad).toFixed(2)} c `
      + `${x.toFixed(2)} ${(yb + rad).toFixed(2)} l ${x.toFixed(2)} ${(yb + rad - k).toFixed(2)} ${(x + rad - k).toFixed(2)} ${yb.toFixed(2)} ${(x + rad).toFixed(2)} ${yb.toFixed(2)} c h`;
  };
  ops.push('1 1 1 rg', `0 0 ${W.toFixed(2)} ${H} re f`);
  for (const it of items) {
    if (it.t === 'head') ops.push('0.078 0.082 0.086 rg', `0 ${fy(it.y1)} ${W.toFixed(2)} ${(it.y1 - it.y0).toFixed(2)} re f`);
    else if (it.t === 'logo') ops.push(`q ${it.w.toFixed(2)} 0 0 ${it.h.toFixed(2)} ${it.x.toFixed(2)} ${fy(it.y)} cm /Im1 Do Q`);
    else if (it.t === 'qr') ops.push(`q ${it.w.toFixed(2)} 0 0 ${it.h.toFixed(2)} ${it.x.toFixed(2)} ${fy(it.y)} cm /Im2 Do Q`);
    else if (it.t === 'dash') ops.push(`${RULE} RG [2.2 2.2] 0 d 0.9 w ${PAD.toFixed(2)} ${fy(it.y)} m ${(W - PAD).toFixed(2)} ${fy(it.y)} l S [] 0 d`);
    else if (it.t === 'smile') {
      const cx = it.cx, cy = H - it.cy, rr = it.r, k = rr * 0.5523;
      const circle = (x, yy, q) => { const c = q * 0.5523; return `${(x + q).toFixed(2)} ${yy.toFixed(2)} m ${(x + q).toFixed(2)} ${(yy + c).toFixed(2)} ${(x + c).toFixed(2)} ${(yy + q).toFixed(2)} ${x.toFixed(2)} ${(yy + q).toFixed(2)} c ${(x - c).toFixed(2)} ${(yy + q).toFixed(2)} ${(x - q).toFixed(2)} ${(yy + c).toFixed(2)} ${(x - q).toFixed(2)} ${yy.toFixed(2)} c ${(x - q).toFixed(2)} ${(yy - c).toFixed(2)} ${(x - c).toFixed(2)} ${(yy - q).toFixed(2)} ${x.toFixed(2)} ${(yy - q).toFixed(2)} c ${(x + c).toFixed(2)} ${(yy - q).toFixed(2)} ${(x + q).toFixed(2)} ${(yy - c).toFixed(2)} ${(x + q).toFixed(2)} ${yy.toFixed(2)} c h`; };
      void k;
      ops.push('1 0.8 0.18 rg', `${INK} RG 1.1 w`, circle(cx, cy, rr) + ' B');
      ops.push(`${INK} rg`, circle(cx - rr * 0.36, cy + rr * 0.24, rr * 0.13) + ' f', circle(cx + rr * 0.36, cy + rr * 0.24, rr * 0.13) + ' f');
      ops.push('1 J 1.5 w', `${(cx - rr * 0.5).toFixed(2)} ${(cy - rr * 0.12).toFixed(2)} m ${(cx - rr * 0.3).toFixed(2)} ${(cy - rr * 0.58).toFixed(2)} ${(cx + rr * 0.3).toFixed(2)} ${(cy - rr * 0.58).toFixed(2)} ${(cx + rr * 0.5).toFixed(2)} ${(cy - rr * 0.12).toFixed(2)} c S 0 J`);
    } else if (it.t === 'pill') {
      ops.push(it.dark ? '0.078 0.082 0.086 rg' : '0.945 0.949 0.945 rg', roundRect(PAD, H - it.y1, inner, it.y1 - it.y0, 11) + ' f');
      const size = 8.4; const w = textW(it.s, 'F2', size);
      ops.push(`${it.dark ? '1 1 1' : MUTED} rg BT /F2 ${size} Tf ${((W - w) / 2).toFixed(2)} ${(H - it.y1 + (it.y1 - it.y0) / 2 - size * 0.35).toFixed(2)} Td (${pdfStr(it.s)}) Tj ET`);
    } else if (it.t === 'text' && it.s) {
      ops.push(`${it.color} rg BT /${it.font} ${it.size} Tf ${it.x.toFixed(2)} ${fy(it.y)} Td (${pdfStr(it.s)}) Tj ET`);
    }
  }
  const stream = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >>${logo || qr ? ` /XObject << ${logo ? '/Im1 8 0 R ' : ''}${qr ? `/Im2 ${logo ? 9 : 8} 0 R` : ''} >>` : ''} >> /Contents 4 0 R >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Title (${pdfStr(`Bill ${r.billNo} - ${r.place || `Table ${r.tableNo}`}`)}) /Producer (${pdfStr(R.name)}) >>`,
  ];
  if (logo) objs.push(`<< /Type /XObject /Subtype /Image /Width ${logo.w} /Height ${logo.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.bin.length} >>\nstream\n${logo.bin}\nendstream`);
  if (qr) objs.push(`<< /Type /XObject /Subtype /Image /Width ${qr.w} /Height ${qr.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${qr.bin.length} >>\nstream\n${qr.bin}\nendstream`);
  let out = '%PDF-1.4\n%' + String.fromCharCode(226, 227, 207, 211) + '\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // every character is one byte (0-255): write them as bytes, not as UTF-8
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
  return new Blob([bytes], { type: 'application/pdf' });
}

/** Save the receipt as a PDF (the browser's download), e.g. Bill-1012-Table-4.pdf. */
export async function downloadReceiptPdf(r) {
  const url = URL.createObjectURL(await receiptPdf(r));
  const a = document.createElement('a');
  a.href = url;
  a.download = `Bill-${r.billNo}-${(r.place || `Table ${r.tableNo}`).replace(/[^A-Za-z0-9]+/g, '-').replace(/-$/, '')}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n, cur = '₹') => cur + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The kitchen slip page: place in large type, a reference line, then each dish with its quantity (no prices). */
function kitchenSlipHtml({ place, who, ref, lines, by }) {
  const qty = lines.reduce((n, l) => n + Number(l.qty || 0), 0);
  const rows = lines.map((l) => `<tr><td class="q">${l.qty}×</td><td>${esc(l.name)}${l.sub ? `<div class="o">${esc(l.sub)}</div>` : ''}</td></tr>`).join('');
  const when = new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `<!doctype html><html><head><meta charset="utf-8"><title>Kitchen · ${esc(place)}</title><style>
    @page { size: 80mm auto; margin: 4mm; }
    * { box-sizing: border-box; }
    body { margin: 0; width: 72mm; font: 15px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; color: #000; }
    .lbl { margin: 0; font-size: 13px; font-weight: 800; letter-spacing: .14em; text-align: center; }
    h1 { margin: 2px 0 0; font-size: 34px; font-weight: 900; text-align: center; line-height: 1.1; }
    .who { margin: 4px 0 0; font-size: 14px; font-weight: 700; text-align: center; }
    .meta { display: flex; justify-content: space-between; gap: 8px; margin-top: 8px; padding: 6px 0; border-top: 2px dashed #000; border-bottom: 2px dashed #000; font-size: 13px; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; margin: 6px 0; }
    td { padding: 6px 0; vertical-align: top; font-size: 18px; font-weight: 800; border-bottom: 1px dashed #000; }
    tr:last-child td { border-bottom: 0; }
    .q { width: 2.8em; white-space: nowrap; }
    .o { font-size: 13px; font-weight: 600; }
    .f { border-top: 2px dashed #000; padding-top: 6px; font-size: 13px; font-weight: 700; text-align: center; }
  </style></head><body>
    <p class="lbl">KITCHEN</p>
    <h1>${esc(place)}</h1>${who ? `<p class="who">${esc(who)}</p>` : ''}
    <div class="meta"><span>${esc(ref)}</span><span>${esc(when)}</span></div>
    <table>${rows}</table>
    <div class="f">${lines.length} dish${lines.length === 1 ? '' : 'es'} · ${qty} item${qty === 1 ? '' : 's'}${by ? ` · ${esc(by)}` : ''}</div>
  </body></html>`;
}

/**
 * Print a slip page. In a browser it goes through a hidden frame. The Android app's WebView cannot print a frame
 * (only window.print of the page, which the app hands to Android's print service), so there the slip is laid over
 * the page for printing only and the page's own print is used.
 */
function printHtml(html) {
  if (window.ReactNativeWebView) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const css = [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n');
    document.getElementById('euphoria-print')?.remove();
    document.getElementById('euphoria-print-css')?.remove();
    const style = document.createElement('style');
    style.id = 'euphoria-print-css';
    style.textContent = `@media screen { #euphoria-print { display: none !important; } }
      @media print { body > *:not(#euphoria-print) { display: none !important; } ${css} }`;
    const box = document.createElement('div');
    box.id = 'euphoria-print';
    box.innerHTML = doc.body.innerHTML;
    document.head.appendChild(style);
    document.body.appendChild(box);
    const done = () => { box.remove(); style.remove(); };
    window.addEventListener('afterprint', done, { once: true });
    setTimeout(done, 60000);
    // print once any pictures in the slip (logo, pay QR) have loaded
    const imgs = [...box.querySelectorAll('img')];
    Promise.all(imgs.map((im) => (im.complete ? null : new Promise((res) => { im.onload = res; im.onerror = res; }))))
      .then(() => setTimeout(() => window.print(), 50));
    return;
  }
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  frame.srcdoc = html;
  frame.onload = () => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 60000); };
  document.body.appendChild(frame);
}

/**
 * Print a kitchen slip for the bill: only the table (or parcel) and the dishes with their quantities, no prices,
 * in large type for the kitchen. Choose the kitchen printer in the print window.
 */
export function printKitchenSlip(r) {
  printSlipDialog(kitchenSlipFromReceipt(r));
}

/** The kitchen slip of a bill: { place, who, ref, lines, by } (sent to the kitchen printer, or printed here). */
export function kitchenSlipFromReceipt(r) {
  return {
    place: r.isParcel ? `Parcel ${r.parcelNo ?? ''}`.trim() : `Table ${String(r.tableNo).padStart(2, '0')}`,
    who: r.isParcel && (r.customerName || r.customerPhone) ? `For ${[r.customerName, r.customerPhone].filter(Boolean).join(' · ')}` : '',
    ref: `Bill #${r.billNo}`,
    lines: r.lines.map((l) => ({ name: l.name, qty: l.qty })),
    by: r.issuedBy || '',
  };
}

/** Print a kitchen slip through this device's print window. */
export function printSlipDialog(slip) {
  printHtml(kitchenSlipHtml(slip));
}

/** Orders still on their way: everything not yet served, rejected or cancelled. */
export const unservedOrders = (orders = []) => orders.filter((o) => !['SERVED', 'REJECTED', 'CANCELLED'].includes(o.status));

/**
 * Print a kitchen slip of the dishes not served yet at a table (no bill needed, no prices): the same dish with the
 * same options is merged into one line, notes are kept. Choose the kitchen printer in the print window.
 */
export function printUnservedSlip(args) {
  printSlipDialog(unservedSlip(args));
}

/** The kitchen slip of the dishes not served (or not handed over) yet: { place, who, ref, lines, by }. */
export function unservedSlip({ tableNo, parcelNo, customer, orders, waiterName }) {
  const open = unservedOrders(orders);
  const merged = new Map();
  for (const o of open) {
    for (const i of o.items) {
      const opts = (i.options || []).map((x) => x.label || x).join(', ');
      const key = `${i.name}|${opts}|${i.note || ''}`;
      const cur = merged.get(key);
      if (cur) cur.qty += Number(i.qty);
      else merged.set(key, { name: i.name, qty: Number(i.qty), sub: [opts, i.note ? `"${i.note}"` : ''].filter(Boolean).join(' · ') });
    }
  }
  return {
    place: parcelNo != null ? `Parcel #${parcelNo}` : `Table ${String(tableNo).padStart(2, '0')}`,
    who: parcelNo != null ? ['Not handed over yet', customer].filter(Boolean).join(' · ') : 'Not served yet',
    ref: `Order${open.length === 1 ? '' : 's'} ${open.map((o) => '#' + o.order_no).join(', ')}`,
    lines: [...merged.values()],
    by: waiterName || '',
  };
}

/** Print the bill card on a printer installed on this device (hidden frame, like the kitchen ticket). */
export function printReceiptHere(r, cur = '₹') {
  const R = r.restaurant || {};
  const m = (n) => inr(n, cur);
  const lines = r.lines.map((l) => `<div class="ln"><span>${esc(l.name)}<small>${l.qty} × ${m(l.rate)}</small></span><b>${m(l.amount)}</b></div>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Bill ${r.billNo}</title><style>
    @page { size: 80mm auto; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; width: 80mm; font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #000; font-weight: 600; }
    .top { background: #fff; color: #000; text-align: center; padding: 14px 0 11px; margin: 0 16px; border-bottom: 1.5px dashed #555; }
    .top img { width: 62mm; max-width: 100%; height: auto; display: block; margin: 0 auto 6px; }
    .body { padding: 12px 16px 16px; text-align: center; color: #000; font-size: 13px; }
    .name { color: #141516; font-weight: 700; font-size: 15px; } p { margin: 2px 0; }
    .ids { font-size: 12px; } hr { border: 0; border-top: 1.5px dashed #555; margin: 9px 0; }
    .row, .ln { display: flex; justify-content: space-between; gap: 8px; text-align: left; }
    .row b, .ln b { color: #000; font-weight: 800; white-space: nowrap; } .ln { margin: 4px 0; color: #000; }
    .ln small { display: block; color: #000; font-size: 12px; font-weight: 600; } .meta { font-size: 12px; }
    .tot { font-size: 16px; font-weight: 800; color: #141516; } .sub { font-size: 12px; text-align: left; }
    .payqr { margin-top: 12px; padding-top: 12px; border-top: 1.5px dashed #555; color: #000; }
    .payqr img { width: 42mm; height: auto; display: block; margin: 0 auto 4px; image-rendering: pixelated; }
    .payqr b { display: block; font-size: 15px; font-weight: 800; } .payqr span { display: block; font-size: 11px; }
    .thanks { margin-top: 12px; padding-top: 12px; border-top: 1.5px dashed #555; color: #000; }
    .thanks .smile { display: block; font-size: 34px; line-height: 1; margin-bottom: 4px; }
    .thanks b { display: block; font-size: 22px; font-weight: 800; letter-spacing: .01em; }
    .thanks span:last-child { display: block; font-size: 15px; font-weight: 700; }
  </style></head><body>
    <div class="top"><img src="${new URL(logoUrl, location.href).href}" alt="">${R.tagline ? esc(R.tagline) : ''}</div>
    <div class="body">
      <p class="name">${esc(R.name)}</p>
      ${R.address ? `<p>${esc(R.address)}</p>` : ''}${R.phone ? `<p>Phone ${esc(R.phone)}</p>` : ''}
      ${R.gstin ? `<p class="ids">GSTIN ${esc(R.gstin)}</p>` : ''}${R.fssai ? `<p class="ids">FSSAI ${esc(R.fssai)}</p>` : ''}
      <hr>
      <div class="row"><b>Bill #${r.billNo}</b><b>${esc(r.place || `Table ${r.tableNo}`)}</b></div>
      ${r.isParcel && (r.customerName || r.customerPhone) ? `<div class="row meta"><span>For ${esc([r.customerName, r.customerPhone].filter(Boolean).join(' · '))}</span></div>` : ''}
      <div class="row meta"><span>${esc(r.issuedAt)}</span></div>
      <hr>${lines}<hr>
      <div class="row"><span>Food</span><b>${m(r.subtotal)}</b></div>
      ${r.offerDiscount > 0 ? `<div class="row"><span>${esc(r.offerText || 'Offer')}</span><b>−${m(r.offerDiscount)}</b></div>` : ''}
      ${r.extraDiscount > 0 ? `<div class="row"><span>${esc(r.extraLabel || 'Discount')}</span><b>−${m(r.extraDiscount)}</b></div>` : ''}
      <div class="row"><span>GST ${r.taxPercent}%${r.taxable != null ? ` on ${m(r.taxable)}` : ''}</span><b>${m(r.tax)}</b></div>
      <hr><div class="row tot"><span>Total</span><span>${m(r.total)}</span></div>
      <div class="payqr"><img src="${new URL(payQrUrl, location.href).href}" alt="UPI QR code"><b>Scan &amp; pay</b><span>PhonePe, Google Pay, Paytm or any UPI app</span></div>
      <div class="thanks"><span class="smile">😊</span><b>Thank You!</b><span>Visit Again</span></div>
    </div>
  </body></html>`;
  if (window.ReactNativeWebView) return printHtml(html); // the Android app cannot print a frame
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  frame.srcdoc = html;
  frame.onload = () => {
    // print once the logo and the pay QR have loaded (or failed)
    const imgs = [...frame.contentDocument.images];
    const go = () => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 60000); };
    Promise.all(imgs.map((im) => (im.complete ? null : new Promise((res) => { im.onload = res; im.onerror = res; })))).then(go);
  };
  document.body.appendChild(frame);
}
