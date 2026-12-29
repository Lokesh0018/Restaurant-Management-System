// Admin screens added on top of the floor / waiters / menu / QR tabs:
// Settings (bill details, UPI, tax), Offers, Reports, and the dish options editor used in the menu form.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ThanksNote, PayQr, BillLogo } from './AdminBills.jsx'; // the bill's thank-you note and UPI pay QR
import { api, money, menuImageUrl } from '../lib.js';
import { Sprig } from '../icons.jsx';
import { Switch } from '../components.jsx';
import './admin-settings.css';
import './admin-offers.css';
import { SalesTrends } from './AdminSales.jsx'; // daily / weekly / monthly / yearly sales
import { catInfo } from './AdminExpenses.jsx'; // expense categories: label, icon, colour
import {
  Icon, PageHead, Panel, StatTile, AreaChart, ColumnChart, PairColumns, PaymentBreakdown, TableView, CellBar, Empty, Delta, Legend,
  change, fillDays, fillHours, ymd, addDays, daysBetween, shortDay, longDay, fullDate, hourLabel, tickMoney, plural, pctText, initials,
  Donut, PartList, compactMoney,
} from './AdminCharts.jsx';

// ---------------------------------------------------------------- settings
const F = {
  restaurantName: ['Restaurant name', 'e.g. Euphoria Fine Dine', 60],
  tagline: ['Tagline (optional)', 'e.g. Multicuisine Restaurant', 150],
  address: ['Address', 'e.g. Shop 12, Crescent Plaza, MG Road, Bengaluru 560001', 200],
  phone: ['Phone number', 'e.g. +91 98765 43210', 40],
  gstin: ['GSTIN', '15 letters and digits', 15],
  fssai: ['FSSAI licence no.', '14 digits', 14],
  upiId: ['UPI ID', 'e.g. euphoria@okhdfcbank', 80],
  upiName: ['Name shown in the UPI app', 'e.g. Euphoria Fine Dine', 60],
  googleReviewUrl: ['Google review link', 'e.g. https://g.page/r/CbXXXXXXXXXX/review', 300],
  printerHost: ['Kitchen printer IP address', 'e.g. 192.168.1.23', 15],
  printerPort: ['Port', '9100', 5],
};

// Settings sections: id, icon, title, subtitle
const SETTINGS_SECTIONS = [
  ['restaurant', 'store', 'Restaurant', 'The name, tagline and address guests see on the menu and the bill.'],
  ['billing', 'receipt', 'Contact & tax', 'Phone, GST and licence numbers printed on every bill.'],
  ['upi', 'qr', 'UPI payments', 'Guests pay the exact amount straight to your UPI ID.'],
  ['reviews', 'star', 'Google reviews', 'Invite guests to review you on Google after they rate their visit.'],
  ['printer', 'printer', 'Printers', 'Bills print on the printer wired to the restaurant PC, kitchen slips on the kitchen (KOT) printer.'],
];
/** A settings card. locked: shown read-only (only the super admin can change it). */
function Sec({ id, locked = false, children }) {
  const [, icon, title, sub] = SETTINGS_SECTIONS.find((s) => s[0] === id);
  return (
    <section className={`adm-st-sec${locked ? ' locked' : ''}`} id={`adm-st-${id}`} aria-labelledby={`adm-st-${id}-h`}>
      <header>
        <span className="adm-st-ico" aria-hidden="true"><Icon name={icon} size={20} /></span>
        <div><h2 id={`adm-st-${id}-h`}>{title}</h2><p>{sub}</p></div>
        {locked && <span className="adm-st-lockbadge" title="Only the super admin can change this"><Icon name="lock" size={14} />Super admin only</span>}
      </header>
      {locked ? <fieldset className="adm-st-lockset" disabled>{children}</fieldset> : children}
    </section>
  );
}
const PRINTER_KEYS = ['printerHost', 'printerPort', 'printerPaper', 'printerAuto', 'billPrinter', 'billPaper', 'billMode'];

const JOB_STATE = { pending: 'Waiting', sent: 'Printing', done: 'Printed', failed: 'Failed', expired: 'Not picked up' };
const ago = (t) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(t).getTime()) / 1000));
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString('en-IN');
};

