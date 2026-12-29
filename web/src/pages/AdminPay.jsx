// Recording a payment: the whole bill by one method, or split across several (part cash, part UPI, part card).
import { useState } from 'react';
import { money } from '../lib.js';
import { Icon } from './AdminCharts.jsx';
import './admin-pay.css';

export const PAY_METHODS = [['cash', 'Cash', 'cash'], ['upi', 'UPI', 'mobile'], ['card', 'Card', 'card']];
const NAME = { cash: 'Cash', upi: 'UPI', card: 'Card' };
const MAX_PARTS = 6;
const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };

/** "Cash" / "Cash ₹500 + UPI ₹300" for a paid bill (snake_case rows or the camelCase receipt). */
export function payLabel(b, cur) {
  const split = b?.payment_split || b?.paymentSplit;
  if (Array.isArray(split) && split.length) return split.map((p) => `${NAME[p.method] || p.method} ${money(p.amount, cur)}`).join(' + ');
  const m = b?.payment_method || b?.paymentMethod;
  return m ? NAME[m] || String(m).toUpperCase() : '';
}

const blank = (method) => ({ method, amount: '', ref: '', touched: false });

export function PaymentForm({ total, cur, initialMethod = 'cash', busy = false, onCancel, onSubmit, submitLabel = 'Mark as paid', className = '' }) {
  const due = Math.round(Number(total) || 0); // guests pay the rounded total printed on the bill
  const [mode, setMode] = useState('one');
  const [method, setMethod] = useState(initialMethod);
  const [ref, setRef] = useState('');
  const [parts, setParts] = useState(() => [blank('cash'), blank(initialMethod === 'cash' ? 'upi' : initialMethod)]);

  const assigned = r2(parts.reduce((n, p) => n + num(p.amount), 0));
  const left = r2(due - assigned);
  const ready = mode === 'one' || (left === 0 && parts.every((p) => num(p.amount) > 0));

  function setAmount(i, value) {
    setParts((ps) => {
      const next = ps.map((p, j) => (j === i ? { ...p, amount: value, touched: true } : p));
      // with two parts, the one not typed in yet takes the rest of the bill
      if (next.length === 2) {
        const o = 1 - i;
        if (!next[o].touched) { const rest = r2(due - num(value)); next[o] = { ...next[o], amount: rest > 0 ? String(rest) : '' }; }
      }
      return next;
    });
  }
  const setPart = (i, patch) => setParts((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const fillRest = (i) => setPart(i, { amount: String(r2(num(parts[i].amount) + left)), touched: true });
  const addPart = () => setParts((ps) => {
    const used = new Set(ps.map((p) => p.method));
    return [...ps, { ...blank(PAY_METHODS.find(([k]) => !used.has(k))?.[0] || 'cash'), amount: left > 0 ? String(left) : '' }];
  });
  const removePart = (i) => setParts((ps) => ps.filter((_, j) => j !== i));

  async function submit(e) {
    e.preventDefault();
    if (!ready || busy) return;
    if (mode === 'one') return onSubmit({ method, ref: method !== 'cash' ? ref.trim() || undefined : undefined });
    return onSubmit({ splits: parts.map((p) => ({ method: p.method, amount: r2(num(p.amount)), ref: p.method !== 'cash' ? p.ref.trim() || undefined : undefined })) });
  }

  return (
    <form className={`adm-payform ${className}`} onSubmit={submit}>
      <div className="adm-pay-mode" role="radiogroup" aria-label="How the guests pay">
        <button type="button" role="radio" aria-checked={mode === 'one'} className={mode === 'one' ? 'on' : ''} onClick={() => setMode('one')}>
          <Icon name="wallet" size={17} />One method
        </button>
        <button type="button" role="radio" aria-checked={mode === 'split'} className={mode === 'split' ? 'on' : ''} onClick={() => setMode('split')}>
          <Icon name="layers" size={17} />Split payment
        </button>
      </div>

      {mode === 'one' ? (
        <>
          <MethodPicker value={method} onChange={setMethod} label="Payment method" />
          {method !== 'cash' && (
            <label className="adm-pay-field">Reference <span className="muted small">(optional: UPI or card slip number)</span>
              <input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={80} />
            </label>
          )}
        </>
      ) : (
        <>
          <ol className="adm-pay-parts">
            {parts.map((p, i) => (
              <li key={i} className="adm-pay-part">
                <div className="adm-pay-part-top">
                  <span className="adm-pay-part-no" aria-hidden="true">{i + 1}</span>
                  <MethodPicker value={p.method} onChange={(m) => setPart(i, { method: m })} label={`Part ${i + 1} method`} compact />
                  {parts.length > 2 && (
                    <button type="button" className="icon-btn adm-pay-x" aria-label={`Remove part ${i + 1}`} title="Remove this part" onClick={() => removePart(i)}>
                      <Icon name="x" size={16} />
                    </button>
                  )}
                </div>
                <div className="adm-pay-part-row">
                  <label className="adm-pay-amount"><span className="sr-only">Part {i + 1} amount</span>
                    <b aria-hidden="true">{cur}</b>
                    <input inputMode="decimal" placeholder="0" value={p.amount} autoFocus={i === 0}
                      onChange={(e) => setAmount(i, e.target.value.replace(/[^\d.]/g, ''))} />
                  </label>
                  {left > 0 && (
                    <button type="button" className="btn btn-ghost adm-outline adm-pay-rest" onClick={() => fillRest(i)} title="Put the rest of the bill on this part">
                      + {money(left, cur)}
                    </button>
                  )}
                </div>
                {p.method !== 'cash' && (
                  <input className="adm-pay-ref" placeholder="Reference (optional)" aria-label={`Part ${i + 1} reference`} maxLength={80}
                    value={p.ref} onChange={(e) => setPart(i, { ref: e.target.value })} />
                )}
              </li>
            ))}
          </ol>
          {parts.length < MAX_PARTS && (
            <button type="button" className="btn btn-ghost adm-outline adm-pay-add" onClick={addPart}><Icon name="plus" size={17} />Add another part</button>
          )}
          <p className={`adm-pay-left ${left === 0 ? 'ok' : left < 0 ? 'over' : ''}`} role="status" aria-live="polite">
            <Icon name={left === 0 ? 'check' : 'alert'} size={16} />
            {left === 0 ? `Adds up to the bill: ${money(due, cur)}`
              : left > 0 ? `${money(left, cur)} still to split, of ${money(due, cur)}`
                : `${money(-left, cur)} more than the bill (${money(due, cur)})`}
          </p>
        </>
      )}

      <div className="row gap end">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !ready}>{busy ? 'Saving…' : submitLabel}</button>
      </div>
    </form>
  );
}

function MethodPicker({ value, onChange, label, compact = false }) {
  return (
    <div className={`adm-pay-methods${compact ? ' compact' : ''}`} role="radiogroup" aria-label={label}>
      {PAY_METHODS.map(([k, l, ic]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          <Icon name={ic} size={compact ? 16 : 18} />{l}
        </button>
      ))}
    </div>
  );
}
