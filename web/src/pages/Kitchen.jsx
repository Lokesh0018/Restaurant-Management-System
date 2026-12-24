import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { api, useInfo, useSocket, useToasts, useNow, elapsed, minutesSince, statusSince, chime } from '../lib.js';
import { Toasts, SoundButton, ItemsList, ConfirmDialog, UserMenu } from '../components.jsx';
import { Icon, Brand } from '../icons.jsx';
import { printTicket, StockPanel } from './KitchenExtras.jsx';
import './kitchen.css';
import './kitchen-board.css'; // lane heads, progress, reject button, sticky bar (over staff-theme.css)
import '../staff-mobile.css'; // phone layout for the top bar

// Board columns, in the order an order moves through the kitchen.
const COLUMNS = [
  { status: 'PENDING', title: 'Waiting', icon: 'wait', sub: 'The waiter confirms at the table first.' },
  { status: 'ACCEPTED', title: 'Accepted', icon: 'concierge', sub: 'New orders, not started yet.', action: { to: 'PREPARING', label: 'Start cooking', icon: 'pot' } },
  { status: 'PREPARING', title: 'Preparing', icon: 'pot', sub: 'Cooking now. Tick dishes as they finish.', action: { to: 'PREPARED', label: 'Mark as prepared', icon: 'check' } },
  { status: 'PREPARED', title: 'Prepared', icon: 'check', sub: 'Cooking complete, ready to plate.', action: { to: 'READY', label: 'Mark as ready', icon: 'flag' } },
  { status: 'READY', title: 'Ready', icon: 'flag', sub: 'Waiting for the waiter to pick up.' },
];
const LATE_MIN = { PENDING: 2, PREPARING: 20, READY: 3 };
const STATION_ICON = { kitchen: 'pot', bar: 'drink', tandoor: 'flame' };
// what each station is called on screen (the stored value stays 'bar')
const STATION_LABEL = { bar: 'Drinks' };
const pad2 = (n) => String(n).padStart(2, '0');
const titleCase = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
const stationOf = (i) => i.station || 'kitchen';

