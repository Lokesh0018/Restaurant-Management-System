// Admin → Super admin (only the SUPER_ADMIN account sees it): what an Admin cannot do.
//  Staff & roles   every account of every role: add, edit, change role, reset password, turn off / on, sign out
//  Activity log    every sign-in, wrong password and change made by any staff member or guest, with filters and CSV
//  System          server and database status, and a full backup download
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib.js';
import { Icon, PageHead, Panel, Empty, plural, initials } from './AdminCharts.jsx';
import './admin-super.css';

const ROLES = [
  ['SUPER_ADMIN', 'Super admin', 'Everything, including this page'],
  ['ADMIN', 'Admin', 'The whole admin portal, kitchen and waiter screens'],
  ['MANAGER', 'Manager', 'The admin portal, kitchen and waiter screens'],
  ['CASHIER', 'Cashier', 'Signs in only; no portal of its own yet'],
  ['CHEF', 'Chef', 'Kitchen display; can mark dishes sold out'],
  ['EXPO', 'Expo', 'Kitchen display'],
  ['WAITER', 'Waiter', 'Waiter app: tables, orders and bills'],
];
const ROLE_NAME = Object.fromEntries(ROLES.map(([k, l]) => [k, l]));
const SECTIONS = [['staff', 'Staff & roles', 'users'], ['activity', 'Activity log', 'listCheck'], ['system', 'System & backup', 'monitor']];

