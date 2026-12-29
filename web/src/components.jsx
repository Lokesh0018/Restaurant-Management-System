import { useEffect, useRef, useState } from 'react';
import { api, enableSound, soundEnabled, onSoundChange, ORDER_LABEL, TABLE_LABEL } from './lib.js';
import { Icon, Logo } from './icons.jsx';

export function StatusPill({ status, small, label }) {
  return <span className={`pill st-${status} ${small ? 'pill-sm' : ''}`}>{label || ORDER_LABEL[status] || status}</span>;
}

export function TablePill({ status, label }) {
  return <span className={`pill tb-${status}`}>{label || TABLE_LABEL[status] || status}</span>;
}

const TOAST_ICON = { ok: 'check', error: 'alert', warn: 'alert', info: 'bell' };

export function Toasts({ toasts, dismiss }) {
  return (
    <div className="toasts" role="region" aria-label="Notifications">
      {toasts.map((t) => <Toast key={t.id} t={t} dismiss={dismiss} />)}
    </div>
  );
}

/** One toast: tone icon, message, close button and a bar that drains until it closes (paused on hover). */
function Toast({ t, dismiss }) {
  const [leaving, setLeaving] = useState(false);
  const close = () => setLeaving(true);
  return (
    <div className={`toast toast-${t.tone}${leaving ? ' leaving' : ''}`} role={t.tone === 'error' ? 'alert' : 'status'} onClick={close}
      onAnimationEnd={(e) => { if (e.animationName === 'toast-out') dismiss(t.id); }}>
      <span className="toast-ico"><Icon name={TOAST_ICON[t.tone] || 'info'} size={18} strokeWidth={2} /></span>
      <p className="toast-txt">{t.text}</p>
      <button type="button" className="toast-x" aria-label="Dismiss" onClick={(e) => { e.stopPropagation(); close(); }}>
        <Icon name="x" size={16} strokeWidth={2} />
      </button>
      {t.ms ? <span className="toast-time" aria-hidden="true" style={{ animationDuration: `${t.ms}ms` }}
        onAnimationEnd={(e) => { e.stopPropagation(); close(); }} /> : null}
    </div>
  );
}

/** Sound is always on: the first tap anywhere unlocks it. Until then this shows a reminder that also unlocks it. */
export function SoundButton() {
  const [on, setOn] = useState(soundEnabled());
  useEffect(() => onSoundChange(() => setOn(soundEnabled())), []);
  if (on) return <span className="sound-on" title="Sound alerts are on"><Icon name="ring" size={18} /><span className="sound-txt">Sound on</span></span>;
  return (
    <button type="button" className="btn btn-ghost sound-btn sound-wait" onClick={() => { enableSound(); setOn(soundEnabled()); }}
      title="Sound alerts start after the first tap on this screen">
      <Icon name="bell" size={18} /><span className="sound-txt">Tap to turn on sound</span>
    </button>
  );
}

const ROLE_NAME = { SUPER_ADMIN: 'Super admin', ADMIN: 'Admin', MANAGER: 'Manager', CHEF: 'Chef', EXPO: 'Expo', WAITER: 'Waiter', CASHIER: 'Cashier' };
export const initials = (name) => String(name || '?').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

/** Avatar button with the signed-in name; opens a small menu with Log out. Closes on outside click or Escape. */
export function UserMenu({ user, onLogout, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => { const d = ref.current; if (d?.open && (e.type === 'keydown' ? e.key === 'Escape' : !d.contains(e.target))) d.open = false; };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);
  return (
    <details className="user-menu" ref={ref}>
      <summary aria-label={`${user.name}: account menu`}>
        <span className="avatar sm" aria-hidden="true">{initials(user.name)}</span>
        <span className="user-menu-name" aria-hidden="true">{user.name}</span>
        <Icon name="down" size={16} className="user-menu-caret" />
      </summary>
      <div className="user-menu-pop">
        <p className="user-menu-who"><b>{user.name}</b><small>{ROLE_NAME[user.role] || user.role}</small></p>
        {children}
        <button type="button" className="user-menu-item" onClick={onLogout}><Icon name="logout" size={18} />Log out</button>
      </div>
    </details>
  );
}

/** On/off switch. label is shown beside it; ariaLabel names what is switched (e.g. "Paneer Tikka available"). */
export function Switch({ on, onChange, label, ariaLabel, disabled }) {
  return (
    <span className={`switch-wrap ${on ? 'on' : 'off'}`}>
      <button type="button" role="switch" aria-checked={!!on} aria-label={ariaLabel || label} className="switch" onClick={onChange} disabled={disabled}>
        <span className="switch-knob" />
      </button>
      {label && <span className="switch-label" aria-hidden="true">{label}</span>}
    </span>
  );
}


/** Order lines. tickable: each line has a checkbox button (kitchen, while cooking); checks: show done/not-done boxes read-only. */
export function ItemsList({ items, tickable, onTick, checks, itemClass }) {
  const box = (i) => <span className="tick-box">{i.isDone ? <Icon name="tick" size={14} strokeWidth={3.2} /> : null}</span>;
  return (
    <ul className={`items ${tickable || checks ? 'items-checks' : ''}`}>
      {items.map((i) => (
        <li key={i.id} className={[i.isDone ? 'done' : '', itemClass ? itemClass(i) : ''].join(' ').trim() || undefined}>
          {tickable ? (
            <button type="button" className={`tick ${i.isDone ? 'on' : ''}`} onClick={() => onTick(i)} aria-pressed={!!i.isDone}
              aria-label={`${i.isDone ? 'Untick' : 'Tick'} ${i.qty} × ${i.name}`}>{box(i)}</button>
          ) : checks ? <span className={`tick static ${i.isDone ? 'on' : ''}`} aria-hidden="true">{box(i)}</span> : null}
          <span className="item-txt">
            <span className="qty">{i.qty} ×</span> {i.name}
            {i.options?.length ? <span className="item-opts">{i.options.map((o) => o.label).join(' · ')}</span> : null}
            {i.note ? <span className="item-note">“{i.note}”</span> : null}
          </span>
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
export function ConfirmDialog({ title, items, text, keepLabel = 'No, keep it', confirmLabel = 'Yes, cancel', reasons, needReason, icon, onConfirm, onClose }) {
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
      <div className={`modal confirm${icon ? ' has-ico' : ''}`} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby={text ? 'confirm-text' : undefined}>
        {icon && <span className="confirm-ico" aria-hidden="true"><Icon name={icon} size={26} /></span>}
        <h2 id="confirm-title">{title}</h2>
        {items && <ItemsList items={items} />}
        {text && <p className="muted" id="confirm-text">{text}</p>}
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