/** The print agent: is it running on the restaurant PC, download / reinstall it, and the last few print jobs. */
function PrintAgentPanel({ agent, token, push, onChanged }) {
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      const { filename, script } = await api('/admin/print-agent/download', { method: 'POST', token });
      const url = URL.createObjectURL(new Blob([script], { type: 'text/plain' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      push('Print agent downloaded. On the restaurant PC: right-click it > Run with PowerShell.', 'ok', 10000);
      onChanged();
    } catch (e) {
      push(e.message, 'error', 8000);
    } finally {
      setBusy(false);
    }
  }
  const state = !agent ? 'load' : agent.online ? 'on' : agent.hasKey ? 'off' : 'none';
  return (
    <div className={`adm-agent is-${state}`}>
      <div className="adm-agent-head">
        <span className="adm-agent-dot" aria-hidden="true" />
        <div className="adm-agent-txt" role="status">
          <b>{{ load: 'Checking the print agent…', on: 'Print agent online', off: 'Print agent offline', none: 'Print agent not set up' }[state]}</b>
          <span>
            {state === 'on' && `On ${agent.computer || 'the restaurant PC'}. Print and Kitchen slip print straight away.`}
            {state === 'off' && `${agent.seenAt ? `Last seen ${ago(agent.seenAt)}${agent.computer ? ` on ${agent.computer}` : ''}. ` : 'Downloaded but not started yet. '}Is the restaurant PC switched on?`}
            {state === 'none' && 'Install it once on the restaurant PC that the bill printer is plugged into.'}
          </span>
        </div>
        <button type="button" className={`btn ${state === 'on' ? 'btn-ghost adm-outline' : 'btn-primary'}`} onClick={download} disabled={busy || !agent}>
          <Icon name="download" size={17} />{busy ? 'Preparing…' : state === 'none' ? 'Download print agent' : 'Download again'}
        </button>
      </div>
      {state !== 'on' && (
        <ol className="adm-agent-steps">
          <li>On the restaurant PC (Windows), open this page and press <b>{state === 'none' ? 'Download print agent' : 'Download again'}</b>.</li>
          <li>Right-click the downloaded <b>EuphoriaPrintAgent.ps1</b> and choose <b>Run with PowerShell</b>.</li>
          <li>It runs in the background and starts with Windows from then on. This box turns green in a few seconds.</li>
        </ol>
      )}
      {state === 'on' && <p className="adm-agent-hint">Download again only to move it to another PC: the copy on {agent.computer || 'this PC'} then stops.</p>}
      {agent?.jobs?.length > 0 && (
        <details className="adm-agent-jobs">
          <summary>Recent print jobs</summary>
          <ul>
            {agent.jobs.map((j) => (
              <li key={j.id} className={`j-${j.status}`}>
                <span>{j.label}</span>
                <span className="adm-agent-jstate" title={j.error || ''}>{JOB_STATE[j.status]}{j.status === 'failed' && j.error ? `: ${j.error}` : ''}</span>
                <span className="muted">{ago(j.created_at)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function SettingsTab({ token, push, role }) {
  const owner = role === 'SUPER_ADMIN'; // everyone else changes only the printer settings
  const [f, setF] = useState(null);
  const [saved, setSaved] = useState(null); // what the server has, for Discard and the unsaved-changes check
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState('');
  async function testPrinter(target) {
    setTesting(target);
    try {
      const body = target === 'bill'
        ? { target, printer: f.billPrinter, paper: f.billPaper, mode: f.billMode || 'driver' }
        : { target, host: f.printerHost, port: f.printerPort, paper: f.printerPaper };
      const out = await api('/admin/printer/test', { method: 'POST', token, body });
      if (out.status === 'done') push('Test slip printed', 'ok');
      else if (out.status === 'failed') push(`Test slip not printed: ${out.error}`, 'error', 10000);
      else push('Test slip sent. Check the printer.', 'info');
    } catch (err) {
      push(err.message, 'error', 10000);
    } finally {
      setTesting('');
    }
  }
  useEffect(() => {
    api('/admin/settings', { token }).then((s) => { setF(s); setSaved(s); }).catch((e) => push(e.message, 'error'));
  }, [token, push]);
  // the print agent on the restaurant PC: online or not, and the printers installed there
  const [agent, setAgent] = useState(null);
  const loadAgent = useCallback(() => api('/admin/print-agent', { token }).then(setAgent).catch(() => {}), [token]);
  useEffect(() => {
    loadAgent();
    const t = setInterval(loadAgent, 8000);
    return () => clearInterval(t);
  }, [loadAgent]);
  const head = <PageHead title="Restaurant settings" sub="Your details on the menu and the bill, tax, UPI payments and Google reviews." />;
  if (!f) return <>{head}<div className="adm-loading" aria-busy="true"><span className="skel skel-chart" /></div></>;
  const dirty = Object.keys(f).some((k) => String(f[k] ?? '') !== String(saved[k] ?? ''));
  const locked = !owner;
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const field = (k, { required, area, icon } = {}) => {
    const [label, ph, max] = F[k];
    return (
      <label key={k} className="adm-st-field">
        <span>{label}{required && <i className="adm-req" aria-hidden="true">*</i>}</span>
        <span className={`adm-st-input${area ? ' area' : ''}`}>
          {icon && <Icon name={icon} size={18} />}
          {area
            ? <textarea rows={2} value={f[k] ?? ''} placeholder={ph} maxLength={max} required={required} onChange={set(k)} />
            : <input value={f[k] ?? ''} placeholder={ph} maxLength={max} required={required} onChange={set(k)} />}
        </span>
      </label>
    );
  };
  // what the agent reports about the chosen bill printer (driver, port, offline)
  const billName = f.billPrinter || agent?.defaultPrinter;
  const billInfo = (agent?.details || []).find((d) => d.name === billName);
  const paperSelect = (k) => (
    <label className="adm-st-field"><span>Paper width</span>
      <span className="adm-st-input"><Icon name="receipt" size={18} />
        <select value={String(f[k] || 80)} onChange={set(k)}>
          <option value="80">80 mm (48 characters)</option>
          <option value="58">58 mm (32 characters)</option>
        </select>
      </span>
    </label>
  );
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const body = owner ? f : Object.fromEntries(PRINTER_KEYS.filter((k) => k in f).map((k) => [k, f[k]]));
      await api('/admin/settings', { method: 'PUT', token, body });
      push('Settings saved', 'ok');
      setSaved(f);
    } catch (err) {
      push(err.message, 'error', 8000);
    } finally {
      setBusy(false);
    }
  }
  const tax = Number(f.taxPercent) || 0;
  const sample = 1000;
  return (
    <form className="adm-st" onSubmit={save}>
      {head}
      <div className="adm-st-grid">
        <div className="adm-st-main">
          <nav className="adm-st-nav" aria-label="Settings sections">
            {SETTINGS_SECTIONS.map(([id, icon, title]) => (
              <a key={id} href={`#adm-st-${id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`adm-st-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                <Icon name={icon} size={16} />{title}
              </a>
            ))}
          </nav>

          {locked && (
            <p className="adm-st-note adm-st-locknote"><Icon name="lock" size={17} />
              <span>Only the super admin can change the restaurant details, tax, UPI and Google review link. You can update the <b>printer settings</b> below.</span>
            </p>
          )}
          <Sec id="restaurant" locked={locked}>
            <div className="adm-st-fields two">
              {field('restaurantName', { required: true, icon: 'store' })}
              {field('tagline', { icon: 'sparkles' })}
            </div>
            <div className="adm-st-fields">{field('address', { area: true, icon: 'pin' })}</div>
          </Sec>

          <Sec id="billing" locked={locked}>
            <div className="adm-st-fields two">
              {field('phone', { icon: 'phone' })}
              <label className="adm-st-field"><span>Tax rate (GST)</span>
                <span className="adm-st-input"><Icon name="percent" size={18} />
                  <input type="number" min="0" max="40" step="0.5" value={f.taxPercent ?? ''} onChange={set('taxPercent')} />
                  <em>% of the bill</em>
                </span>
              </label>
              {field('gstin', { icon: 'file' })}
              {field('fssai', { icon: 'leaf' })}
            </div>
            <p className="adm-st-note"><Icon name="info" size={17} />Tax is added to every bill. Leave GSTIN or FSSAI empty to hide them on the bill.</p>
          </Sec>

          <Sec id="upi" locked={locked}>
            <div className="adm-st-fields two">
              {field('upiId', { icon: 'wallet' })}
              {field('upiName', { icon: 'person' })}
            </div>
            <p className="adm-st-note"><Icon name="info" size={17} />
              Guests see a Pay with UPI button and QR code on their bill for the exact amount: no gateway, no fees.
              Your waiter still checks the money arrived before marking the bill paid.
            </p>
          </Sec>

          <Sec id="reviews" locked={locked}>
            <div className="adm-st-fields">{field('googleReviewUrl', { icon: 'globe' })}</div>
            <p className="adm-st-note"><Icon name="info" size={17} />
              In your Google Business Profile choose Ask for reviews and copy the link. Guests see a Review us on Google button
              after every rating, good or bad, as Google&apos;s rules require. Leave it empty to hide the button.
            </p>
          </Sec>

          <Sec id="printer">
            <PrintAgentPanel agent={agent} token={token} push={push} onChanged={loadAgent} />

            <h3 className="adm-st-sub"><Icon name="chef" size={17} />Kitchen (KOT) printer</h3>
            <div className="adm-st-fields two">
              {field('printerHost', { icon: 'printer' })}
              {field('printerPort', { icon: 'link' })}
              {paperSelect('printerPaper')}
            </div>
            <div className="adm-st-printer-test">
              <button type="button" className="btn btn-ghost adm-outline" onClick={() => testPrinter('kitchen')} disabled={!!testing || !f.printerHost || !agent?.online}>
                <Icon name="printer" size={17} />{testing === 'kitchen' ? 'Printing…' : 'Print test slip'}
              </button>
            </div>

            <h3 className="adm-st-sub"><Icon name="receipt" size={17} />Bill printer</h3>
            <div className="adm-st-fields two">
              <label className="adm-st-field"><span>Printer on the restaurant PC</span>
                <span className="adm-st-input"><Icon name="printer" size={18} />
                  <select value={f.billPrinter || ''} onChange={set('billPrinter')}>
                    <option value="">{agent?.defaultPrinter ? `The PC's default printer (${agent.defaultPrinter})` : "The PC's default printer"}</option>
                    {[...new Set([...(agent?.printers || []), ...(f.billPrinter ? [f.billPrinter] : [])])].map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </span>
              </label>
              {paperSelect('billPaper')}
              <label className="adm-st-field"><span>How to print bills</span>
                <span className="adm-st-input"><Icon name="settings" size={18} />
                  <select value={f.billMode || 'driver'} onChange={set('billMode')}>
                    <option value="driver">Windows printer driver (works with any printer)</option>
                    <option value="raw">ESC/POS direct (thermal printers only, cuts the paper)</option>
                  </select>
                </span>
              </label>
              <div className="adm-st-field"><span>Print every new bill</span>
                <span className="adm-st-switch">
                  <Switch on={!!f.printerAuto} onChange={() => setF((x) => ({ ...x, printerAuto: !x.printerAuto }))}
                    label={f.printerAuto ? 'On: prints when a bill is made' : 'Off: press Print on the bill'} ariaLabel="Print every new bill automatically" />
                </span>
              </div>
            </div>
            {billInfo && (
              <p className={`adm-st-pinfo${billInfo.offline ? ' off' : ''}`}>
                <Icon name={billInfo.offline ? 'alert' : 'info'} size={16} />
                <span><b>{billInfo.name}</b>{billInfo.driver ? ` · driver: ${billInfo.driver}` : ''}{billInfo.port ? ` · port: ${billInfo.port}` : ''}
                  {billInfo.offline ? ' · Windows shows this printer as OFFLINE: check its cable and power, then untick "Use printer offline" in Windows.' : ''}</span>
              </p>
            )}
            <div className="adm-st-printer-test">
              <button type="button" className="btn btn-ghost adm-outline" onClick={() => testPrinter('bill')} disabled={!!testing || !agent?.online}>
                <Icon name="printer" size={17} />{testing === 'bill' ? 'Printing…' : 'Print test slip'}
              </button>
            </div>
            <p className="adm-st-note"><Icon name="info" size={17} /><span>
              Save after changing a printer. The kitchen printer&apos;s IP address is on its self-test page (hold FEED while switching it on);
              most take ESC/POS on port 9100. The bill printer must be a thermal (receipt) printer installed in Windows on the restaurant PC.
              When the print agent is off, Print and Kitchen slip open the print window on the device you use instead.
            </span></p>
          </Sec>
        </div>

        <aside className="adm-st-preview" aria-label="Bill preview">
          <p className="adm-st-preview-title"><Icon name="eye" size={16} />How guests see it</p>
          <div className="adm-st-bill">
            <div className="adm-st-bill-top">
              <BillLogo name={f.restaurantName} />
              {f.tagline && <p className="adm-st-tag">{f.tagline}</p>}
            </div>
            <div className="adm-st-bill-body">
              <b className="adm-st-bill-name">{f.restaurantName || 'Your restaurant'}</b>
              {f.address ? <p>{f.address}</p> : <p className="ghost">Add your address</p>}
              {f.phone && <p>Phone {f.phone}</p>}
              {(f.gstin || f.fssai) && <p className="adm-st-ids">{f.gstin && <span>GSTIN {f.gstin}</span>}{f.fssai && <span>FSSAI {f.fssai}</span>}</p>}
              <dl>
                <div><dt>Food</dt><dd>{money(sample)}</dd></div>
                <div><dt>GST {tax}%</dt><dd>{money(sample * tax / 100)}</dd></div>
                <div className="tot"><dt>Total</dt><dd>{money(sample * (1 + tax / 100))}</dd></div>
              </dl>
              <PayQr />
              <ThanksNote />
              {f.googleReviewUrl && <span className="adm-st-review"><Icon name="star" size={16} />Review us on Google</span>}
            </div>
          </div>
          <p className="adm-st-preview-hint">Example bill of {money(sample)}. It updates as you type.</p>
        </aside>
      </div>

      <div className={`adm-st-bar${dirty ? ' dirty' : ''}`} role="status">
        <Icon name={dirty ? 'edit' : 'check'} size={20} />
        <span>{dirty ? 'You have unsaved changes.' : 'All changes saved.'}</span>
        {dirty && <button type="button" className="btn adm-st-discard" onClick={() => setF(saved)} disabled={busy}>Discard</button>}
        <button className="btn btn-primary" disabled={busy || !dirty}><Icon name="tick" size={18} />{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- offers
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EMPTY_OFFER = { title: '', kind: 'percent', value: '', categoryId: '', minBill: '', days: [], startTime: '', endTime: '', isActive: true };

export function OffersTab({ token, push, cur, setAsk }) {
  const [list, setList] = useState([]);
  const [cats, setCats] = useState([]);
  const [menu, setMenu] = useState([]);
  const [editing, setEditing] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [show, setShow] = useState('all');
  const load = useCallback(async () => {
    try {
      const [o, c, mn] = await Promise.all([api('/admin/offers', { token }), api('/admin/categories', { token }), api('/admin/menu', { token }).catch(() => [])]);
      setList(o);
      setCats(c);
      setMenu(mn);
    } catch (e) {
      push(e.message, 'error');
    } finally {
      setLoaded(true);
    }
  }, [token, push]);
  useEffect(() => { load(); }, [load]);

  async function run(path, opts, ok) {
    try {
      await api(path, { token, ...opts });
      if (ok) push(ok, 'ok');
      await load();
      return true;
    } catch (e) {
      push(e.message, 'error', 8000);
      return false;
    }
  }
  const days = (o) => (o.days?.length ? o.days.map((d) => DAY_NAMES[d]).join(', ') : 'Every day');
  const time = (o) => (o.start_time ? `${o.start_time.slice(0, 5)} – ${o.end_time.slice(0, 5)}` : 'All day');
  const toForm = (o) => ({
    id: o.id, title: o.title, kind: o.kind, value: String(Number(o.value)), categoryId: o.category_id ? String(o.category_id) : '',
    minBill: Number(o.min_bill) ? String(Number(o.min_bill)) : '', days: o.days || [],
    startTime: o.start_time?.slice(0, 5) || '', endTime: o.end_time?.slice(0, 5) || '', isActive: o.is_active,
  });
  const photos = menu.filter((i) => i.image_v);
  const imageFor = (o) => {
    const own = o.category_id ? photos.filter((i) => i.category_id === o.category_id) : photos;
    const pool = own.length ? own : photos;
    return pool.length ? menuImageUrl(pool[o.id % pool.length]) : null;
  };
  const running = list.filter((o) => o.running);
  const stateOf = (o) => (o.running ? 'run' : o.is_active ? 'sched' : 'paused');
  const counts = list.reduce((n, o) => ({ ...n, [stateOf(o)]: n[stateOf(o)] + 1 }), { run: 0, sched: 0, paused: 0 });
  const shown = show === 'all' ? list : list.filter((o) => stateOf(o) === show);
  const FILTERS = [['all', 'All', list.length], ['run', 'Running', counts.run], ['sched', 'Scheduled', counts.sched], ['paused', 'Paused', counts.paused]];
  const create = () => setEditing({ ...EMPTY_OFFER });

  return (
    <div className="adm-offers-page">
      <PageHead title="Offers" sub="Create and manage promotions to attract more diners.">
        <button type="button" className="btn btn-primary btn-big" onClick={create}><Icon name="plus" size={20} />Create offer</button>
      </PageHead>
      {loaded && !list.length && (
        <Panel><Empty icon="tag" text='No offers yet. Try "Happy hour: 20% off Beverages, 4–6 pm".'><button type="button" className="btn btn-primary btn-sm" onClick={create}><Icon name="plus" size={17} />Create offer</button></Empty></Panel>
      )}
      {list.length > 0 && (
        <section className="ofr-live" aria-label="What guests see now">
          <span className={`ofr-live-dot${running.length ? ' on' : ''}`} aria-hidden="true" />
          <div className="ofr-live-txt">
            <b>{running.length ? `${plural(running.length, 'offer')} live on the guest menu` : 'No offer is live right now'}</b>
            <span>{running.length
              ? `${running.map((o) => o.title).join(' · ')}. Each bill gets the single best offer.`
              : 'Running offers show as a banner at the top of the guests’ menu.'}</span>
          </div>
          <div className="ofr-live-art" aria-hidden="true">
            {photos.slice(0, 3).map((p) => <img key={p.id} src={menuImageUrl(p)} alt="" loading="lazy" />)}
          </div>
        </section>
      )}
      {list.length > 0 && (
        <div className="ofr-filters" role="tablist" aria-label="Show offers">
          {FILTERS.map(([k, l, n]) => (
            <button key={k} type="button" role="tab" aria-selected={show === k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>
              {l}<em>{n}</em>
            </button>
          ))}
        </div>
      )}
      <div className="adm-offer-grid ofr-grid">
        {shown.map((o, i) => {
          const src = imageFor(o);
          const state = o.running ? ['run', 'Running now', 'sparkles'] : o.is_active ? ['sched', 'Scheduled', 'clock'] : ['paused', 'Paused', 'x'];
          return (
            <article key={o.id} className={`adm-offer ${o.is_active ? '' : 'off'}`} style={{ '--d': `${i * 60}ms` }}>
              <div className="adm-offer-img">
                {src ? <img src={src} alt="" loading="lazy" /> : <span className="adm-offer-ph"><Sprig /></span>}
                <span className={`adm-offer-badge ${state[0]}`}><Icon name={state[2]} size={15} />{state[1]}</span>
                <span className="ofr-sticker">{o.kind === 'percent' ? <><b>{Number(o.value)}%</b>off</> : <><b>{money(o.value, cur)}</b>off</>}</span>
              </div>
              <div className="adm-offer-body">
                <h3>{o.title}</h3>
                <p className="muted">{o.category ? `On all ${o.category}` : 'On the whole bill'}{Number(o.min_bill) ? ` · bills above ${money(o.min_bill, cur)}` : ''}</p>
                <ul className="adm-offer-meta ofr-chips">
                  <li><Icon name="calendar" size={15} strokeWidth={1.8} />{days(o)}</li>
                  <li><Icon name="clock" size={15} strokeWidth={1.8} />{time(o)}</li>
                  <li><Icon name="layers" size={15} strokeWidth={1.8} />{o.category || 'Whole bill'}</li>
                </ul>
                <div className="adm-offer-foot">
                  <Switch on={!!o.is_active} label={o.is_active ? 'Active' : 'Paused'} ariaLabel={`${o.title}: offer on`}
                    onChange={() => run(`/admin/offers/${o.id}`, { method: 'PUT', body: { ...toForm(o), isActive: !o.is_active } }, o.is_active ? 'Offer paused' : 'Offer turned on')} />
                  <div className="grow" />
                  <button type="button" className="icon-btn adm-icon-btn danger" title="Delete offer" aria-label={`Delete ${o.title}`}
                    onClick={() => setAsk({
                      icon: 'trash',
                      title: `Delete "${o.title}"?`,
                      text: 'Guests stop getting this discount straight away. Bills already given keep it. This can\'t be undone.',
                      keepLabel: 'No, keep offer',
                      confirmLabel: 'Yes, delete offer',
                      onConfirm: () => run(`/admin/offers/${o.id}`, { method: 'DELETE' }, `Offer "${o.title}" deleted`),
                    })}>
                    <Icon name="trash" size={18} />
                  </button>
                  <button type="button" className="icon-btn ofr-edit" title="Edit offer" aria-label={`Edit ${o.title}`} onClick={() => setEditing(toForm(o))}><Icon name="edit" size={18} /></button>
                </div>
              </div>
            </article>
          );
        })}
        {list.length > 0 && show === 'all' && (
          <button type="button" className="ofr-add" onClick={create}>
            <span><Icon name="plus" size={22} /></span><b>New offer</b><small>Happy hour, a festive discount or a deal on one category</small>
          </button>
        )}
      </div>
      {list.length > 0 && !shown.length && <p className="ov-muted ofr-none">No {FILTERS.find(([k]) => k === show)[1].toLowerCase()} offers.</p>}
      {editing && <OfferForm offer={editing} cats={cats} cur={cur} onClose={() => setEditing(null)}
        onSave={async (body) => { if (await run(body.id ? `/admin/offers/${body.id}` : '/admin/offers', { method: body.id ? 'PUT' : 'POST', body }, body.id ? 'Offer updated' : 'Offer created')) setEditing(null); }} />}
    </div>
  );
}

function OfferForm({ offer, cats, cur, onClose, onSave }) {
  const [f, setF] = useState(offer);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const toggleDay = (d) => setF((x) => ({ ...x, days: x.days.includes(d) ? x.days.filter((y) => y !== d) : [...x.days, d] }));
  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal adm-modal ofr-form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); await onSave(f); setBusy(false); }}>
        <div className="adm-modal-head"><h2>{f.id ? 'Edit offer' : 'Create offer'}</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button></div>
        <label>Title (shown to guests)<input value={f.title} onChange={set('title')} placeholder="e.g. Happy hour: 20% off drinks" required maxLength={80} autoFocus /></label>
        <div className="seg" role="radiogroup" aria-label="Offer type">
          <button type="button" role="radio" aria-checked={f.kind === 'percent'} className={f.kind === 'percent' ? 'on' : ''} onClick={() => setF((x) => ({ ...x, kind: 'percent' }))}><Icon name="percent" size={17} />Percent off</button>
          <button type="button" role="radio" aria-checked={f.kind === 'flat'} className={f.kind === 'flat' ? 'on' : ''} onClick={() => setF((x) => ({ ...x, kind: 'flat' }))}><Icon name="rupee" size={17} />Amount off</button>
        </div>
        <div className="form-2">
          <label>{f.kind === 'percent' ? 'Percent off' : `Amount off (${cur})`}<input type="number" min="1" max={f.kind === 'percent' ? 100 : 100000} step="0.5" value={f.value} onChange={set('value')} required /></label>
          <label>Applies to
            <select value={f.categoryId} onChange={set('categoryId')}>
              <option value="">Whole bill</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>
        <label>Only on bills above ({cur}) <span className="muted small">(optional)</span><input type="number" min="0" step="1" value={f.minBill} onChange={set('minBill')} placeholder="0" /></label>
        <div>
          <div className="adm-field-label">Days <span className="muted">(none picked = every day)</span></div>
          <div className="chips">{DAY_NAMES.map((d, i) => <button type="button" key={d} aria-pressed={f.days.includes(i)} className={`chip ${f.days.includes(i) ? 'on' : ''}`} onClick={() => toggleDay(i)}>{d}</button>)}</div>
        </div>
        <div className="form-2">
          <label>From <span className="muted small">(optional)</span><input type="time" value={f.startTime} onChange={set('startTime')} /></label>
          <label>Until<input type="time" value={f.endTime} onChange={set('endTime')} /></label>
        </div>
        <div className="adm-switch-row"><Switch on={f.isActive} onChange={() => setF((x) => ({ ...x, isActive: !x.isActive }))} label={f.isActive ? 'Offer is on' : 'Offer is paused'} /></div>
        <div className="row gap end">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : f.id ? 'Save offer' : 'Create offer'}</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- dish options editor (inside the menu item form)
export function OptionsEditor({ value, onChange, cur }) {
  const groups = value || [];
  const setGroup = (i, patch) => onChange(groups.map((g, n) => (n === i ? { ...g, ...patch } : g)));
  const setChoice = (i, j, patch) => setGroup(i, { choices: groups[i].choices.map((c, n) => (n === j ? { ...c, ...patch } : c)) });
  const presets = [
    ['Spice level', { name: 'Spice level', required: true, multi: false, choices: [{ label: 'Mild', price: 0 }, { label: 'Medium', price: 0 }, { label: 'Hot', price: 0 }] }],
    ['Half / Full', { name: 'Portion', required: true, multi: false, choices: [{ label: 'Full', price: 0 }, { label: 'Half', price: 0 }] }],
    ['Extras', { name: 'Extras', required: false, multi: true, choices: [{ label: '', price: 0 }] }],
  ];
  return (
    <div className="adm-opts">
      <div className="row between gap wrap">
        <span className="adm-field-label">Options <span className="muted">(spice level, half / full, extras)</span></span>
        <div className="chips">{presets.map(([l, g]) => (
          <button type="button" key={l} className="chip" disabled={groups.some((x) => x.name === g.name)} onClick={() => onChange([...groups, JSON.parse(JSON.stringify(g))])}>+ {l}</button>
        ))}</div>
      </div>
      {groups.map((g, i) => (
        <div key={i} className="adm-opt-group">
          <div className="row gap wrap">
            <input className="grow" value={g.name} placeholder="Group name, e.g. Spice level" maxLength={30} aria-label="Group name" onChange={(e) => setGroup(i, { name: e.target.value })} />
            <label className="check small"><input type="checkbox" checked={g.required} onChange={(e) => setGroup(i, { required: e.target.checked })} /> Must choose</label>
            <label className="check small"><input type="checkbox" checked={g.multi} onChange={(e) => setGroup(i, { multi: e.target.checked })} /> Can pick several</label>
            <button type="button" className="link danger small" onClick={() => onChange(groups.filter((_, n) => n !== i))}>Remove group</button>
          </div>
          {g.choices.map((c, j) => (
            <div key={j} className="adm-opt-choice">
              <input className="grow" value={c.label} placeholder="Choice, e.g. Hot" maxLength={30} aria-label="Choice" onChange={(e) => setChoice(i, j, { label: e.target.value })} />
              <span className="adm-suffix pre"><em>{cur}</em><input type="number" step="1" value={c.price} onChange={(e) => setChoice(i, j, { price: e.target.value })} aria-label="Price change" /></span>
              <button type="button" className="link danger small" disabled={g.choices.length < 2} onClick={() => setGroup(i, { choices: g.choices.filter((_, n) => n !== j) })}>Remove</button>
            </div>
          ))}
          <button type="button" className="link small" onClick={() => setGroup(i, { choices: [...g.choices, { label: '', price: 0 }] })}>+ Add choice</button>
          <p className="muted small">Price change is added to the dish price (use a minus for a cheaper choice, e.g. -100 for Half).</p>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- reports
/** Sales against what was spent in the same dates (Admin → Expenses), and where the money went. */
function ExpensesPanel({ r, prev, m, cur, vs, rangeText }) {
  const ex = r.expenses;
  if (!ex) return null;
  const sales = Number(r.summary.revenue);
  const margin = sales ? ex.profit / sales : null;
  const pex = prev?.expenses;
  const parts = ex.categories.map((c) => ({ key: c.category, label: catInfo(c.category)[0], value: c.amount, color: catInfo(c.category)[2], sub: plural(c.entries, 'entry', 'entries') }));
  return (
    <Panel title="Expenses & profit" sub={`Sales from paid bills against money spent, ${rangeText}. Add expenses under Expenses.`}>
      <dl className="adm-pl">
        <div><dt><Icon name="wallet" size={17} />Sales</dt><dd>{m(sales)}<small>{plural(r.summary.bills, 'paid bill')}</small></dd></div>
        <div><dt><Icon name="receipt" size={17} />Expenses</dt><dd>{m(ex.total)}
          <small>{pex ? <Delta value={change(ex.total, pex.total)} goodWhenUp={false} vs={vs} /> : plural(ex.entries, 'entry', 'entries')}</small></dd></div>
        <div className={ex.profit >= 0 ? 'good' : 'bad'}><dt><Icon name={ex.profit >= 0 ? 'trendUp' : 'trendDown'} size={17} />{ex.profit >= 0 ? 'Money left' : 'Loss'}</dt>
          <dd>{m(Math.abs(ex.profit))}<small>{margin == null ? 'no sales in this period' : ex.profit >= 0 ? `${Math.round(margin * 100)}% of sales` : 'Spent more than sales'}</small></dd></div>
      </dl>
      {!parts.length ? <Empty icon="wallet" text="No expenses added for these dates." /> : (
        <>
          <div className="viz-split">
            <Donut parts={parts} label="Money spent by category" fmt={m} center={{ value: compactMoney(cur)(ex.total), caption: 'Spent' }} />
            <PartList parts={parts} fmt={m} shares />
          </div>
          <TableView caption="Expenses by category" cols={[{ label: 'Category' }, { label: 'Entries', num: true }, { label: 'Amount', num: true }]}
            rows={ex.categories.map((c) => [catInfo(c.category)[0], c.entries, m(c.amount)])} />
        </>
      )}
    </Panel>
  );
}

function rangeFor(kind) {
  const end = new Date();
  const start = new Date();
  if (kind === '7d') start.setDate(end.getDate() - 6);
  if (kind === '30d') start.setDate(end.getDate() - 29);
  if (kind === 'month') start.setDate(1);
  return { from: ymd(start), to: ymd(end) };
}
const RANGES = [['today', 'Today'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month']];

/** The date range as one button; its panel holds the presets and the two date inputs. */
function RangePicker({ range, dates, onPreset, onDates }) {
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => { const d = ref.current; if (d?.open && (e.type === 'keydown' ? e.key === 'Escape' : !d.contains(e.target))) d.open = false; };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);
  const text = dates.from === dates.to ? fullDate(dates.from) : `${fullDate(dates.from)} – ${fullDate(dates.to)}`;
  return (
    <details className="adm-range" ref={ref}>
      <summary aria-label={`Report period: ${text}. Change`}><Icon name="calendar" size={20} strokeWidth={1.6} /><span>{text}</span><Icon name="down" size={18} /></summary>
      <div className="adm-range-panel">
        <div className="seg-tabs" role="group" aria-label="Quick periods">
          {RANGES.map(([k, l]) => <button key={k} type="button" className={range === k ? 'on' : ''} aria-pressed={range === k} onClick={() => { onPreset(k); ref.current.open = false; }}>{l}</button>)}
        </div>
        <div className="form-2">
          <label>From<input type="date" value={dates.from} max={dates.to} onChange={(e) => e.target.value && onDates({ ...dates, from: e.target.value })} /></label>
          <label>To<input type="date" value={dates.to} min={dates.from} max={ymd(new Date())} onChange={(e) => e.target.value && onDates({ ...dates, to: e.target.value })} /></label>
        </div>
      </div>
    </details>
  );
}

export function ReportsTab({ token, push, cur, tableCount }) {
  const [range, setRange] = useState('7d');
  const [dates, setDates] = useState(rangeFor('7d'));
  const [r, setR] = useState(null);
  const [prev, setPrev] = useState(null);
  const [loading, setLoading] = useState(false);
  const span = daysBetween(dates.from, dates.to) + 1;
  const prevDates = useMemo(() => ({ from: addDays(dates.from, -span), to: addDays(dates.from, -1) }), [dates, span]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    Promise.all([
      api(`/admin/reports?from=${dates.from}&to=${dates.to}`, { token }),
      api(`/admin/reports?from=${prevDates.from}&to=${prevDates.to}`, { token }).catch(() => null),
    ]).then(([d, p]) => { if (live) { setR(d); setPrev(p); } }, (e) => push(e.message, 'error'))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [dates, prevDates, token, push]);
  const m = (n) => money(n, cur);
  const s = r?.summary;
  const ps = prev?.summary;
  const hours = useMemo(() => fillHours(r), [r]);
  const days = useMemo(() => fillDays(r), [r]);
  const pdays = useMemo(() => fillDays(prev), [prev]);
  const sold = r ? r.dishes.filter((d) => d.qty > 0) : [];
  const slow = r ? [...r.dishes].sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name)).slice(0, 8) : [];
  const maxSold = Math.max(1, ...sold.map((d) => Number(d.qty)));
  const maxStaff = r ? Math.max(1, ...r.waiters.map((w) => Number(w.revenue))) : 1;
  const peak = hours.reduce((b, h) => (h.orders > (b?.orders ?? 0) ? h : b), null);
  const today = ymd(new Date());
  const rangeText = r && (r.from === r.to ? longDay(r.from) : `${shortDay(r.from)} – ${longDay(r.to)}`);
  const vs = span === 1 ? 'vs. previous day' : `vs. previous ${span} days`;
  const turnover = (sum) => (sum && tableCount ? Number(sum.bills) / tableCount / span : null);
  const turn = turnover(s);
  const pturn = turnover(ps);

  return (
    <div className="adm-reports-page">
      <PageHead title="Reports" sub="Business performance, sales insights and team productivity.">
        <RangePicker range={range} dates={dates} onPreset={(k) => { setRange(k); setDates(rangeFor(k)); }} onDates={(d) => { setRange(''); setDates(d); }} />
        <button type="button" className="btn btn-primary btn-big" disabled={!r} onClick={() => downloadExcel(r)}><Icon name="download" size={20} />Export CSV</button>
      </PageHead>
      {!r && (loading ? <div className="adm-loading" aria-busy="true"><span className="skel skel-kpis" /><span className="skel skel-chart" /></div> : <p className="muted pad">No data</p>)}
      {r && (
        <div className={`adm-report ${loading ? 'dim' : ''}`} aria-busy={loading}>
          <div className="adm-kpis">
            <StatTile icon="wallet" label="Total sales" value={m(s.revenue)}
              delta={ps && <Delta value={change(Number(s.revenue), Number(ps.revenue))} vs={vs} />} sub={!ps || !Number(ps.revenue) ? 'from paid bills' : null}
              spark={days.length > 2 ? days.map((d) => d.revenue) : null} />
            <StatTile icon="concierge" label="Orders" value={Number(s.orders).toLocaleString('en-IN')}
              delta={ps && <Delta value={change(Number(s.orders), Number(ps.orders))} vs={vs} />} sub={`${plural(s.items_sold, 'dish', 'dishes')} served`} />
            <StatTile icon="receipt" label="Avg order value" value={s.bills ? m(Math.round(s.avg_bill)) : '–'}
              delta={ps && s.bills > 0 && <Delta value={change(Number(s.avg_bill), Number(ps.avg_bill))} vs={vs} />} sub={plural(s.bills, 'paid bill')} />
            <StatTile icon="tables" label="Table turnover" value={turn != null ? `${turn.toFixed(1)}x` : '–'}
              delta={turn != null && pturn > 0 && <Delta value={change(turn, pturn)} vs={vs} />} sub="bills per table per day" />
          </div>

          <SalesTrends token={token} cur={cur} push={push} />

          <ExpensesPanel r={r} prev={prev} m={m} cur={cur} vs={vs} rangeText={rangeText} />

          <div className="adm-rep-grid a">
            <Panel title="Revenue by day" sub={`Daily sales revenue, ${rangeText}.`}
              tools={<Legend items={[{ key: 'c', label: 'Revenue', color: 'var(--viz-1)' }, { key: 'p', label: span === 1 ? 'Previous day' : `Previous ${span} days`, color: 'var(--viz-soft)', kind: days.length > 14 ? 'dash' : 'box' }]} />}>
              {days.length > 14 ? (
                <AreaChart name="Revenue by day" fmt={m} tickFmt={tickMoney(cur, Math.max(...days.map((d) => d.revenue), ...pdays.map((d) => d.revenue)))} partialLast={r.to >= today}
                  prevName={`Previous ${span} days`}
                  rows={days.map((d, i) => ({ key: d.day, label: shortDay(d.day), value: d.revenue, title: d.day === today ? 'Today, so far' : longDay(d.day), extra: plural(d.bills, 'paid bill'), prev: pdays[i]?.revenue ?? 0, prevTitle: pdays[i] ? shortDay(pdays[i].day) : '' }))} />
              ) : (
                <PairColumns name="Revenue by day against the previous period" fmt={m} prevName={span === 1 ? 'Previous day' : `Previous ${span} days`}
                  tickFmt={tickMoney(cur, Math.max(...days.map((d) => d.revenue), ...pdays.map((d) => d.revenue)))}
                  rows={days.map((d, i) => ({ key: d.day, label: d.day === today ? 'Today' : shortDay(d.day), title: d.day === today ? 'Today, so far' : longDay(d.day), value: d.revenue, prev: pdays[i]?.revenue ?? 0, prevTitle: pdays[i] ? shortDay(pdays[i].day) : '' }))} />
              )}
              <TableView caption="Revenue by day" cols={[{ label: 'Date' }, { label: 'Paid bills', num: true }, { label: 'Revenue', num: true }, { label: 'Previous period', num: true }]}
                rows={days.map((d, i) => [longDay(d.day), d.bills, m(d.revenue), pdays[i] ? m(pdays[i].revenue) : '–'])} />
            </Panel>
            <Panel title="Payment breakdown" sub={`Sales by payment method, ${rangeText}.`}>
              <PaymentBreakdown payments={r.payments} m={m} cur={cur} />
              {Number(s.discounts) > 0 && <p className="adm-status-foot">{m(s.discounts)} given as offers ({Number(s.food) ? pctText(s.discounts / s.food) : '0%'} of food sales).</p>}
            </Panel>
          </div>

          <div className="adm-rep-grid b">
            <Panel title="Peak hours" sub={`Orders by hour${peak ? `. Busiest: ${hourLabel(peak.hour)}–${hourLabel(peak.hour + 1)}` : ''}.`}>
              <ColumnChart highlight={peak?.hour} callout={(row) => plural(row.value, 'order')}
                rows={hours.map((h) => ({ key: h.hour, label: hourLabel(h.hour, true), value: h.orders, tip: `${plural(h.orders, 'order')} · ${m(h.sales)}`, title: `${hourLabel(h.hour)}–${hourLabel(h.hour + 1)}` }))} />
              <TableView caption="Orders by hour" cols={[{ label: 'Hour' }, { label: 'Orders', num: true }, { label: 'Sales served', num: true }]}
                rows={hours.filter((h) => h.orders).map((h) => [`${hourLabel(h.hour)}–${hourLabel(h.hour + 1)}`, h.orders, m(h.sales)])} />
            </Panel>
            <Panel title="Waiter performance" sub="Sales and service for the selected period.">
              {!r.waiters.length ? <Empty icon="users" text="No waiter served a table in this period." /> : (
                <div className="adm-scroll">
                  <table className="adm-table perf">
                    <thead><tr><th>Waiter</th><th className="num">Tables</th><th className="num">Orders</th><th className="num">Sales ({cur})</th><th className="num">Avg table ({cur})</th><th className="num">Rating</th></tr></thead>
                    <tbody>
                      {[...r.waiters].sort((a, b) => b.revenue - a.revenue).map((w) => (
                        <tr key={w.id}>
                          <td><span className="adm-who-sm"><Icon name="person" size={18} />{w.name}</span></td>
                          <td className="num">{w.tables}</td>
                          <td className="num">{w.orders_served ?? 0}</td>
                          <td className="num"><CellBar value={Number(w.revenue)} max={maxStaff}><b>{Number(w.revenue).toLocaleString('en-IN')}</b></CellBar></td>
                          <td className="num">{w.tables ? Math.round(Number(w.revenue) / w.tables).toLocaleString('en-IN') : '–'}</td>
                          <td className="num">{w.rating != null ? <span className="adm-soft-pill">{w.rating}★</span> : '–'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>

          <div className="adm-rep-grid c">
            <Panel title="Kitchen & service" sub="Orders in this period.">
              <dl className="adm-metrics">
                <div><dt><Icon name="timer" size={18} />Average cooking time</dt><dd>{r.kitchen.avg_prep_min ?? '–'}<small> min</small></dd></div>
                <div><dt><Icon name="wait" size={18} />Wait before cooking starts</dt><dd>{r.kitchen.avg_start_min ?? '–'}<small> min</small></dd></div>
                <div className={r.kitchen.late_in_kitchen ? 'warn' : ''}><dt><Icon name="chef" size={18} />Late in the kitchen</dt><dd>{r.kitchen.late_in_kitchen}</dd></div>
                <div className={s.late ? 'warn' : ''}><dt><Icon name="clock" size={18} />Ran late (any step)</dt><dd>{s.late}</dd></div>
                <div className={s.cancelled ? 'warn' : ''}><dt><Icon name="x" size={18} />Cancelled</dt><dd>{s.cancelled}</dd></div>
                <div className={s.rejected ? 'warn' : ''}><dt><Icon name="cross" size={18} />Rejected by kitchen</dt><dd>{s.rejected}</dd></div>
                <div><dt><Icon name="star" size={18} />Guest rating</dt><dd>{r.ratings.count ? <>{r.ratings.avg}<small>★ · {plural(r.ratings.count, 'rating')}</small></> : '–'}</dd></div>
              </dl>
            </Panel>
            <Panel title="Best sellers" sub="Top 10 by dishes served.">
              <DishTable rows={sold.slice(0, 10)} m={m} max={maxSold} empty="No dishes served in this period." />
            </Panel>
            <Panel title="Slowest movers" sub="Fewest served: consider a special or a menu change.">
              <DishTable rows={slow} m={m} max={maxSold} empty="No dishes on the menu." />
            </Panel>
          </div>

          <Panel title="Staff service times" sub="How quickly each waiter confirms orders and collects food, for the selected period.">
            <div className="adm-scroll">
              <table className="adm-table">
                <thead><tr><th>Waiter</th><th className="num">Confirms in</th><th className="num">Picks up food in</th><th className="num">Late orders</th></tr></thead>
                <tbody>
                  {r.waiters.map((w) => (
                    <tr key={w.id}>
                      <td><span className="adm-who"><span className="adm-avatar sm" aria-hidden="true">{initials(w.name)}</span><b>{w.name}</b></span></td>
                      <td className="num">{w.avg_confirm_min != null ? `${w.avg_confirm_min} min` : '–'}</td>
                      <td className="num">{w.avg_pickup_min != null ? `${w.avg_pickup_min} min` : '–'}</td>
                      <td className={`num ${w.late_orders ? 'adm-warn-txt' : ''}`}>{w.late_orders}</td>
                    </tr>
                  ))}
                  {!r.waiters.length && <tr><td colSpan={4} className="muted">No waiter served a table in this period.</td></tr>}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title="What guests said" sub={`${plural(r.comments.length, 'comment')}${r.comments.length >= 50 ? ' (latest 50)' : ''}`}>
            {!r.comments.length && <Empty icon="star" text="No ratings in this period yet. Guests rate their visit on the thank-you screen." />}
            <div className="adm-comments">
              {r.comments.map((c, i) => (
                <div key={i} className={`adm-comment ${c.stars <= 2 ? 'low' : ''}`}>
                  <div className="row between gap wrap"><span className="adm-stars" aria-label={`${c.stars} of 5 stars`}>{'★'.repeat(c.stars)}<span>{'★'.repeat(5 - c.stars)}</span></span>
                    <span className="muted small">Table {c.table_no}{c.waiter_name ? ` · ${c.waiter_name}` : ''} · {new Date(c.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span></div>
                  {c.comment && <p>{c.comment}</p>}
                </div>
              ))}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}

function DishTable({ rows, m, max, empty }) {
  if (!rows.length) return <Empty icon="utensils" text={empty} />;
  return (
    <table className="adm-table compact">
      <thead><tr><th>Dish</th><th className="num">Sold</th><th className="num">Sales</th></tr></thead>
      <tbody>{rows.map((d) => (
        <tr key={d.id}>
          <td><b className="adm-dish-name">{d.name}</b><span className="muted small"> {d.category}</span></td>
          <td className="num"><CellBar value={Number(d.qty)} max={max}><b>{d.qty}</b></CellBar></td>
          <td className="num">{m(d.sales)}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}

// CSV with a byte-order mark, so Excel opens ₹ and Indian characters correctly.
export function downloadExcel(r) {
  const esc = (v) => {
    const t = v == null ? '' : String(v);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const rows = [];
  const add = (...cells) => rows.push(cells.map(esc).join(','));
  add(`Report ${r.from} to ${r.to}`);
  add();
  add('Summary');
  add('Revenue', r.summary.revenue); add('Paid bills', r.summary.bills); add('Average bill', r.summary.avg_bill.toFixed(2));
  add('Food total', r.summary.food); add('Discounts', r.summary.discounts); add('Tax', r.summary.tax);
  add('Orders', r.summary.orders); add('Dishes served', r.summary.items_sold); add('Cancelled', r.summary.cancelled); add('Rejected', r.summary.rejected);
  add('Average rating', r.ratings.avg ?? ''); add('Ratings', r.ratings.count);
  add(); add('Revenue by day'); add('Date', 'Bills', 'Revenue');
  r.days.forEach((d) => add(d.day, d.bills, d.revenue));
  add(); add('Payments'); add('Method', 'Bills', 'Amount');
  r.payments.forEach((p) => add(p.method, p.bills, p.amount));
  if (r.expenses) {
    add(); add('Expenses'); add('Total spent', r.expenses.total); add('Sales', r.summary.revenue); add('Money left (sales minus expenses)', r.expenses.profit);
    add('Category', 'Entries', 'Amount');
    r.expenses.categories.forEach((c) => add(catInfo(c.category)[0], c.entries, c.amount));
  }
  add(); add('Orders by hour'); add('Hour', 'Orders', 'Sales');
  r.hours.forEach((h) => add(`${String(h.hour).padStart(2, '0')}:00`, h.orders, h.sales));
  add(); add('Dishes'); add('Dish', 'Category', 'Sold', 'Sales', 'Average cook time (min)');
  r.dishes.forEach((d) => add(d.name, d.category, d.qty, d.sales, d.avg_prep_min ?? ''));
  add(); add('Staff'); add('Waiter', 'Tables', 'Orders served', 'Confirms in (min)', 'Picks up food in (min)', 'Late orders', 'Rating', 'Revenue');
  r.waiters.forEach((w) => add(w.name, w.tables, w.orders_served, w.avg_confirm_min ?? '', w.avg_pickup_min ?? '', w.late_orders, w.rating ?? '', w.revenue));
  add(); add('Guest comments'); add('Date', 'Table', 'Waiter', 'Stars', 'Comment');
  r.comments.forEach((c) => add(new Date(c.created_at).toLocaleString('en-IN'), c.table_no, c.waiter_name || '', c.stars, c.comment || ''));
  const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `restaurant-report-${r.from}-to-${r.to}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
