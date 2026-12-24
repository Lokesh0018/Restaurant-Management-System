// The bill as a PDF and as a print from this device, both drawn from the receipt rows the server lays out
// (GET /api/sessions/:id/receipt). 80 mm wide like a thermal slip, 42 monospaced columns. No library needed.

const PT = 72 / 25.4; // points per mm
const W = 80 * PT;
const MARGIN = 5 * PT;
const COLS = 42;
const BODY = ((W - 2 * MARGIN) / COLS) / 0.6; // Courier is 0.6 em wide: the font size that fills 42 columns
const SIZES = { title: BODY * 1.7, big: BODY * 1.5 };

const pdfStr = (s) => String(s ?? '').replace(/[^ -~]/g, '?').replace(/[\\()]/g, (c) => '\\' + c);
const rowH = (row) => (row.kind === 'text' ? (SIZES[row.size] || BODY) * 1.3 : row.kind === 'rule' ? 7 : row.kind === 'total' ? 26 : 5);

/** Build the PDF file (a Blob) for one receipt. */
export function receiptPdf(r) {
  const H = Math.ceil(MARGIN * 2 + r.rows.reduce((n, row) => n + rowH(row), 0));
  let y = H - MARGIN;
  const ops = ['0 g'];
  const draw = (s, x, size, bold) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size.toFixed(2)} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${pdfStr(s)}) Tj ET`);
  for (const row of r.rows) {
    const h = rowH(row);
    if (row.kind === 'text') {
      const size = SIZES[row.size] || BODY;
      y -= size;
      const width = row.s.length * size * 0.6;
      draw(row.s, row.center ? Math.max(MARGIN, (W - width) / 2) : MARGIN, size, row.bold);
      y -= h - size;
    } else if (row.kind === 'rule') {
      y -= h / 2;
      ops.push(`[2 2] 0 d 0.6 w ${MARGIN.toFixed(2)} ${y.toFixed(2)} m ${(W - MARGIN).toFixed(2)} ${y.toFixed(2)} l S [] 0 d`);
      y -= h / 2;
    } else if (row.kind === 'total') {
      y -= 19;
      draw(row.l, MARGIN + 4, 19, true);
      draw(row.r, W - MARGIN - 4 - row.r.length * 19 * 0.6, 19, true);
      y -= h - 19;
    } else {
      y -= h;
    }
  }
  const stream = ops.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Title (${pdfStr(`Bill ${r.billNo} - Table ${r.tableNo}`)}) /Producer (${pdfStr(r.restaurant?.name)}) >>`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${objs.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([out], { type: 'application/pdf' });
}

/** Save the receipt as a PDF (the browser's download), e.g. Bill-1012-Table-4.pdf. */
export function downloadReceiptPdf(r) {
  const url = URL.createObjectURL(receiptPdf(r));
  const a = document.createElement('a');
  a.href = url;
  a.download = `Bill-${r.billNo}-Table-${r.tableNo}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Print the receipt on a printer installed on this device (the KOT printer added to Windows / Android by its IP).
 * Same hidden-frame print as the kitchen ticket; with Chrome's --kiosk-printing it prints with no dialog.
 */
export function printReceiptHere(r) {
  const body = r.rows.map((row) => {
    if (row.kind === 'text') return `<div class="${[row.center && 'c', row.bold && 'b', row.size].filter(Boolean).join(' ')}">${esc(row.s) || '&nbsp;'}</div>`;
    if (row.kind === 'rule') return '<hr>';
    if (row.kind === 'total') return `<div class="tot"><span>${esc(row.l)}</span><span>${esc(row.r)}</span></div>`;
    return '<div class="gap"></div>';
  }).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Bill ${r.billNo}</title><style>
    @page { size: 80mm auto; margin: 3mm; }
    body { margin: 0; width: 74mm; color: #000; font: 11.4px/1.32 "Courier New", Courier, monospace; }
    div { white-space: pre; overflow: hidden; } .c { text-align: center; white-space: pre-wrap; } .b { font-weight: 700; }
    .title { font-size: 19px; line-height: 1.25; } .big { font-size: 17px; } .gap { height: 5px; }
    hr { border: 0; border-top: 1px dashed #000; margin: 3px 0; }
    .tot { display: flex; justify-content: space-between; font-size: 24px; font-weight: 700; padding: 2px 4px; }
  </style></head><body>${body}</body></html>`;
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  frame.srcdoc = html;
  frame.onload = () => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => frame.remove(), 60000);
  };
  document.body.appendChild(frame);
}
