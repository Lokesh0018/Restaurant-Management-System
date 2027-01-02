// Bills: every bill made, by day, with what was collected and what is still due. Open one to see it as the guest
// does (the same card as the Settings preview), download a PDF, print it, record the payment or close the table.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, money } from '../lib.js';
import { Icon, PageHead, Empty, ymd, daysAgo } from './AdminCharts.jsx';
import { downloadReceiptPdf, kitchenSlipFromReceipt } from '../receiptPdf.js';
import { printBill, printKitchen } from '../printing.js'; // straight to the bill / kitchen printer through the print agent
import { BillDiscountDialog } from './AdminBillDiscount.jsx';
import { PaymentForm, payLabel } from './AdminPay.jsx';
import { BillItemsDialog, BillDateDialog } from './AdminBillEdit.jsx';
import payQrUrl from '../assets/pay-qr.png';
import billLogoUrl from '../assets/bill-logo.webp';
import './admin-settings.css';
import './admin-bills.css';

const when = (d) => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The bill as guests see it: dark header with the logo, details, dishes, tax and total (Settings preview look). */
export function BillCard({ r, cur }) {
  const R = r.restaurant || {};
  const m = (n) => money(n, cur);
  const paid = r.status === 'PAID';
  return (
    <article className="adm-st-bill adm-billcard" aria-label={`Bill ${r.billNo}, ${r.place || `Table ${r.tableNo}`}`}>
      <div className="adm-st-bill-top">
        <BillLogo name={R.name} />
        {R.tagline && <p className="adm-st-tag">{R.tagline}</p>}
      </div>
      <div className="adm-st-bill-body">
        <b className="adm-st-bill-name">{R.name}</b>
        {R.address && <p>{R.address}</p>}
        {R.phone && <p>Phone {R.phone}</p>}
        {(R.gstin || R.fssai) && <p className="adm-st-ids">{R.gstin && <span>GSTIN {R.gstin}</span>}{R.fssai && <span>FSSAI {R.fssai}</span>}</p>}
        <div className="adm-billcard-meta">
          <div><b>Bill #{r.billNo}</b><b>{r.place || `Table ${r.tableNo}`}</b></div>
          {r.isParcel && (r.customerName || r.customerPhone) && <div><span>For {[r.customerName, r.customerPhone].filter(Boolean).join(' · ')}</span></div>}
          <div><span>{r.issuedAt}</span></div>
        </div>
        <ul className="adm-billcard-lines" aria-label="Dishes">
          {r.lines.map((l) => (
            <li key={`${l.name}-${l.rate}`}><span>{l.name}<small>{l.qty} × {m(l.rate)}</small></span><b>{m(l.amount)}</b></li>
          ))}
        </ul>
        <dl>
          <div><dt>Food</dt><dd>{m(r.subtotal)}</dd></div>
          {r.offerDiscount > 0 && <div><dt>{r.offerText || 'Offer'}</dt><dd>−{m(r.offerDiscount)}</dd></div>}
          {r.extraDiscount > 0 && <div><dt>{r.extraLabel || 'Discount'}</dt><dd>−{m(r.extraDiscount)}</dd></div>}
          <div><dt>GST {r.taxPercent}%{r.taxable != null ? ` on ${m(r.taxable)}` : ''}</dt><dd>{m(r.tax)}</dd></div>
          <div className="tot"><dt>Total</dt><dd>{m(r.total)}</dd></div>
        </dl>
        <PayQr />
        <ThanksNote />
      </div>
    </article>
  );
}

/** The black Euphoria Fine Dine logo at the top of every bill (on a white header, so it prints cleanly). */
export function BillLogo({ name }) {
  return <img className="adm-st-bill-logo" src={billLogoUrl} width={1200} height={254} alt={name || 'Euphoria Fine Dine'} decoding="async" />;
}

/** The restaurant's UPI (PhonePe) QR, printed after the bill's items and total so guests can scan and pay. */
export function PayQr() {
  return (
    <div className="adm-bill-payqr">
      <img src={payQrUrl} alt="UPI QR code to pay this bill" width="160" height="154" />
      <b>Scan &amp; pay</b>
      <span>PhonePe, Google Pay, Paytm or any UPI app</span>
    </div>
  );
}

