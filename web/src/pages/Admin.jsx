import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api, useInfo, useSocket, useToasts, useNow, minutesSince, money, clock, menuImageUrl, shrinkImage, uploadMenuImage,
} from '../lib.js';
import { Brand, TableIcon, Sprig } from '../icons.jsx';
import { Toasts, StatusPill, ConfirmDialog, Switch } from '../components.jsx';
import { SettingsTab, OffersTab, OptionsEditor } from './AdminExtras.jsx';
import { ReportsTab } from './AdminReports.jsx'; // sales, money left, what sells, team and guests for a date range
import { PaymentForm, payLabel } from './AdminPay.jsx';
import { ExpensesTab } from './AdminExpenses.jsx'; // what the restaurant spends; Reports subtract it from sales
import { BillsTab } from './AdminBills.jsx'; // every bill made: view, PDF, print, record payment
import { BillDiscountDialog } from './AdminBillDiscount.jsx';
import { ParcelsTab } from './AdminParcels.jsx'; // takeaway orders: add dishes, hand over, bill
import { Icon, PageHead, Panel, Empty, plural, initials, pad2 } from './AdminCharts.jsx';
import { OverviewTab, FLOOR_STATES, tableState, durText, orderValue } from './AdminOverview.jsx';
import './admin.css';
import './admin-side.css';
import './admin-frame.css'; // reference frame: grey canvas, bare rail, white stage (loaded last)
import './admin-tables.css';
import { ManageTablesButton } from './AdminTablesManage.jsx'; // add, edit and remove tables
import { AddItemsDialog } from './AdminTableOrder.jsx'; // manager adds dishes to a table, straight to the kitchen
import { downloadReceiptPdf, kitchenSlipFromReceipt, unservedSlip, unservedOrders } from '../receiptPdf.js'; // the bill as a PDF / slips
import { printBill, printKitchen } from '../printing.js'; // straight to the bill / kitchen printer through the print agent
import { WaiterDialog, askRemoveWaiter, waiterCode } from './AdminWaitersManage.jsx'; // add, edit and remove waiters
import { WaiterPerformance } from './AdminWaiterPerformance.jsx'; // per-waiter time worked, orders served, ratings
import './admin-menu.css'; // Menu tab: quick filters, grouped dish list
import './admin-confirm.css'; // the Are you sure? pop-up
import './admin-user.css'; // sidebar account button and its menu
import './admin-nav.css'; // sidebar look: groups, active marker, hover and scroll polish
import './admin-mobile.css'; // phone fixes: one-column Menu and QR, waiter cards
import { SuperAdminTab } from './AdminSuper.jsx'; // owner only: every staff account, activity log, system and backup

const TABS = [
  ['overview', 'Overview', 'home'], ['floor', 'Tables', 'grid'], ['waiters', 'Waiters', 'person'], ['menu', 'Menu', 'concierge'],
  ['parcels', 'Parcels', 'bag'], ['offers', 'Offers', 'tag'], ['reports', 'Reports', 'chart'], ['bills', 'Bills', 'receipt'], ['expenses', 'Expenses', 'wallet'], ['settings', 'Settings', 'settings'], ['qr', 'QR codes', 'qr'],
];
// Only the SUPER_ADMIN account sees this section (the server checks the role too).
const SUPER_TAB = ['super', 'Super admin', 'crown'];
const tabsFor = (role) => (role === 'SUPER_ADMIN' ? [...TABS, SUPER_TAB] : TABS);
const TAB_KEY = 'rms.admin.tab';
// sidebar groups: a small heading when the sidebar is open, a thin divider on the icon rail
const NAV_GROUPS = { overview: 'Service', offers: 'Business', settings: 'Setup' };
const MAIN_TABS = 4; // on phones the bottom bar shows the first four; the rest open from the More sheet

