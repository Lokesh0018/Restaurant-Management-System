// The printed bill as an HTML page (80 mm wide): white header with the black logo and tagline, the restaurant's
// details, dashed dividers, dishes, tax, a bold total, the UPI pay QR and the thank-you note.
// One design for both printers: the browser's print window (receiptPdf.js) and the print agent on the restaurant PC
// (the server builds the same page and the agent turns it into a picture for the wired printer).
// Plain module, no bundler imports, so the server can use it too: the caller passes the logo and QR image sources.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n, cur = '₹') => cur + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The bill page for receipt data `r` (the /sessions/:id/receipt shape). */
export function billHtml(r, { cur = '₹', logoSrc, qrSrc }) {
  const R = r.restaurant || {};
  const m = (n) => inr(n, cur);
  const lines = r.lines.map((l) => `<div class="ln"><span>${esc(l.name)}<small>${l.qty} × ${m(l.rate)}</small></span><b>${m(l.amount)}</b></div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Bill ${r.billNo}</title><style>
    @page { size: 80mm auto; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html { background: #fff; }
    body { margin: 0; width: 80mm; background: #fff; font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; color: #000; font-weight: 600; }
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
    <div class="top"><img src="${logoSrc}" alt="">${R.tagline ? esc(R.tagline) : ''}</div>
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
      <div class="payqr"><img src="${qrSrc}" alt="UPI QR code"><b>Scan &amp; pay</b><span>PhonePe, Google Pay, Paytm or any UPI app</span></div>
      <div class="thanks"><span class="smile">😊</span><b>Thank You!</b><span>Visit Again</span></div>
    </div>
  </body></html>`;
}