/** The thank-you note at the foot of every bill. */
export function ThanksNote() {
  return (
    <p className="adm-bill-thanks">
      <span className="smile" aria-hidden="true">😊</span>
      <b>Thank You!</b>
      <span>Visit Again</span>
    </p>
  );
}

/** One bill in a pop-up with everything that can be done to it. onChanged refreshes the list behind it. */
export function BillDialog({ sessionId, token, cur, printer, onClose, onChanged, push, setAsk, role }) {
  const owner = role === 'SUPER_ADMIN'; // the super admin can change, un-pay or delete any bill, even a closed table's
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [paying, setPaying] = useState(false);
  const [disc, setDisc] = useState(false);
  const [ownerDisc, setOwnerDisc] = useState(false);
  const [ownerPay, setOwnerPay] = useState(false);
  const [ownerItems, setOwnerItems] = useState(false);
  const [ownerDate, setOwnerDate] = useState(false);
  const load = useCallback(() => api(`/sessions/${sessionId}/receipt`, { token }).then(setR).catch((e) => setError(e.message)), [sessionId, token]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function act(key, path, body, okText) {
    setBusy(key);
    try {
      await api(path, { method: 'POST', token, body });
      push(okText, 'ok');
      await load();
      onChanged?.();
      return true;
    } catch (e) {
      push(e.message, 'error', 9000);
      return false;
    } finally {
      setBusy('');
    }
  }
  // super admin actions (routes/super.js): any HTTP method, same toasts and refresh as act()
  async function ownerAct(key, method, path, body, okText) {
    setBusy(key);
    try {
      await api(`/super/bills/${sessionId}${path}`, { method, token, body });
      push(okText, 'ok');
      onChanged?.();
      if (method !== 'DELETE') await load();
      return true;
    } catch (e) {
      push(e.message, 'error', 9000);
      return false;
    } finally {
      setBusy('');
    }
  }
  const open = r?.tableOpen;
  return createPortal(
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal adm-modal adm-billdlg" role="dialog" aria-modal="true" aria-labelledby="adm-billdlg-h">
        <div className="adm-modal-head">
          <h2 id="adm-billdlg-h">{r ? `Bill #${r.billNo}` : 'Bill'}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button>
        </div>
        <div className="adm-billdlg-body">
          {error && <p className="banner banner-error">{error}</p>}
          {!r && !error && <div className="adm-billcard skel" aria-busy="true" />}
          {r && <BillCard r={r} cur={cur} />}
        </div>
        {r && (
          <div className="adm-billdlg-actions">
            <div className="adm-billdlg-row">
              <button type="button" className="btn btn-ghost adm-outline" onClick={() => downloadReceiptPdf(r)}><Icon name="download" size={17} />PDF</button>
              <button type="button" className="btn btn-ghost adm-outline" onClick={() => printBill(sessionId, r, { token, push, cur })} title="Prints on the bill printer"><Icon name="printer" size={17} />Print</button>
              <button type="button" className="btn btn-ghost adm-outline" onClick={() => printKitchen(kitchenSlipFromReceipt(r), { token, push })} title="Table and dishes only, no prices: prints on the kitchen printer"><Icon name="chef" size={17} />Kitchen slip</button>
              {r.status === 'ISSUED' && open && (
                <button type="button" className="btn btn-ghost adm-outline" disabled={busy === 'upd'} title="Recalculate after more food was served"
                  onClick={() => act('upd', `/sessions/${sessionId}/bill`, null, 'Bill updated')}><Icon name="refresh" size={17} />Update</button>
              )}
              {r.status === 'ISSUED' && open && (
                <button type="button" className="btn btn-ghost adm-outline" onClick={() => setDisc(true)} title="Give or change a discount on this bill">
                  <Icon name="tag" size={17} />{r.extraDiscount > 0 ? 'Change discount' : 'Discount'}
                </button>
              )}
              {disc && (
                <BillDiscountDialog sessionId={sessionId} token={token} cur={cur} editing onClose={() => setDisc(false)}
                  onSubmit={(body) => act('disc', `/sessions/${sessionId}/bill`, body, 'Bill updated')} />
              )}
            </div>
            {r.status === 'ISSUED' && open && !paying && (
              <button type="button" className="btn btn-primary adm-billdlg-main" onClick={() => setPaying(true)}><Icon name="tick" size={18} />Mark as paid · {money(r.total, cur)}</button>
            )}
            {paying && (
              <PaymentForm total={r.total} cur={cur} busy={busy === 'pay'} submitLabel="Confirm payment" onCancel={() => setPaying(false)}
                onSubmit={async (body) => { if (await act('pay', `/sessions/${sessionId}/payment`, body, `Bill #${r.billNo} marked as paid`)) setPaying(false); }} />
            )}
            {r.status === 'PAID' && open && (
              <button type="button" className="btn btn-primary adm-billdlg-main" disabled={busy === 'close'} onClick={() => setAsk({
                title: r.isParcel ? `Close ${r.place}?` : `Close Table ${r.tableNo}?`,
                text: r.isParcel ? 'The parcel is handed over and moves to done. The bill stays here and in the reports.' : 'The table becomes free for the next guests. The bill stays here and in the reports.',
                keepLabel: 'Not yet',
                confirmLabel: r.isParcel ? 'Yes, close parcel' : 'Yes, close table',
                onConfirm: () => act('close', `/sessions/${sessionId}/close`, null, r.isParcel ? `${r.place} closed` : `Table ${r.tableNo} is free again`),
              })}><Icon name="check" size={18} />{r.isParcel ? 'Close parcel' : 'Close table'}</button>
            )}
            {owner && (
              <div className="adm-billdlg-owner" role="group" aria-label="Super admin">
                <p className="adm-billdlg-owner-head"><Icon name="crown" size={15} />Super admin</p>
                <div className="adm-billdlg-status">
                  <span id="adm-billdlg-st">Status</span>
                  <div className="adm-seg" role="group" aria-labelledby="adm-billdlg-st">
                    <button type="button" aria-pressed={r.status !== 'PAID'} disabled={busy === 'unpay'} onClick={() => r.status === 'PAID' && setAsk({
                      icon: 'wallet',
                      title: `Set bill #${r.billNo} to unpaid?`,
                      text: open ? 'The payment is cleared and the table waits for payment again.' : 'The payment is cleared. It leaves the sales figures until a payment is recorded again.',
                      keepLabel: 'No, keep it paid',
                      confirmLabel: 'Yes, set unpaid',
                      onConfirm: () => ownerAct('unpay', 'POST', '/status', { status: 'ISSUED' }, `Bill #${r.billNo} is unpaid`),
                    })}>Unpaid</button>
                    <button type="button" aria-pressed={r.status === 'PAID'} onClick={() => r.status !== 'PAID' && setOwnerPay(true)}>Paid</button>
                  </div>
                  {r.status === 'PAID' && r.paymentMethod && <span className="muted small">{payLabel(r, cur)}</span>}
                </div>
                {!ownerPay ? (
                  <div className="adm-billdlg-row">
                    <button type="button" className="btn btn-ghost adm-outline" onClick={() => setOwnerItems(true)}><Icon name="edit" size={17} />Edit dishes</button>
                    <button type="button" className="btn btn-ghost adm-outline" onClick={() => setOwnerDate(true)}><Icon name="calendar" size={17} />Change date</button>
                    <button type="button" className="btn btn-ghost adm-outline" onClick={() => setOwnerDisc(true)}><Icon name="tag" size={17} />Change discount</button>
                    {r.status === 'PAID' && (
                      <button type="button" className="btn btn-ghost adm-outline" onClick={() => setOwnerPay(true)}><Icon name="wallet" size={17} />Change payment</button>
                    )}
                    <button type="button" className="btn btn-ghost adm-outline danger" disabled={busy === 'del'} onClick={() => setAsk({
                      icon: 'trash',
                      title: `Delete bill #${r.billNo}?`,
                      text: `${r.place}, ${money(r.total, cur)}${r.status === 'PAID' ? ', paid' : ''}. ${open ? 'The table goes back to ordering and a new bill can be made.' : 'It leaves the bills list, sales and reports.'} This can't be undone.`,
                      keepLabel: 'No, keep it',
                      confirmLabel: 'Yes, delete bill',
                      onConfirm: async () => { if (await ownerAct('del', 'DELETE', '', null, `Bill #${r.billNo} deleted`)) onClose(); },
                    })}><Icon name="trash" size={17} />Delete bill</button>
                  </div>
                ) : (
                  <PaymentForm total={r.total} cur={cur} busy={busy === 'opay'} submitLabel={r.status === 'PAID' ? 'Save payment' : 'Confirm payment'}
                    initialMethod={r.paymentMethod && r.paymentMethod !== 'split' ? r.paymentMethod : 'cash'} onCancel={() => setOwnerPay(false)}
                    onSubmit={async (body) => { if (await ownerAct('opay', 'POST', '/payment', body, `Payment of bill #${r.billNo} saved`)) setOwnerPay(false); }} />
                )}
                {ownerItems && (
                  <BillItemsDialog sessionId={sessionId} token={token} cur={cur} onClose={() => setOwnerItems(false)}
                    onSubmit={(body) => ownerAct('oitems', 'PUT', '/items', body, `Dishes on bill #${r.billNo} updated`)} />
                )}
                {ownerDate && (
                  <BillDateDialog bill={r} onClose={() => setOwnerDate(false)}
                    onSubmit={(body) => ownerAct('odate', 'PATCH', '/date', body, `Bill #${r.billNo} moved to ${new Date(body.issuedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`)} />
                )}
                {ownerDisc && (
                  <BillDiscountDialog sessionId={sessionId} token={token} cur={cur} editing previewPath={`/super/bills/${sessionId}/preview`}
                    onClose={() => setOwnerDisc(false)}
                    onSubmit={(body) => ownerAct('odisc', 'PATCH', '', body, `Bill #${r.billNo} updated`)} />
                )}
              </div>
            )}
            {!open && <p className="muted small adm-billdlg-note"><Icon name="info" size={15} />{r.isParcel ? 'Parcel closed' : 'Table closed'}: {owner ? 'only the super admin can change this bill.' : 'this bill can be viewed and printed only.'}</p>}
          </div>
        )}
      </div>
    </div>,
    document.querySelector('.admin') || document.body,
  );
}

const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['custom', 'Pick dates']];
const rangeFor = (k) => {
  const today = ymd(new Date());
  if (k === 'yesterday') { const y = daysAgo(1); return { from: y, to: y }; }
  if (k === '7d') return { from: daysAgo(6), to: today };
  if (k === '30d') return { from: daysAgo(29), to: today };
  return { from: today, to: today };
};

