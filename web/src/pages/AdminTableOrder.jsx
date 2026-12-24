// Tables page: a manager adds dishes to a table. The order skips waiter confirmation and goes straight to the kitchen.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, money, menuImageUrl } from '../lib.js';
import { Icon } from './AdminCharts.jsx';
import './admin-table-order.css';

const groupsOf = (m) => {
  const o = typeof m.options === 'string' ? (() => { try { return JSON.parse(m.options); } catch { return []; } })() : m.options;
  return Array.isArray(o) ? o : [];
};
const optKey = (picked) => picked.map((p) => `${p.group}:${p.label}`).sort().join('|');

/** The "Add items" pop-up for one table. onSend({ items, note }) resolves true when the order went through. */
export function AddItemsDialog({ tableNo, title, token, cur, onClose, onSend }) {
  const [menu, setMenu] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('all');
  const [lines, setLines] = useState([]); // [{ key, item, qty, options: [{group,label,price}], note }]
  const [picking, setPicking] = useState(null); // { item, chosen: { [group]: label[] } }
  const [busy, setBusy] = useState(false);
  const pickRef = useRef(null);
  const cartRef = useRef(null);
  const lineCount = useRef(0);
  // a new line in the order: scroll the cart to it, so it shows right above Send to kitchen
  useEffect(() => {
    if (lines.length > lineCount.current && cartRef.current) cartRef.current.scrollTo({ top: cartRef.current.scrollHeight, behavior: 'smooth' });
    lineCount.current = lines.length;
  }, [lines.length]);
  const m = (n) => money(n, cur);
  // the options panel opens under the grid: bring it into view once per dish
  useEffect(() => {
    if (picking) pickRef.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [picking?.item.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    api('/admin/menu', { token }).then((list) => live && setMenu(list)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [token]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') (picking ? setPicking(null) : onClose()); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [picking, onClose]);

  const cats = useMemo(() => {
    const seen = new Map();
    for (const i of menu || []) if (!seen.has(i.category_id)) seen.set(i.category_id, i.category);
    return [...seen];
  }, [menu]);
  const q = query.trim().toLowerCase();
  const shown = (menu || []).filter((i) => (cat === 'all' || i.category_id === cat)
    && (!q || i.name.toLowerCase().includes(q) || String(i.category || '').toLowerCase().includes(q)));
  const inCart = (id) => lines.filter((l) => l.item.id === id).reduce((n, l) => n + l.qty, 0);
  const total = lines.reduce((n, l) => n + l.qty * (Number(l.item.price) + l.options.reduce((a, o) => a + Number(o.price), 0)), 0);
  const count = lines.reduce((n, l) => n + l.qty, 0);

  function addLine(item, options = []) {
    const key = `${item.id}#${optKey(options)}`;
    setLines((ls) => (ls.some((l) => l.key === key)
      ? ls.map((l) => (l.key === key ? { ...l, qty: Math.min(50, l.qty + 1) } : l))
      : [...ls, { key, item, qty: 1, options, note: '' }]));
  }
  const setLineNote = (key, note) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, note } : l)));
  const bump = (key, d) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, qty: Math.min(50, l.qty + d) } : l)).filter((l) => l.qty > 0));
  function tapDish(item) {
    if (groupsOf(item).length) setPicking({ item, chosen: {} });
    else addLine(item);
  }
  const pickedList = picking ? groupsOf(picking.item).flatMap((g) => (picking.chosen[g.name] || [])
    .map((label) => ({ group: g.name, label, price: Number(g.choices.find((c) => c.label === label)?.price || 0) }))) : [];
  const missing = picking ? groupsOf(picking.item).filter((g) => g.required && !(picking.chosen[g.name] || []).length) : [];
  function toggleChoice(g, label) {
    setPicking((p) => {
      const now = p.chosen[g.name] || [];
      const next = g.multi ? (now.includes(label) ? now.filter((x) => x !== label) : [...now, label]) : (now.includes(label) && !g.required ? [] : [label]);
      return { ...p, chosen: { ...p.chosen, [g.name]: next } };
    });
  }

  async function send(e) {
    e.preventDefault();
    if (!lines.length || busy) return;
    setBusy(true);
    const ok = await onSend({
      items: lines.map((l) => ({ menuItemId: l.item.id, qty: l.qty, options: l.options.map(({ group, label }) => ({ group, label })), note: l.note.trim() || undefined })),
    });
    setBusy(false);
    if (ok) onClose();
  }

  // rendered at the admin root: the table panel it opens from would otherwise trap a fixed pop-up inside it
  return createPortal(
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal adm-modal wide adm-addo" onSubmit={send} aria-labelledby="adm-addo-h">
        <div className="adm-modal-head">
          <div><h2 id="adm-addo-h">{title || `Add items · Table ${tableNo}`}</h2><p className="muted small">Goes straight to the kitchen, no waiter confirmation needed.</p></div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button>
        </div>

        <div className="adm-addo-filters">
          <label className="adm-addo-search"><Icon name="search" size={18} /><span className="sr-only">Search dishes</span>
            <input type="search" placeholder="Search dishes" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          </label>
          <div className="adm-addo-cats" role="group" aria-label="Category">
            <button type="button" aria-pressed={cat === 'all'} onClick={() => setCat('all')}>All</button>
            {cats.map(([id, name]) => <button key={id} type="button" aria-pressed={cat === id} onClick={() => setCat(id)}>{name}</button>)}
          </div>
        </div>

        <ul className="adm-addo-list" aria-busy={!menu && !error} aria-label="Dishes">
          {error && <li className="adm-addo-msg"><p className="banner banner-error">{error}</p></li>}
          {!menu && !error && Array.from({ length: 6 }, (_, k) => <li key={k} className="adm-addo-card skel" aria-hidden="true" />)}
          {menu && !shown.length && <li className="adm-addo-msg"><p className="muted small">No dishes match.</p></li>}
          {shown.map((i) => {
            const n = inCart(i.id);
            const off = !i.is_available || i.stock_left === 0;
            const img = menuImageUrl(i);
            const hasOpts = groupsOf(i).length > 0;
            const sub = off ? 'Sold out' : i.stock_left != null ? `${i.stock_left} left` : hasOpts ? 'Choose options' : i.category;
            return (
              <li key={i.id} className={`adm-addo-card${n ? ' on' : ''}${off ? ' off' : ''}`}>
                <button type="button" className="adm-addo-pickbtn" disabled={off} onClick={() => tapDish(i)}
                  aria-label={`${n ? 'Add another' : 'Add'} ${i.name}, ${m(i.price)}${off ? ', sold out' : ''}${n ? `, ${n} in this order` : ''}`}>
                  <span className="adm-addo-img">
                    {img ? <img src={img} alt="" loading="lazy" decoding="async" width="240" height="160" /> : <Icon name="utensils" size={30} strokeWidth={1.4} />}
                    {n > 0 && <b className="adm-addo-count" aria-hidden="true">{n}</b>}
                    {off && <span className="adm-addo-soldout" aria-hidden="true">Sold out</span>}
                  </span>
                  <span className="adm-addo-info">
                    <span className="adm-addo-title">
                      <i className={`adm-veg ${i.is_veg ? 'veg' : 'nonveg'}`} title={i.is_veg ? 'Veg' : 'Non-veg'} aria-hidden="true" />
                      {i.name}
                    </span>
                    <small>{sub}</small>
                  </span>
                </button>
                <span className="adm-addo-act">
                  <span className="num">{m(i.price)}</span>
                  {n > 0 && !hasOpts ? (
                    <span className="adm-addo-step" role="group" aria-label={`Quantity of ${i.name}`}>
                      <button type="button" aria-label={`One less ${i.name}`} onClick={() => bump(`${i.id}#`, -1)}><Icon name="minus" size={16} /></button>
                      <b aria-live="polite">{n}</b>
                      <button type="button" aria-label={`One more ${i.name}`} onClick={() => addLine(i)}><Icon name="plus" size={16} /></button>
                    </span>
                  ) : (
                    <button type="button" className="adm-addo-add" disabled={off} onClick={() => tapDish(i)} aria-label={`Add ${i.name}`}>
                      <Icon name="plus" size={16} />{n ? 'More' : 'Add'}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>

        {picking && (
          <div className="adm-addo-pick" role="group" aria-label={`Options for ${picking.item.name}`} ref={pickRef}>
            <div className="row between"><b>{picking.item.name}</b><button type="button" className="link small" onClick={() => setPicking(null)}>Cancel</button></div>
            {groupsOf(picking.item).map((g) => (
              <div key={g.name} className="adm-addo-group">
                <span className="small">{g.name}{g.required ? ' *' : ''}{g.multi ? ' (any)' : ''}</span>
                <div className="adm-addo-choices">
                  {g.choices.map((c) => (
                    <button key={c.label} type="button" aria-pressed={(picking.chosen[g.name] || []).includes(c.label)} onClick={() => toggleChoice(g, c.label)}>
                      {c.label}{Number(c.price) ? <small> {Number(c.price) > 0 ? '+' : '−'}{m(Math.abs(c.price))}</small> : null}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <button type="button" className="btn btn-primary btn-sm" disabled={missing.length > 0}
              title={missing.length ? `Choose ${missing.map((g) => g.name.toLowerCase()).join(', ')}` : undefined}
              onClick={() => { addLine(picking.item, pickedList); setPicking(null); }}>Add to order</button>
          </div>
        )}

        {lines.length > 0 && (
          <div className="adm-addo-cart" ref={cartRef}>
            <h3>This order <span className="muted small">{count} {count === 1 ? 'item' : 'items'}</span></h3>
            <ul>
              {lines.map((l) => (
                <li key={l.key}>
                  <span className="adm-addo-lname">{l.item.name}{l.options.length ? <small> · {l.options.map((o) => o.label).join(', ')}</small> : null}</span>
                  <span className="adm-addo-step">
                    <button type="button" aria-label={`One less ${l.item.name}`} onClick={() => bump(l.key, -1)}><Icon name="minus" size={16} /></button>
                    <b>{l.qty}</b>
                    <button type="button" aria-label={`One more ${l.item.name}`} onClick={() => bump(l.key, 1)}><Icon name="plus" size={16} /></button>
                  </span>
                  <label className="adm-addo-lnote">
                    <Icon name="edit" size={15} /><span className="sr-only">Note for {l.item.name}</span>
                    <input value={l.note} maxLength={200} onChange={(e) => setLineNote(l.key, e.target.value)}
                      placeholder={`Note for ${l.item.name} (optional), e.g. less spicy`} />
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="row gap end adm-addo-foot">
          <span className="adm-addo-total">{m(total)}</span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!lines.length || busy}><Icon name="chef" size={19} />{busy ? 'Sending…' : 'Send to kitchen'}</button>
        </div>
      </form>
    </div>,
    document.querySelector('.admin') || document.body,
  );
}
