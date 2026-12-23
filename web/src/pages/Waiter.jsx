import { useCallback, useEffect, useState, useRef } from 'react';
import { api, useInfo, useSocket, useToasts, useNow, clock, money, chime } from '../lib.js';
import { Toasts, SoundButton, StatusPill, TablePill, ConfirmDialog, UserMenu } from '../components.jsx';
import { BillView } from './Customer.jsx';
import { Icon, Brand, TableIcon } from '../icons.jsx';
import '../staff-theme.css'; // logo theme for the kitchen and waiter pages (after bento.css and kitchen.css)
import './waiter-board.css'; // greeting, counter tiles, accept card, item rows (over staff-theme.css)
import '../staff-mobile.css'; // phone layout for the top bar and list head

const pad2 = (n) => String(n).padStart(2, '0');
const ENDED = ['SERVED', 'REJECTED', 'CANCELLED'];
const DROPPED = ['REJECTED', 'CANCELLED'];

/** "5h 26m" / "12 min" since a time. */
function since(from, now) {
  const m = Math.max(0, Math.floor((now - new Date(from).getTime()) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`;
}

/** "Good morning" / "Good afternoon" / "Good evening" for the greeting above the title. */
function greeting(now) {
  const h = new Date(now).getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** The next thing the waiter has to do at a table: drives the chip on its card, the counters and which cards start open. */
function nextStep(s) {
  if (s.orders.some((o) => o.status === 'PENDING')) return { key: 'new', tone: 'orange', icon: 'bag', label: 'New order' };
  if (s.orders.some((o) => o.status === 'READY')) return { key: 'ready', tone: 'green', icon: 'concierge', label: 'Ready to serve' };
  if (s.bill?.status === 'ISSUED') return { key: 'pay', tone: 'amber', icon: 'wallet', label: s.upi_claimed_at ? 'Check UPI payment' : 'Awaiting payment' };
  if (s.status === 'BILL_REQUESTED') return { key: 'bill', tone: 'orange', icon: 'bill', label: 'Bill requested' };
  if (s.status === 'PAID') return { key: 'paid', tone: 'blue', icon: 'check', label: 'Paid' };
  if (s.orders.some((o) => ['ACCEPTED', 'PREPARING', 'PREPARED'].includes(o.status))) return { key: 'cooking', tone: 'sage', icon: 'pot', label: 'In the kitchen' };
  return null;
}
const OPEN_FIRST = new Set(['new', 'ready', 'pay', 'bill', 'paid']);

export default function Waiter({ auth, logout }) {
  const info = useInfo();
  const [board, setBoard] = useState({ onShift: false, sessions: [], waiting: [], currency: '₹', taxPercent: 0 });
  const [updatedAt, setUpdatedAt] = useState(null);
  const [opened, setOpened] = useState({}); // table cards opened or closed by hand
  const { toasts, push, dismiss } = useToasts();
  const [ask, setAsk] = useState(null); // open "are you sure?" dialog
  const now = useNow(5000);

  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!auth) return;
    const mine = ++seq.current;
    try {
      const b = await api('/waiter/board', { token: auth.token });
      if (mine === seq.current) { setBoard(b); setUpdatedAt(Date.now()); }
    } catch (e) {
      if (e.status === 401) logout();
      else push(e.message, 'error');
    }
  }, [auth, logout, push]);
  useEffect(() => { load(); }, [load]);

  const connected = useSocket(auth ? { token: auth.token } : null, (name, p) => {
    if (name === 'auth_error') { logout(); return; }
    const alerts = {
      'table.waiting': ['new', `Table ${p.tableNo} is waiting for a waiter. Accept it to serve them.`],
      'waiter.assigned': p.reason === 'claim' ? null : ['new', `The manager gave you Table ${p.tableNo}`],
      'waiter.unassigned': ['soft', `Table ${p.tableNo} was moved to another waiter`],
      'order.created': ['new', `New order at Table ${p.tableNo}. Confirm it at the table.`],
      'order.ready': ['ready', `Table ${p.tableNo} #${p.orderNo} is READY. Pick it up.`],
      'table.bill_requested': ['new', `Table ${p.tableNo} requested the bill`],
      'table.call_waiter': ['new', `Table ${p.tableNo} is calling you`],
      'table.upi_paid': ['ready', `Table ${p.tableNo} says they paid ${money(p.amount, board.currency)} by UPI. Check your UPI app, then tap UPI.`],
      alert: ['soft', p?.text],
    }[name];
    if (alerts) {
      chime(alerts[0]);
      push(alerts[1], name === 'alert' ? 'warn' : 'info', 9000);
    }
    load();
  });

  async function call(path, body, okText) {
    try {
      await api(path, { method: 'POST', token: auth.token, body });
      if (okText) push(okText, 'ok');
      load();
      return true;
    } catch (e) {
      push(e.message, 'error', 8000);
      load();
      return false;
    }
  }

  // first waiter to accept a waiting table serves it until the guests leave
  async function accept(s) {
    if (await call(`/sessions/${s.id}/claim`, null, `Table ${s.table_no} is yours. You serve it until the guests leave.`)) {
      setOpened((m) => ({ ...m, [s.id]: true }));
    }
  }


  const isWaiter = auth.user.role === 'WAITER';
  const cur = board.currency;
  const tables = board.sessions.map((s) => ({ s, step: nextStep(s) }));
  const waiting = isWaiter ? board.waiting || [] : [];
  const countOrders = (status) => board.sessions.reduce((n, s) => n + s.orders.filter((o) => o.status === status).length, 0);
  const tiles = [
    { key: 'new', tone: 'orange', icon: 'bag', n: countOrders('PENDING'), label: 'New order' },
    { key: 'ready', tone: 'green', icon: 'concierge', n: countOrders('READY'), label: 'Ready to serve' },
    { key: 'bill', tone: 'orange', icon: 'bill', n: board.sessions.filter((s) => s.status === 'BILL_REQUESTED' && !s.bill).length, label: 'Bill requested' },
  ];

  // a counter tile opens the first table that needs that step and scrolls to it
  function jump(key) {
    const hit = tables.find((t) => t.step?.key === key);
    if (!hit) return;
    setOpened((m) => ({ ...m, [hit.s.id]: true }));
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => document.getElementById(`tbl-${hit.s.id}`)?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' }));
  }

  return (
    <div className="waiter">
      <header className="w-top bar-dark">
        <Brand name={info.restaurantName} className="w-logo" />
        <span className="grow" />
        {!connected && <span className="live-pill off">Offline</span>}
        <SoundButton />
        <UserMenu user={auth.user} onLogout={logout} />
      </header>

      <main className="w-main">
        <div className="w-intro">
          <span className="w-hello">{greeting(now)}, {String(auth.user.name || '').split(' ')[0]}</span>
          <h1>{isWaiter ? 'My Tables' : 'All Tables'}</h1>
          <p>{isWaiter ? 'Manage orders, service and bills for your tables.' : 'Every open table in the restaurant, with its waiter.'}</p>
        </div>

        {isWaiter && (
          <div className={`w-shift ${board.onShift ? 'on' : 'off'}`}>
            <span className="w-shift-state"><i aria-hidden="true" />{board.onShift ? 'On shift' : 'Off shift'}</span>
            <span className="w-shift-since">
              {board.onShift
                ? (board.shiftSince ? `Since ${clock(board.shiftSince)} (${since(board.shiftSince, now)})` : 'You can accept new tables')
                : 'Clock in to accept new tables'}
            </span>
            {board.onShift
              ? <button type="button" className="btn btn-primary" onClick={() => call('/shifts/clock-out', null, 'Clocked out')}><Icon name="logout" size={18} />Clock out</button>
              : <button type="button" className="btn btn-primary" onClick={() => call('/shifts/clock-in', null, 'Clocked in. You can now accept new tables.')}><Icon name="login" size={18} />Clock in</button>}
          </div>
        )}

        <div className="w-stats">
          {tiles.map((t) => (
            <button type="button" key={t.key} className={`w-stat ${t.tone} ${t.n ? '' : 'zero'}`} onClick={() => jump(t.key)} disabled={!t.n}
              aria-label={`${t.n} ${t.label.toLowerCase()}${t.n ? ': show the table' : ''}`}>
              <Icon name={t.icon} size={26} strokeWidth={1.7} /><b>{t.n}</b><span>{t.label}</span>{t.n > 0 && <Icon name="arrow" size={18} className="w-stat-go" />}
            </button>
          ))}
        </div>

        {waiting.length > 0 && (
          <>
            <div className="w-listhead">
              <h2>Accept a table <span>({waiting.length})</span></h2>
            </div>
            <div className="w-list w-waiting">
              {waiting.map((s) => (
                <section key={s.id} className="w-table open is-new" aria-label={`Table ${s.table_no} is waiting for a waiter`}>
                  <div className="w-table-h">
                    <div className="w-table-head">
                      <span className="w-table-ico" aria-hidden="true"><TableIcon size={30} /></span>
                      <span className="w-table-id">
                        <span className="w-table-no">Table {pad2(s.table_no)}</span>
                        <span className="w-table-meta">
                          <span><Icon name="clock" size={14} />Waiting {since(s.opened_at, now)}</span>
                          <span><Icon name="bag" size={14} />{s.orders.length} order{s.orders.length === 1 ? '' : 's'}</span>
                        </span>
                      </span>
                      <span className="w-chip orange"><Icon name="bell" size={16} />No waiter yet</span>
                    </div>
                  </div>
                  <div className="w-table-body">
                    <ul className="w-items">
                      {s.orders.flatMap((o) => o.items).map((i) => (
                        <li key={i.id}>
                          <span className="w-item-name">{i.name}</span>
                          <span className="w-item-qty">{i.qty}×</span>
                          <span className="w-item-amt">{money(Number(i.unitPrice) * Number(i.qty), cur)}</span>
                        </li>
                      ))}
                    </ul>
                    <button type="button" className="btn btn-warn btn-lg w-ack" disabled={!board.onShift}
                      title={board.onShift ? '' : 'Clock in to accept tables'} onClick={() => accept(s)}>
                      <Icon name="concierge" size={20} />{board.onShift ? 'Accept order' : 'Clock in to accept'}
                    </button>
                    <small className="w-accept-note">The waiter who accepts serves this table until the guests leave.</small>
                  </div>
                </section>
              ))}
            </div>
          </>
        )}

        <div className="w-listhead">
          <h2>{isWaiter ? 'Your tables' : 'Open tables'} <span>({board.sessions.length})</span></h2>
          <button type="button" className="w-refresh" onClick={load} aria-label="Refresh tables">
            {updatedAt ? `Last updated ${clock(updatedAt)}` : 'Refresh'}<Icon name="refresh" size={17} />
          </button>
        </div>

        {!board.sessions.length && (
          <div className="w-empty"><TableIcon size={36} /><p>{isWaiter ? 'You have no tables right now.' : 'No open tables right now.'}</p>
            <small>{isWaiter ? 'Accept a waiting table above. New tables appear there automatically.' : 'New tables appear here automatically.'}</small></div>
        )}

        <div className="w-list">
          {tables.map(({ s, step }) => {
            const open = opened[s.id] ?? OPEN_FIRST.has(step?.key);
            const activeOrders = s.orders.filter((o) => !ENDED.includes(o.status));
            const billable = s.orders.some((o) => !DROPPED.includes(o.status));
            return (
              <section key={s.id} id={`tbl-${s.id}`} className={`w-table ${open ? 'open' : ''} ${step ? `is-${step.key}` : ''}`}>
                <h3 className="w-table-h">
                  <button type="button" className="w-table-head" aria-expanded={open} aria-controls={`tbl-body-${s.id}`}
                    onClick={() => setOpened((m) => ({ ...m, [s.id]: !open }))}>
                    <span className="w-table-ico" aria-hidden="true"><TableIcon size={30} /></span>
                    <span className="w-table-id">
                      <span className="w-table-no">Table {pad2(s.table_no)}</span>
                      <span className="w-table-meta">
                        <span><Icon name="clock" size={14} />{clock(s.opened_at)}</span>
                        {!isWaiter && <span><Icon name="person" size={14} />{s.waiter_name || 'Unassigned'}</span>}
                      </span>
                    </span>
                    {step ? <span className={`w-chip ${step.tone}`}><Icon name={step.icon} size={16} />{step.label}</span> : <TablePill status={s.status} />}
                    <Icon name="down" size={20} className="w-caret" />
                  </button>
                </h3>

                {open && (
                  <div className="w-table-body" id={`tbl-body-${s.id}`}>
                    {s.orders.map((o) => (
                      <div key={o.id} className={`w-order st-${o.status}`}>
                        <div className="w-order-head">
                          <span className="w-order-title">Order #{o.order_no}<small>{clock(o.created_at)}</small></span>
                          <StatusPill status={o.status} small />
                        </div>
                        <ul className="w-items">
                          {o.items.map((i) => (
                            <li key={i.id}>
                              <span className="w-item-name">
                                {i.name}
                                {i.options?.length ? <small>{i.options.map((x) => x.label).join(' · ')}</small> : null}
                                {i.note ? <small className="note">“{i.note}”</small> : null}
                              </span>
                              <span className="w-item-qty">{i.qty}×</span>
                              <span className="w-item-amt">{money(Number(i.unitPrice) * Number(i.qty), cur)}</span>
                            </li>
                          ))}
                        </ul>
                        {o.customer_note && <p className="w-order-note"><Icon name="file" size={16} /><span>{o.customer_note}</span></p>}
                        <div className="w-order-total"><span>Order total</span><b>{money(o.subtotal, cur)}</b></div>
                        {o.status === 'PENDING' && (
                          <div className="w-order-actions">
                            <button type="button" className="btn btn-primary btn-lg" onClick={() => call(`/orders/${o.id}/confirm`, null, `#${o.order_no} confirmed and sent to the kitchen`)}>
                              <Icon name="concierge" size={20} />Confirm order
                            </button>
                            <button type="button" className="btn btn-ghost" onClick={() => setAsk({
                              title: `Cancel Table ${s.table_no} order #${o.order_no}?`,
                              items: o.items,
                              text: 'Only cancel if the guest asked for it. This cannot be undone.',
                              keepLabel: 'No, keep the order',
                              confirmLabel: 'Yes, cancel order',
                              reasons: ['Guest changed their mind', 'Ordered by mistake', 'Duplicate order'],
                              onConfirm: (r) => call(`/orders/${o.id}/status`, { to: 'CANCELLED', reason: r || 'Cancelled by waiter' }, `#${o.order_no} cancelled`),
                            })}>Cancel</button>
                          </div>
                        )}
                        {o.status === 'READY' && (
                          <button type="button" className="btn btn-ok btn-lg" onClick={() => call(`/orders/${o.id}/serve`, null, `#${o.order_no} served`)}>
                            <Icon name="serve" size={20} />Mark as served
                          </button>
                        )}
                      </div>
                    ))}

                    {/* ---- billing ---- */}
                    <div className="w-bill">
                      {s.status === 'BILL_REQUESTED' && !s.bill && <div className="banner banner-info"><Icon name="bill" size={18} />The guests asked for the bill</div>}
                      {s.bill && <BillView bill={s.bill} orders={s.orders} cur={cur} taxPercent={board.taxPercent} details={board.details || {}} restaurantName={board.restaurantName} tableNo={s.table_no} waiterName={s.waiter_name} />}

                      {['ACTIVE', 'BILL_REQUESTED'].includes(s.status) && !s.bill && billable && (
                        <button type="button" className="btn btn-primary btn-lg" disabled={activeOrders.length > 0}
                          title={activeOrders.length ? 'Serve or cancel all orders first' : ''}
                          onClick={() => call(`/sessions/${s.id}/bill`, null, 'Bill generated. It is also on the customer\'s phone.')}>
                          <Icon name="receipt" size={20} />Give bill{activeOrders.length ? ` (${activeOrders.length} order${activeOrders.length > 1 ? 's' : ''} not served yet)` : ''}
                        </button>
                      )}
                      {s.status === 'BILL_REQUESTED' && (
                        <button type="button" className="btn btn-ghost" onClick={() => call(`/sessions/${s.id}/unlock`, null, 'Ordering re-opened for this table')}>Guests want more: unlock ordering</button>
                      )}
                      {s.bill && s.bill.status === 'ISSUED' && s.upi_claimed_at && (
                        <div className="banner banner-info upi-claim"><Icon name="ring" size={18} />Guests say they paid {money(s.bill.total, cur)} by UPI at {clock(s.upi_claimed_at)}. Check the money arrived in your UPI app, then tap UPI.</div>
                      )}
                      {s.bill && s.bill.status === 'ISSUED' && (
                        <div className="pay">
                          <span className="pay-label">Payment received: <b>{money(s.bill.total, cur)}</b></span>
                          <div className="pay-btns">
                            {[['cash', 'Cash', 'cash'], ['upi', 'UPI', 'mobile'], ['card', 'Card', 'card']].map(([m, label, icon]) => (
                              <button type="button" key={m} className={`btn btn-ok ${m === 'upi' && s.upi_claimed_at ? 'pulse' : ''}`}
                                onClick={() => call(`/sessions/${s.id}/payment`, { method: m }, `Payment recorded (${label})`)}>
                                <Icon name={icon} size={18} />{label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {(s.status === 'PAID' || !billable) && (
                        <button type="button" className="btn btn-dark btn-lg" onClick={() => call(`/sessions/${s.id}/close`, null, `Table ${s.table_no} closed (inactive)`)}>
                          <Icon name="check" size={20} />Close table (make inactive)
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </main>
      {ask && <ConfirmDialog {...ask} onClose={() => setAsk(null)} />}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </div>
  );
}