export function BillsTab({ token, cur, push, setAsk, refreshKey, role }) {
  // opens on the last 7 days, so yesterday's bills are in view the morning after
  const [range, setRange] = useState('7d');
  const [dates, setDates] = useState(rangeFor('7d'));
  const [status, setStatus] = useState('all');
  const [query, setQuery] = useState('');
  const [res, setRes] = useState(null);
  const [open, setOpen] = useState(null); // session id
  const load = useCallback(async () => {
    try {
      setRes(await api(`/admin/bills?from=${dates.from}&to=${dates.to}`, { token }));
    } catch (e) {
      push(e.message, 'error');
    }
  }, [dates, token, push]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const bills = res?.bills || [];
  const q = query.trim().toLowerCase().replace(/^#/, '');
  const shown = bills.filter((b) => (status === 'all' || (status === 'paid' ? b.status === 'PAID' : b.status !== 'PAID'))
    && (!q || String(b.bill_no).includes(q) || (b.kind === 'parcel' ? `parcel ${b.parcel_no} ${(b.customer_name || '').toLowerCase()} ${b.customer_phone || ''}`.includes(q) : (`table ${b.table_no}`.includes(q) || String(b.table_no) === q)) || (b.issued_by || '').toLowerCase().includes(q)));
  const sum = useMemo(() => {
    const paid = bills.filter((b) => b.status === 'PAID');
    const due = bills.filter((b) => b.status !== 'PAID');
    const total = (l) => l.reduce((n, b) => n + Math.round(Number(b.total)), 0); // the bill rounds to whole rupees
    return { count: bills.length, paid: total(paid), paidN: paid.length, due: total(due), dueN: due.length, avg: bills.length ? total(bills) / bills.length : 0 };
  }, [bills]);
  const m = (n) => money(n, cur);

  return (
    <div className="adm-bills">
      <PageHead title="Bills" sub="Every bill made, what was collected and what is still due." />
      <div className="adm-filterbar adm-bills-filters">
        <label className="adm-select with-ico"><Icon name="calendar" size={18} /><span className="sr-only">Period</span>
          <select value={range} onChange={(e) => { setRange(e.target.value); if (e.target.value !== 'custom') setDates(rangeFor(e.target.value)); }}>
            {RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        {range === 'custom' && (
          <span className="adm-bills-dates">
            <label><span className="sr-only">From</span><input type="date" value={dates.from} max={dates.to} onChange={(e) => e.target.value && setDates((d) => ({ ...d, from: e.target.value }))} /></label>
            <span aria-hidden="true">–</span>
            <label><span className="sr-only">To</span><input type="date" value={dates.to} min={dates.from} onChange={(e) => e.target.value && setDates((d) => ({ ...d, to: e.target.value }))} /></label>
          </span>
        )}
        <div className="adm-bills-seg" role="group" aria-label="Payment status">
          {[['all', 'All', sum.count], ['due', 'Unpaid', sum.dueN], ['paid', 'Paid', sum.paidN]].map(([k, l, n]) => (
            <button key={k} type="button" aria-pressed={status === k} onClick={() => setStatus(k)}>{l}<b>{n}</b></button>
          ))}
        </div>
        <label className="adm-bills-search"><Icon name="search" size={18} /><span className="sr-only">Search bills</span>
          <input type="search" placeholder="Bill no., table, parcel or staff" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      <div className="adm-bills-kpis">
        <div><span><Icon name="receipt" size={18} />Bills</span><b>{sum.count}</b></div>
        <div><span><Icon name="tick" size={18} />Collected</span><b>{m(sum.paid)}</b></div>
        <div className={sum.due ? 'warn' : ''}><span><Icon name="clock" size={18} />Unpaid</span><b>{m(sum.due)}</b></div>
        <div><span><Icon name="chart" size={18} />Average bill</span><b>{m(sum.avg)}</b></div>
      </div>

      <section className="adm-card adm-bills-card" aria-label="Bills">
        {!res ? <div className="adm-loading" aria-busy="true"><span className="skel skel-chart" /></div>
          : !shown.length ? (
            <Empty icon="receipt" text={bills.length ? 'No bills match these filters.' : `No bills ${(RANGES.find(([k]) => k === range)?.[1] || 'in this period').toLowerCase().replace(/^pick dates$/, 'in these dates')}.`}>
              {!bills.length && range !== '30d' && (
                <button type="button" className="btn btn-ghost adm-outline" onClick={() => { setRange('30d'); setDates(rangeFor('30d')); }}>Show last 30 days</button>
              )}
            </Empty>
          )
            : (
              <table className="adm-bills-table">
                <thead><tr><th scope="col">Bill</th><th scope="col">Table</th><th scope="col">Issued</th><th scope="col" className="num">Items</th><th scope="col" className="num">Total</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {shown.map((b) => (
                    <tr key={b.id} onClick={() => setOpen(b.session_id)}>
                      <td><b>#{b.bill_no}</b>{b.issued_by && <small>by {b.issued_by}</small>}</td>
                      <td>{b.kind === 'parcel' ? <>Parcel #{b.parcel_no}{b.customer_name && <small>{b.customer_name}</small>}</> : `Table ${b.table_no}`}</td>
                      <td>{when(b.issued_at)}</td>
                      <td className="num">{Number(b.items)}</td>
                      <td className="num"><b>{m(Math.round(Number(b.total)))}</b>{Number(b.discount) > 0 && <small>−{m(b.discount)} {Number(b.extra_discount) > 0 ? 'discount' : 'offer'}</small>}</td>
                      <td>
                        <span className={`adm-bill-status ${b.status === 'PAID' ? 'paid' : 'due'}`}>
                          <i />{b.status === 'PAID' ? `Paid${payLabel(b, cur) ? ` · ${payLabel(b, cur)}` : ''}` : 'Unpaid'}
                        </span>
                        {b.status === 'PAID' && b.paid_at && <small>{when(b.paid_at)}</small>}
                      </td>
                      <td className="adm-bills-go">
                        <button type="button" className="btn btn-sm btn-ghost adm-outline" onClick={(e) => { e.stopPropagation(); setOpen(b.session_id); }}
                          aria-label={`Open bill ${b.bill_no}, ${b.kind === 'parcel' ? `Parcel ${b.parcel_no}` : `Table ${b.table_no}`}`}>View<Icon name="chevron" size={16} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
      </section>
      {open && <BillDialog sessionId={open} token={token} cur={cur} printer={res?.printer} push={push} setAsk={setAsk} role={role}
        onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}
