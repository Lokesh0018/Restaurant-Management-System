// Kitchen extras: printing tickets on a small thermal printer, and the chef's stock panel.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, menuImageUrl } from '../lib.js';
import { Switch } from '../components.jsx';
import { Icon } from '../icons.jsx';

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

/** − n + control for portions left. Empty means no limit. Saves 0.7 s after the last change, and on close. */
function StockStepper({ item, onSave }) {
  const [v, setV] = useState(item.stock_left ?? '');
  const pending = useRef(undefined);
  const timer = useRef(0);
  const save = useRef(onSave);
  save.current = onSave;
  useEffect(() => { if (pending.current === undefined) setV(item.stock_left ?? ''); }, [item.stock_left]);
  useEffect(() => () => {
    clearTimeout(timer.current);
    if (pending.current !== undefined) save.current(pending.current);
  }, []);
  function change(next) {
    setV(next);
    pending.current = next === '' ? null : Number(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const val = pending.current;
      pending.current = undefined;
      if ((item.stock_left ?? null) !== val) save.current(val);
    }, 700);
  }
  const n = v === '' ? null : Number(v);
  return (
    <span className={`qty-step ${n === 0 ? 'zero' : n !== null && n <= 5 ? 'low' : ''}`} role="group" aria-label={`${item.name}: portions left`}>
      <button type="button" onClick={() => change(String(Math.max(0, (n ?? 1) - 1)))} disabled={n === null || n <= 0} aria-label="One less">
        <Icon name="minus" size={16} />
      </button>
      <input inputMode="numeric" value={v} placeholder="∞" maxLength={4} aria-label={`${item.name}: portions left (empty means no limit)`}
        onChange={(e) => change(e.target.value.replace(/\D/g, '').slice(0, 4))} />
      <button type="button" onClick={() => change(String((n ?? 0) + 1))} aria-label="One more"><Icon name="plus" size={16} /></button>
    </span>
  );
}

/** The chef sets portions left and marks dishes sold out, without leaving the kitchen screen. */
export function StockPanel({ token, push, onClose }) {
  const [items, setItems] = useState(null);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [avail, setAvail] = useState('');
  const load = useCallback(() => api('/admin/menu', { token }).then(setItems).catch((e) => push(e.message, 'error')), [token, push]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  async function patch(i, body, ok) {
    try {
      await api(`/admin/menu/${i.id}`, { method: 'PATCH', token, body });
      push(ok, 'ok');
      load();
    } catch (e) {
      push(e.message, 'error');
    }
  }
  const list = items || [];
  const cats = [...new Set(list.map((i) => i.category))];
  const needle = q.trim().toLowerCase();
  const shown = list.filter((i) => (!needle || `${i.name} ${i.category} ${i.description || ''}`.toLowerCase().includes(needle))
    && (!cat || i.category === cat) && (!avail || (avail === 'on' ? !!i.is_available : !i.is_available)));
  const available = list.filter((i) => i.is_available).length;
  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal stock-modal" role="dialog" aria-modal="true" aria-labelledby="stock-title">
        <header className="stock-head">
          <span className="stock-head-ico" aria-hidden="true"><Icon name="boxes" size={32} strokeWidth={1.5} /></span>
          <div className="grow">
            <h2 id="stock-title">Stock management</h2>
            <p>Set portions left and mark dishes sold out. Guests see “Only 3 left”, and a dish sells out by itself at 0. Empty means no limit.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close stock management"><Icon name="x" size={22} /></button>
        </header>
        <div className="stock-tools">
          <label className="search-field grow">
            <Icon name="search" size={18} />
            <input type="search" placeholder="Search dishes (e.g. Biryani, Paneer, Dal…)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search dishes" />
          </label>
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
            <option value="">Category: All</option>
            {cats.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={avail} onChange={(e) => setAvail(e.target.value)} aria-label="Availability">
            <option value="">Availability: All</option>
            <option value="on">Available</option>
            <option value="off">Sold out</option>
          </select>
        </div>
        <div className="stock-scroll">
          <table className="stock-table">
            <thead><tr><th scope="col">Dish</th><th scope="col">Category</th><th scope="col">Stock left</th><th scope="col">Availability</th></tr></thead>
            <tbody>
              {items === null && [0, 1, 2, 3].map((k) => <tr key={k} className="stock-skel"><td colSpan={4}><span className="skel" /></td></tr>)}
              {shown.map((i) => {
                const img = menuImageUrl(i);
                return (
                  <tr key={i.id} className={i.is_available ? '' : 'off'}>
                    <td>
                      <div className="stock-dish">
                        {img ? <img src={img} alt="" loading="lazy" width="76" height="56" /> : <span className="stock-noimg"><Icon name="utensils" size={20} /></span>}
                        <span>
                          <b><span className={`veg ${i.is_veg ? 'v' : 'nv'}`} title={i.is_veg ? 'Veg' : 'Non-veg'} />{i.name}</b>
                          {i.description && <small>{i.description}</small>}
                        </span>
                      </div>
                    </td>
                    <td><span className="cat-pill">{i.category}</span></td>
                    <td><StockStepper item={i} onSave={(val) => patch(i, { stockLeft: val }, val === null ? `${i.name}: no limit` : `${i.name}: ${val} left`)} /></td>
                    <td>
                      <Switch on={!!i.is_available} label={i.is_available ? 'Available' : 'Sold out'} ariaLabel={`${i.name} available`}
                        onChange={() => patch(i, { isAvailable: !i.is_available }, i.is_available ? `${i.name} sold out` : `${i.name} back on`)} />
                    </td>
                  </tr>
                );
              })}
              {items && !shown.length && <tr><td colSpan={4} className="stock-empty">No dishes match.</td></tr>}
            </tbody>
          </table>
        </div>
        <footer className="stock-foot">
          <span><Icon name="boxes" size={18} />Total dishes: <b>{list.length}</b></span>
          <span><Icon name="chart" size={18} />In stock: <b>{available}</b></span>
          <span className={list.length - available ? 'warn' : ''}><Icon name="alert" size={18} />Sold out: <b>{list.length - available}</b></span>
          <span className="grow" />
          <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
