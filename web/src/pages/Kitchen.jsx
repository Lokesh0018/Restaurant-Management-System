import { useCallback, useEffect, useState, useRef } from 'react';
import { api, useInfo, useSocket, useStaffAuth, useToasts, useNow, elapsed, minutesSince, statusSince, chime } from '../lib.js';
import { StaffLogin, Toasts, SoundButton, ItemsList, ConfirmDialog } from '../components.jsx';
import { Icon, Brand } from '../icons.jsx';
import { printTicket, StockPanel } from './KitchenExtras.jsx';

const COLUMNS = [
  { status: 'PENDING', title: 'Waiting for waiter', hint: 'Waiter confirms at the table first' },
  { status: 'ACCEPTED', title: 'Accepted', action: { to: 'PREPARING', label: 'START' } },
  { status: 'PREPARING', title: 'Preparing', action: { to: 'PREPARED', label: 'DONE' } },
  { status: 'PREPARED', title: 'Prepared', action: { to: 'READY', label: 'READY' } },
  { status: 'READY', title: 'Ready', hint: 'Waiting for waiter pickup' },
];
const LATE_MIN = { PENDING: 2, PREPARING: 20, READY: 3 };

export default function Kitchen() {
  const { auth, login, logout } = useStaffAuth('kds');
  const info = useInfo();
  const [orders, setOrders] = useState([]);
  const { toasts, push, dismiss } = useToasts();
  const [ask, setAsk] = useState(null); // open "are you sure?" dialog
  const now = useNow(1000);
  const [autoPrint, setAutoPrint] = useState(() => localStorage.getItem('rms.kds.autoprint') === '1');
  const [showStock, setShowStock] = useState(false);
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
      push(`Table ${p.tableNo} #${p.orderNo} confirmed by waiter → start cooking`, 'ok');
      // print the kitchen ticket as soon as the waiter confirms (when auto-print is on)
      if (autoPrint) {
        api('/kitchen/orders', { token: auth.token }).then((list) => {
          const o = list.find((x) => x.id === p.orderId);
          if (o) printTicket(o);
        }).catch(() => {});
      }
    }
    if (name === 'alert') push(p.text, 'warn', 8000);
    load();
  });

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

  if (!auth) return <StaffLogin title="Kitchen Display" icon="chef" roles={['CHEF', 'EXPO', 'MANAGER', 'ADMIN']} onLogin={login} />;

  const active = orders.filter((o) => o.status !== 'PENDING').length;
  return (
    <div className="kds">
      <header className="kds-head">
        <div className="head-id">
          <h1 className="sr-only">{info.restaurantName} Kitchen</h1>
          <Brand name={info.restaurantName} className="head-brand" />
          <span className="portal-tag"><Icon name="chef" size={14} />Kitchen</span>
        </div>
        <span className="muted">{orders.length} orders · {active} confirmed</span>
        {!connected && <span className="live-pill off">{'Reconnecting…'}</span>}
        <div className="grow" />
        <button className="btn btn-ghost" onClick={() => setShowStock(true)}>Stock</button>
        <label className="check autoprint" title="Print a kitchen ticket automatically when a waiter confirms an order">
          <input type="checkbox" checked={autoPrint} onChange={(e) => { setAutoPrint(e.target.checked); localStorage.setItem('rms.kds.autoprint', e.target.checked ? '1' : '0'); }} /> Auto-print
        </label>
        <SoundButton />
        <span className="kds-clock">{new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        <button className="btn btn-ghost user-btn" onClick={logout}>{auth.user.name} · Log out</button>
      </header>
      <div className="kds-cols">
        {COLUMNS.map((col) => {
          const list = orders.filter((o) => o.status === col.status);
          return (
            <section key={col.status} className="kds-col">
              <div className={`kds-col-head st-${col.status}`}>
                <span>{col.title}</span><span>{list.length}</span>
              </div>
              {col.hint && <div className="kds-hint">{col.hint}</div>}
              {list.map((o) => {
                const since = statusSince(o);
                const late = LATE_MIN[o.status] && minutesSince(since, now) > LATE_MIN[o.status];
                return (
                  <div key={o.id} className={`kds-card st-b-${o.status} ${late ? 'late' : ''} ${o.status === 'PENDING' ? 'waiting' : ''}`}>
                    <div className="kds-card-top">
                      <span className="kds-table">T{String(o.table_no).padStart(2, '0')}</span>
                      <span className="kds-no">#{o.order_no}</span>
                      <span className="kds-timer">{elapsed(since, now)}</span>
                    </div>
                    <ItemsList items={o.items} tickable={o.status === 'PREPARING'} onTick={tick} />
                    {o.customer_note && <div className="item-note">Note: {o.customer_note}</div>}
                    <div className="kds-card-foot">
                      <span className="muted small">
                        Waiter: {o.waiter_name || 'unassigned'}
                        {o.confirmed_by_name && o.status !== 'PENDING' ? ` · confirmed by ${o.confirmed_by_name}` : ''}
                      </span>
                      {o.status === 'PENDING' && <span className="small wait-tag"><Icon name="wait" size={14} /> waiter confirm</span>}
                      {o.status !== 'PENDING' && <button className="btn btn-sm btn-ghost kds-print" onClick={() => printTicket(o)} aria-label={`Print ticket for order ${o.order_no}`}>Print</button>}
                      {col.action && (
                        <button className={`btn kds-btn st-${col.action.to}`} onClick={() => move(o, col.action.to)}>{col.action.label}</button>
                      )}
                    </div>
                    {o.status === 'PENDING' && (
                      <button className="link danger small" onClick={() => setAsk({
                        title: `Reject Table ${o.table_no} order #${o.order_no}?`,
                        items: o.items,
                        text: 'The guest and the waiter will be told it cannot be made.',
                        keepLabel: 'No, keep the order',
                        confirmLabel: 'Yes, reject order',
                        reasons: ['Item out of stock', 'Kitchen closing', 'Duplicate order'],
                        needReason: true,
                        onConfirm: (reason) => api(`/orders/${o.id}/status`, { method: 'POST', token: auth.token, body: { to: 'REJECTED', reason } })
                          .then(load, (e) => push(e.message, 'error')),
                      })}>Reject</button>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
      <footer className="kds-foot">Tap the box to tick an item · when all items are ticked the order moves to Prepared automatically · red = running late</footer>
      {showStock && <StockPanel token={auth.token} push={push} onClose={() => setShowStock(false)} />}
      {ask && <ConfirmDialog {...ask} onClose={() => setAsk(null)} />}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </div>
  );
}
