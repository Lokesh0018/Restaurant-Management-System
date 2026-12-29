// Expenses: what the restaurant spends (stock, salaries, rent, power, gas, repairs…). Add, edit and remove entries;
// Reports subtracts them from sales to show the money left.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, money } from '../lib.js';
import { Icon, PageHead, Panel, Empty, plural, ymd, daysAgo } from './AdminCharts.jsx';
import './admin-bills.css';
import './admin-expenses.css';

// key -> [label, icon, colour]; colours are the report palette, one per category
export const EXPENSE_CATS = {
  ingredients: ['Groceries & ingredients', 'cart', '#e0914a'],
  salaries: ['Staff salaries', 'users', '#4f7fbf'],
  rent: ['Rent', 'store', '#8a6fb8'],
  utilities: ['Electricity & water', 'zap', '#d4a514'],
  gas: ['Gas & fuel', 'fuel', '#c8553d'],
  maintenance: ['Repairs & maintenance', 'wrench', '#5f8f8b'],
  packaging: ['Packaging', 'stock', '#1d7744'],
  marketing: ['Marketing', 'megaphone', '#b0548f'],
  other: ['Other', 'more', '#9a9f94'],
};
export const catInfo = (k) => EXPENSE_CATS[k] || [k, 'wallet', '#9a9f94'];
const METHODS = [['cash', 'Cash', 'cash'], ['upi', 'UPI', 'mobile'], ['card', 'Card', 'card'], ['bank', 'Bank', 'bank']];
const METHOD_NAME = Object.fromEntries(METHODS.map(([k, l]) => [k, l]));

const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month'], ['custom', 'Pick dates']];
const rangeFor = (k) => {
  const today = ymd(new Date());
  if (k === 'yesterday') { const y = daysAgo(1); return { from: y, to: y }; }
  if (k === '7d') return { from: daysAgo(6), to: today };
  if (k === '30d') return { from: daysAgo(29), to: today };
  if (k === 'month') return { from: today.slice(0, 8) + '01', to: today };
  return { from: today, to: today };
};
const dayText = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' });
const daysIn = ({ from, to }) => Math.round((new Date(to) - new Date(from)) / 86400000) + 1;