function OrderCard({ o, col, now, station, onMove, onTick, onReject }) {
  const since = statusSince(o);
  const late = LATE_MIN[o.status] && minutesSince(since, now) > LATE_MIN[o.status];
  const count = o.items.reduce((n, i) => n + (Number(i.qty) || 0), 0);
  const doneQty = o.items.reduce((n, i) => n + (i.isDone ? Number(i.qty) || 0 : 0), 0);
  const pct = count ? Math.round((doneQty / count) * 100) : 0;
  return (
    <article className={`kds-card ${late ? 'late' : ''} ${o.status === 'PENDING' ? 'waiting' : ''}`} aria-label={`${o.session_kind === 'parcel' ? `Parcel ${o.parcel_no}` : `Table ${o.table_no}`}, order ${o.order_no}`}>
      <div className="kds-card-top">
        {o.session_kind === 'parcel'
          ? <span className="kds-table kds-parcel"><small>Parcel</small>P{pad2(o.parcel_no)}</span>
          : <span className="kds-table"><small>Table</small>T{pad2(o.table_no)}</span>}
        <span className="kds-timer" title={late ? 'Running late' : 'Time in this step'}>
          <Icon name="timer" size={20} /><span><b>{elapsed(since, now)}</b><small>{late ? 'Late' : 'Elapsed'}</small></span>
        </span>
      </div>
      <div className="kds-meta">
        <span>Order #{o.order_no}</span>
        <span>{count} item{count === 1 ? '' : 's'}</span>
        {o.session_kind === 'parcel'
          ? <span className="kds-waiter" title="Parcel for"><Icon name="bag" size={14} />{o.customer_name || 'Takeaway'}</span>
          : <span className="kds-waiter" title="Waiter"><Icon name="person" size={14} />{o.waiter_name || 'Unassigned'}</span>}
        {o.confirmed_by_name && o.status !== 'PENDING' && o.confirmed_by_name !== o.waiter_name ? <span>Confirmed by {o.confirmed_by_name}</span> : null}
      </div>
      {o.status === 'PREPARING' && (
        <div className="kds-progress">
          <span className="kds-progress-bar" role="progressbar" aria-label="Dishes finished" aria-valuemin={0} aria-valuemax={count} aria-valuenow={doneQty}>
            <i style={{ width: `${pct}%` }} />
          </span>
          <small>{doneQty} of {count} done</small>
        </div>
      )}
      <ItemsList items={o.items} checks tickable={o.status === 'PREPARING'} onTick={onTick}
        itemClass={station === 'all' ? undefined : (i) => (stationOf(i) === station ? '' : 'other-station')} />
      {o.customer_note && (
        <div className="kds-note"><Icon name="file" size={18} /><span><b>Special instructions</b>{o.customer_note}</span></div>
      )}
      <div className="kds-card-foot">
        {o.status === 'PENDING' && <span className="kds-wait"><Icon name="wait" size={16} />Waiting for the waiter to confirm</span>}
        {o.status === 'READY' && <span className="kds-wait ready"><Icon name="serve" size={16} />Ready for pickup</span>}
        {o.status !== 'PENDING' && (
          <button type="button" className="icon-btn kds-print" onClick={() => printTicket(o)} aria-label={`Print ticket for order ${o.order_no}`} title="Print ticket">
            <Icon name="printer" size={18} />
          </button>
        )}
        {col.action && (
          <button type="button" className="btn btn-primary kds-btn" onClick={() => onMove(o, col.action.to)}><Icon name={col.action.icon} size={18} />{col.action.label}</button>
        )}
        {o.status === 'PENDING' && <button type="button" className="kds-reject" onClick={() => onReject(o)} aria-label={`Reject order ${o.order_no} for table ${o.table_no}`}><Icon name="x" size={15} strokeWidth={2.2} />Reject</button>}
      </div>
    </article>
  );
}

