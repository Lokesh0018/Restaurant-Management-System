// Super admin only: change the dishes on any bill (quantities, remove, add from the menu) and move a bill to
// another date and time. Both go through /super/bills/… (routes/super.js) and show up in the activity log.
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, money } from '../lib.js';
import { Icon } from './AdminCharts.jsx';
import './admin-discount.css';
import './admin-billedit.css';

function useEscape(onClose) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
}

function Stepper({ value, onChange, label }) {
  return (
    <div className="adm-be-step" role="group" aria-label={`Quantity of ${label}`}>
      <button type="button" aria-label={`One less ${label}`} disabled={value <= 0} onClick={() => onChange(value - 1)}><Icon name="minus" size={16} /></button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={`One more ${label}`} disabled={value >= 50} onClick={() => onChange(value + 1)}><Icon name="plus" size={16} /></button>
    </div>
  );
}

/** Change quantities, remove lines and add dishes. The server works out the new total (offer, discount, GST). */
export function BillItemsDialog({ sessionId, token, cur, onClose, onSubmit }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [qty, setQty] = useState({}); // order item id -> new qty
  const [adds, setAdds] = useState([]); // [{ menuItemId, name, price, qty }]
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const m = (n) => money(n, cur);
  useEscape(onClose);
  useEffect(() => {
    api(`/super/bills/${sessionId}/items`, { token }).then((r) => {
      setD(r);
      setQty(Object.fromEntries(r.items.map((i) => [i.id, i.qty])));
    }).catch((e) => setError(e.message));
  }, [sessionId, token]);

  const food = useMemo(() => {
    if (!d) return 0;
    const kept = d.items.reduce((n, i) => n + i.unitPrice * (qty[i.id] ?? i.qty), 0);
    return Math.round((kept + adds.reduce((n, a) => n + a.price * a.qty, 0)) * 100) / 100;
  }, [d, qty, adds]);
  const before = d ? d.items.reduce((n, i) => n + i.unitPrice * i.qty, 0) : 0;
  const edits = d ? d.items.filter((i) => (qty[i.id] ?? i.qty) !== i.qty).map((i) => ({ id: i.id, qty: qty[i.id] })) : [];
  const addList = adds.filter((a) => a.qty > 0);
  const left = d ? d.items.some((i) => (qty[i.id] ?? i.qty) > 0) || addList.length > 0 : true;
  const found = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!d || !s) return [];
    return d.menu.filter((x) => x.name.toLowerCase().includes(s) || String(x.category || '').toLowerCase().includes(s)).slice(0, 8);
  }, [d, q]);

  function addDish(x) {
    setAdds((list) => {
      const had = list.find((a) => a.menuItemId === x.id);
      return had ? list.map((a) => (a === had ? { ...a, qty: Math.min(50, a.qty + 1) } : a)) : [...list, { menuItemId: x.id, name: x.name, price: x.price, qty: 1 }];
    });
    setQ('');
  }
  async function submit(e) {
    e.preventDefault();
    if (!left || (!edits.length && !addList.length)) return;
    setBusy(true);
    const ok = await onSubmit({ items: edits, add: addList.map(({ menuItemId, qty: n }) => ({ menuItemId, qty: n })) });
    setBusy(false);
    if (ok) onClose();
  }

  return createPortal(
    <div className="modal-bg adm-disc-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal adm-modal adm-disc adm-be" role="dialog" aria-modal="true" aria-labelledby="adm-be-h" onSubmit={submit}>
        <div className="adm-modal-head">
          <h2 id="adm-be-h">Edit dishes{d ? <small>{d.place} · Bill #{d.billNo}</small> : null}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button>
        </div>
        {error && <p className="banner banner-error">{error}</p>}
        {!d && !error && <div className="adm-disc-skel skel" aria-busy="true" />}
        {d && (
          <>
            <ul className="adm-be-list" aria-label="Dishes on the bill">
              {d.items.map((i) => {
                const n = qty[i.id] ?? i.qty;
                return (
                  <li key={i.id} className={n === 0 ? 'gone' : n !== i.qty ? 'changed' : ''}>
                    <span className="adm-be-name"><b>{i.name}</b>
                      <small>{[i.options.join(', '), `${m(i.unitPrice)} each`, `order #${i.orderNo}`].filter(Boolean).join(' · ')}</small></span>
                    <Stepper value={n} label={i.name} onChange={(v) => setQty((s) => ({ ...s, [i.id]: v }))} />
                    <b className="adm-be-amt">{n === 0 ? 'Removed' : m(i.unitPrice * n)}</b>
                  </li>
                );
              })}
              {adds.map((a) => (
                <li key={`add-${a.menuItemId}`} className={a.qty === 0 ? 'gone' : 'added'}>
                  <span className="adm-be-name"><b>{a.name}</b><small>{m(a.price)} each · new</small></span>
                  <Stepper value={a.qty} label={a.name} onChange={(v) => setAdds((list) => list.map((x) => (x === a ? { ...x, qty: v } : x)))} />
                  <b className="adm-be-amt">{a.qty === 0 ? 'Removed' : m(a.price * a.qty)}</b>
                </li>
              ))}
            </ul>

            <div className="adm-be-add">
              <label className="adm-be-search"><Icon name="search" size={18} /><span className="sr-only">Add a dish</span>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add a dish: type its name…" autoComplete="off" />
              </label>
              {found.length > 0 && (
                <ul className="adm-be-found" aria-label="Menu matches">
                  {found.map((x) => (
                    <li key={x.id}><button type="button" onClick={() => addDish(x)}>
                      <span><b>{x.name}</b><small>{x.category}</small></span><span>{m(x.price)}<Icon name="plus" size={16} /></span>
                    </button></li>
                  ))}
                </ul>
              )}
              {q.trim() && !found.length && <p className="muted small">No dish on the menu matches “{q.trim()}”.</p>}
            </div>

            <dl className="adm-disc-sum" aria-live="polite">
              <div><dt>Food before</dt><dd>{m(before)}</dd></div>
              <div className="tot"><dt>Food now</dt><dd>{m(food)}</dd></div>
              <p className="adm-be-hint"><Icon name="info" size={15} />The offer, your discount and GST are worked out again from the new food total. Added dishes use today's menu price.</p>
            </dl>
            {!left && <p className="adm-disc-err" role="alert">A bill needs at least one dish. To remove everything, delete the bill instead.</p>}

            <div className="adm-disc-actions">
              <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || !left || (!edits.length && !addList.length)}>
                <Icon name="receipt" size={18} />{busy ? 'Saving…' : 'Update bill'}
              </button>
            </div>
          </>
        )}
      </form>
    </div>,
    document.querySelector('.admin') || document.body,
  );
}

