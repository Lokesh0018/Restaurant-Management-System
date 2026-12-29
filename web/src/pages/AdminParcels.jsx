// Parcels (takeaway): the admin opens a parcel for the person collecting it, adds dishes (straight to the kitchen),
// marks them served when handed over, and bills it: PDF, print, kitchen slip, payment, close. No table, no waiter.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, money } from '../lib.js';
import { Icon, PageHead, Empty, ymd } from './AdminCharts.jsx';
import { AddItemsDialog } from './AdminTableOrder.jsx';
import { BillDialog } from './AdminBills.jsx';
import { BillDiscountDialog } from './AdminBillDiscount.jsx';
import { unservedSlip } from '../receiptPdf.js';
import { printKitchen } from '../printing.js'; // straight to the kitchen printer through the print agent
import './admin-bills.css';
import './admin-parcels.css';

const ACTIVE = ['PENDING', 'ACCEPTED', 'PREPARING', 'PREPARED', 'READY'];
const DEAD = ['REJECTED', 'CANCELLED'];
const LINE_EDITABLE = ['PENDING', 'ACCEPTED', 'PREPARING'];
const STEP = { PENDING: 'New', ACCEPTED: 'In kitchen', PREPARING: 'Cooking', PREPARED: 'Cooked', READY: 'Ready', SERVED: 'Handed over', REJECTED: 'Rejected', CANCELLED: 'Cancelled' };
const clock = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const mins = (d, now) => Math.max(0, Math.round((now - new Date(d)) / 60000));

/** Where a parcel is, in one word, plus its tone for the badge. */
function stage(p) {
  const live = p.orders.filter((o) => !DEAD.includes(o.status));
  if (p.closed_at) return ['Done', 'done'];
  if (p.bill?.status === 'PAID') return ['Paid', 'paid'];
  if (p.bill) return ['Bill ready', 'bill'];
  if (!live.length) return ['No dishes yet', 'empty'];
  const open = live.filter((o) => ACTIVE.includes(o.status));
  if (!open.length) return ['Handed over', 'bill'];
  if (open.every((o) => o.status === 'READY')) return ['Ready to hand over', 'ready'];
  if (open.some((o) => ['PREPARING', 'PREPARED'].includes(o.status))) return ['Cooking', 'cook'];
  return ['In kitchen', 'cook'];
}
const amountOf = (p) => (p.bill ? Math.round(Number(p.bill.total))
  : p.orders.filter((o) => !DEAD.includes(o.status)).reduce((n, o) => n + Number(o.subtotal), 0));

function ParcelForm({ initial, onClose, onSave, title, saveLabel }) {
  const [name, setName] = useState(initial?.customer_name || '');
  const [phone, setPhone] = useState(initial?.customer_phone || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal adm-modal adm-parcel-form" aria-labelledby="adm-parcel-form-h" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await onSave({ name: name.trim(), phone: phone.trim() });
        setBusy(false);
        if (ok) onClose();
      }}>
        <div className="adm-modal-head">
          <div><h2 id="adm-parcel-form-h">{title}</h2><p className="muted small">Who collects it. Both are optional; the name prints on the bill and the kitchen ticket.</p></div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button>
        </div>
        <label className="adm-parcel-field"><span>Customer name</span>
          <span className="adm-parcel-input"><Icon name="person" size={18} /><input value={name} maxLength={80} autoFocus autoComplete="off" onChange={(e) => setName(e.target.value)} placeholder="e.g. Ravi" /></span>
        </label>
        <label className="adm-parcel-field"><span>Phone <span className="muted">(optional)</span></span>
          <span className="adm-parcel-input"><Icon name="phone" size={18} /><input value={phone} maxLength={20} inputMode="tel" autoComplete="off" onChange={(e) => setPhone(e.target.value)} placeholder="e.g. 98765 43210" /></span>
        </label>
        <div className="row gap end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : saveLabel}</button>
        </div>
      </form>
    </div>,
    document.querySelector('.admin') || document.body,
  );
}