export default function Kitchen({ auth, logout }) {
  const info = useInfo();
  const [orders, setOrders] = useState([]);
  const { toasts, push, dismiss } = useToasts();
  const [ask, setAsk] = useState(null); // open "are you sure?" dialog
  const now = useNow(1000);
  const [autoPrint, setAutoPrint] = useState(() => localStorage.getItem('rms.kds.autoprint') === '1');
  const [showStock, setShowStock] = useState(false);
  const [station, setStation] = useState('all');
  const [sort, setSort] = useState('old');
  const [q, setQ] = useState('');
  const ordersRef = useRef([]);
  ordersRef.current = orders;

  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!auth) return;
    const mine = ++seq.current;
    try {
      const o = await api('/kitchen/orders', { token: auth.token });
      if (mine === seq.current) setOrders(o);
    } catch (e) {
      if (e.status === 401) logout();
      else push(e.message, 'error');
    }
  }, [auth, logout, push]);

  useEffect(() => { load(); }, [load]);

  const connected = useSocket(auth ? { token: auth.token } : null, (name, p) => {
    if (name === 'auth_error') { logout(); return; }
    if (name === 'order.created') {
      chime('new');
      push(`New order #${p.orderNo} · Table ${p.tableNo} (waiting for waiter confirm)`, 'info');
    }
    if (name === 'order.status_changed' && p.to === 'ACCEPTED' && p.from === 'PENDING') {
      chime('confirm');
      push(`Table ${p.tableNo} #${p.orderNo} confirmed by ${p.byName || 'waiter'} → start cooking`, 'ok');
      // print the kitchen ticket as soon as the waiter confirms (when auto-print is on)
      if (autoPrint) {
        api('/kitchen/orders', { token: auth.token }).then((list) => {
          const o = list.find((x) => x.id === p.orderId);
          if (o) printTicket(o);
        }).catch(() => {});
      }
    }
    if (name === 'order.changed') {
      chime('new');
      push(`Table ${p.tableNo} #${p.orderNo} changed by ${p.byName}: ${p.text}`, 'warn', 8000);
    }
    if (name === 'alert') push(p.text, 'warn', 8000);
    load();
  });

  // stations that have orders right now (each order counted once per station)
  const stationCounts = useMemo(() => {
    const m = new Map();
    for (const o of orders) for (const s of new Set(o.items.map(stationOf))) m.set(s, (m.get(s) || 0) + 1);
    return m;
  }, [orders]);

  async function move(o, to) {
    try {
      await api(`/orders/${o.id}/status`, { method: 'POST', token: auth.token, body: { to, expectedFrom: o.status } });
      load();
    } catch (e) {
      push(e.message, 'error');
      load();
    }
  }

  async function tick(item) {
    try {
      await api(`/order-items/${item.id}/done`, { method: 'POST', token: auth.token, body: { done: !item.isDone } });
      load();
    } catch (e) {
      push(e.message, 'error');
    }
  }

  function reject(o) {
    setAsk({
      title: `Reject Table ${o.table_no} order #${o.order_no}?`,
      items: o.items,
      text: 'The guest and the waiter will be told it cannot be made.',
      keepLabel: 'No, keep the order',
      confirmLabel: 'Yes, reject order',
      reasons: ['Item out of stock', 'Kitchen closing', 'Duplicate order'],
      needReason: true,
      onConfirm: (reason) => api(`/orders/${o.id}/status`, { method: 'POST', token: auth.token, body: { to: 'REJECTED', reason } })
        .then(load, (e) => push(e.message, 'error')),
    });
  }


  const d = new Date(now);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const day = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });

  const confirmed = orders.filter((o) => o.status !== 'PENDING');
  const toCook = orders.filter((o) => o.status === 'ACCEPTED' || o.status === 'PREPARING')
    .reduce((n, o) => n + o.items.reduce((m, i) => m + (i.isDone ? 0 : Number(i.qty) || 0), 0), 0);
  const prep = orders.filter((o) => o.preparing_at && o.prepared_at)
    .map((o) => (new Date(o.prepared_at) - new Date(o.preparing_at)) / 60000).filter((m) => m >= 0);
  const avgPrep = prep.length ? Math.max(1, Math.round(prep.reduce((a, b) => a + b, 0) / prep.length)) : null;

  const stationKeys = [...new Set(['kitchen', ...stationCounts.keys(), ...(station === 'all' ? [] : [station])])];
  const needle = q.trim().toLowerCase();
  const shown = orders.filter((o) => {
    if (station !== 'all' && !o.items.some((i) => stationOf(i) === station)) return false;
    if (!needle) return true;
    const hay = `#${o.order_no} ${o.session_kind === 'parcel' ? `parcel p${o.parcel_no} ${o.customer_name || ''}` : ''} t${o.table_no} t${pad2(o.table_no)} table ${o.table_no} ${o.waiter_name || ''} ${o.items.map((i) => i.name).join(' ')}`;
    return hay.toLowerCase().includes(needle);
  });
  if (sort === 'new') shown.reverse(); // the server sends oldest first

  return (
    <div className="kds">
      <header className="kds-top bar-dark">
        <Brand name={info.restaurantName} className="kds-logo" />
        <nav className="kds-nav" aria-label="Kitchen">
          <span className="kds-nav-item on" aria-current="page"><Icon name="chef" size={18} />Live kitchen</span>
          <button type="button" className="kds-nav-item" onClick={() => setShowStock(true)}><Icon name="boxes" size={18} />Stock</button>
          <label className="kds-nav-item kds-autoprint" title="Print a kitchen ticket automatically when a waiter confirms an order">
            <input type="checkbox" checked={autoPrint} onChange={(e) => { setAutoPrint(e.target.checked); localStorage.setItem('rms.kds.autoprint', e.target.checked ? '1' : '0'); }} />
            <Icon name="printer" size={18} />Auto print<span className={`kds-dot ${autoPrint ? 'on' : ''}`} aria-hidden="true" />
          </label>
        </nav>
        <span className="grow" />
        <span className={`kds-online ${connected ? '' : 'off'}`} role="status">{connected ? 'Kitchen online' : 'Reconnecting…'}</span>
        <span className="kds-time"><b>{time}</b><small>{day}</small></span>
        <SoundButton />
        <UserMenu user={auth.user} onLogout={logout} />
      </header>

      <main className="kds-main">
        <div className="kds-titlebar">
          <h1>Live Kitchen</h1>
          <p className="kds-lead">Real-time orders from the restaurant. Cook, track and serve with speed.</p>
          <div className="kds-stats">
            <div className="kds-stat"><Icon name="concierge" size={30} strokeWidth={1.5} /><span><b>{confirmed.length}</b><small>Active orders</small></span></div>
            <div className="kds-stat"><Icon name="utensils" size={28} strokeWidth={1.5} /><span><b>{toCook}</b><small>Items to cook</small></span></div>
            <div className="kds-stat"><Icon name="clock" size={28} strokeWidth={1.5} /><span><b>{avgPrep === null ? '–' : `${avgPrep} min`}</b><small>Avg prep time</small></span></div>
          </div>
        </div>

        <div className="kds-filters">
          <div className="kds-chips" role="group" aria-label="Filter by station">
            <button type="button" className={`kds-chip ${station === 'all' ? 'on' : ''}`} aria-pressed={station === 'all'} onClick={() => setStation('all')}>
              All orders ({orders.length})
            </button>
            {stationKeys.map((s) => (
              <button type="button" key={s} className={`kds-chip ${station === s ? 'on' : ''}`} aria-pressed={station === s} onClick={() => setStation(s)}>
                <Icon name={STATION_ICON[s] || 'utensils'} size={17} />{STATION_LABEL[s] || titleCase(s)} ({stationCounts.get(s) || 0})
              </button>
            ))}
          </div>
          <span className="grow" />
          <select className="kds-sort" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort orders">
            <option value="old">Sort: Oldest first</option>
            <option value="new">Sort: Newest first</option>
          </select>
          <label className="search-field kds-search">
            <Icon name="search" size={18} />
            <input type="search" placeholder="Search order, table or dish…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search order, table or dish" />
          </label>
        </div>

        <div className="kds-cols">
          {COLUMNS.map((col) => {
            const list = shown.filter((o) => o.status === col.status);
            return (
              <section key={col.status} className={`kds-col col-${col.status}`} aria-labelledby={`col-${col.status}`}>
                <header className="kds-col-head">
                  <Icon name={col.icon} size={26} strokeWidth={1.6} />
                  <span>
                    <h2 id={`col-${col.status}`}>{col.title}<span className="sr-only">, {list.length} order{list.length === 1 ? '' : 's'}</span></h2>
                    <small>{col.sub}</small>
                  </span>
                  <span className={`kds-count ${list.length ? '' : 'zero'}`} aria-hidden="true">{list.length}</span>
                </header>
                <div className="kds-col-body">
                  {list.length
                    ? list.map((o) => <OrderCard key={o.id} o={o} col={col} now={now} station={station} onMove={move} onTick={tick} onReject={reject} />)
                    : <p className="kds-empty">{needle || station !== 'all' ? 'No matching orders' : 'No orders'}</p>}
                </div>
              </section>
            );
          })}
        </div>
        <p className="kds-foot"><Icon name="info" size={16} />Tick each dish as it finishes. When every dish is ticked, the order moves to Prepared by itself. A red timer means the order is running late.</p>
      </main>
      {showStock && <StockPanel token={auth.token} push={push} onClose={() => setShowStock(false)} />}
      {ask && <ConfirmDialog {...ask} onClose={() => setAsk(null)} />}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </div>
  );
}
