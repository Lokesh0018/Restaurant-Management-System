// "Generate bill" with an optional discount: none, a percent of the food, or a rupee amount. The running offer (if any)
// comes off first; the dialog shows what the guest pays before the bill is made. Also used to change the discount
// on a bill that is not paid yet.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, money } from '../lib.js';
import { Icon } from './AdminCharts.jsx';
import './admin-discount.css';

const KINDS = [['none', 'No discount'], ['percent', 'Percent %'], ['amount', 'Amount']];
const PCT = [5, 10, 15, 20, 25];
const AMT = [50, 100, 200, 500];
const r2 = (n) => Math.round(n * 100) / 100;

/** previewPath: where the starting figures come from (the super admin edits any bill through /super/bills/…). */
export function BillDiscountDialog({ sessionId, token, cur, editing = false, onClose, onSubmit, previewPath }) {
  const [p, setP] = useState(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState('none');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const m = (n) => money(n, cur);
  const sym = money(0, cur).replace(/[\d.,\s]/g, '') || '₹';

  useEffect(() => {
    api(previewPath || `/sessions/${sessionId}/bill-preview`, { token }).then((r) => {
      setP(r);
      if (r.extra) { setKind(r.extra.kind); setValue(String(+r.extra.value)); setNote(r.extra.note || ''); }
    }).catch((e) => setError(e.message));
  }, [sessionId, token, previewPath]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => { if (kind !== 'none') input.current?.focus(); }, [kind]);

  const calc = useMemo(() => {
    if (!p) return null;
    const v = Number(value);
    let bad = '';
    let extra = 0;
    if (kind !== 'none' && value !== '') {
      if (!Number.isFinite(v) || v < 0) bad = 'Enter a number of 0 or more';
      else if (kind === 'percent' && v > 100) bad = 'A percent discount can be at most 100%';
      else if (kind === 'amount' && v > p.afterOffer) bad = `The discount can't be more than the food (${m(p.afterOffer)})`;
      else extra = r2(kind === 'percent' ? (p.afterOffer * v) / 100 : v);
    }
    const taxable = r2((p.afterOffer - extra) * (p.taxableShare ?? 1));
    const tax = r2((taxable * p.taxPercent) / 100);
    const total = r2(p.afterOffer - extra + tax);
    return { extra, taxable, tax, total, rounded: Math.round(total), bad };
  }, [p, kind, value]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e) {
    e.preventDefault();
    if (!calc || calc.bad) return;
    setBusy(true);
    const discount = kind === 'none' || !Number(value) ? null : { kind, value: Number(value), note: note.trim() || undefined };
    const ok = await onSubmit({ discount });
    setBusy(false);
    if (ok) onClose();
  }
  const pick = (k) => { setKind(k); if (k !== kind) setValue(''); };
  const chips = kind === 'percent' ? PCT : kind === 'amount' && p ? AMT.filter((a) => a <= p.afterOffer) : [];

  return createPortal(
    <div className="modal-bg adm-disc-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal adm-modal adm-disc" role="dialog" aria-modal="true" aria-labelledby="adm-disc-h" onSubmit={submit}>
        <div className="adm-modal-head">
          <h2 id="adm-disc-h">{editing ? 'Change discount' : 'Generate bill'}{p ? <small>{p.place}{p.billNo ? ` · Bill #${p.billNo}` : ''}</small> : null}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button>
        </div>
        {error && <p className="banner banner-error">{error}</p>}
        {!p && !error && <div className="adm-disc-skel skel" aria-busy="true" />}
        {p && calc && (
          <>
            <fieldset className="adm-disc-set">
              <legend>Discount <span className="muted small">(optional)</span></legend>
              <div className="seg adm-disc-kind" role="radiogroup" aria-label="Discount type">
                {KINDS.map(([k, l]) => (
                  <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => pick(k)}>
                    {k === 'percent' ? <Icon name="percent" size={17} /> : k === 'amount' ? <span className="adm-disc-sym" aria-hidden="true">{sym}</span> : <Icon name="x" size={17} />}
                    {k === 'amount' ? `Amount ${sym}` : l}
                  </button>
                ))}
              </div>
              {kind !== 'none' && (
                <>
                  <label className="adm-disc-value">
                    <span className="sr-only">{kind === 'percent' ? 'Percent off' : 'Amount off'}</span>
                    {kind === 'amount' && <i aria-hidden="true">{sym}</i>}
                    <input ref={input} type="number" inputMode="decimal" min="0" step="any" max={kind === 'percent' ? 100 : p.afterOffer}
                      placeholder={kind === 'percent' ? '10' : '100'} value={value} aria-invalid={!!calc.bad} aria-describedby="adm-disc-err"
                      onChange={(e) => setValue(e.target.value)} />
                    {kind === 'percent' && <i aria-hidden="true">%</i>}
                  </label>
                  {chips.length > 0 && (
                    <div className="adm-disc-chips" aria-label="Quick picks">
                      {chips.map((c) => (
                        <button key={c} type="button" className={Number(value) === c ? 'on' : ''} aria-pressed={Number(value) === c} onClick={() => setValue(String(c))}>
                          {kind === 'percent' ? `${c}%` : m(c)}
                        </button>
                      ))}
                    </div>
                  )}
                  <p id="adm-disc-err" className="adm-disc-err" role="alert">{calc.bad}</p>
                  <label className="adm-disc-note">Reason <span className="muted small">(optional, printed on the bill)</span>
                    <input value={note} maxLength={60} placeholder="For example: regular guest" onChange={(e) => setNote(e.target.value)} />
                  </label>
                </>
              )}
            </fieldset>

            <dl className="adm-disc-sum" aria-live="polite">
              <div><dt>Food</dt><dd>{m(p.subtotal)}</dd></div>
              {p.offerDiscount > 0 && <div className="off"><dt>{p.offerText || 'Offer'}</dt><dd>−{m(p.offerDiscount)}</dd></div>}
              {calc.extra > 0 && <div className="off"><dt>Discount{kind === 'percent' ? ` ${+Number(value)}%` : ''}</dt><dd>−{m(calc.extra)}</dd></div>}
              <div><dt>GST {p.taxPercent}%{(p.taxableShare ?? 1) < 1 ? ` on ${m(calc.taxable)}` : ''}</dt><dd>{m(calc.tax)}</dd></div>
              <div className="tot"><dt>Guest pays</dt><dd>{m(calc.rounded)}</dd></div>
              {calc.extra + p.offerDiscount > 0 && <p className="adm-disc-saved"><Icon name="tag" size={15} />Saves {m(r2(calc.extra + p.offerDiscount))} on the food</p>}
            </dl>

            <div className="adm-disc-actions">
              <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || !!calc.bad}>
                <Icon name="receipt" size={18} />{busy ? 'Saving…' : `${editing ? 'Update bill' : 'Generate bill'} · ${m(calc.rounded)}`}
              </button>
            </div>
          </>
        )}
      </form>
    </div>,
    document.body,
  );
}