/** Closes an open <details> popover on a click outside it or on Escape. */
function useDismiss(ref) {
  useEffect(() => {
    const close = (e) => {
      const d = ref.current;
      if (d?.open && (e.type === 'keydown' ? e.key === 'Escape' : !d.contains(e.target))) d.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [ref]);
}

const SIDE_KEY = 'rms.admin.side';
/** On tablets the opened sidebar floats over the page, so it closes after a pick or Escape. */
const overlaySide = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px) and (max-width: 1100px)').matches;

export default function Admin({ auth, logout }) {
  const info = useInfo();
  const tabs = tabsFor(auth?.user?.role);
  const [tab, setTabState] = useState(() => {
    try { const t = localStorage.getItem(TAB_KEY); return tabs.some(([k]) => k === t) ? t : 'overview'; } catch { return 'overview'; }
  });
  const setTab = useCallback((k) => {
    setTabState(k);
    try { localStorage.setItem(TAB_KEY, k); } catch { /* private mode */ }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [seen, setSeen] = useState(0);
  const [menuTick, setMenuTick] = useState(0);
  const [billTick, setBillTick] = useState(0); // a bill was paid or changed: Reports reload
  const { toasts, push, dismiss } = useToasts();
  const [ask, setAsk] = useState(null); // open "are you sure?" dialog
  const now = useNow(10000);
  // wide screens: the icon rail opens into a labelled sidebar from the logo and closes from its X
  const [sideOpen, setSideOpenState] = useState(() => { try { return localStorage.getItem(SIDE_KEY) === 'open'; } catch { return false; } });
  const setSideOpen = useCallback((open) => {
    setSideOpenState(open);
    try { localStorage.setItem(SIDE_KEY, open ? 'open' : 'closed'); } catch { /* private mode */ }
  }, []);
  useEffect(() => {
    if (!sideOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && overlaySide()) setSideOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sideOpen, setSideOpen]);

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

  const addAlert = (text, tableNo) => setAlerts((a) => [{ at: new Date(), text, tableNo }, ...a].slice(0, 30));
  const connected = useSocket(auth ? { token: auth.token } : null, (name, p) => {
    if (name === 'auth_error') { logout(); return; }
    if (name === 'menu.changed') { setMenuTick((n) => n + 1); return; }
    if (name === 'bill.changed') setBillTick((n) => n + 1);
    if (name === 'alert') addAlert(p.text, p.tableNo);
    if (name === 'table.bill_requested') addAlert(`Table ${p.tableNo} requested the bill`, p.tableNo);
    if (name === 'table.upi_paid') addAlert(`Table ${p.tableNo} says they paid ${money(p.amount, data?.currency || '₹')} by UPI. Waiter to check and confirm.`, p.tableNo);
    load();
  });

  // okText may be a function of the response; resolves the response (or true), false on an error
  async function call(path, body, okText, method = 'POST') {
    try {
      const r = await api(path, { method, token: auth.token, body });
      const text = typeof okText === 'function' ? okText(r) : okText;
      if (text) push(text, 'ok');
      if (method !== 'GET') load();
      return r ?? true;
    } catch (e) {
      push(e.message, 'error', 8000);
      return false;
    }
  }


  const cur = data?.currency || '₹';
  const openTable = (no) => { setSelected(no); setTab('floor'); };
  // keep the current section in view when the (scrolling) sidebar opens or the section changes
  useEffect(() => {
    const nav = document.querySelector('.adm-nav');
    const on = nav?.querySelector('button.on');
    if (!on || nav.scrollHeight <= nav.clientHeight) return; // only the list itself scrolls, never the page
    const top = on.offsetTop - nav.offsetTop;
    if (top < nav.scrollTop) nav.scrollTop = top - 8;
    else if (top + on.offsetHeight > nav.scrollTop + nav.clientHeight) nav.scrollTop = top + on.offsetHeight - nav.clientHeight + 8;
  }, [sideOpen, tab]);
  const billWaiting = data ? data.tables.filter((t) => t.session?.status === 'BILL_REQUESTED').length : 0;
  const loading = <div className="adm-loading" aria-busy="true"><span className="skel skel-kpis" /><span className="skel skel-chart" /></div>;

  return (
    <div className={`admin adm${sideOpen ? ' side-open' : ''}`}>
      {sideOpen && <button type="button" className="adm-side-scrim" aria-label="Close the menu" tabIndex={-1} onClick={() => setSideOpen(false)} />}
      <aside className="adm-side" id="adm-side">
        <div className="adm-brand">
          <h1 className="sr-only">{info.restaurantName || 'Euphoria'} Admin</h1>
          <button type="button" className="adm-brand-btn" aria-expanded={sideOpen} aria-controls="adm-side" aria-label="Expand the menu" title="Expand the menu" onClick={() => setSideOpen(true)}>
            <img className="adm-emblem adm-emblem-icon" src="/icon-64.png" width={64} height={64} alt="" aria-hidden="true" decoding="async" />
          </button>
          <Brand name={info.restaurantName} className="adm-logo" />
          <button type="button" className="adm-side-close" aria-expanded={sideOpen} aria-controls="adm-side" aria-label="Collapse the menu" title="Collapse the menu" onClick={() => setSideOpen(false)}>
            <Icon name="x" size={22} strokeWidth={1.8} />
          </button>
        </div>
        <nav className="adm-nav" aria-label="Admin sections">
          {tabs.map(([k, l, ic], i) => (
            <Fragment key={k}>
            {NAV_GROUPS[k] && <p className="adm-nav-group">{NAV_GROUPS[k]}</p>}
            <button type="button" className={`${tab === k ? 'on' : ''}${i >= MAIN_TABS ? ' extra' : ''}`} aria-current={tab === k ? 'page' : undefined} onClick={() => { setTab(k); if (overlaySide()) setSideOpen(false); }}>
              <Icon name={ic} size={22} strokeWidth={1.6} /><span>{l}</span>
              {k === 'floor' && billWaiting > 0 && <em className="adm-nav-badge" title={`${plural(billWaiting, 'table')} waiting for the bill`}>{billWaiting}</em>}
            </button>
            </Fragment>
          ))}
          <MoreTabs tabs={tabs} tab={tab} setTab={setTab} />
        </nav>
        <UserCard user={auth.user} onLogout={logout} onSettings={() => { setTab('settings'); if (overlaySide()) setSideOpen(false); }} />
      </aside>

      <div className="adm-main">
        <div className="adm-topbar">
          <TopSearch tabs={tabs} tables={data?.tables || []} waiters={data?.waiters || []} onTab={setTab} onOpenTable={openTable} />
          <div className="grow" />
          <span className={`adm-live ${connected ? 'on' : 'off'}`} title={connected ? 'Updates arrive as they happen' : 'Re-checking every 20 s until the live connection is back'}>
            {connected ? 'Live service' : 'Reconnecting…'}
          </span>
          <span className="adm-topbar-sep" aria-hidden="true" />
          <span className="adm-today"><Icon name="calendar" size={20} strokeWidth={1.6} />{new Date(now).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
          <AlertsBell alerts={alerts} unread={alerts.length - seen} onOpen={() => setSeen(alerts.length)} onOpenTable={openTable} />
        </div>

        <main className="adm-page">
          {tab === 'overview' && (data
            ? <OverviewTab data={data} token={auth.token} push={push} cur={cur} now={now} onTab={setTab} onOpenTable={openTable} userName={auth?.user?.name} />
            : <><PageHead title="Service overview" sub="Real-time restaurant performance at a glance." />{loading}</>)}
          {tab === 'floor' && (data
            ? <FloorTab data={data} now={now} cur={cur} selected={selected} setSelected={setSelected} call={call} setAsk={setAsk} token={auth.token} push={push} />
            : <><PageHead title="Tables" sub="Manage tables, check status and take quick actions for a smooth service." />{loading}</>)}
          {tab === 'waiters' && (data
            ? <WaitersTab data={data} call={call} now={now} setAsk={setAsk} token={auth.token} cur={cur} />
            : <><PageHead title="Waiter management" sub="Track shifts and keep service running smoothly." />{loading}</>)}
          {tab === 'menu' && <MenuTab role={auth.user.role} token={auth.token} cur={cur} push={push} tick={menuTick} setAsk={setAsk} />}
          {tab === 'offers' && <OffersTab token={auth.token} push={push} cur={cur} setAsk={setAsk} />}
          {tab === 'reports' && <ReportsTab token={auth.token} push={push} cur={cur} tableCount={data?.tables.length || 0} tick={billTick} />}
          {tab === 'parcels' && <ParcelsTab token={auth.token} cur={cur} push={push} setAsk={setAsk} refreshKey={data} role={auth.user.role} />}
          {tab === 'bills' && <BillsTab token={auth.token} cur={cur} push={push} setAsk={setAsk} refreshKey={data} role={auth.user.role} />}
          {tab === 'expenses' && <ExpensesTab token={auth.token} cur={cur} push={push} setAsk={setAsk} me={auth.user} />}
          {tab === 'settings' && <SettingsTab token={auth.token} push={push} role={auth.user.role} />}
          {tab === 'super' && auth.user.role === 'SUPER_ADMIN' && <SuperAdminTab token={auth.token} me={auth.user} push={push} setAsk={setAsk} logout={logout} />}
          {tab === 'qr' && <QrTab token={auth.token} tables={data?.tables || []} brandName={info.restaurantName} />}
        </main>
      </div>
      {ask && <ConfirmDialog {...ask} onClose={() => setAsk(null)} />}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </div>
  );
}

// ---------------------------------------------------------------- phone tab bar: More sheet
/** Only shown on phones: the sections that don't fit in the bottom bar, in a sheet above it. */
function MoreTabs({ tabs, tab, setTab }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const extra = tabs.slice(MAIN_TABS);
  const current = extra.find(([k]) => k === tab);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  return (
    <div className="adm-more" ref={ref}>
      <button type="button" className={`adm-nav-more${current ? ' on' : ''}${open ? ' open' : ''}`} aria-expanded={open} aria-controls="adm-more-sheet"
        onClick={() => setOpen((o) => !o)}>
        <Icon name={current ? current[2] : 'layers'} size={22} strokeWidth={1.6} /><span>{current ? current[1] : 'More'}</span>
      </button>
      {open && (
        <div id="adm-more-sheet" className="adm-more-sheet">
          {extra.map(([k, l, ic]) => (
            <button key={k} type="button" className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => { setTab(k); setOpen(false); }}>
              <span className="adm-more-ico"><Icon name={ic} size={20} strokeWidth={1.7} /></span>{l}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- sidebar user and alerts
function UserCard({ user, onLogout, onSettings }) {
  const ref = useRef(null);
  useDismiss(ref);
  const role = { SUPER_ADMIN: 'Super admin', ADMIN: 'Admin', MANAGER: 'Manager' }[user.role] || user.role;
  const close = () => { if (ref.current) ref.current.open = false; };
  return (
    <details className="adm-user" ref={ref}>
      <summary aria-label={`${user.name}, ${role}: account menu`} title={`${user.name} · ${role}`}>
        <span className="adm-avatar" aria-hidden="true">{initials(user.name)}</span>
        <span className="adm-user-txt"><b>{user.name}</b><small><Icon name="crown" size={12} strokeWidth={2} />{role}</small></span>
        <span className="adm-user-caret" aria-hidden="true"><Icon name="down" size={16} strokeWidth={2} /></span>
      </summary>
      <div className="adm-user-menu" role="menu" aria-label="Account">
        <div className="adm-user-head">
          <span className="adm-avatar" aria-hidden="true">{initials(user.name)}</span>
          <span><b>{user.name}</b><small>Signed in as {role.toLowerCase()}</small></span>
        </div>
        {onSettings && (
          <button type="button" role="menuitem" onClick={() => { close(); onSettings(); }}>
            <span className="adm-user-mi"><Icon name="settings" size={17} /></span>Settings
          </button>
        )}
        <button type="button" role="menuitem" className="danger" onClick={onLogout}>
          <span className="adm-user-mi"><Icon name="logout" size={17} /></span>Log out
        </button>
      </div>
    </details>
  );
}

/** Top-bar search: jump to a section, a table (by number or its waiter) or the waiters page. */
function TopSearch({ tabs, tables, waiters, onTab, onOpenTable }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef(null);
  const query = q.trim().toLowerCase();
  const results = useMemo(() => {
    if (!query) return [];
    const num = query.replace(/^(table|t)\s*/, '');
    const out = [];
    for (const [k, l, ic] of tabs) if (l.toLowerCase().includes(query)) out.push({ id: `tab-${k}`, icon: ic, text: l, sub: 'Section', go: () => onTab(k) });
    for (const t of tables) {
      const who = t.session?.waiter_name || '';
      if (String(t.table_no).startsWith(num) || (query.length > 1 && who.toLowerCase().includes(query))) {
        out.push({ id: `t-${t.table_no}`, icon: 'tables', text: `Table ${t.table_no}`, sub: t.session ? `In use${who ? ` · ${who}` : ''}` : 'Available', go: () => onOpenTable(t.table_no) });
      }
    }
    for (const w of waiters) if (w.name.toLowerCase().includes(query)) out.push({ id: `w-${w.id}`, icon: 'person', text: w.name, sub: w.on_shift ? 'Waiter · on shift' : 'Waiter · off shift', go: () => onTab('waiters') });
    return out.slice(0, 8);
  }, [query, tables, waiters, onTab, onOpenTable]);
  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    const close = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  const choose = (r) => { r.go(); setQ(''); setOpen(false); };
  const show = open && query.length > 0;
  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(results.length - 1, i + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    if (e.key === 'Enter' && results[active]) { e.preventDefault(); choose(results[active]); }
    if (e.key === 'Escape') { setOpen(false); }
  }
  return (
    <div className="adm-search-top" ref={wrap}>
      <Icon name="search" size={19} />
      <input type="search" role="combobox" aria-expanded={show} aria-controls="adm-search-list" aria-autocomplete="list"
        aria-activedescendant={show && results[active] ? `adm-sr-${results[active].id}` : undefined}
        aria-label="Search tables, waiters and sections" placeholder="Search tables, waiters, sections…"
        value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey} autoComplete="off" />
      {show && (
        <ul id="adm-search-list" role="listbox" className="adm-search-list">
          {!results.length && <li className="adm-search-none" role="option" aria-disabled="true" aria-selected="false">No match for "{q.trim()}"</li>}
          {results.map((r, i) => (
            <li key={r.id} id={`adm-sr-${r.id}`} role="option" aria-selected={i === active} className={i === active ? 'on' : ''}
              onPointerEnter={() => setActive(i)} onPointerDown={(e) => { e.preventDefault(); choose(r); }}>
              <span className="adm-search-ico"><Icon name={r.icon} size={17} /></span>
              <span><b>{r.text}</b><small>{r.sub}</small></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AlertsBell({ alerts, unread, onOpen, onOpenTable }) {
  const ref = useRef(null);
  useDismiss(ref);
  return (
    <details className="adm-bell" ref={ref} onToggle={(e) => e.currentTarget.open && onOpen()}>
      <summary aria-label={unread > 0 ? `Alerts, ${unread} new` : 'Alerts'} title="Alerts">
        <Icon name="bellOutline" size={24} strokeWidth={1.6} />
        {unread > 0 && <i className="adm-bell-dot" aria-hidden="true" />}
      </summary>
      <div className="adm-bell-panel">
        <div className="adm-bell-head"><h2>Alerts</h2><span className="muted small">Since you opened this page</span></div>
        {!alerts.length ? <Empty icon="check" text="No alerts. All quiet." /> : (
          <ul className="adm-feed">
            {alerts.map((a, i) => (
              <li key={i}>
                <span className="adm-feed-t">{clock(a.at)}</span>
                <span className="adm-feed-txt">{a.text}</span>
                {a.tableNo && <button type="button" className="link small" onClick={() => { ref.current.open = false; onOpenTable(a.tableNo); }}>Open table</button>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- floor
function FloorTab({ data, now, cur, selected, setSelected, call, setAsk, token, push }) {
  const [status, setStatus] = useState('all');
  const [waiter, setWaiter] = useState('all');
  const [paying, setPaying] = useState(null);
  const counts = useMemo(() => {
    const c = Object.fromEntries(FLOOR_STATES.map((s) => [s.key, 0]));
    for (const t of data.tables) c[tableState(t)] += 1;
    return c;
  }, [data]);
  const shown = data.tables.filter((t) => (status === 'all' || tableState(t) === status)
    && (waiter === 'all' || (waiter === 'none' ? t.session && !t.session.waiter_id : String(t.session?.waiter_id) === waiter)));
  const sel = data.tables.find((t) => t.table_no === selected);

  return (
    <div className="adm-floor-page">
      <PageHead title="Tables" sub="Manage tables, check status and take quick actions for a smooth service.">
        <ManageTablesButton data={data} call={call} setAsk={setAsk} />
      </PageHead>

      <div className="adm-filterbar">
        <label className="adm-select with-ico"><Icon name="layers" size={18} /><span className="sr-only">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">All status</option>
            {FLOOR_STATES.map((s) => <option key={s.key} value={s.key}>{s.label} ({counts[s.key]})</option>)}
          </select>
        </label>
        <label className="adm-select with-ico"><Icon name="person" size={18} /><span className="sr-only">Waiter</span>
          <select value={waiter} onChange={(e) => setWaiter(e.target.value)}>
            <option value="all">All waiters</option>
            {data.waiters.map((w) => <option key={w.id} value={String(w.id)}>{w.name}</option>)}
            <option value="none">No waiter yet</option>
          </select>
        </label>
        <ul className="adm-floor-legend" aria-label="Tables by status">
          {FLOOR_STATES.map((s) => (
            <li key={s.key} className={counts[s.key] ? '' : 'zero'}>
              <button type="button" className="adm-floor-chip" aria-pressed={status === s.key} onClick={() => setStatus(status === s.key ? 'all' : s.key)}>
                <i style={{ background: s.color }} />{s.label}<b>{counts[s.key]}</b>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="adm-floor">
        <section className="adm-card adm-tiles-card" aria-label="Tables">
          {!shown.length ? <Empty icon="tables" text="No tables match these filters." /> : (
            <div className="adm-tiles">
              {shown.map((t) => {
                const s = t.session;
                const st = tableState(t);
                const meta = FLOOR_STATES.find((x) => x.key === st);
                const open = s?.orders.filter((o) => !['SERVED', 'REJECTED', 'CANCELLED'].includes(o.status)).length || 0;
                const ready = s?.orders.some((o) => o.status === 'READY');
                return (
                  <button key={t.table_no} type="button" className={`adm-tile s-${st} ${selected === t.table_no ? 'sel' : ''}`}
                    aria-pressed={selected === t.table_no} onClick={() => setSelected(t.table_no)}>
                    <span className="adm-tile-top">
                      <TableIcon size={24} /><b className="adm-tile-no">{pad2(t.table_no)}</b>
                      {open > 0 && <em className={`adm-tile-badge ${ready ? 'ready' : ''}`} title={ready ? 'Food ready to serve' : `${plural(open, 'order')} in progress`}>{open}</em>}
                    </span>
                    <span className={`adm-state s-${st}`}><i />{meta.label}</span>
                    <span className="adm-tile-line"><Icon name="clock" size={16} />{s ? durText(minutesSince(s.opened_at, now)) : '—'}</span>
                    <span className={`adm-tile-line ${s && !s.waiter_name ? 'warn' : ''}`}><Icon name="person" size={16} />{s ? (s.waiter_name || 'No waiter') : '—'}</span>
                    {!s && <span className="adm-tile-line adm-tile-seats"><Icon name="users" size={16} />{plural(t.seats || 4, 'seat')}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </section>
        <aside className="adm-card adm-detail" aria-live="polite">
          {!sel ? <Empty icon="tables" text="Select a table to see its orders, waiter and bill." />
            : <TableDetail key={sel.table_no} t={sel} data={data} now={now} cur={cur} call={call} setAsk={setAsk} token={token} push={push} onPay={() => setPaying(sel)} />}
        </aside>
      </div>
      {paying?.session && <PayDialog t={paying} cur={cur} onClose={() => setPaying(null)}
        onPay={async (body) => { if (await call(`/sessions/${paying.session.id}/payment`, body, `Table ${paying.table_no} marked as paid`)) setPaying(null); }} />}
    </div>
  );
}

function TableDetail({ t, data, now, cur, call, setAsk, token, push, onPay }) {
  const s = t.session;
  const [adding, setAdding] = useState(false);
  const [disc, setDisc] = useState(null); // 'new' | 'edit': the Generate-bill / discount dialog
  const canAdd = !s || ['OPENED', 'ACTIVE', 'BILL_REQUESTED'].includes(s.status);
  const addBtn = canAdd && (
    <button type="button" className="btn btn-primary adm-add-items" onClick={() => setAdding(true)}>
      <Icon name="plus" size={19} />Add items
    </button>
  );
  const st = tableState(t);
  const meta = FLOOR_STATES.find((x) => x.key === st);
  const m = (n) => money(n, cur);
  const billable = s ? s.orders.filter((o) => !['REJECTED', 'CANCELLED'].includes(o.status)) : [];
  const items = billable.reduce((n, o) => n + o.items.reduce((a, i) => a + Number(i.qty), 0), 0);
  const value = s ? orderValue(s) : 0;
  const waiting = s ? unservedOrders(s.orders) : [];
  const waitingQty = waiting.reduce((n, o) => n + o.items.reduce((a, i) => a + Number(i.qty), 0), 0);
  return (
    <div className="adm-detail-in">
      <header className="adm-detail-head">
        <TableIcon size={40} />
        <div>
          <h2>Table {pad2(t.table_no)}</h2>
          <p className="muted">{plural(t.seats || 4, 'seat')}</p>
        </div>
        <span className={`adm-state lg s-${st}`}><i />{meta.label}</span>
      </header>

      {!s && (
        <div className="adm-detail-free">
          <Icon name="qr" size={34} strokeWidth={1.5} />
          <p>Free. The table opens when guests scan its QR code and send their first order, or when you add items here.</p>
          {addBtn}
        </div>
      )}

      {s && (
        <>
          <dl className="adm-detail-stats">
            <div><Icon name="clock" size={24} strokeWidth={1.6} /><dt>Elapsed time</dt><dd>{durText(minutesSince(s.opened_at, now))}</dd></div>
            <div><Icon name="receipt" size={24} strokeWidth={1.6} /><dt>Orders</dt><dd>{billable.length}</dd></div>
            <div><Icon name="utensils" size={24} strokeWidth={1.6} /><dt>Order value</dt><dd>{m(value)}</dd></div>
          </dl>

          <div className="adm-detail-sec">
            <h3>Assigned waiter</h3>
            <div className="adm-waiter-row">
              <span className="adm-waiter-name"><Icon name="person" size={22} strokeWidth={1.6} />{s.waiter_name || <span className="muted">No waiter yet</span>}</span>
              <label className="adm-select outline with-ico" title="Give this table to another waiter">
                <Icon name="swap" size={18} />
                <span className="sr-only">Reassign waiter</span>
                <select value="" onChange={(e) => e.target.value && call(`/admin/sessions/${s.id}/reassign`, { waiterId: Number(e.target.value) }, 'Waiter changed')}>
                  <option value="">Reassign waiter</option>
                  {data.waiters.filter((w) => w.id !== s.waiter_id).map((w) => <option key={w.id} value={w.id}>{w.name}{w.on_shift ? '' : ' (off shift)'}</option>)}
                </select>
              </label>
            </div>
          </div>

          <div className="adm-detail-sec">
            <div className="row between"><h3>Order summary</h3><span className="muted">{plural(items, 'item')}</span></div>
            {addBtn && <div className="adm-add-row">{addBtn}{s.status === 'BILL_REQUESTED' && <span className="muted small">Adding items drops the unpaid bill; update it after serving.</span>}</div>}
            {waitingQty > 0 && (
              <div className="adm-unserved-row">
                <button type="button" className="btn btn-sm btn-ghost adm-outline" title="Table number and the dishes not served yet, no prices: prints on the kitchen printer"
                  onClick={() => printKitchen(unservedSlip({ tableNo: t.table_no, orders: s.orders, waiterName: s.waiter_name }), { token, push })}>
                  <Icon name="chef" size={16} />Kitchen slip · not served ({waitingQty})
                </button>
              </div>
            )}
            {!s.orders.length && <p className="muted small">No orders yet.</p>}
            {s.orders.map((o) => (
              <div key={o.id} className={`adm-order ${['REJECTED', 'CANCELLED'].includes(o.status) ? 'void' : ''}`}>
                <div className="adm-order-head">
                  <b>#{o.order_no}</b><span className="muted small">{clock(o.created_at)}</span>
                  <StatusPill status={o.status} small />
                </div>
                <ul className="adm-lines">
                  {o.items.map((i) => {
                    const editable = LINE_EDITABLE.includes(o.status);
                    const label = `${i.name}${i.options?.length ? ` (${i.options.map((x) => x.label || x).join(', ')})` : ''}`;
                    const setQty = (qty) => {
                      const last = qty === 0 && o.items.length === 1;
                      const run = () => call(`/admin/order-items/${i.id}`, qty ? { qty } : null,
                        qty ? `${i.name} ×${qty} · kitchen updated` : last ? `Order #${o.order_no} cancelled` : `${i.name} removed · kitchen updated`, qty ? 'PATCH' : 'DELETE');
                      if (qty) return run();
                      return setAsk({
                        icon: 'trash',
                        title: last ? `Remove ${i.name} and cancel order #${o.order_no}?` : `Remove ${i.name} from order #${o.order_no}?`,
                        text: o.status === 'PREPARING' ? 'The kitchen is already cooking this order and will be told straight away.' : 'The kitchen screen updates straight away.',
                        keepLabel: 'No, keep it',
                        confirmLabel: last ? 'Yes, cancel order' : 'Yes, remove',
                        onConfirm: run,
                      });
                    };
                    return (
                      <li key={i.id} className={editable ? 'adm-line-edit' : ''}>
                        <span>{i.name}{i.options?.length ? <small> · {i.options.map((x) => x.label || x).join(', ')}</small> : null}{i.isDone ? <small className="adm-line-done"> · cooked</small> : null}{i.note ? <small className="adm-line-note">“{i.note}”</small> : null}</span>
                        {editable ? (
                          <span className="adm-line-step" role="group" aria-label={`Quantity of ${label}`}>
                            <button type="button" aria-label={i.qty > 1 ? `One less ${label}` : `Remove ${label}`} title={i.qty > 1 ? 'One less' : 'Remove'} onClick={() => setQty(Number(i.qty) - 1)}>
                              <Icon name={i.qty > 1 ? 'minus' : 'trash'} size={15} />
                            </button>
                            <b aria-live="polite">{i.qty}</b>
                            <button type="button" aria-label={`One more ${label}`} title="One more" disabled={i.qty >= 50} onClick={() => setQty(Number(i.qty) + 1)}><Icon name="plus" size={15} /></button>
                          </span>
                        ) : <span className="adm-x">×{i.qty}</span>}
                        <span className="num">{m(Number(i.unitPrice) * Number(i.qty))}</span>
                        {editable && (i.qty > 1
                          ? <button type="button" className="adm-line-del" aria-label={`Remove ${label}`} title="Remove" onClick={() => setQty(0)}><Icon name="trash" size={15} /></button>
                          : <span aria-hidden="true" />)}
                      </li>
                    );
                  })}
                </ul>
                {['PENDING', 'ACCEPTED', 'PREPARING', 'PREPARED', 'READY'].includes(o.status) && (
                  <button type="button" className={`btn btn-sm adm-serve${o.status === 'READY' ? ' ready' : ''}`} onClick={() => {
                    const serve = () => call(`/orders/${o.id}/serve`, null, (r) => (r.billed
                      ? `Order #${o.order_no} served. Bill #${r.billNo} is ready${r.printed ? ' and printed' : r.printed === false ? ' (printer did not answer)' : ''}`
                      : `Order #${o.order_no} served`));
                    if (o.status === 'READY') return serve();
                    return setAsk({
                      icon: 'check',
                      title: `Mark order #${o.order_no} as served?`,
                      text: 'The kitchen has not marked this food ready yet. It leaves the kitchen screen as served.',
                      keepLabel: 'Not yet',
                      confirmLabel: 'Yes, served',
                      onConfirm: serve,
                    });
                  }}><Icon name="check" size={16} />Mark served</button>
                )}
                {['PENDING', 'ACCEPTED'].includes(o.status) && (
                  <button type="button" className="link danger small" onClick={() => setAsk({
                    title: `Cancel Table ${t.table_no} order #${o.order_no}?`,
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
            <div className="adm-total"><span>Total <small>(order value)</small></span><b>{m(value)}</b></div>
          </div>

          {s.bill && (
            <div className="adm-bill">
              <div className="row between"><h3>Bill #{s.bill.bill_no}</h3>
                <span className={`adm-state s-${s.bill.status === 'PAID' ? 'PAID' : 'BILL_REQUESTED'}`}><i />{s.bill.status === 'PAID' ? `Paid${payLabel(s.bill, cur) ? ` · ${payLabel(s.bill, cur)}` : ''}` : 'Issued'}</span>
              </div>
              <dl>
                <div><dt>Food</dt><dd>{m(s.bill.subtotal)}</dd></div>
                {Number(s.bill.discount) > 0 && <div><dt>{s.bill.offer_text || 'Offer'}</dt><dd>−{m(s.bill.discount)}</dd></div>}
                <div><dt>Tax</dt><dd>{m(s.bill.tax)}</dd></div>
                <div className="tot"><dt>Total</dt><dd>{m(s.bill.total)}</dd></div>
              </dl>
              <div className="adm-bill-print" role="group" aria-label={`Bill #${s.bill.bill_no}`}>
                <button type="button" className="btn btn-sm btn-ghost adm-outline" onClick={async () => {
                  const r = await call(`/sessions/${s.id}/receipt`, null, null, 'GET');
                  if (r) downloadReceiptPdf(r);
                }}><Icon name="download" size={16} />PDF</button>
                <button type="button" className="btn btn-sm btn-ghost adm-outline" title="Prints on the bill printer" onClick={() => (
                  printBill(s.id, () => call(`/sessions/${s.id}/receipt`, null, null, 'GET'), { token, push, cur })
                )}><Icon name="printer" size={16} />Print</button>
                <button type="button" className="btn btn-sm btn-ghost adm-outline" title="Table and dishes only, no prices: prints on the kitchen printer" onClick={async () => {
                  const r = await call(`/sessions/${s.id}/receipt`, null, null, 'GET');
                  if (r) printKitchen(kitchenSlipFromReceipt(r), { token, push });
                }}><Icon name="chef" size={16} />Kitchen slip</button>
              </div>
            </div>
          )}
          {s.upi_claimed_at && s.bill?.status !== 'PAID' && <div className="banner banner-info"><Icon name="mobile" size={18} />Guests say they paid by UPI. Check the money arrived before marking it paid.</div>}

          <div className="adm-detail-actions">
            {disc && s && (
              <BillDiscountDialog sessionId={s.id} token={token} cur={cur} editing={disc === 'edit'} onClose={() => setDisc(null)}
                onSubmit={(body) => call(`/sessions/${s.id}/bill`, body, disc === 'edit' ? 'Bill updated' : `Bill ready for Table ${t.table_no}`)} />
            )}
            {!s.bill && ['ACTIVE', 'BILL_REQUESTED'].includes(s.status) && (
              <button type="button" className="btn btn-primary" onClick={() => setDisc('new')}>
                <Icon name="file" size={19} />Generate bill
              </button>
            )}
            {s.bill?.status === 'ISSUED' && (
              <>
                <button type="button" className="btn btn-ghost adm-outline" onClick={() => call(`/sessions/${s.id}/bill`, null, 'Bill updated')} title="Recalculate the bill (for example after an order was served)">
                  <Icon name="refresh" size={18} />Update bill
                </button>
                <button type="button" className="btn btn-ghost adm-outline" onClick={() => setDisc('edit')} title="Give or change a discount on this bill">
                  <Icon name="tag" size={18} />{Number(s.bill.extra_discount) > 0 ? 'Change discount' : 'Discount'}
                </button>
                <button type="button" className="btn btn-primary" onClick={onPay}><Icon name="tick" size={19} />Mark as paid</button>
              </>
            )}
            {s.status === 'PAID' && (
              <button type="button" className="btn btn-primary" onClick={() => setAsk({
                title: `Close Table ${t.table_no}?`,
                text: 'The table becomes free for the next guests. Its orders and bill stay in the reports.',
                keepLabel: 'Not yet',
                confirmLabel: 'Yes, close table',
                onConfirm: () => call(`/sessions/${s.id}/close`, null, `Table ${t.table_no} is free again`),
              })}><Icon name="check" size={19} />Close table</button>
            )}
          </div>
        </>
      )}
      {adding && <AddItemsDialog tableNo={t.table_no} token={token} cur={cur} onClose={() => setAdding(false)}
        onSend={(body) => call(`/admin/tables/${t.table_no}/orders`, body, `Table ${t.table_no}: order sent to the kitchen`)} />}
    </div>
  );
}

const LINE_EDITABLE = ['PENDING', 'ACCEPTED', 'PREPARING']; // dishes not finished yet can still be changed

// the whole bill by one method, or split across cash / UPI / card (see AdminPay.jsx)
function PayDialog({ t, cur, onClose, onPay }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal adm-modal" role="dialog" aria-modal="true" aria-label={`Mark Table ${t.table_no} as paid`}>
        <div className="adm-modal-head"><h2>Mark Table {t.table_no} as paid</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button></div>
        <p className="adm-pay-total">{money(Math.round(Number(t.session.bill.total)), cur)}<span className="muted small">Bill #{t.session.bill.bill_no}</span></p>
        <PaymentForm total={t.session.bill.total} cur={cur} initialMethod={t.session.upi_claimed_at ? 'upi' : 'cash'} busy={busy} onCancel={onClose}
          onSubmit={async (body) => { setBusy(true); await onPay(body); setBusy(false); }} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- waiters
function WaitersTab({ data, call, now, setAsk, token, cur }) {
  const [shift, setShift] = useState('all');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | waiter
  const onShift = data.waiters.filter((w) => w.on_shift);
  const waiting = data.tables.filter((t) => t.session && !t.session.waiter_id);
  const readyTotal = data.waiters.reduce((n, w) => n + Number(w.ready_not_served || 0), 0);
  const query = q.trim().toLowerCase();
  const shown = data.waiters.filter((w) => (shift === 'all' || (shift === 'on') === w.on_shift)
    && (!query || [w.name, w.email, w.phone, waiterCode(w.id)].some((v) => String(v || '').toLowerCase().includes(query))));
  const stats = [
    ['users', 'On shift', onShift.length, `of ${plural(data.waiters.length, 'waiter')}`, 'on'],
    ['clock', 'Off shift', data.waiters.length - onShift.length, 'not clocked in', ''],
    ['bell', 'Waiting for a waiter', waiting.length, waiting.length ? 'tables need someone' : 'all tables covered', waiting.length ? 'warn' : ''],
    ['concierge', 'Ready to serve', readyTotal, 'orders at the pass', readyTotal ? 'hot' : ''],
  ];
  return (
    <div className="adm-waiters-page">
      <PageHead title="Waiter management" sub="Add your team, track shifts and keep service running smoothly.">
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={18} />Add waiter</button>
      </PageHead>

      <ul className="adm-wk">
        {stats.map(([icon, label, value, note, tone]) => (
          <li key={label} className={tone}>
            <span className="adm-wk-ico" aria-hidden="true"><Icon name={icon} size={20} /></span>
            <span className="adm-wk-label">{label}</span>
            <b>{value}</b>
            <small>{note}</small>
          </li>
        ))}
      </ul>

      <Panel title={`Waiter roster (${data.waiters.length})`} sub="Live staff, shifts and service load."
        tools={(
          <div className="adm-tools">
            <div className="adm-seg" role="group" aria-label="Shift">
              {[['all', 'All'], ['on', 'On shift'], ['off', 'Off shift']].map(([k, label]) => (
                <button key={k} type="button" aria-pressed={shift === k} onClick={() => setShift(k)}>{label}</button>
              ))}
            </div>
            <label className="search-field adm-search"><Icon name="search" size={18} /><span className="sr-only">Search waiter</span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or ID…" />
            </label>
          </div>
        )}>
        <div className="adm-scroll">
          <table className="adm-table roster adm-wr">
            <thead><tr><th>Waiter</th><th>Contact</th><th>Shift</th><th className="num">Open tables</th><th className="num">Active orders</th><th className="num">Ready</th><th className="num">Today</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {shown.map((w) => (
                <tr key={w.id} className={w.on_shift ? 'on' : 'off'}>
                  <td><span className="adm-who"><span className="adm-avatar" aria-hidden="true">{initials(w.name)}</span><span><b>{w.name}</b><small>ID {waiterCode(w.id)}</small></span></span></td>
                  <td><span className="adm-wr-contact">
                    {w.email ? <span><Icon name="mail" size={15} />{w.email}</span> : <span className="muted">No email</span>}
                    {w.phone && <span><Icon name="phone" size={15} />{w.phone}</span>}
                  </span></td>
                  <td>{w.on_shift ? <span className="adm-state s-ACTIVE"><i />On shift</span> : <span className="adm-state s-INACTIVE"><i />Off shift</span>}</td>
                  <td className="num"><span className="adm-count"><TableIcon size={20} />{w.open_tables}</span></td>
                  <td className="num"><span className="adm-count"><Icon name="receipt" size={18} />{w.active_orders}</span></td>
                  <td className="num"><span className={`adm-count ${w.ready_not_served ? 'hot' : ''}`}><Icon name="concierge" size={19} />{w.ready_not_served}</span></td>
                  <td className="num"><b>{w.tables_today}</b></td>
                  <td><span className="adm-wr-actions">
                    {w.on_shift
                      ? <button type="button" className="btn btn-sm adm-outline" onClick={() => call(`/admin/staff/${w.id}/clock-out`, null, `${w.name} clocked out`)}><Icon name="clock" size={17} />Clock out</button>
                      : <button type="button" className="btn btn-sm btn-primary" onClick={() => call(`/admin/staff/${w.id}/clock-in`, null, `${w.name} clocked in`)}><Icon name="clock" size={17} />Clock in</button>}
                    <button type="button" className="icon-btn adm-wr-icon" aria-label={`Edit ${w.name}`} title="Edit" onClick={() => setEditing(w)}><Icon name="edit" size={18} /></button>
                    <button type="button" className="icon-btn adm-wr-icon danger" aria-label={`Remove ${w.name}`} title={w.open_tables ? 'Move their open tables first' : 'Remove'}
                      disabled={w.open_tables > 0} onClick={() => askRemoveWaiter(w, call, setAsk)}><Icon name="trash" size={18} /></button>
                  </span></td>
                </tr>
              ))}
              {!shown.length && (
                <tr><td colSpan={8}>
                  {data.waiters.length
                    ? <Empty icon="users" text="No waiters match these filters." />
                    : <div className="adm-wr-empty"><Empty icon="users" text="No waiters yet. Add your first one to start taking tables." />
                      <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={18} />Add waiter</button></div>}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="adm-footnote">
          <Icon name="info" size={16} />
          A waiter can&apos;t clock out or be removed while they serve open tables; clocking one out here sends their tables back to the waiting list.
          Use Reassign waiter on the Tables tab to move a table.
        </p>
      </Panel>

      <WaiterPerformance token={token} cur={cur} refresh={data.waiters} />

      <div className="adm-grid two">
        <Panel title={`Waiting for a waiter (${waiting.length})`} sub="Tables nobody has accepted yet." icon="bell">
          {!waiting.length ? <Empty icon="tables" text="Every open table has a waiter." /> : (
            <ul className="adm-next">
              {waiting.map((t) => (
                <li key={t.table_no}>
                  <b className="adm-next-who"><TableIcon size={20} />Table {pad2(t.table_no)}</b>
                  <span className="adm-soft-pill">waiting {durText(minutesSince(t.session.opened_at, now))}</span>
                  {!onShift.length && <span className="adm-warn-pill"><Icon name="warn" size={15} />No waiter on shift</span>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="How tables are shared" sub="Any waiter on shift can accept a new table." icon="refresh">
          <ol className="adm-wsteps">
            <li><b>New table</b><span>Shows up for every waiter on shift.</span></li>
            <li><b>Accepted</b><span>The first waiter to accept serves it: every order, the bill and the close.</span></li>
            <li><b>Feedback</b><span>The guests&apos; rating is credited to that waiter.</span></li>
          </ol>
        </Panel>
      </div>

      {editing && <WaiterDialog waiter={editing === 'new' ? null : editing} call={call} onClose={() => setEditing(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- menu
const CAT_ICONS = [
  [/biryani|rice|pulao/i, 'pot'], [/starter|tikka|kebab|tandoor|grill|snack/i, 'drumstick'], [/dessert|sweet|ice/i, 'icecream'],
  [/bread|naan|roti|paratha|kulcha/i, 'bread'], [/beverage|drink|juice|shake|mocktail|bar|soda/i, 'drink'], [/coffee|tea|chai/i, 'coffee'],
  [/south|dosa|idli|vada/i, 'leaf'], [/salad/i, 'salad'], [/soup|curr|gravy|dal|masala|paneer/i, 'soup'], [/cake|bak/i, 'cake'], [/chinese|noodle/i, 'cross'],
];
const catIcon = (name) => (CAT_ICONS.find(([re]) => re.test(name)) || [null, 'utensils'])[1];

function MenuTab({ role, token, cur, push, tick, setAsk }) {
  // Admins and managers add dishes, give a dish its first photo, mark sold out and remove dishes;
  // editing a dish and changing or removing a photo is for the super admin (the server checks this too).
  const owner = role === 'SUPER_ADMIN';
  const [items, setItems] = useState([]);
  const [cats, setCats] = useState([]);
  const [editing, setEditing] = useState(null); // null | {} (new) | item
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('all');
  const [avail, setAvail] = useState('all');
  const [stock, setStock] = useState('all');
  const [newCat, setNewCat] = useState(null);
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
  const toggle = (i) => run(`/admin/menu/${i.id}`, { method: 'PATCH', body: { isAvailable: !i.is_available } }, i.is_available ? `${i.name} marked sold out` : `${i.name} is available again`);
  const remove = (i) => setAsk({
    icon: 'trash',
    title: `Remove ${i.name}?`,
    text: 'Guests will no longer see it on the menu. Past orders and bills keep it.',
    keepLabel: 'No, keep it',
    confirmLabel: 'Yes, remove dish',
    onConfirm: () => run(`/admin/menu/${i.id}`, { method: 'DELETE' }, `${i.name} removed from the menu`),
  });
  async function addCategory(e) {
    e.preventDefault();
    const name = newCat.trim();
    if (!name) return;
    if (await run('/admin/categories', { method: 'POST', body: { name } }, `Category "${name}" added`)) setNewCat(null);
  }

  const q = query.trim().toLowerCase();
  const shown = items.filter((i) => (cat === 'all' || i.category_id === cat)
    && (!q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q) || (i.description || '').toLowerCase().includes(q))
    && (avail === 'all' || (avail === 'on') === !!i.is_available)
    && (stock === 'all' || (stock === 'none' ? i.stock_left == null : stock === 'low' ? i.stock_left != null && i.stock_left <= 5 : i.stock_left != null)));
  const catName = cat === 'all' ? 'All dishes' : cats.find((c) => c.id === cat)?.name || 'Dishes';
  // on "All dishes" with no search, the list is split under one heading per category
  const groups = cat === 'all' && !q
    ? [...cats.map((c) => [c.name, shown.filter((i) => i.category_id === c.id)]),
      ['Other', shown.filter((i) => !cats.some((c) => c.id === i.category_id))]].filter(([, l]) => l.length)
    : [[null, shown]];
  const catCol = groups[0]?.[0] === null && cat === 'all'; // search results across categories keep a Category column
  const inCat = items.filter((i) => cat === 'all' || i.category_id === cat);
  const isLow = (i) => i.stock_left != null && i.stock_left <= 5;
  const counts = { all: inCat.length, on: inCat.filter((i) => i.is_available).length, off: inCat.filter((i) => !i.is_available).length, low: inCat.filter(isLow).length };
  const quick = [
    ['all', 'Dishes', counts.all, 'utensils', () => { setAvail('all'); setStock('all'); }, avail === 'all' && stock === 'all'],
    ['on', 'Available', counts.on, 'check', () => { setAvail('on'); setStock('all'); }, avail === 'on' && stock === 'all'],
    ['off', 'Sold out', counts.off, 'alert', () => { setAvail('off'); setStock('all'); }, avail === 'off' && stock === 'all'],
    ['low', '5 or fewer left', counts.low, 'stock', () => { setAvail('all'); setStock('low'); }, avail === 'all' && stock === 'low'],
  ];

  return (
    <div className="adm-menu-page">
      <PageHead title="Menu management" sub={owner ? 'Create, update and organise your restaurant menu.'
        : 'Add dishes, give a dish its first photo, mark dishes sold out or remove them. Only the super admin can edit a dish or change a photo.'}>
        <label className="search-field adm-search wide"><Icon name="search" size={20} /><span className="sr-only">Search dishes</span>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search dishes…" />
        </label>
        <button type="button" className="btn btn-primary btn-big" onClick={() => setEditing(cat === 'all' ? {} : { category_id: cat })}><Icon name="plus" size={20} />Add dish</button>
      </PageHead>

      <ul className="adm-mk" aria-label="Quick filters">
        {quick.map(([k, label, n, icon, pick, on]) => (
          <li key={k}>
            <button type="button" className={`adm-mk-${k}`} aria-pressed={on} onClick={pick}>
              <span className="adm-mk-ico" aria-hidden="true"><Icon name={icon} size={19} /></span>
              <span className="adm-mk-label">{label}</span>
              <b>{n}</b>
            </button>
          </li>
        ))}
      </ul>

      <div className="adm-menu">
        <Panel title="Categories" sub="Tap one to filter the list." className="adm-cats-card">
          <ul className="adm-cats">
            <li><button type="button" className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}><Icon name="soup" size={22} strokeWidth={1.6} /><span>All dishes</span><em>{items.length}</em></button></li>
            {cats.map((c) => (
              <li key={c.id}><button type="button" className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>
                <Icon name={catIcon(c.name)} size={22} strokeWidth={1.6} /><span>{c.name}</span><em>{items.filter((i) => i.category_id === c.id).length}</em>
              </button></li>
            ))}
          </ul>
          {newCat == null
            ? <button type="button" className="btn adm-outline adm-full" onClick={() => setNewCat('')}><Icon name="plus" size={18} />New category</button>
            : (
              <form className="adm-newcat" onSubmit={addCategory}>
                <input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="e.g. Soups" maxLength={40} autoFocus aria-label="New category name" />
                <button className="btn btn-primary btn-sm">Add</button>
                <button type="button" className="icon-btn" aria-label="Cancel" onClick={() => setNewCat(null)}><Icon name="x" size={18} /></button>
              </form>
            )}
        </Panel>

        <Panel title={`${catName} (${shown.length})`} sub={q ? `Matching “${query.trim()}”.` : 'Photos, prices, stock and availability. Changes reach guests at once.'}
          tools={(
            <div className="adm-tools">
              <div className="adm-seg" role="group" aria-label="Availability">
                {[['all', 'All'], ['on', 'Available'], ['off', 'Sold out']].map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={avail === k} onClick={() => setAvail(k)}>{l}</button>
                ))}
              </div>
              <label className="adm-select"><span className="sr-only">Stock</span>
                <select value={stock} onChange={(e) => setStock(e.target.value)}>
                  <option value="all">Stock: All</option><option value="limited">Limited</option><option value="low">5 or fewer left</option><option value="none">No limit</option>
                </select>
              </label>
            </div>
          )}>
          {!shown.length ? (
            <Empty icon="utensils" text={items.length ? 'No dishes match.' : 'No dishes yet.'}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing(cat === 'all' ? {} : { category_id: cat })}><Icon name="plus" size={17} />Add dish</button>
            </Empty>
          ) : (
            <div className="adm-scroll">
              <table className="adm-table dishes adm-dishes">
                <thead><tr><th>Dish</th>{catCol && <th>Category</th>}<th className="num">Price</th><th className="center">Stock</th><th className="center">Available</th><th className="center"><span className="sr-only">Actions</span></th></tr></thead>
                {groups.map(([name, list]) => (
                  <tbody key={name || 'all'}>
                    {name && (
                      <tr className="adm-dish-group">
                        <th colSpan={5} scope="colgroup">
                          <span><Icon name={catIcon(name)} size={18} strokeWidth={1.7} />{name}<em>{list.length}</em></span>
                        </th>
                      </tr>
                    )}
                    {list.map((i) => (
                      <tr key={i.id} className={i.is_available ? '' : 'off'}>
                      <td>
                        <div className="adm-dish">
                          <PhotoCell item={i} owner={owner} token={token} push={push} onChanged={load} setAsk={setAsk} />
                          <div className="adm-dish-txt">
                            <b><span className={`veg ${i.is_veg ? 'v' : 'nv'}`} title={i.is_veg ? 'Veg' : 'Non-veg'} />{i.name}</b>
                            {!i.is_available && <span className="adm-soldout">Sold out</span>}
                            {i.description && <span className="adm-dish-desc">{i.description}</span>}
                            <span className="adm-dish-meta">
                              <span className="cap">{i.station === 'bar' ? 'drinks' : i.station}</span> · {i.prep_minutes} min
                              {!Number(i.gst_applicable ?? 1) && <em className="adm-nogst">No GST</em>}
                              {i.options?.map((g) => <em key={g.name}>{g.name}</em>)}
                            </span>
                          </div>
                        </div>
                      </td>
                      {catCol && <td><span className="adm-cat-pill"><Icon name={catIcon(i.category)} size={18} strokeWidth={1.6} />{i.category}</span></td>}
                      <td className="num adm-price">{money(i.price, cur)}</td>
                      <td className="center"><StockCell item={i} onSave={(v) => run(`/admin/menu/${i.id}`, { method: 'PATCH', body: { stockLeft: v } }, v === null ? `${i.name}: no limit` : `${i.name}: ${v} left`)} /></td>
                      <td className="center"><Switch on={!!i.is_available} onChange={() => toggle(i)} ariaLabel={`${i.name} available to order`} /></td>
                      <td className="center nowrap">
                        {owner
                          ? <button type="button" className="icon-btn adm-icon-btn adm-wr-icon" title="Edit" aria-label={`Edit ${i.name}`} onClick={() => setEditing(i)}><Icon name="edit" size={18} /></button>
                          : <span className="icon-btn adm-icon-btn adm-wr-icon adm-locked-ico" title="Only the super admin can edit a dish" role="img" aria-label={`Editing ${i.name} is for the super admin only`}><Icon name="lock" size={17} /></span>}
                        <button type="button" className="icon-btn adm-icon-btn adm-wr-icon danger" title="Remove" aria-label={`Remove ${i.name}`} onClick={() => remove(i)}><Icon name="trash" size={18} /></button>
                      </td>
                    </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
          )}
        </Panel>
      </div>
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
      <button type="button" className={`adm-stock ${item.stock_left == null ? 'none' : item.stock_left <= 5 ? 'low' : ''}`} onClick={() => setV(item.stock_left == null ? '' : String(item.stock_left))}
        title="Set how many portions are left" aria-label={`${item.name}: ${item.stock_left == null ? 'no limit' : `${item.stock_left} left`}. Change`}>
        {item.stock_left == null ? '∞' : item.stock_left}
      </button>
    );
  }
  const done = () => { const n = v.trim() === '' ? null : Number(v); setV(null); if (n !== item.stock_left && (n === null || (Number.isInteger(n) && n >= 0))) onSave(n); };
  return <input className="adm-stock-in" type="number" min="0" autoFocus value={v} placeholder="∞" aria-label="Portions left (empty for no limit)" onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') setV(null); }} />;
}

// Dish photo: tap the square to add or change it, ✕ to remove. Stored in the database.
function PhotoCell({ item, owner, token, push, onChanged, setAsk }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const src = menuImageUrl(item);
  const locked = !!src && !owner; // the photo is set: only the super admin can change or remove it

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
  function remove() {
    setAsk({
      icon: 'photo',
      title: `Remove the photo of ${item.name}?`,
      text: 'Guests will see the dish without a picture until you add a new one.',
      keepLabel: 'No, keep photo',
      confirmLabel: 'Yes, remove photo',
      onConfirm: async () => {
    try {
      await api(`/admin/menu/${item.id}/image`, { method: 'DELETE', token });
      push('Photo removed', 'ok');
      await onChanged();
    } catch (err) {
      push(err.message, 'error');
    }
      },
    });
  }

  return (
    <div className="adm-photo">
      <button type="button" className={`adm-photo-btn ${src ? '' : 'empty'}${locked ? ' locked' : ''}`} disabled={busy || locked}
        title={locked ? 'Only the super admin can change this photo' : src ? 'Change photo' : 'Add photo'}
        aria-label={locked ? `Photo of ${item.name} (only the super admin can change it)` : src ? `Change photo of ${item.name}` : `Add a photo of ${item.name}`} onClick={() => input.current?.click()}>
        {busy ? <span className="adm-photo-busy" /> : src ? <img src={src} alt="" loading="lazy" /> : <><Icon name="photo" size={22} strokeWidth={1.6} /><span>Add photo</span></>}
      </button>
      {src && !busy && owner && <button type="button" className="adm-photo-x" title="Remove photo" aria-label={`Remove photo of ${item.name}`} onClick={remove}><Icon name="x" size={13} strokeWidth={2.6} /></button>}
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
    gstApplicable: item.gst_applicable == null ? true : !!Number(item.gst_applicable),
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
        name: f.name, categoryId, price: f.price, isVeg: f.isVeg, gstApplicable: f.gstApplicable, description: f.description,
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
      <form className="modal adm-modal wide" onSubmit={save}>
        <div className="adm-modal-head"><h2>{isNew ? 'Add dish' : `Edit ${item.name}`}</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button></div>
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
          <button type="button" role="radio" aria-checked={f.isVeg} className={f.isVeg ? 'on veg-on' : ''} onClick={() => setF((x) => ({ ...x, isVeg: true }))}><span className="veg v" />Veg</button>
          <button type="button" role="radio" aria-checked={!f.isVeg} className={!f.isVeg ? 'on nveg-on' : ''} onClick={() => setF((x) => ({ ...x, isVeg: false }))}><span className="veg nv" />Non-veg</button>
        </div>
        <label>Description <span className="muted small">(optional, shown to guests)</span>
          <input value={f.description} onChange={set('description')} placeholder="e.g. Cottage cheese marinated and grilled in the tandoor" maxLength={200} />
        </label>
        <div className="form-2">
          <label>Prepared at
            <select value={f.station} onChange={set('station')}>
              <option value="kitchen">Kitchen</option>
              <option value="bar">Drinks</option>
            </select>
          </label>
          <label>Prep time (minutes)<input type="number" min="1" max="180" value={f.prepMinutes} onChange={set('prepMinutes')} required /></label>
        </div>
        <OptionsEditor value={f.options} cur={cur} onChange={(options) => setF((x) => ({ ...x, options }))} />
        <label>Portions left today <span className="muted small">(optional: empty = no limit; guests see "Only 3 left" and it sells out at 0)</span>
          <input type="number" min="0" max="10000" value={f.stockLeft} onChange={set('stockLeft')} placeholder="No limit" />
        </label>
        <div className="adm-switch-row adm-gst-row">
          <Switch on={f.gstApplicable} onChange={() => setF((x) => ({ ...x, gstApplicable: !x.gstApplicable }))} label={f.gstApplicable ? 'GST applies to this dish' : 'No GST on this dish'} />
          <span className="muted small">{f.gstApplicable ? 'GST from Settings is added on the bill.' : 'The bill adds no GST for this dish.'}</span>
        </div>
        <div className="adm-switch-row">
          <Switch on={f.isAvailable} onChange={() => setF((x) => ({ ...x, isAvailable: !x.isAvailable }))} label={f.isAvailable ? 'Available to order now' : 'Sold out for now'} />
        </div>
        {error && <p className="form-error">{error}</p>}
        <div className="row gap end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : isNew ? 'Add to menu' : 'Save changes'}</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- QR codes
function QrTab({ token, tables, brandName }) {
  const [codes, setCodes] = useState(null);
  const [copied, setCopied] = useState(null);
  useEffect(() => { api('/admin/qr', { token }).then(setCodes).catch(() => setCodes([])); }, [token]);
  const shortUrl = (u) => { try { const x = new URL(u); return `${x.host}${x.pathname}`; } catch { return u; } };
  async function copy(c) {
    try { await navigator.clipboard.writeText(c.url); setCopied(c.tableNo); setTimeout(() => setCopied(null), 1600); } catch { /* clipboard blocked */ }
  }
  return (
    <div className="adm-qr-page">
      <PageHead title="Table QR codes" sub="A unique QR code for each table. Guests scan it to see the menu and order.">
        <button type="button" className="btn btn-primary btn-big" onClick={() => window.print()} disabled={!codes?.length}><Icon name="printer" size={20} />Print all</button>
      </PageHead>
      {!codes ? <div className="adm-loading" aria-busy="true"><span className="skel skel-chart" /></div> : (
        <div className="adm-qr">
          <Panel title={`Tables (${codes.length})`} sub="Each code only opens its own table." className="adm-qr-list-card">
            <div className="adm-scroll">
              <table className="adm-table qr-list">
                <thead><tr><th>Table</th><th>QR link</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {codes.map((c) => {
                    const t = tables.find((x) => x.table_no === c.tableNo);
                    const st = t ? tableState(t) : 'INACTIVE';
                    const meta = FLOOR_STATES.find((x) => x.key === st);
                    return (
                      <tr key={c.tableNo}>
                        <td><span className="adm-tno">T{c.tableNo}</span></td>
                        <td><a className="adm-link" href={c.url} target="_blank" rel="noreferrer" title="Open as a guest (opens in a new tab)"><Icon name="link" size={16} />{shortUrl(c.url)}</a></td>
                        <td><span className={`adm-state s-${st}`}><i />{meta.label}</span></td>
                        <td className="nowrap">
                          <button type="button" className="icon-btn adm-icon-btn" title="Copy link" aria-label={`Copy the link for table ${c.tableNo}`} onClick={() => copy(c)}>
                            <Icon name={copied === c.tableNo ? 'tick' : 'copy'} size={17} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="Printable table QR codes" sub="Print on card stock and stand one on each table." className="adm-qr-print">
            <div className="adm-qr-cards">
              {codes.map((c) => (
                <article key={c.tableNo} className="adm-qr-card">
                  <div className="adm-qr-brand"><Brand name={brandName} className="adm-qr-logo" /></div>
                  <h3>Table T{c.tableNo}</h3>
                  <span className="adm-diamond" aria-hidden="true" />
                  <img src={c.qr} alt={`QR code for table ${c.tableNo}`} />
                  <span className="adm-qr-scan"><Icon name="mobile" size={16} />Scan to order</span>
                  <Sprig className="adm-qr-sprig l" /><Sprig className="adm-qr-sprig r" />
                </article>
              ))}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