const pad = (n) => String(n).padStart(2, '0');
/** A Date as the value of <input type="datetime-local"> in the browser's own time. */
const localInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Move the bill to another date and time (a paid bill's payment time moves with it). */
export function BillDateDialog({ bill, onClose, onSubmit }) {
  const start = bill.issuedAtIso ? new Date(bill.issuedAtIso) : new Date();
  const [v, setV] = useState(() => localInput(start));
  const [busy, setBusy] = useState(false);
  useEscape(onClose);
  const at = v ? new Date(v) : null;
  const bad = !at || Number.isNaN(at.getTime()) ? 'Pick a date and time' : at.getTime() > Date.now() + 60000 ? "A bill can't be dated in the future" : '';
  const same = at && Math.abs(at.getTime() - start.getTime()) < 60000;

  async function submit(e) {
    e.preventDefault();
    if (bad || same) return;
    setBusy(true);
    const ok = await onSubmit({ issuedAt: at.toISOString() });
    setBusy(false);
    if (ok) onClose();
  }
  return createPortal(
    <div className="modal-bg adm-disc-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal adm-modal adm-disc" role="dialog" aria-modal="true" aria-labelledby="adm-bd-h" onSubmit={submit}>
        <div className="adm-modal-head">
          <h2 id="adm-bd-h">Change bill date<small>{bill.place} · Bill #{bill.billNo}</small></h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button>
        </div>
        <label className="adm-disc-note">Issued on
          <input type="datetime-local" value={v} max={localInput(new Date())} onChange={(e) => setV(e.target.value)} aria-invalid={!!bad} aria-describedby="adm-bd-err" required />
        </label>
        <p id="adm-bd-err" className="adm-disc-err" role="alert">{bad}</p>
        <p className="adm-be-hint"><Icon name="info" size={15} />Now {bill.issuedAt}. The bill moves to that day in Bills, sales and reports{bill.status === 'PAID' ? ', and its payment time moves by the same amount' : ''}.</p>
        <div className="adm-disc-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !!bad || same}><Icon name="calendar" size={18} />{busy ? 'Saving…' : 'Save date'}</button>
        </div>
      </form>
    </div>,
    document.querySelector('.admin') || document.body,
  );
}