const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newPassword() {
  const bytes = new Uint32Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (n) => ALPHABET[n % ALPHABET.length]).join('');
}
const when = (t) => (t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
const whenFull = (t) => (t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '');
const uptime = (s) => (s >= 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)} min`);

export function SuperAdminTab({ token, me, push, setAsk, logout }) {
  const [section, setSection] = useState('staff');
  // one helper for every call: shows the error, signs out on 401
  const call = useCallback(async (path, { method = 'GET', body, ok } = {}) => {
    try {
      const r = await api(path, { method, token, body });
      if (ok) push(ok, 'ok');
      return r ?? true;
    } catch (e) {
      if (e.status === 401) logout();
      else push(e.message, 'error', 8000);
      return null;
    }
  }, [token, push, logout]);

  return (
    <div className="adm-super">
      <PageHead title="Super admin" sub="Owner controls: every staff account, a full activity log, system status and backups. Admins can't see this page." />
      <div className="adm-seg adm-super-nav" role="tablist" aria-label="Super admin sections">
        {SECTIONS.map(([k, l, ic]) => (
          <button key={k} type="button" role="tab" aria-selected={section === k} aria-pressed={section === k} onClick={() => setSection(k)}>
            <Icon name={ic} size={17} />{l}
          </button>
        ))}
      </div>
      {section === 'staff' && <StaffSection me={me} call={call} setAsk={setAsk} />}
      {section === 'activity' && <ActivitySection call={call} />}
      {section === 'system' && <SystemSection call={call} token={token} push={push} />}
    </div>
  );
}

// ---------------------------------------------------------------- staff & roles
function StaffSection({ me, call, setAsk }) {
  const [data, setData] = useState(null);
  const [role, setRole] = useState('all');
  const [show, setShow] = useState('active');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | staff row
  const load = useCallback(async () => { const r = await call('/super/staff'); if (r) setData(r); }, [call]);
  useEffect(() => { load(); }, [load]);
  const act = async (path, opts) => { const r = await call(path, opts); if (r) load(); return r; };

  if (!data) return <div className="adm-loading" aria-busy="true"><span className="skel skel-chart" /></div>;
  const staff = data.staff;
  const active = staff.filter((s) => s.is_active);
  const query = q.trim().toLowerCase();
  const shown = staff.filter((s) => (show === 'all' || (show === 'active') === s.is_active) && (role === 'all' || s.role === role)
    && (!query || [s.name, s.email, s.phone, ROLE_NAME[s.role]].some((v) => String(v || '').toLowerCase().includes(query))));
  const stats = [
    ['users', 'Active accounts', active.length, `${staff.length - active.length} turned off`, 'on'],
    ['crown', 'Super admins & admins', active.filter((s) => s.role === 'SUPER_ADMIN' || s.role === 'ADMIN').length, 'full access', ''],
    ['clock', 'On shift now', active.filter((s) => s.on_shift).length, 'clocked in', ''],
    ['listCheck', 'Actions in 24 h', staff.reduce((n, s) => n + s.actions_24h, 0), 'by staff, in the activity log', ''],
  ];

  const askToggle = (s) => setAsk({
    icon: s.is_active ? 'lock' : 'check',
    title: s.is_active ? `Turn off ${s.name}?` : `Turn ${s.name} back on?`,
    text: s.is_active
      ? `${s.name} is signed out of every device now and can't sign in again until you turn the account back on. Their past orders, bills and log entries are kept.`
      : `${s.name} can sign in again with their email and current password.`,
    keepLabel: 'Cancel',
    confirmLabel: s.is_active ? 'Yes, turn off' : 'Yes, turn on',
    onConfirm: () => act(`/super/staff/${s.id}`, { method: 'PATCH', body: { isActive: !s.is_active }, ok: s.is_active ? `${s.name} turned off` : `${s.name} turned on` }),
  });
  const askSignOut = (s) => setAsk({
    icon: 'logout', title: `Sign out ${s.name}?`,
    text: `${s.name} is signed out on every phone, tablet and PC now and has to sign in again.`,
    keepLabel: 'Cancel', confirmLabel: 'Yes, sign out',
    onConfirm: () => act(`/super/staff/${s.id}/signout`, { method: 'POST', ok: `${s.name} signed out everywhere` }),
  });
  const askSignOutAll = () => setAsk({
    icon: 'logout', title: 'Sign out everyone else?',
    text: 'Every other staff member is signed out on every device now (kitchen screens and waiter phones too) and has to sign in again. Use this if a password may have leaked.',
    keepLabel: 'Cancel', confirmLabel: 'Yes, sign out everyone',
    onConfirm: () => act('/super/signout-all', { method: 'POST', ok: 'Everyone else is signed out' }),
  });

  return (
    <>
      <ul className="adm-wk">
        {stats.map(([icon, label, value, note, tone]) => (
          <li key={label} className={tone}>
            <span className="adm-wk-ico" aria-hidden="true"><Icon name={icon} size={20} /></span>
            <span className="adm-wk-label">{label}</span><b>{value}</b><small>{note}</small>
          </li>
        ))}
      </ul>
      <Panel title={`All staff (${staff.length})`} sub="Every account of every role. Admins can only add and remove waiters; here you can manage everyone."
        tools={(
          <div className="adm-tools">
            <button type="button" className="btn adm-outline" onClick={askSignOutAll}><Icon name="logout" size={18} />Sign out everyone</button>
            <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={18} />Add staff</button>
          </div>
        )}>
        <div className="adm-super-filters">
          <div className="adm-seg" role="group" aria-label="Account status">
            {[['active', 'Active'], ['off', 'Turned off'], ['all', 'All']].map(([k, l]) => (
              <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>{l}</button>
            ))}
          </div>
          <label className="adm-super-select"><span className="sr-only">Role</span>
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="all">All roles</option>
              {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="search-field adm-search"><Icon name="search" size={18} /><span className="sr-only">Search staff</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email, phone or role…" />
          </label>
        </div>
        <div className="adm-scroll">
          <table className="adm-table roster adm-wr adm-super-staff">
            <thead><tr><th>Person</th><th>Role</th><th>Contact</th><th>Status</th><th>Last sign-in</th><th className="num">Actions 24 h</th><th><span className="sr-only">Manage</span></th></tr></thead>
            <tbody>
              {shown.map((s) => {
                const self = s.id === me.id;
                return (
                  <tr key={s.id} className={s.is_active ? (s.on_shift ? 'on' : '') : 'off is-off'}>
                    <td><span className="adm-who"><span className="adm-avatar" aria-hidden="true">{initials(s.name)}</span>
                      <span><b>{s.name}{self && <em className="adm-super-you">You</em>}</b><small>Since {new Date(s.created_at).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}</small></span></span></td>
                    <td><span className={`adm-role r-${s.role}`}>{s.role === 'SUPER_ADMIN' && <Icon name="crown" size={13} strokeWidth={2} />}{ROLE_NAME[s.role] || s.role}</span></td>
                    <td><span className="adm-wr-contact">
                      {s.email ? <span><Icon name="mail" size={15} />{s.email}</span> : <span className="muted">No email</span>}
                      {s.phone && <span><Icon name="phone" size={15} />{s.phone}</span>}
                    </span></td>
                    <td>{!s.is_active ? <span className="adm-state s-INACTIVE"><i />Turned off</span>
                      : s.on_shift ? <span className="adm-state s-ACTIVE"><i />On shift</span> : <span className="adm-state s-OPENED"><i />Active</span>}</td>
                    <td>{s.last_login ? <span title={whenFull(s.last_login)}>{when(s.last_login)}</span> : <span className="muted">Never</span>}</td>
                    <td className="num"><b>{s.actions_24h}</b></td>
                    <td><span className="adm-wr-actions">
                      <button type="button" className="icon-btn adm-wr-icon" aria-label={`Edit ${s.name}`} title="Edit, change role or reset password" onClick={() => setEditing(s)}><Icon name="edit" size={18} /></button>
                      <button type="button" className="icon-btn adm-wr-icon" aria-label={`Sign out ${s.name}`} title="Sign out of every device" disabled={self || !s.is_active} onClick={() => askSignOut(s)}><Icon name="logout" size={18} /></button>
                      <button type="button" className={`icon-btn adm-wr-icon ${s.is_active ? 'danger' : ''}`} aria-label={s.is_active ? `Turn off ${s.name}` : `Turn on ${s.name}`}
                        title={self ? "You can't turn off your own account" : s.is_active ? 'Turn off the account' : 'Turn the account back on'} disabled={self} onClick={() => askToggle(s)}>
                        <Icon name={s.is_active ? 'lock' : 'check'} size={18} />
                      </button>
                    </span></td>
                  </tr>
                );
              })}
              {!shown.length && <tr><td colSpan={7}><Empty icon="users" text="No staff match these filters." /></td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
      {editing && <StaffDialog person={editing === 'new' ? null : editing} me={me} onClose={() => setEditing(null)} save={act} />}
    </>
  );
}

/** Add (person = null) or edit anyone: name, email, phone, role and an optional new password. */
function StaffDialog({ person, me, save, onClose }) {
  const isNew = !person;
  const self = person?.id === me.id;
  const [f, setF] = useState({ name: person?.name || '', email: person?.email || '', phone: person?.phone || '', role: person?.role || 'WAITER', password: '' });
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
    if (!self) body.role = f.role;
    if (f.password) body.password = f.password;
    const name = f.name.trim();
    const ok = isNew
      ? await save('/super/staff', { method: 'POST', body, ok: `${name} added as ${ROLE_NAME[f.role]}. They can sign in now.` })
      : await save(`/super/staff/${person.id}`, { method: 'PATCH', body, ok: f.password ? `${name} updated, with a new password` : `${name} updated` });
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal adm-modal adm-wm" role="dialog" aria-modal="true" aria-labelledby="adm-su-title" onSubmit={submit}>
        <div className="adm-modal-head">
          <div className="adm-wm-title">
            <span className="adm-wm-badge" aria-hidden="true"><Icon name={isNew ? 'plus' : 'edit'} size={20} /></span>
            <div>
              <h2 id="adm-su-title">{isNew ? 'Add a staff member' : `Edit ${person.name}`}</h2>
              <p>{isNew ? 'They sign in with this email and password.' : `${ROLE_NAME[person.role]} · ID ${person.id}`}</p>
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
          <fieldset className="adm-wm-field adm-super-roles" disabled={self}>
            <legend>Role {self && <small>you can't change your own role</small>}</legend>
            {ROLES.map(([k, l, note]) => (
              <label key={k} className={f.role === k ? 'on' : ''}>
                <input type="radio" name="role" value={k} checked={f.role === k} onChange={set('role')} />
                <span><b>{l}</b><small>{note}</small></span>
              </label>
            ))}
          </fieldset>
          <div className="adm-wm-field">
            <label htmlFor="adm-su-pw">{isNew ? 'Password' : 'New password'} {!isNew && <small>leave empty to keep the current one</small>}</label>
            <span className="adm-wm-input">
              <Icon name="lock" size={18} />
              <input id="adm-su-pw" type={show ? 'text' : 'password'} value={f.password} onChange={set('password')}
                required={isNew} minLength={8} maxLength={72} autoComplete="new-password" placeholder="At least 8 characters" />
              <button type="button" className="adm-wm-eye" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow((v) => !v)}>
                <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
              </button>
            </span>
            <button type="button" className="link adm-wm-gen" onClick={() => { setF((s) => ({ ...s, password: newPassword() })); setShow(true); }}>
              <Icon name="refresh" size={15} />Make a strong password
            </button>
            <p className="adm-wm-hint">{isNew ? "Share it in person. It isn't shown again after you save." : 'A new password, a new role or turning an account off signs the person out everywhere.'}</p>
          </div>
        </div>
        <div className="adm-wm-foot">
          <button type="button" className="btn adm-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Icon name={isNew ? 'plus' : 'save'} size={18} />{busy ? 'Saving…' : isNew ? 'Add staff' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- activity log
const KINDS = [['all', 'Everything'], ['team', 'Admins & managers'], ['staff', 'All staff'], ['logins', 'Sign-ins'], ['failed', 'Failed & refused'], ['guests', 'Guests'], ['super', 'Super admin']];
const localDay = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const ACTION_ICON = { login: 'login', login_failed: 'alert', guest: 'utensils', change: 'edit', 'staff.add': 'plus', 'staff.edit': 'person', signout: 'logout', logout: 'logout', export: 'download', backup: 'download', bill_edit: 'edit', bill_payment: 'edit', bill_unpaid: 'edit', bill_delete: 'trash' };
const BOM = String.fromCharCode(0xfeff); // so Excel reads the CSV as UTF-8 (₹, names)

function ActivitySection({ call }) {
  const [kind, setKind] = useState('all');
  const [staffId, setStaffId] = useState('');
  const [from, setFrom] = useState(() => localDay(new Date(Date.now() - 6 * 864e5)));
  const [to, setTo] = useState(() => localDay(new Date()));
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);
  const [people, setPeople] = useState([]);
  const seq = useRef(0);

  useEffect(() => { call('/super/staff').then((r) => r && setPeople(r.staff)); }, [call]);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    const p = new URLSearchParams({ kind, limit: '1000' });
    if (staffId) p.set('staffId', staffId);
    if (from) p.set('from', new Date(`${from}T00:00`).toISOString());
    if (to) { const d = new Date(`${to}T00:00`); d.setDate(d.getDate() + 1); p.set('to', d.toISOString()); }
    if (q.trim()) p.set('q', q.trim());
    const r = await call(`/super/activity?${p}`);
    if (r && mine === seq.current) setRows(r);
  }, [call, kind, staffId, from, to, q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => { const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);

  const who = (r) => (r.name ? r.name : r.email || 'Unknown');
  function exportCsv() {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['When', 'Who', 'Role', 'Email', 'Action', 'What', 'Method', 'Path', 'Result', 'IP'].map(esc).join(',')];
    for (const r of rows || []) lines.push([whenFull(r.at), who(r), ROLE_NAME[r.role] || (r.action === 'guest' ? 'Guest' : ''), r.email, r.action, r.detail, r.method, r.path, r.status, r.ip].map(esc).join(','));
    const url = URL.createObjectURL(new Blob([BOM + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    Object.assign(document.createElement('a'), { href: url, download: `euphoria-activity-${from}-to-${to}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const counts = useMemo(() => {
    const list = rows || [];
    return { total: list.length, refused: list.filter((r) => r.status >= 400).length, people: new Set(list.map((r) => r.staff_id || r.email)).size };
  }, [rows]);

  return (
    <Panel title="Activity log" sub="Every sign-in and every change made by staff or guests: who did what, when, from where, and whether it went through."
      tools={(
        <div className="adm-tools">
          <button type="button" className="btn adm-outline" onClick={load}><Icon name="refresh" size={18} />Refresh</button>
          <button type="button" className="btn adm-outline" onClick={exportCsv} disabled={!rows?.length}><Icon name="download" size={18} />Export CSV</button>
        </div>
      )}>
      <div className="adm-super-filters">
        <div className="adm-seg" role="group" aria-label="What to show">
          {KINDS.map(([k, l]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}
        </div>
        <label className="adm-super-select"><span className="sr-only">Person</span>
          <select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
            <option value="">Everyone</option>
            {people.map((s) => <option key={s.id} value={s.id}>{s.name} · {ROLE_NAME[s.role]}</option>)}
          </select>
        </label>
        <label className="adm-super-date">From <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="adm-super-date">To <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="search-field adm-search"><Icon name="search" size={18} /><span className="sr-only">Search the log</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Table, dish, email, IP…" />
        </label>
      </div>
      {rows && (
        <p className="adm-super-sum">
          {plural(counts.total, 'entry', 'entries')}{counts.total >= 1000 ? ' (newest 1000; narrow the dates for older ones)' : ''} · {plural(counts.people, 'person', 'people')}
          {counts.refused > 0 && <> · <b className="bad">{counts.refused} failed or refused</b></>}
        </p>
      )}
      {!rows ? <div className="adm-loading" aria-busy="true"><span className="skel skel-chart" /></div> : (
        <div className="adm-scroll">
          <table className="adm-table adm-super-log">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>Result</th><th>IP address</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.status >= 400 || r.action === 'login_failed' ? 'bad' : ''}>
                  <td className="adm-super-when" title={whenFull(r.at)}>{when(r.at)}</td>
                  <td><span className="adm-super-who"><b>{who(r)}</b>
                    <small>{r.role ? ROLE_NAME[r.role] : r.action === 'guest' ? 'Guest (QR menu)' : r.action === 'login_failed' ? 'Sign-in attempt' : ''}{r.name && r.email ? ` · ${r.email}` : ''}</small></span></td>
                  <td><span className="adm-super-what"><Icon name={ACTION_ICON[r.action] || 'edit'} size={16} /><span>{r.detail || r.action}
                    {r.path && <small>{r.method} {r.path}</small>}</span></span></td>
                  <td>{r.status == null ? '' : r.status < 400 ? <span className="adm-super-ok">Done</span> : <span className="adm-super-bad">{r.status === 401 ? 'Refused' : `Failed (${r.status})`}</span>}</td>
                  <td className="adm-super-ip">{r.ip}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={5}><Empty icon="listCheck" text="Nothing in the log for these filters." /></td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- system & backup
function SystemSection({ call, token, push }) {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await call('/super/system'); if (r) setS(r); }, [call]);
  useEffect(() => { load(); }, [load]);

  async function backup() {
    setBusy(true);
    try {
      const res = await fetch('/api/super/backup', { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Backup failed (${res.status})`);
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'euphoria-backup.json';
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement('a'), { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      push('Backup downloaded', 'ok');
    } catch (e) {
      push(e.message, 'error', 8000);
    } finally {
      setBusy(false);
    }
  }

  if (!s) return <div className="adm-loading" aria-busy="true"><span className="skel skel-chart" /></div>;
  const c = s.counts;
  const tiles = [
    ['users', 'Active staff', c.staff], ['grid', 'Tables', c.tables], ['concierge', 'Dishes on the menu', c.menuItems],
    ['receipt', 'Orders (all time)', c.orders], ['bill', 'Bills (all time)', c.bills], ['tables', 'Tables open now', c.openTables],
    ['listCheck', 'Actions in 24 h', c.actions24h], ['alert', 'Failed sign-ins in 24 h', c.failedLogins24h],
  ];
  const facts = [
    ['Website address', s.config.publicUrl], ['Mode', s.config.production ? 'Production' : 'Development'],
    ['Demo mode', s.config.demoMode ? 'On (demo passwords allowed)' : 'Off'], ['Redis', s.config.redis ? 'Connected' : 'Not used (one server)'],
    ['Server', `Node ${s.server.node} · ${s.server.platform}`], ['Running for', uptime(s.server.uptimeSec)], ['Memory', `${s.server.memoryMb} MB`],
    ['Database', `${s.database.version} · ${s.database.sizeMb} MB`],
  ];
  return (
    <>
      <ul className="adm-wk adm-super-tiles">
        {tiles.map(([icon, label, value]) => (
          <li key={label} className={label.startsWith('Failed') && value ? 'warn' : ''}>
            <span className="adm-wk-ico" aria-hidden="true"><Icon name={icon} size={20} /></span>
            <span className="adm-wk-label">{label}</span><b>{Number(value).toLocaleString('en-IN')}</b><small>&nbsp;</small>
          </li>
        ))}
      </ul>
      <div className="adm-super-grid">
        <Panel title="System" sub="The server this website runs on." icon="monitor" tools={<button type="button" className="btn adm-outline" onClick={load}><Icon name="refresh" size={18} />Refresh</button>}>
          <dl className="adm-super-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </Panel>
        <Panel title="Backup" sub="Download every table (menu, orders, bills, staff, settings, the activity log) as one JSON file." icon="download">
          <p className="adm-super-note">Dish photos and password hashes are left out. Keep the file somewhere safe: it holds customer phone numbers and sales.</p>
          <button type="button" className="btn btn-primary" onClick={backup} disabled={busy}><Icon name="download" size={18} />{busy ? 'Preparing…' : 'Download backup'}</button>
        </Panel>
      </div>
    </>
  );
}