function ParcelDetail({ p, cur, now, run, setAsk, onAdd, onBill, onEdit, token, push }) {
  const [disc, setDisc] = useState(false);
  const m = (n) => money(n, cur);
  const live = p.orders.filter((o) => !DEAD.includes(o.status));
  const open = live.filter((o) => ACTIVE.includes(o.status));
  const [label, tone] = stage(p);
  const canAdd = !p.closed_at && p.bill?.status !== 'PAID';
  function serve(o) {
    const go = () => run(`/orders/${o.id}/serve`, null, (r) => (r?.billed ? `Order #${o.order_no} handed over · bill #${r.billNo} made` : `Order #${o.order_no} handed over`), 'POST')
      .then((r) => { if (r?.billed) onBill(); });
    if (o.status === 'READY') return go();
    setAsk({
      title: `Hand over order #${o.order_no}?`,
      text: `The kitchen has not marked it ready yet (${STEP[o.status]}). It is marked cooked and handed over, and leaves the kitchen screen.`,
      keepLabel: 'Not yet', confirmLabel: 'Yes, hand over', onConfirm: go,
    });
  }
  return (
    <section className="adm-card adm-parcel-detail" aria-labelledby="adm-parcel-h">
      <header className="adm-parcel-dhead">
        <div>
          <h2 id="adm-parcel-h">Parcel #{p.parcel_no}</h2>
          <p className="muted small">{p.customer_name || 'No name'}{p.customer_phone ? ` · ${p.customer_phone}` : ''} · opened {clock(p.opened_at)}</p>
        </div>
        <span className={`adm-parcel-stage ${tone}`}><i />{label}</span>
      </header>
      {!p.closed_at && <button type="button" className="btn btn-sm btn-ghost adm-outline adm-parcel-edit" onClick={onEdit}><Icon name="edit" size={16} />Edit name / phone</button>}

      {!live.length ? <p className="muted adm-parcel-none">No dishes yet. Add what they are taking away.</p> : (
        <ol className="adm-parcel-orders">
          {live.map((o) => (
            <li key={o.id}>
              <div className="adm-parcel-ohead">
                <b>Order #{o.order_no}</b>
                <span className={`adm-parcel-step s-${o.status.toLowerCase()}`}>{STEP[o.status]}</span>
                <span className="muted small">{ACTIVE.includes(o.status) ? `${mins(o.created_at, now)} min` : clock(o.served_at || o.created_at)}</span>
              </div>
              <ul>
                {o.items.map((i) => (
                  <li key={i.id}>
                    <span><b>{i.qty} ×</b> {i.name}{i.note ? <small>“{i.note}”</small> : null}</span>
                    <span className="adm-parcel-amt">{m(Number(i.unitPrice) * i.qty)}</span>
                    {LINE_EDITABLE.includes(o.status) && !p.bill && (
                      <button type="button" className="icon-btn adm-parcel-rm" aria-label={`Remove ${i.name}`} onClick={() => setAsk({
                        title: `Remove ${i.name}?`, text: 'The kitchen sees the change straight away.',
                        keepLabel: 'Keep it', confirmLabel: 'Yes, remove',
                        onConfirm: () => run(`/admin/order-items/${i.id}`, null, `${i.name} removed`, 'DELETE'),
                      })}><Icon name="trash" size={16} /></button>
                    )}
                  </li>
                ))}
              </ul>
              {ACTIVE.includes(o.status) && (
                <button type="button" className={`btn btn-sm ${o.status === 'READY' ? 'btn-primary' : 'btn-ghost adm-outline'} adm-parcel-serve`} onClick={() => serve(o)}>
                  <Icon name="serve" size={17} />{o.status === 'READY' ? 'Hand over' : 'Mark handed over'}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}

      {open.length > 0 && (
        <button type="button" className="btn btn-sm btn-ghost adm-outline adm-parcel-kslip" title="Parcel number and the dishes not handed over yet, no prices: prints on the kitchen printer"
          onClick={() => printKitchen(unservedSlip({ parcelNo: p.parcel_no, customer: [p.customer_name, p.customer_phone].filter(Boolean).join(' · '), orders: p.orders }), { token, push })}>
          <Icon name="chef" size={16} />Kitchen slip · not handed over ({open.reduce((n, o) => n + o.items.reduce((a, i) => a + Number(i.qty), 0), 0)})
        </button>
      )}

      <div className="adm-parcel-total"><span>{p.bill ? 'Bill total' : 'So far'}</span><b>{m(amountOf(p))}</b></div>

      <div className="adm-parcel-actions">
        {disc && (
          <BillDiscountDialog sessionId={p.id} token={token} cur={cur} onClose={() => setDisc(false)}
            onSubmit={(body) => run(`/sessions/${p.id}/bill`, body, 'Bill made', 'POST').then((r) => { if (r) onBill(); return r; })} />
        )}
        {canAdd && <button type="button" className="btn btn-ghost adm-outline" onClick={onAdd}><Icon name="plus" size={18} />Add items</button>}
        {!p.closed_at && !p.bill && live.length > 0 && !open.length && (
          <button type="button" className="btn btn-primary" onClick={() => setDisc(true)}>
            <Icon name="receipt" size={18} />Generate bill
          </button>
        )}
        {p.bill && <button type="button" className="btn btn-primary" onClick={onBill}><Icon name="receipt" size={18} />{p.bill.status === 'PAID' ? 'View bill' : 'Bill & payment'}</button>}
        {!p.closed_at && p.bill?.status === 'PAID' && (
          <button type="button" className="btn btn-ghost adm-outline" onClick={() => setAsk({
            title: `Close parcel #${p.parcel_no}?`, text: 'Paid and handed over: it moves to Done. The bill stays in Bills and the reports.',
            keepLabel: 'Not yet', confirmLabel: 'Yes, close parcel',
            onConfirm: () => run(`/sessions/${p.id}/close`, null, `Parcel #${p.parcel_no} closed`),
          })}><Icon name="check" size={18} />Close parcel</button>
        )}
        {!p.closed_at && !live.length && (
          <button type="button" className="btn btn-ghost adm-outline adm-parcel-drop" onClick={() => setAsk({
            title: `Cancel parcel #${p.parcel_no}?`, text: 'It has no dishes, so nothing is billed.',
            keepLabel: 'Keep it', confirmLabel: 'Yes, cancel parcel',
            onConfirm: () => run(`/admin/parcels/${p.id}`, null, `Parcel #${p.parcel_no} cancelled`, 'DELETE'),
          })}><Icon name="x" size={18} />Cancel parcel</button>
        )}
        {open.length > 0 && <p className="muted small adm-parcel-hint"><Icon name="info" size={15} />Hand over every order to make the bill. Handing over the last one makes it automatically.</p>}
      </div>
    </section>
  );
}

export function ParcelsTab({ token, cur, push, setAsk, refreshKey, role }) {
  const [view, setView] = useState('open'); // open | done
  const [day, setDay] = useState(() => ymd(new Date()));
  const [res, setRes] = useState(null);
  const [sel, setSel] = useState(null);
  const [form, setForm] = useState(null); // 'new' | 'edit'
  const [adding, setAdding] = useState(null); // parcel
  const [billFor, setBillFor] = useState(null); // session id
  const [now, setNow] = useState(Date.now());
  const load = useCallback(async () => {
    try {
      setRes(await api(`/admin/parcels?day=${view === 'done' ? day : ymd(new Date())}`, { token }));
    } catch (e) {
      push(e.message, 'error');
    }
  }, [token, push, view, day]);
  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => {
    const t = setInterval(() => { setNow(Date.now()); load(); }, 20000);
    return () => clearInterval(t);
  }, [load]);

  async function run(path, body, okText, method = 'POST') {
    try {
      const r = await api(path, { method, token, body });
      if (okText) push(typeof okText === 'function' ? okText(r) : okText, 'ok');
      await load();
      return r || true;
    } catch (e) {
      push(e.message, 'error', 9000);
      await load();
      return null;
    }
  }

  const all = res?.parcels || [];
  const openList = all.filter((p) => !p.closed_at);
  const doneList = all.filter((p) => p.closed_at);
  const list = view === 'open' ? openList : doneList;
  const current = all.find((p) => p.id === sel) || null;
  const stats = useMemo(() => {
    const billed = all.filter((p) => p.bill);
    return {
      open: openList.length,
      ready: openList.filter((p) => stage(p)[1] === 'ready').length,
      due: openList.filter((p) => p.bill && p.bill.status !== 'PAID').length,
      collected: billed.filter((p) => p.bill.status === 'PAID').reduce((n, p) => n + Math.round(Number(p.bill.total)), 0),
    };
  }, [all, openList]);
  const m = (n) => money(n, cur);

  return (
    <div className="adm-parcels">
      <PageHead title="Parcels" sub="Takeaway orders: add dishes, hand them over and bill the person collecting.">
        <button type="button" className="btn btn-primary adm-parcel-new" onClick={() => setForm('new')}><Icon name="plus" size={19} />New parcel</button>
      </PageHead>

      <div className="adm-bills-kpis">
        <div><span><Icon name="bag" size={18} />Open parcels</span><b>{stats.open}</b></div>
        <div className={stats.ready ? 'good' : ''}><span><Icon name="serve" size={18} />Ready to hand over</span><b>{stats.ready}</b></div>
        <div className={stats.due ? 'warn' : ''}><span><Icon name="clock" size={18} />Waiting for payment</span><b>{stats.due}</b></div>
        <div><span><Icon name="tick" size={18} />Collected {view === 'done' && day !== res?.today ? 'that day' : 'today'}</span><b>{m(stats.collected)}</b></div>
      </div>

      <div className="adm-filterbar adm-bills-filters">
        <div className="adm-bills-seg" role="group" aria-label="Which parcels">
          <button type="button" aria-pressed={view === 'open'} onClick={() => setView('open')}>Open<b>{openList.length}</b></button>
          <button type="button" aria-pressed={view === 'done'} onClick={() => setView('done')}>Done<b>{view === 'done' ? doneList.length : '·'}</b></button>
        </div>
        {view === 'done' && (
          <span className="adm-bills-dates"><label><span className="sr-only">Day</span>
            <input type="date" value={day} max={ymd(new Date())} onChange={(e) => e.target.value && setDay(e.target.value)} /></label></span>
        )}
      </div>

      <div className={`adm-parcels-body ${current ? 'has-detail' : ''}`}>
        <section className="adm-parcels-list" aria-label={view === 'open' ? 'Open parcels' : 'Done parcels'}>
          {!res ? <div className="adm-loading" aria-busy="true"><span className="skel skel-chart" /></div>
            : !list.length ? (
              <Empty icon="bag" text={view === 'open' ? 'No open parcels. Start one when someone orders to take away.' : 'No parcels were finished on this day.'}>
                {view === 'open' && <button type="button" className="btn btn-primary" onClick={() => setForm('new')}><Icon name="plus" size={18} />New parcel</button>}
              </Empty>
            ) : (
              <ul className="adm-parcel-grid">
                {list.map((p) => {
                  const [label, tone] = stage(p);
                  const n = p.orders.filter((o) => !DEAD.includes(o.status)).reduce((k, o) => k + o.items.reduce((a, i) => a + i.qty, 0), 0);
                  return (
                    <li key={p.id}>
                      <button type="button" className={`adm-parcel-card t-${tone} ${sel === p.id ? 'on' : ''}`} aria-pressed={sel === p.id} onClick={() => setSel(sel === p.id ? null : p.id)}>
                        <span className="adm-parcel-no"><small>Parcel</small>#{p.parcel_no}</span>
                        <span className="adm-parcel-who">{p.customer_name || 'No name'}{p.customer_phone && <small>{p.customer_phone}</small>}</span>
                        <span className={`adm-parcel-stage ${tone}`}><i />{label}</span>
                        <span className="adm-parcel-foot"><span><Icon name="clock" size={15} />{clock(p.opened_at)}{!p.closed_at && ` · ${mins(p.opened_at, now)} min`}</span><span>{n} item{n === 1 ? '' : 's'} · <b>{m(amountOf(p))}</b></span></span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
        </section>
        {current && (
          <ParcelDetail p={current} cur={cur} now={now} run={run} setAsk={setAsk}
            onAdd={() => setAdding(current)} onBill={() => setBillFor(current.id)} onEdit={() => setForm('edit')} token={token} push={push} />
        )}
      </div>

      {form && (
        <ParcelForm initial={form === 'edit' ? current : null} title={form === 'edit' ? `Parcel #${current?.parcel_no}` : 'New parcel'}
          saveLabel={form === 'edit' ? 'Save' : 'Next: add dishes'} onClose={() => setForm(null)}
          onSave={async (body) => {
            if (form === 'edit') return !!(await run(`/admin/parcels/${current.id}`, body, 'Saved', 'PATCH'));
            const p = await run('/admin/parcels', body, null);
            if (!p) return false;
            setView('open');
            setSel(p.id);
            setAdding(p);
            return true;
          }} />
      )}
      {adding && (
        <AddItemsDialog title={`Add items · Parcel #${adding.parcel_no}${adding.customer_name ? ` · ${adding.customer_name}` : ''}`} token={token} cur={cur}
          onClose={() => setAdding(null)}
          onSend={(body) => run(`/admin/parcels/${adding.id}/orders`, body, `Parcel #${adding.parcel_no}: sent to the kitchen`).then((r) => !!r)} />
      )}
      {billFor && <BillDialog sessionId={billFor} token={token} cur={cur} printer={res?.printer} push={push} setAsk={setAsk} role={role}
        onClose={() => setBillFor(null)} onChanged={load} />}
    </div>
  );
}
