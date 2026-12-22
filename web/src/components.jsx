import { useEffect, useState } from 'react';
import { api, enableSound, soundEnabled, ORDER_LABEL, TABLE_LABEL } from './lib.js';
import { Icon, Logo } from './icons.jsx';

export function StatusPill({ status, small, label }) {
  return <span className={`pill st-${status} ${small ? 'pill-sm' : ''}`}>{label || ORDER_LABEL[status] || status}</span>;
}

export function TablePill({ status, label }) {
  return <span className={`pill tb-${status}`}>{label || TABLE_LABEL[status] || status}</span>;
}

export function Toasts({ toasts, dismiss }) {
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <button key={t.id} className={`toast toast-${t.tone}`} onClick={() => dismiss(t.id)}>{t.text}</button>
      ))}
    </div>
  );
}

export function SoundButton() {
  const [on, setOn] = useState(soundEnabled());
  if (on) return <span className="sound-on"><Icon name="ring" size={16} /> Sound on</span>;
  return (
    <button className="btn btn-ghost" onClick={() => { enableSound(); setOn(true); }}>Tap to enable sound</button>
  );
}

// Staff login (email + password, the same form on every portal) lives in StaffLogin.jsx.
export { StaffLogin } from './StaffLogin.jsx';

export function ItemsList({ items, tickable, onTick }) {
  return (
    <ul className="items">
      {items.map((i) => (
        <li key={i.id} className={i.isDone ? 'done' : ''}>
          {tickable ? (
            <button className="tick" onClick={() => onTick(i)} aria-label="Mark item done">{i.isDone ? <Icon name="check" size={20} /> : <span className="tick-box" />}</button>
          ) : null}
          <span className="qty">{i.qty}×</span> {i.name}
          {i.options?.length ? <div className="item-opts">{i.options.map((o) => o.label).join(' · ')}</div> : null}
          {i.note ? <div className="item-note">“{i.note}”</div> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Are you sure?" step before anything that can't be undone (cancel / reject an order).
 * The safe button ("Keep …") is the big one and has focus, so a mis-tap or Enter never cancels.
 * Tapping outside or pressing Escape also keeps the order.
 * reasons: optional quick-pick list; with needReason the action stays disabled until a reason is given.
 */
export function ConfirmDialog({ title, items, text, keepLabel = 'No, keep it', confirmLabel = 'Yes, cancel', reasons, needReason, onConfirm, onClose }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const blocked = busy || (needReason && !reason.trim());
  async function go() {
    if (blocked) return;
    setBusy(true);
    try { await onConfirm(reason.trim()); } finally { setBusy(false); onClose(); }
  }
  return (
    <div className="modal-bg" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <h2 id="confirm-title">{title}</h2>
        {items && <ItemsList items={items} />}
        {text && <p className="muted">{text}</p>}
        {(reasons || needReason) && (
          <div className="confirm-reason">
            {reasons && (
              <div className="chips">
                {reasons.map((r) => (
                  <button type="button" key={r} className={`chip ${reason === r ? 'on' : ''}`} onClick={() => setReason(r)}>{r}</button>
                ))}
              </div>
            )}
            <input placeholder={needReason ? 'Reason (required)' : 'Reason (optional)'} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
          </div>
        )}
        <div className="confirm-actions">
          <button type="button" className="btn btn-primary" autoFocus onClick={onClose}>{keepLabel}</button>
          <button type="button" className="btn btn-danger" disabled={blocked} onClick={go}>{busy ? 'Please wait…' : confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
