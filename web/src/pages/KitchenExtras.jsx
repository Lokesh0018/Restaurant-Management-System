// Kitchen extras: printing tickets on a small thermal printer, and the chef's "Stock" panel.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib.js';
import { StockCell } from './Admin.jsx';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Print one kitchen ticket (80 mm thermal paper, also fine on A4) through a hidden frame.
 * For printing with no dialog, open the kitchen screen in Chrome started with --kiosk-printing.
 */
export function printTicket(o) {
  const items = o.items.map((i) => `<tr><td class="q">${i.qty}×</td><td>${esc(i.name)}${i.options?.length ? `<div class="o">${esc(i.options.map((x) => x.label).join(' · '))}</div>` : ''}${i.note ? `<div class="o">"${esc(i.note)}"</div>` : ''}</td></tr>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Order ${o.order_no}</title><style>
    @page { size: 80mm auto; margin: 4mm; }
    body { font: 14px/1.35 system-ui, sans-serif; color: #000; margin: 0; width: 72mm; }
    h1 { font-size: 30px; margin: 0; } .top { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px dashed #000; padding-bottom: 6px; }
    table { width: 100%; border-collapse: collapse; margin: 6px 0; } td { padding: 5px 0; vertical-align: top; font-size: 17px; font-weight: 700; }
    .q { width: 2.6em; } .o { font-size: 13px; font-weight: 500; } .n { border-top: 2px dashed #000; padding-top: 6px; font-weight: 700; }
    .f { border-top: 1px dashed #000; padding-top: 4px; font-size: 12px; }
  </style></head><body>
    <div class="top"><h1>T${String(o.table_no).padStart(2, '0')}</h1><b>#${o.order_no}</b></div>
    <table>${items}</table>
    ${o.customer_note ? `<div class="n">Note: ${esc(o.customer_note)}</div>` : ''}
    <div class="f">${new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}${o.waiter_name ? ` · ${esc(o.waiter_name)}` : ''}</div>
  </body></html>`;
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

/** The chef sets portions left and marks dishes sold out, without leaving the kitchen screen. */
export function StockPanel({ token, push, onClose }) {
  const [items, setItems] = useState([]);
  const [q, setQ] = useState('');
  const load = useCallback(() => api('/admin/menu', { token }).then(setItems).catch((e) => push(e.message, 'error')), [token, push]);
  useEffect(() => { load(); }, [load]);
  async function patch(i, body, ok) {
    try {
      await api(`/admin/menu/${i.id}`, { method: 'PATCH', token, body });
      push(ok, 'ok');
      load();
    } catch (e) {
      push(e.message, 'error');
    }
  }
  const shown = items.filter((i) => `${i.name} ${i.category}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal stock-modal">
        <div className="row between"><h2>Stock</h2><button type="button" className="btn btn-ghost" onClick={onClose}>Close</button></div>
        <p className="muted small">Set how many portions are left. Guests see "Only 3 left", and the dish sells out by itself at 0. Empty = no limit.</p>
        <input placeholder="Search dishes" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="stock-list">
          {shown.map((i) => (
            <div key={i.id} className={`stock-row ${i.is_available ? '' : 'soldout-row'}`}>
              <span className="grow"><span className={`veg ${i.is_veg ? 'v' : 'nv'}`} />{i.name} <span className="muted small">{i.category}</span></span>
              <StockCell item={i} onSave={(v) => patch(i, { stockLeft: v }, v === null ? `${i.name}: no limit` : `${i.name}: ${v} left`)} />
              <button className={`btn btn-sm ${i.is_available ? 'btn-ok' : 'btn-ghost'}`} onClick={() => patch(i, { isAvailable: !i.is_available }, i.is_available ? `${i.name} sold out` : `${i.name} back on`)}>
                {i.is_available ? 'Available' : 'Sold out'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