export function ExpensesTab({ token, cur, push, setAsk, me }) {
  const canChange = ['ADMIN', 'SUPER_ADMIN'].includes(me?.role); // managers add and view; the server checks too
  const [range, setRange] = useState('month');
  const [dates, setDates] = useState(rangeFor('month'));
  const [cat, setCat] = useState('all');
  const [query, setQuery] = useState('');
  const [res, setRes] = useState(null);
  const [editing, setEditing] = useState(null); // null | {} (new) | expense

  const load = useCallback(async () => {
    try {
      setRes(await api(`/admin/expenses?from=${dates.from}&to=${dates.to}`, { token }));
    } catch (e) {
      push(e.message, 'error');
    }
  }, [dates, token, push]);
  useEffect(() => { load(); }, [load]);

  const all = res?.expenses || [];
  const q = query.trim().toLowerCase();
  const shown = all.filter((e) => (cat === 'all' || e.category === cat)
    && (!q || [e.paid_to, e.paid_by, e.note, catInfo(e.category)[0], METHOD_NAME[e.method], e.created_by].some((s) => String(s || '').toLowerCase().includes(q))));
  const m = (n) => money(n, cur);

  const sum = useMemo(() => {
    const total = all.reduce((n, e) => n + e.amount, 0);
    const byCat = Object.keys(EXPENSE_CATS)
      .map((k) => ({ key: k, amount: all.filter((e) => e.category === k).reduce((n, e) => n + e.amount, 0), n: all.filter((e) => e.category === k).length }))
      .filter((c) => c.n).sort((a, b) => b.amount - a.amount);
    return { total, count: all.length, perDay: total / daysIn(dates), byCat, top: byCat[0] };
  }, [all, dates]);
  const shownTotal = shown.reduce((n, e) => n + e.amount, 0);

  const remove = (e) => setAsk({
    icon: 'trash',
    title: `Remove this expense?`,
    text: `${catInfo(e.category)[0]}, ${m(e.amount)} on ${dayText(e.spent_on)}${e.paid_to ? ` to ${e.paid_to}` : ''}. It leaves the reports too.`,
    keepLabel: 'No, keep it',
    confirmLabel: 'Yes, remove',
    onConfirm: async () => {
      try {
        await api(`/admin/expenses/${e.id}`, { method: 'DELETE', token });
        push('Expense removed', 'ok');
        await load();
      } catch (err) {
        push(err.message, 'error');
      }
    },
  });

  return (
    <div className="adm-bills adm-exp">
      <PageHead title="Expenses" sub="Everything the restaurant spends: stock, salaries, rent, bills and repairs. Reports subtract it from sales.">
        <button type="button" className="btn btn-primary btn-big" onClick={() => setEditing({})}><Icon name="plus" size={20} />Add expense</button>
      </PageHead>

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
        <label className="adm-select with-ico"><Icon name="layers" size={18} /><span className="sr-only">Category</span>
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="all">All categories</option>
            {Object.entries(EXPENSE_CATS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="adm-bills-search"><Icon name="search" size={18} /><span className="sr-only">Search expenses</span>
          <input type="search" placeholder="Paid to, paid by or note" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      <div className="adm-bills-kpis">
        <div><span><Icon name="wallet" size={18} />Total spent</span><b>{m(sum.total)}</b></div>
        <div><span><Icon name="receipt" size={18} />Entries</span><b>{sum.count}</b></div>
        <div><span><Icon name="calendar" size={18} />Per day</span><b>{m(Math.round(sum.perDay))}</b></div>
        <div><span><Icon name={sum.top ? catInfo(sum.top.key)[1] : 'chart'} size={18} />Biggest cost</span>
          <b className="adm-exp-top">{sum.top ? catInfo(sum.top.key)[0] : '–'}</b></div>
      </div>

      <div className="adm-exp-grid">
        <section className="adm-card adm-bills-card" aria-label="Expenses">
          {!res ? <div className="adm-loading" aria-busy="true"><span className="skel skel-chart" /></div>
            : !shown.length ? (
              <Empty icon="wallet" text={all.length ? 'No expenses match these filters.' : 'No expenses in this period yet.'}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing({})}><Icon name="plus" size={17} />Add expense</button>
              </Empty>
            ) : (
              <table className="adm-bills-table adm-exp-table">
                <thead><tr><th scope="col">Date</th><th scope="col">Category</th><th scope="col">Details</th><th scope="col">Paid by</th><th scope="col" className="num">Amount</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {shown.map((e) => {
                    const [label, icon, color] = catInfo(e.category);
                    return (
                      <tr key={e.id} className={canChange ? '' : 'locked'} onClick={canChange ? () => setEditing(e) : undefined}>
                        <td className="nowrap">{dayText(e.spent_on)}</td>
                        <td><span className="adm-exp-cat" style={{ '--c': color }}><Icon name={icon} size={16} />{label}</span></td>
                        <td className="adm-exp-detail">
                          {e.paid_to ? <b>{e.paid_to}</b> : <span className="muted">No payee</span>}
                          {e.note && <small>{e.note}</small>}
                          {e.created_by && <small className="muted">Added by {e.created_by}{e.updated_by && e.updated_by !== e.created_by ? `, edited by ${e.updated_by}` : ''}</small>}
                        </td>
                        <td className="adm-exp-detail">{e.paid_by ? <b>{e.paid_by}</b> : <span className="muted">–</span>}<small>{METHOD_NAME[e.method] || e.method}</small></td>
                        <td className="num"><b>{m(e.amount)}</b></td>
                        <td className="adm-exp-acts" onClick={(ev) => ev.stopPropagation()}>
                          {canChange ? (
                            <>
                              <button type="button" className="icon-btn adm-icon-btn adm-wr-icon" title="Edit" aria-label={`Edit ${label}, ${m(e.amount)}`} onClick={() => setEditing(e)}><Icon name="edit" size={17} /></button>
                              <button type="button" className="icon-btn adm-icon-btn adm-wr-icon danger" title="Remove" aria-label={`Remove ${label}, ${m(e.amount)}`} onClick={() => remove(e)}><Icon name="trash" size={17} /></button>
                            </>
                          ) : (
                            <span className="adm-exp-lock" title="Only an admin can edit or remove an expense" aria-label="Only an admin can edit or remove this expense"><Icon name="lock" size={16} /></span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {(cat !== 'all' || q) && (
                  <tfoot><tr><td colSpan={4}>{plural(shown.length, 'entry', 'entries')} shown</td><td className="num"><b>{m(shownTotal)}</b></td><td /></tr></tfoot>
                )}
              </table>
            )}
        </section>

        <Panel title="By category" sub="Tap one to list only those." className="adm-exp-cats-card">
          {!sum.byCat.length ? <Empty icon="chart" text="Nothing spent in this period." /> : (
            <ul className="adm-exp-bars">
              {sum.byCat.map((c) => {
                const [label, icon, color] = catInfo(c.key);
                const share = sum.total ? c.amount / sum.total : 0;
                return (
                  <li key={c.key}>
                    <button type="button" aria-pressed={cat === c.key} onClick={() => setCat(cat === c.key ? 'all' : c.key)}
                      aria-label={`${label}: ${m(c.amount)}, ${Math.round(share * 100)}% of spending. ${cat === c.key ? 'Show all' : 'Show only these'}`}>
                      <span className="adm-exp-bar-top">
                        <span className="adm-exp-bar-name"><Icon name={icon} size={16} />{label}</span>
                        <b>{m(c.amount)}</b>
                      </span>
                      <span className="adm-exp-bar" aria-hidden="true"><i style={{ width: `${Math.max(2, share * 100)}%`, background: color }} /></span>
                      <small>{Math.round(share * 100)}% · {plural(c.n, 'entry', 'entries')}</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      {editing && (
        <ExpenseDialog item={editing} token={token} cur={cur} me={me}
          payers={[...new Set([me?.name, ...all.map((e) => e.paid_by)].filter(Boolean))]} onClose={() => setEditing(null)}
          onSaved={async (text) => { setEditing(null); push(text, 'ok'); await load(); }} />
      )}
    </div>
  );
}

/** Add or edit one expense: amount and date first, then what it was for, how and by whom it was paid. */
function ExpenseDialog({ item, token, cur, me, payers, onClose, onSaved }) {
  const isNew = !item.id;
  const [f, setF] = useState({
    amount: item.amount != null ? String(item.amount) : '',
    spentOn: item.spent_on || ymd(new Date()),
    category: item.category || '',
    method: item.method || 'cash',
    paidBy: item.paid_by || '',
    paidTo: item.paid_to || '',
    note: item.note || '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tried, setTried] = useState(false);
  const amountRef = useRef(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  useEffect(() => {
    amountRef.current?.focus();
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const amount = Number(f.amount);
  const badAmount = tried && !(amount > 0);
  const badCat = tried && !f.category;
  const today = ymd(new Date());
  const quickDays = [[today, 'Today'], [daysAgo(1), 'Yesterday']];
  const [catLabel, catIcon, catColor] = f.category ? catInfo(f.category) : ['Pick a category', 'layers', '#9a9f94'];

  async function save(e) {
    e.preventDefault();
    setTried(true);
    setError('');
    if (!(amount > 0)) { amountRef.current?.focus(); return; }
    if (!f.category) { document.getElementById('adm-exp-cat-0')?.focus(); return; }
    setBusy(true);
    try {
      const body = { amount, spentOn: f.spentOn, category: f.category, method: f.method, paidBy: f.paidBy, paidTo: f.paidTo, note: f.note };
      await api(isNew ? '/admin/expenses' : `/admin/expenses/${item.id}`, { method: isNew ? 'POST' : 'PATCH', token, body });
      await onSaved(isNew ? `Expense of ${money(amount, cur)} added` : 'Expense updated');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return createPortal(
    <div className="modal-bg adm-xd-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="adm-xd" role="dialog" aria-modal="true" aria-labelledby="adm-xd-h" onSubmit={save} noValidate>
        <header className="adm-xd-head">
          <span className="adm-xd-badge" aria-hidden="true"><Icon name={isNew ? 'plus' : 'edit'} size={20} /></span>
          <div>
            <h2 id="adm-xd-h">{isNew ? 'Add expense' : 'Edit expense'}</h2>
            <p>{isNew ? 'Record money spent. It shows in Reports against sales.' : `Added by ${item.created_by || 'staff'}${item.updated_by ? `, last edited by ${item.updated_by}` : ''}.`}</p>
          </div>
          <button type="button" className="icon-btn adm-xd-close" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button>
        </header>

        <div className="adm-xd-body">
          <section className={`adm-xd-hero${badAmount ? ' bad' : ''}`} style={{ '--c': catColor }}>
            <label htmlFor="adm-xd-amount" className="adm-xd-label">Amount spent</label>
            <div className="adm-xd-amount">
              <span aria-hidden="true">{cur}</span>
              <input id="adm-xd-amount" ref={amountRef} inputMode="decimal" placeholder="0" autoComplete="off" value={f.amount}
                aria-invalid={badAmount || undefined} aria-describedby={badAmount ? 'adm-xd-amount-err' : undefined}
                onChange={(e) => setF((x) => ({ ...x, amount: e.target.value.replace(/[^\d.]/g, '') }))} />
            </div>
            {badAmount && <p id="adm-xd-amount-err" className="adm-xd-err"><Icon name="alert" size={15} />Enter the amount spent.</p>}
            <div className="adm-xd-date">
              <div className="adm-xd-chips" role="group" aria-label="Quick date">
                {quickDays.map(([d, l]) => (
                  <button key={d} type="button" aria-pressed={f.spentOn === d} onClick={() => setF((x) => ({ ...x, spentOn: d }))}>{l}</button>
                ))}
              </div>
              <label className="adm-xd-datefield"><Icon name="calendar" size={17} /><span className="sr-only">Date of the expense</span>
                <input type="date" value={f.spentOn} max={today} onChange={(e) => e.target.value && set('spentOn')(e)} />
              </label>
            </div>
          </section>

          <fieldset className="adm-xd-sec">
            <legend className="adm-xd-label">Category {badCat && <span className="adm-xd-err inline"><Icon name="alert" size={15} />Pick one</span>}</legend>
            <div className="adm-xd-cats" role="radiogroup" aria-label="Category" aria-invalid={badCat || undefined}>
              {Object.entries(EXPENSE_CATS).map(([k, [l, ic, color]], i) => (
                <button key={k} id={`adm-xd-cat-${i}`} type="button" role="radio" aria-checked={f.category === k} className={f.category === k ? 'on' : ''}
                  style={{ '--c': color }} onClick={() => setF((x) => ({ ...x, category: k }))}>
                  <span className="adm-xd-cat-ico" aria-hidden="true"><Icon name={ic} size={19} /></span>
                  <span className="adm-xd-cat-name">{l}</span>
                  <span className="adm-xd-cat-tick" aria-hidden="true"><Icon name="tick" size={13} /></span>
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="adm-xd-sec">
            <legend className="adm-xd-label">Payment method</legend>
            <div className="adm-xd-methods" role="radiogroup" aria-label="Payment method">
              {METHODS.map(([k, l, ic]) => (
                <button key={k} type="button" role="radio" aria-checked={f.method === k} className={f.method === k ? 'on' : ''} onClick={() => setF((x) => ({ ...x, method: k }))}>
                  <Icon name={ic} size={18} />{l}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="adm-xd-two">
            <label className="adm-xd-sec"><span className="adm-xd-label">Paid by</span>
              <span className="adm-xd-input"><Icon name="person" size={18} />
                <input value={f.paidBy} maxLength={100} list="adm-xd-payers" placeholder="Who paid, e.g. Owner" onChange={set('paidBy')} />
              </span>
              <datalist id="adm-xd-payers">{payers.map((p) => <option key={p} value={p} />)}</datalist>
            </label>
            <label className="adm-xd-sec"><span className="adm-xd-label">Paid to <em>optional</em></span>
              <span className="adm-xd-input"><Icon name="store" size={18} />
                <input value={f.paidTo} maxLength={100} placeholder="Shop or person paid" onChange={set('paidTo')} />
              </span>
            </label>
          </div>

          <label className="adm-xd-sec"><span className="adm-xd-label">Note <em>optional</em></span>
            <textarea className="adm-xd-note" rows={2} value={f.note} maxLength={300} placeholder="What it was for, bill or invoice number…" onChange={set('note')} />
            <small className="adm-xd-count">{f.note.length}/300</small>
          </label>

          {error && <p className="banner banner-error" role="alert">{error}</p>}
        </div>

        <footer className="adm-xd-foot">
          <p className="adm-xd-sum" aria-live="polite">
            <span className="adm-xd-sum-ico" style={{ '--c': catColor }} aria-hidden="true"><Icon name={catIcon} size={16} /></span>
            <span><b>{amount > 0 ? money(amount, cur) : money(0, cur)}</b><small>{catLabel} · {METHOD_NAME[f.method]}{f.paidBy ? ` · by ${f.paidBy}` : ''}</small></span>
          </p>
          <div className="adm-xd-btns">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={busy}><Icon name="check" size={18} />{busy ? 'Saving…' : isNew ? 'Add expense' : 'Save changes'}</button>
          </div>
        </footer>
      </form>
    </div>,
    document.querySelector('.admin') || document.body,
  );
}
