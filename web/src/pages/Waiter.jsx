import { useCallback, useEffect, useState, useRef } from 'react';
import { api, useInfo, useSocket, useStaffAuth, useToasts, useNow, elapsed, clock, money, chime } from '../lib.js';
import { StaffLogin, Toasts, SoundButton, StatusPill, TablePill, ItemsList, ConfirmDialog } from '../components.jsx';
import { BillView } from './Customer.jsx';
import { Icon, Brand } from '../icons.jsx';

export default function Waiter() {
  const { auth, login, logout } = useStaffAuth('waiter');
  const info = useInfo();
  const [board, setBoard] = useState({ onShift: false, sessions: [], currency: '₹', taxPercent: 0 });
  const { toasts, push, dismiss } = useToasts();
  const [ask, setAsk] = useState(null); // open "are you sure?" dialog
  const now = useNow(5000);

  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!auth) return;
    const mine = ++seq.current;
    try {
      const b = await api('/waiter/board', { token: auth.token });
      if (mine === seq.current) setBoard(b);
    } catch (e) {
      if (e.status === 401) logout();
      else push(e.message, 'error');
    }
  }, [auth, logout, push]);
  useEffect(() => { load(); }, [load]);

  const connected = useSocket(auth ? { token: auth.token } : null, (name, p) => {
    if (name === 'auth_error') { logout(); return; }
    const alerts = {
      'waiter.assigned': ['new', `🆕 Table ${p.tableNo} is yours. Please acknowledge.`],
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
    } catch (e) {
      push(e.message, 'error', 8000);
      load();
    }
  }

  if (!auth) return <StaffLogin title="Waiter App" icon="serve" roles={['WAITER', 'MANAGER', 'ADMIN']} onLogin={login} />;

  const isWaiter = auth.user.role === 'WAITER';
  const cur = board.currency;
  return (
    <div className="waiter">
      <header className="w-head">
        <div>
          <h1 className="sr-only">{info.restaurantName} Waiter app</h1>
          <Brand name={info.restaurantName} className="head-brand" />
          <span className="w-name"><Icon name="user" size={15} />{auth.user.name}</span>
          {!connected && <span className="live-pill off">{'Offline'}</span>}
        </div>
        <div className="row gap">
          <SoundButton />
          {isWaiter && (board.onShift
            ? <button className="btn btn-ghost" onClick={() => call('/shifts/clock-out', null, 'Clocked out. Your tables were handed over.')}>Clock out</button>
            : <button className="btn btn-primary" onClick={() => call('/shifts/clock-in', null, 'Clocked in. New tables will be assigned to you.')}>Clock in</button>)}
          <button className="btn btn-ghost" onClick={logout}>Log out</button>
        </div>
      </header>

      {isWaiter && !board.onShift && <div className="banner banner-warn">You are clocked out, so no tables will be assigned to you. Tap “Clock in” to start your shift.</div>}
      {!board.sessions.length && <p className="muted center pad">No open tables right now. New tables appear here automatically.</p>}

      {board.sessions.map((s) => {
        const needAck = isWaiter && s.assignment && !s.assignment.acknowledged_at && s.assignment.waiter_id === auth.user.id;
        const activeOrders = s.orders.filter((o) => !['SERVED', 'REJECTED', 'CANCELLED'].includes(o.status));
        const billable = s.orders.some((o) => !['REJECTED', 'CANCELLED'].includes(o.status));
        return (
          <section key={s.id} className={`card w-table tb-border-${s.status}`}>
            <div className="row between">
              <h2>Table {s.table_no} <span className="muted small">· Section {s.section_name}</span></h2>
              <TablePill status={s.status} />
            </div>
            <div className="muted small">
              Opened {clock(s.opened_at)} ({elapsed(s.opened_at, now)} ago){!isWaiter && ` · ${s.waiter_name || 'unassigned'}`}
            </div>

            {needAck && (
              <button className="btn btn-warn btn-lg" onClick={() => call(`/assignments/${s.assignment.id}/ack`, null, `Table ${s.table_no} acknowledged`)}>
                New table! Tap to acknowledge
              </button>
            )}

            {s.orders.map((o) => (
              <div key={o.id} className={`w-order st-b-${o.status}`}>
                <div className="row between">
                  <span><strong>#{o.order_no}</strong> <span className="muted small">{clock(o.created_at)}</span></span>
                  <StatusPill status={o.status} small />
                </div>
                <ItemsList items={o.items} />
                {o.customer_note && <div className="item-note">Note: {o.customer_note}</div>}
                {o.status === 'PENDING' && (
                  <div className="row gap">
                    <button className="btn btn-primary grow" onClick={() => call(`/orders/${o.id}/confirm`, null, `#${o.order_no} confirmed and sent to the kitchen`)}>
                      Confirm order · send to kitchen
                    </button>
                    <button className="btn btn-ghost" onClick={() => setAsk({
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
                  <button className="btn btn-ok btn-lg" onClick={() => call(`/orders/${o.id}/serve`, null, `#${o.order_no} served`)}>Mark served</button>
                )}
              </div>
            ))}

            {/* ---- billing ---- */}
            <div className="w-bill">
              {s.status === 'BILL_REQUESTED' && !s.bill && <div className="banner banner-info"><Icon name="bill" size={18} /> Customer requested the bill</div>}
              {s.bill && <BillView bill={s.bill} orders={s.orders} cur={cur} taxPercent={board.taxPercent} details={board.details || {}} restaurantName={board.restaurantName} tableNo={s.table_no} waiterName={s.waiter_name} />}

              {['ACTIVE', 'BILL_REQUESTED'].includes(s.status) && !s.bill && billable && (
                <button className="btn btn-primary" disabled={activeOrders.length > 0}
                  title={activeOrders.length ? 'Serve or cancel all orders first' : ''}
                  onClick={() => call(`/sessions/${s.id}/bill`, null, 'Bill generated. It is also on the customer\'s phone.')}>
                  Give bill{activeOrders.length ? ` (${activeOrders.length} order${activeOrders.length > 1 ? 's' : ''} not served yet)` : ''}
                </button>
              )}
              {s.status === 'BILL_REQUESTED' && (
                <button className="btn btn-ghost" onClick={() => call(`/sessions/${s.id}/unlock`, null, 'Ordering re-opened for this table')}>Guests want more: unlock ordering</button>
              )}
              {s.bill && s.bill.status === 'ISSUED' && s.upi_claimed_at && (
                <div className="banner banner-info upi-claim"><Icon name="ring" size={18} /> Guests say they paid {money(s.bill.total, cur)} by UPI at {clock(s.upi_claimed_at)}. Check the money arrived in your UPI app, then tap UPI.</div>
              )}
              {s.bill && s.bill.status === 'ISSUED' && (
                <div className="pay">
                  <span>Payment received ({money(s.bill.total, cur)}):</span>
                  {['cash', 'upi', 'card'].map((m) => (
                    <button key={m} className={`btn btn-ok ${m === 'upi' && s.upi_claimed_at ? 'pulse' : ''}`} onClick={() => call(`/sessions/${s.id}/payment`, { method: m }, `Payment recorded (${m})`)}>{m.toUpperCase()}</button>
                  ))}
                </div>
              )}
              {(s.status === 'PAID' || !billable) && (
                <button className="btn btn-dark btn-lg" onClick={() => call(`/sessions/${s.id}/close`, null, `Table ${s.table_no} closed (inactive)`)}>
                  Close table (make inactive)
                </button>
              )}
            </div>
          </section>
        );
      })}
      {ask && <ConfirmDialog {...ask} onClose={() => setAsk(null)} />}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </div>
  );
}
