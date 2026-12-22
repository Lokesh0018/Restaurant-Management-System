import { useCallback, useEffect, useRef, useState } from 'react';
import { api, useInfo, useSocket, useStaffAuth, useToasts, useNow, elapsed, money, clock, menuImageUrl, shrinkImage, uploadMenuImage, TABLE_LABEL } from '../lib.js';
import { Brand } from '../icons.jsx';
import { StaffLogin, Toasts, StatusPill, TablePill, ItemsList, ConfirmDialog } from '../components.jsx';
import { SettingsTab, OffersTab, ReportsTab, OptionsEditor } from './AdminExtras.jsx';
import { Icon, StatTile, plural, initials } from './AdminCharts.jsx';
import { OverviewTab } from './AdminOverview.jsx';
import './admin.css';

const TABS = [
  ['overview', 'Overview', 'dashboard'], ['floor', 'Floor', 'tables'], ['waiters', 'Waiters', 'users'], ['menu', 'Menu', 'utensils'],
  ['offers', 'Offers', 'tag'], ['reports', 'Reports', 'chart'], ['settings', 'Settings', 'settings'], ['qr', 'QR codes', 'qr'],
];
const TAB_KEY = 'rms.admin.tab';

export default function Admin() {
  const { auth, login, logout } = useStaffAuth('admin');
  const info = useInfo();
  const [tab, setTabState] = useState(() => {
    try { const t = localStorage.getItem(TAB_KEY); return TABS.some(([k]) => k === t) ? t : 'overview'; } catch { return 'overview'; }
  });
  const setTab = useCallback((k) => {
    setTabState(k);
    try { localStorage.setItem(TAB_KEY, k); } catch { /* private mode */ }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [menuTick, setMenuTick] = useState(0);
  const { toasts, push, dismiss } = useToasts();
  const [ask, setAsk] = useState(null); // open "are you sure?" dialog
  const now = useNow(10000);

  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!auth) return;
    const mine = ++seq.current;
    try {
      const d = await api('/admin/overview', { token: auth.token });
      if (mine === seq.current) setData(d); // ignore a slower, older response
    } catch (e) {
      if (e.status === 401) logout();
      else push(e.message, 'error');
    }
  }, [auth, logout, push]);
  useEffect(() => { load(); }, [load]);

  const connected = useSocket(auth ? { token: auth.token } : null, (name, p) => {
    if (name === 'auth_error') { logout(); return; }
    if (name === 'menu.changed') { setMenuTick((n) => n + 1); return; }
    if (name === 'alert') setAlerts((a) => [{ at: new Date(), text: p.text }, ...a].slice(0, 30));
    if (name === 'table.bill_requested') setAlerts((a) => [{ at: new Date(), text: `Table ${p.tableNo} requested the bill` }, ...a].slice(0, 30));
    if (name === 'table.upi_paid') setAlerts((a) => [{ at: new Date(), text: `Table ${p.tableNo} says they paid ${money(p.amount, data?.currency || '₹')} by UPI. Waiter to check and confirm.` }, ...a].slice(0, 30));
    load();
  });

  async function call(path, body, okText, method = 'POST') {
    try {
      await api(path, { method, token: auth.token, body });
      if (okText) push(okText, 'ok');
      load();
    } catch (e) {
      push(e.message, 'error');
    }
  }

  if (!auth) return <StaffLogin title="Admin Dashboard" icon="dashboard" roles={['MANAGER', 'ADMIN']} onLogin={login} />;

  const cur = data?.currency || '₹';
  const sel = data?.tables.find((t) => t.table_no === selected);
  const counts = {};
  data?.tables.forEach((t) => { const st = t.session?.status || 'INACTIVE'; counts[st] = (counts[st] || 0) + 1; });

  return (
    <div className="admin">
      <header className="a-head">
        <div className="head-id">
          <h1 className="sr-only">{info.restaurantName} Admin</h1>
          <Brand name={info.restaurantName} className="head-brand" />
          <span className="portal-tag"><Icon name="dashboard" size={14} />Admin</span>
        </div>
        <nav className="tabs" aria-label="Admin sections">
          {TABS.map(([k, l, ic]) => (
            <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>
              <Icon name={ic} size={17} /><span>{l}</span>
            </button>
          ))}
        </nav>
        <div className="grow" />
        <span className={`live-pill ${connected ? 'live' : 'off'}`} title={connected ? 'Updates arrive as they happen' : 'Re-checking every 20 s until the live connection is back'}>
          {connected ? 'Live' : 'Reconnecting…'}
        </span>
        <button className="btn btn-ghost user-btn" onClick={logout} aria-label={`Log out ${auth.user.name}`} title="Log out">
          <span className="avatar sm" aria-hidden="true">{initials(auth.user.name)}</span>
          <span className="user-name">{auth.user.name}</span>
          <Icon name="logout" size={17} />
        </button>
      </header>

      {!data && <div className="admin-loading" aria-busy="true"><span className="skel skel-kpis" /><span className="skel skel-chart" /></div>}

      {data && tab === 'overview' && (
        <OverviewTab data={data} token={auth.token} push={push} cur={cur} alerts={alerts} user={auth.user}
          onTab={setTab} onOpenTable={(no) => { setSelected(no); setTab('floor'); }} />
      )}

      {data && ['floor', 'waiters'].includes(tab) && (
        <div className="kpis compact">
          <StatTile icon="receipt" label="Orders today" value={data.today.orders} />
          <StatTile icon="timer" label="Avg cooking time" value={`${Number(data.today.avg_prep_min).toFixed(1)} min`} />
          <StatTile icon="rupee" label="Paid today" value={money(data.today.revenue, cur)} tone="gold" />
          <StatTile icon="tables" label="Tables in use" value={<>{data.tables.length - (counts.INACTIVE || 0)}<small> / {data.tables.length}</small></>}
            meter={data.tables.length ? (data.tables.length - (counts.INACTIVE || 0)) / data.tables.length : 0} />
          <StatTile icon="users" label="Waiters on shift" value={data.waiters.filter((w) => w.on_shift).length}
            sub={`of ${plural(data.waiters.length, 'waiter')}`} />
        </div>
      )}

      {tab === 'floor' && data && (
        <div className="floor-wrap">
          <div>
            <div className="legend">
              {['INACTIVE', 'OPENED', 'ACTIVE', 'BILL_REQUESTED', 'PAID'].map((s) => <span key={s}><TablePill status={s} /> {counts[s] || 0}</span>)}
            </div>
            {['A', 'B', 'C'].map((sec) => (
              <div key={sec} className="section-row">
                <div className="section-label">Section {sec}</div>
                <div className="floor">
                  {data.tables.filter((t) => t.section === sec).map((t) => {
                    const st = t.session?.status || 'INACTIVE';
                    const open = t.session?.orders.filter((o) => !['SERVED', 'REJECTED', 'CANCELLED'].includes(o.status)).length || 0;
                    return (
                      <button key={t.table_no} className={`tile tile-${st} ${selected === t.table_no ? 'sel' : ''}`} onClick={() => setSelected(t.table_no)}>
                        <div className="tile-no">T{t.table_no}</div>
                        {st === 'INACTIVE'
                          ? <div className="tile-free"><i />Free</div>
                          : <div className="tile-chip"><Icon name={st === 'BILL_REQUESTED' ? 'file' : st === 'PAID' ? 'check' : 'utensils'} size={14} />{TABLE_LABEL[st]}</div>}
                        {t.session && <div className="tile-w">{t.session.waiter_name || 'No waiter yet'}</div>}
                        {open > 0 && <div className="tile-badge" title={`${open} order(s) in progress`}>{open}</div>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <aside className="side-panel">
            {!sel && <div className="empty-box"><Icon name="clipboard" size={52} /><p>Select a table to see its orders.</p></div>}
            {sel && !sel.session && <><h2>Table {sel.table_no}</h2><p className="muted">Inactive. Waiting for guests to scan the QR code.</p></>}
            {sel?.session && (
              <>
                <div className="row between"><h2>Table {sel.table_no}</h2><TablePill status={sel.session.status} /></div>
                <p className="muted small">Opened {clock(sel.session.opened_at)} · {elapsed(sel.session.opened_at, now)} ago</p>
                <label className="small">Waiter
                  <select value={sel.session.waiter_id || ''} onChange={(e) => call(`/admin/sessions/${sel.session.id}/reassign`, { waiterId: Number(e.target.value) }, 'Waiter changed')}>
                    <option value="" disabled>— choose —</option>
                    {data.waiters.map((w) => <option key={w.id} value={w.id}>{w.name}{w.on_shift ? '' : ' (off shift)'}</option>)}
                  </select>
                </label>
                {sel.session.orders.map((o) => (
                  <div key={o.id} className={`w-order st-b-${o.status}`}>
                    <div className="row between"><strong>#{o.order_no}</strong><StatusPill status={o.status} small /></div>
                    <ItemsList items={o.items} />
                    {['PENDING', 'ACCEPTED'].includes(o.status) && (
                      <button className="link danger small" onClick={() => setAsk({
                        title: `Cancel Table ${sel.table_no} order #${o.order_no}?`,
                        items: o.items,
                        text: o.status === 'ACCEPTED' ? 'The kitchen may already have started on it. This cannot be undone.' : 'This cannot be undone.',
                        keepLabel: 'No, keep the order',
                        confirmLabel: 'Yes, cancel order',
                        reasons: ['Guest changed their mind', 'Ordered by mistake', 'Duplicate order'],
                        needReason: true,
                        onConfirm: (reason) => call(`/orders/${o.id}/status`, { to: 'CANCELLED', reason }, 'Order cancelled'),
                      })}>Cancel order</button>
                    )}
                  </div>
                ))}
                {sel.session.bill && <p><b>Bill:</b> {money(sel.session.bill.total, cur)} · {sel.session.bill.status}{Number(sel.session.bill.discount) > 0 ? ` · offer −${money(sel.session.bill.discount, cur)}` : ''}</p>}
                {sel.session.upi_claimed_at && sel.session.bill?.status !== 'PAID' && <div className="banner banner-info">Guests say they paid by UPI. The waiter checks and confirms.</div>}
              </>
            )}
            <hr className="side-sep" />
            <h3 className="side-title"><Icon name="bell" />Alerts</h3>
            {!alerts.length && <div className="alert-row empty"><Icon name="check" size={20} />No alerts.</div>}
            {alerts.map((a, i) => <div key={i} className="alert-row"><Icon name="bell" size={18} /><span><span className="muted small">{clock(a.at)}</span> {a.text}</span></div>)}
          </aside>
        </div>
      )}

      {tab === 'waiters' && data && (
        <div className="waiters-tab">
          <div className="rotation-row">
            {data.sections.map((sec) => (
              <div key={sec.id} className="card rotation" style={{ borderTopColor: sec.color }}>
                <div className="muted small">Section {sec.name} · next new table goes to</div>
                {sec.rotation.length ? (
                  <>
                    <div className="rot-next">{sec.rotation[0]}</div>
                    <div className="muted small">
                      {sec.rotation.length > 1 ? `then ${sec.rotation.slice(1).join(' → ')} → ${sec.rotation[0]} …` : 'only waiter in rotation'}
                    </div>
                    {sec.overflow && <div className="rot-warn">Nobody from section {sec.name} is on shift: rotating among all waiters</div>}
                  </>
                ) : <div className="rot-warn">No waiter on shift</div>}
              </div>
            ))}
          </div>
          <div className="card">
            <table className="grid">
              <thead><tr><th>Waiter</th><th>Sections</th><th>Shift</th><th>Tables today</th><th>Open tables</th><th>Active orders</th><th>Ready, not served</th><th /></tr></thead>
              <tbody>
                {data.waiters.map((w) => (
                  <tr key={w.id}>
                    <td>{w.name}</td>
                    <td>
                      <div className="sec-chips">
                        {data.sections.map((sec) => {
                          const on = w.section_ids.includes(sec.id);
                          const next = on ? w.section_ids.filter((x) => x !== sec.id) : [...w.section_ids, sec.id];
                          return (
                            <button key={sec.id} type="button" className={`sec-chip ${on ? 'on' : ''}`} style={on ? { background: sec.color, borderColor: sec.color } : null}
                              title={on ? `Remove ${w.name} from section ${sec.name}` : `Add ${w.name} to section ${sec.name}`}
                              onClick={() => call(`/admin/staff/${w.id}/sections`, { sectionIds: next }, null, 'PUT')}>
                              {sec.name}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td>{w.on_shift ? <span className="pill tb-ACTIVE">On shift</span> : <span className="pill tb-INACTIVE">Off</span>}</td>
                    <td><strong>{w.tables_today}</strong></td>
                    <td>{w.open_tables}</td><td>{w.active_orders}</td><td>{w.ready_not_served}</td>
                    <td>{w.on_shift
                      ? <button className="btn btn-ghost" onClick={() => call(`/admin/staff/${w.id}/clock-out`, null, `${w.name} clocked out`)}>Clock out</button>
                      : <button className="btn btn-primary" onClick={() => call(`/admin/staff/${w.id}/clock-in`, null, `${w.name} clocked in`)}>Clock in</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">
              Round robin: each new table goes to the next on-shift waiter of its section, in turn, so tables are shared equally.
              That waiter keeps the table until it is closed. Tap a section letter to add or remove a waiter from it.
              If nobody from a section is on shift, its tables rotate among all waiters on shift.
              Waiters must acknowledge within 60 seconds or the table moves to the next waiter in turn.
            </p>
          </div>
        </div>
      )}

      {tab === 'menu' && <MenuTab token={auth.token} cur={cur} push={push} tick={menuTick} />}
      {tab === 'offers' && <OffersTab token={auth.token} push={push} cur={cur} />}
      {tab === 'reports' && <ReportsTab token={auth.token} push={push} cur={cur} />}
      {tab === 'settings' && <SettingsTab token={auth.token} push={push} />}
      {tab === 'qr' && <QrTab token={auth.token} />}
      {ask && <ConfirmDialog {...ask} onClose={() => setAsk(null)} />}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </div>
  );
}

function MenuTab({ token, cur, push, tick }) {
  const [items, setItems] = useState([]);
  const [cats, setCats] = useState([]);
  const [editing, setEditing] = useState(null); // null | {} (new) | item
  const [query, setQuery] = useState('');
  const load = useCallback(async () => {
    try {
      const [i, c] = await Promise.all([api('/admin/menu', { token }), api('/admin/categories', { token })]);
      setItems(i);
      setCats(c);
    } catch (e) {
      push(e.message, 'error');
    }
  }, [token, push]);
  useEffect(() => { load(); }, [load, tick]);

  async function run(path, opts, okText) {
    try {
      const r = await api(path, { token, ...opts });
      if (okText) push(okText, 'ok');
      await load();
      return r;
    } catch (e) {
      push(e.message, 'error');
      return null;
    }
  }
  const toggle = (i) => run(`/admin/menu/${i.id}`, { method: 'PATCH', body: { isAvailable: !i.is_available } });
  const remove = (i) => {
    if (window.confirm(`Remove "${i.name}" from the menu? Customers will no longer see it. Past orders and bills keep it.`)) {
      run(`/admin/menu/${i.id}`, { method: 'DELETE' }, `${i.name} removed from the menu`);
    }
  };

  const q = query.trim().toLowerCase();
  const shown = q ? items.filter((i) => i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)) : items;
  const groups = cats.map((c) => ({ ...c, list: shown.filter((i) => i.category_id === c.id) })).filter((c) => c.list.length || !q);

  return (
    <div className="menu-admin">
      <div className="row between gap wrap menu-tools">
        <input className="menu-search" placeholder="Search items or categories" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="muted small">{items.length} items · {cats.length} categories</span>
        <button className="btn btn-primary" onClick={() => setEditing({})}>+ Add food item</button>
      </div>
      {groups.map((c) => (
        <div key={c.id} className="card menu-cat">
          <h3>{c.name} <span className="muted small">({c.list.length})</span></h3>
          {!c.list.length && <p className="muted small">No items yet. <button className="link" onClick={() => setEditing({ category_id: c.id })}>Add one</button></p>}
          {c.list.length > 0 && (
            <table className="grid">
              <thead><tr><th>Photo</th><th>Item</th><th>Station</th><th>Prep</th><th>Price</th><th>Left</th><th>Status</th><th /></tr></thead>
              <tbody>
                {c.list.map((i) => (
                  <tr key={i.id} className={i.is_available ? '' : 'soldout-row'}>
                    <td><PhotoCell item={i} token={token} push={push} onChanged={load} /></td>
                    <td>
                      <div><span className={`veg ${i.is_veg ? 'v' : 'nv'}`} title={i.is_veg ? 'Veg' : 'Non-veg'} />{i.name}</div>
                      {i.description && <div className="muted small">{i.description}</div>}
                      {i.options?.length > 0 && <div className="opt-tags">{i.options.map((g) => <span key={g.name} className="opt-tag">{g.name}</span>)}</div>}
                    </td>
                    <td className="cap">{i.station}</td>
                    <td>{i.prep_minutes} min</td>
                    <td>{money(i.price, cur)}</td>
                    <td><StockCell item={i} onSave={(v) => run(`/admin/menu/${i.id}`, { method: 'PATCH', body: { stockLeft: v } }, v === null ? `${i.name}: no limit` : `${i.name}: ${v} left`)} /></td>
                    <td><button className={`btn btn-sm ${i.is_available ? 'btn-ok' : 'btn-ghost'}`} onClick={() => toggle(i)}>{i.is_available ? 'Available' : 'Sold out'}</button></td>
                    <td className="right nowrap">
                      <button className="btn btn-sm btn-ghost" onClick={() => setEditing(i)}>Edit</button>{' '}
                      <button className="btn btn-sm btn-ghost danger" onClick={() => remove(i)}>Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
      {editing && (
        <ItemForm
          item={editing} cats={cats} cur={cur} token={token} push={push}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await load(); }}
        />
      )}
    </div>
  );
}

// Portions left: tap to type a number, empty = no limit.
export function StockCell({ item, onSave }) {
  const [v, setV] = useState(null);
  if (v === null) {
    return (
      <button type="button" className={`stock-btn ${item.stock_left == null ? 'none' : item.stock_left <= 5 ? 'low' : ''}`} onClick={() => setV(item.stock_left == null ? '' : String(item.stock_left))}
        title="Set how many portions are left">{item.stock_left == null ? 'No limit' : `${item.stock_left} left`}</button>
    );
  }
  const done = () => { const n = v.trim() === '' ? null : Number(v); setV(null); if (n !== item.stock_left && (n === null || (Number.isInteger(n) && n >= 0))) onSave(n); };
  return <input className="stock-in" type="number" min="0" autoFocus value={v} placeholder="∞" onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') setV(null); }} />;
}

// Dish photo: tap the square to add or change it, ✕ to remove. Stored in the database.
function PhotoCell({ item, token, push, onChanged }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const src = menuImageUrl(item);

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      await uploadMenuImage(item.id, await shrinkImage(file), token);
      push(`Photo saved for ${item.name}`, 'ok');
      await onChanged();
    } catch (err) {
      push(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!window.confirm(`Remove the photo of "${item.name}"?`)) return;
    try {
      await api(`/admin/menu/${item.id}/image`, { method: 'DELETE', token });
      push('Photo removed', 'ok');
      await onChanged();
    } catch (err) {
      push(err.message, 'error');
    }
  }

  return (
    <div className="photo-cell">
      <button type="button" className={`photo-btn ${src ? '' : 'empty'}`} disabled={busy}
        title={src ? 'Change photo' : 'Add photo'} onClick={() => input.current?.click()}>
        {busy ? '…' : src ? <img src={src} alt="" loading="lazy" /> : '+ Photo'}
      </button>
      {src && !busy && <button type="button" className="photo-x" title="Remove photo" aria-label={`Remove photo of ${item.name}`} onClick={remove}><Icon name="x" size={14} strokeWidth={2.6} /></button>}
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={pick} />
    </div>
  );
}

const NEW_CAT = '__new__';

function ItemForm({ item, cats, cur, token, push, onClose, onSaved }) {
  const isNew = !item.id;
  const [f, setF] = useState({
    name: item.name || '',
    categoryId: String(item.category_id || cats[0]?.id || NEW_CAT),
    newCategory: '',
    price: item.price != null ? String(item.price) : '',
    isVeg: item.is_veg ?? true,
    description: item.description || '',
    station: item.station || 'kitchen',
    prepMinutes: String(item.prep_minutes || 15),
    isAvailable: item.is_available ?? true,
    options: JSON.parse(JSON.stringify(item.options || [])),
    stockLeft: item.stock_left != null ? String(item.stock_left) : '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  async function save(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      let categoryId = Number(f.categoryId);
      if (f.categoryId === NEW_CAT) {
        const c = await api('/admin/categories', { method: 'POST', token, body: { name: f.newCategory } });
        categoryId = c.id;
      }
      const body = {
        name: f.name, categoryId, price: f.price, isVeg: f.isVeg, description: f.description,
        station: f.station, prepMinutes: Number(f.prepMinutes), isAvailable: f.isAvailable,
        options: f.options.map((g) => ({ ...g, choices: g.choices.map((c) => ({ ...c, price: Number(c.price) || 0 })) })),
        stockLeft: f.stockLeft === '' ? null : Number(f.stockLeft),
      };
      await api(isNew ? '/admin/menu' : `/admin/menu/${item.id}`, { method: isNew ? 'POST' : 'PATCH', token, body });
      push(isNew ? `${f.name.trim()} added to the menu` : `${f.name.trim()} updated`, 'ok');
      await onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save}>
        <div className="row between"><h2>{isNew ? 'Add food item' : `Edit ${item.name}`}</h2><button type="button" className="btn btn-ghost" onClick={onClose}>Close</button></div>
        <label>Name<input value={f.name} onChange={set('name')} placeholder="e.g. Paneer Tikka" autoFocus required maxLength={60} /></label>
        <div className="form-2">
          <label>Category
            <select value={f.categoryId} onChange={set('categoryId')}>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value={NEW_CAT}>+ New category…</option>
            </select>
          </label>
          <label>Price ({cur})<input type="number" min="0" step="0.5" inputMode="decimal" value={f.price} onChange={set('price')} placeholder="0" required /></label>
        </div>
        {f.categoryId === NEW_CAT && (
          <label>New category name<input value={f.newCategory} onChange={set('newCategory')} placeholder="e.g. Soups" required maxLength={40} /></label>
        )}
        <div className="seg" role="radiogroup" aria-label="Food type">
          <button type="button" className={f.isVeg ? 'on veg-on' : ''} onClick={() => setF((x) => ({ ...x, isVeg: true }))}><span className="veg v" />Veg</button>
          <button type="button" className={!f.isVeg ? 'on nveg-on' : ''} onClick={() => setF((x) => ({ ...x, isVeg: false }))}><span className="veg nv" />Non-veg</button>
        </div>
        <label>Description <span className="muted small">(optional, shown to customers)</span>
          <input value={f.description} onChange={set('description')} placeholder="e.g. Cottage cheese marinated and grilled in tandoor" maxLength={200} />
        </label>
        <div className="form-2">
          <label>Prepared at
            <select value={f.station} onChange={set('station')}>
              <option value="kitchen">Kitchen</option>
              <option value="bar">Bar (drinks)</option>
            </select>
          </label>
          <label>Prep time (minutes)<input type="number" min="1" max="180" value={f.prepMinutes} onChange={set('prepMinutes')} required /></label>
        </div>
        <OptionsEditor value={f.options} cur={cur} onChange={(options) => setF((x) => ({ ...x, options }))} />
        <label>Portions left today <span className="muted small">(optional: empty = no limit; guests see "Only 3 left" and it sells out at 0)</span>
          <input type="number" min="0" max="10000" value={f.stockLeft} onChange={set('stockLeft')} placeholder="No limit" />
        </label>
        <label className="check"><input type="checkbox" checked={f.isAvailable} onChange={set('isAvailable')} /> Available to order now</label>
        {error && <p className="form-error">{error}</p>}
        <div className="row gap end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : isNew ? 'Add to menu' : 'Save changes'}</button>
        </div>
      </form>
    </div>
  );
}

function QrTab({ token }) {
  const [codes, setCodes] = useState([]);
  useEffect(() => { api('/admin/qr', { token }).then(setCodes); }, [token]);
  return (
    <div>
      <div className="row between no-print">
        <p className="muted">Print these and stick one on each table. Each code works only for its own table.</p>
        <button className="btn btn-primary" onClick={() => window.print()}>Print all</button>
      </div>
      <div className="qr-grid">
        {codes.map((c) => (
          <div key={c.tableNo} className="qr-card">
            <div className="qr-title">Table {c.tableNo}</div>
            <img src={c.qr} alt={`QR code for table ${c.tableNo}`} />
            <div className="small">Scan to see the menu &amp; order</div>
            <a className="small no-print" href={c.url} target="_blank" rel="noreferrer">open link</a>
          </div>
        ))}
      </div>
    </div>
  );
}
