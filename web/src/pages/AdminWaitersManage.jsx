// Admin → Waiters: add, edit and remove waiter accounts (the Add waiter button, the waiter dialog, and the roster row actions).
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons.jsx';
import './admin-waiters.css';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newPassword() {
  const bytes = new Uint32Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (n) => ALPHABET[n % ALPHABET.length]).join('');
}
export const waiterCode = (id) => `W${String(id).padStart(3, '0')}`;

/** Add (waiter = null) or edit a waiter. The password is required for a new waiter and optional when editing. */
export function WaiterDialog({ waiter, call, onClose }) {
  const isNew = !waiter;
  const [f, setF] = useState({ name: waiter?.name || '', email: waiter?.email || '', phone: waiter?.phone || '', password: '' });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const first = useRef(null);
  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    const body = { name: f.name, email: f.email, phone: f.phone };
    if (f.password) body.password = f.password;
    const ok = isNew
      ? await call('/admin/waiters', body, `${f.name.trim()} added. They can sign in with their email now.`)
      : await call(`/admin/waiters/${waiter.id}`, body, f.password ? `${f.name.trim()} updated, with a new password` : `${f.name.trim()} updated`, 'PATCH');
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal adm-modal adm-wm" role="dialog" aria-modal="true" aria-labelledby="adm-wm-title" onSubmit={submit}>
        <div className="adm-modal-head">
          <div className="adm-wm-title">
            <span className="adm-wm-badge" aria-hidden="true"><Icon name={isNew ? 'plus' : 'edit'} size={20} /></span>
            <div>
              <h2 id="adm-wm-title">{isNew ? 'Add a waiter' : `Edit ${waiter.name}`}</h2>
              <p>{isNew ? 'They sign in to the waiter app with this email and password.' : `ID ${waiterCode(waiter.id)}`}</p>
            </div>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button>
        </div>

        <div className="adm-wm-fields">
          <label className="adm-wm-field">Full name
            <span className="adm-wm-input"><Icon name="person" size={18} />
              <input ref={first} value={f.name} onChange={set('name')} required minLength={2} maxLength={60} autoComplete="off" placeholder="e.g. Priya Sharma" />
            </span>
          </label>
          <label className="adm-wm-field">Email (sign-in)
            <span className="adm-wm-input"><Icon name="mail" size={18} />
              <input type="email" value={f.email} onChange={set('email')} required maxLength={190} autoComplete="off" placeholder="name@restaurant.com" />
            </span>
          </label>
          <label className="adm-wm-field"><span>Phone <small>optional</small></span>
            <span className="adm-wm-input"><Icon name="phone" size={18} />
              <input type="tel" value={f.phone} onChange={set('phone')} maxLength={20} autoComplete="off" placeholder="+91 98765 43210" />
            </span>
          </label>
          <div className="adm-wm-field">
            <label htmlFor="adm-wm-pw">{isNew ? 'Password' : 'New password'} {!isNew && <small>leave empty to keep the current one</small>}</label>
            <span className="adm-wm-input">
              <Icon name="lock" size={18} />
              <input id="adm-wm-pw" type={show ? 'text' : 'password'} value={f.password} onChange={set('password')}
                required={isNew} minLength={8} maxLength={72} autoComplete="new-password" placeholder="At least 8 characters" />
              <button type="button" className="adm-wm-eye" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow((v) => !v)}>
                <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
              </button>
            </span>
            <button type="button" className="link adm-wm-gen" onClick={() => { setF((s) => ({ ...s, password: newPassword() })); setShow(true); }}>
              <Icon name="refresh" size={15} />Make a strong password
            </button>
            <p className="adm-wm-hint">Share it with the waiter in person. It isn&apos;t shown again after you save.</p>
          </div>
        </div>

        <div className="adm-wm-foot">
          <button type="button" className="btn adm-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Icon name={isNew ? 'plus' : 'save'} size={18} />{busy ? 'Saving…' : isNew ? 'Add waiter' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Confirm, then remove a waiter (their account stops working; past orders keep their name). */
export function askRemoveWaiter(w, call, setAsk) {
  setAsk({
    icon: 'trash',
    title: `Remove ${w.name}?`,
    text: w.open_tables
      ? `${w.name} still serves ${w.open_tables} open table${w.open_tables > 1 ? 's' : ''}. Move them with Reassign waiter on the Tables tab first.`
      : `${w.name} can no longer sign in${w.on_shift ? ' and is clocked out now' : ''}. Their past orders and ratings are kept, and adding the same email again brings the account back.`,
    keepLabel: 'No, keep them',
    confirmLabel: 'Yes, remove waiter',
    onConfirm: () => call(`/admin/waiters/${w.id}`, undefined, `${w.name} removed`, 'DELETE'),
  });
}
