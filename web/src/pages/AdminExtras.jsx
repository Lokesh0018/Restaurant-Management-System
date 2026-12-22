// Admin screens added on top of the floor / waiters / menu / QR tabs:
// Settings (bill details, UPI, tax), Offers, Reports, and the dish options editor used in the menu form.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, money } from '../lib.js';
import {
  Icon, StatTile, AreaChart, ColumnChart, PaymentMix, TableView, CellBar, Empty,
  fillDays, fillHours, ymd, shortDay, longDay, hourLabel, tickMoney, plural, pctText, initials,
} from './AdminCharts.jsx';

// ---------------------------------------------------------------- settings
const SETTINGS = [
  ['restaurantName', 'Restaurant name', 'e.g. Euphoria Fine Dine', 60],
  ['tagline', 'Tagline (under the name)', 'e.g. Multicuisine Restaurant', 150],
  ['address', 'Address (printed on the bill)', 'e.g. 12 MG Road, Bengaluru 560001', 200],
  ['phone', 'Phone (printed on the bill)', 'e.g. 98765 43210', 40],
  ['gstin', 'GSTIN', '15 letters and digits', 15],
  ['fssai', 'FSSAI licence no.', '14 digits', 14],
  ['upiId', 'UPI ID for payments', 'e.g. euphoria@okhdfcbank', 80],
  ['upiName', 'Name shown in the UPI app', 'e.g. Euphoria Fine Dine', 60],
];

export function SettingsTab({ token, push }) {
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('/admin/settings', { token }).then(setF).catch((e) => push(e.message, 'error')); }, [token, push]);
  if (!f) return <p className="muted pad">Loading…</p>;
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/admin/settings', { method: 'PUT', token, body: f });
      push('Settings saved', 'ok');
    } catch (err) {
      push(err.message, 'error', 8000);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card settings-form" onSubmit={save}>
      <h2>Restaurant details</h2>
      <p className="muted small">These appear at the top of every bill. Leave a field empty to hide it.</p>
      <div className="form-2">
        {SETTINGS.slice(0, 6).map(([k, label, ph, max]) => (
          <label key={k} className={k === 'address' || k === 'tagline' ? 'span-2' : ''}>{label}
            <input value={f[k] ?? ''} placeholder={ph} maxLength={max} required={k === 'restaurantName'}
              onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} />
          </label>
        ))}
        <label>Tax (GST %)
          <input type="number" min="0" max="40" step="0.5" value={f.taxPercent} onChange={(e) => setF((x) => ({ ...x, taxPercent: e.target.value }))} />
        </label>
      </div>
      <h2>UPI payments</h2>
      <p className="muted small">
        Guests see a "Pay with UPI" button and QR code on their bill for the exact amount. Money goes straight to this UPI ID:
        no payment gateway and no fees. Your waiter still checks the money arrived before marking the bill paid.
      </p>
      <div className="form-2">
        {SETTINGS.slice(6).map(([k, label, ph, max]) => (
          <label key={k}>{label}
            <input value={f[k] ?? ''} placeholder={ph} maxLength={max} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} />
          </label>
        ))}
      </div>
      <div className="row end"><button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button></div>
    </form>
  );
}

// ---------------------------------------------------------------- offers
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EMPTY_OFFER = { title: '', kind: 'percent', value: '', categoryId: '', minBill: '', days: [], startTime: '', endTime: '', isActive: true };

export function OffersTab({ token, push, cur }) {
  const [list, setList] = useState([]);
  const [cats, setCats] = useState([]);
  const [editing, setEditing] = useState(null);
  const load = useCallback(async () => {
    try {
      const [o, c] = await Promise.all([api('/admin/offers', { token }), api('/admin/categories', { token })]);
      setList(o);
      setCats(c);
    } catch (e) {
      push(e.message, 'error');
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
  const when = (o) => {
    const days = o.days?.length ? o.days.map((d) => DAY_NAMES[d]).join(', ') : 'Every day';
    const time = o.start_time ? `${o.start_time.slice(0, 5)}–${o.end_time.slice(0, 5)}` : 'all day';
    return `${days} · ${time}`;
  };
  const toForm = (o) => ({
    id: o.id, title: o.title, kind: o.kind, value: String(Number(o.value)), categoryId: o.category_id ? String(o.category_id) : '',
    minBill: Number(o.min_bill) ? String(Number(o.min_bill)) : '', days: o.days || [],
    startTime: o.start_time?.slice(0, 5) || '', endTime: o.end_time?.slice(0, 5) || '', isActive: o.is_active,
  });

  return (
    <div className="offers-tab">
      <div className="row between gap wrap menu-tools">
        <p className="muted small grow">The bill takes the single best offer running when the waiter gives the bill. Running offers show as a banner on the guests' menu.</p>
        <button className="btn btn-primary" onClick={() => setEditing({ ...EMPTY_OFFER })}>New offer</button>
      </div>
      {!list.length && <div className="card center-msg"><p className="muted">No offers yet. Try "Happy hour: 20% off Beverages, 4–6 pm".</p></div>}
      <div className="offer-grid">
        {list.map((o) => (
          <div key={o.id} className={`card offer-card rise ${o.running ? 'running' : ''} ${o.is_active ? '' : 'off'}`}>
            <div className="row between gap">
              <h3>{o.title}</h3>
              <span className={`pill ${o.running ? 'tb-PAID' : o.is_active ? 'tb-OPENED' : 'tb-INACTIVE'}`}>{o.running ? 'Running now' : o.is_active ? 'Scheduled' : 'Paused'}</span>
            </div>
            <div className="offer-big">{o.kind === 'percent' ? `${Number(o.value)}% off` : `${money(o.value, cur)} off`}</div>
            <div className="muted small">{o.category ? `On ${o.category}` : 'On the whole bill'}{Number(o.min_bill) ? ` · bills above ${money(o.min_bill, cur)}` : ''}</div>
            <div className="muted small">{when(o)}</div>
            <div className="row gap offer-actions">
              <button className="btn btn-sm btn-ghost" onClick={() => setEditing(toForm(o))}>Edit</button>
              <button className="btn btn-sm btn-ghost" onClick={() => run(`/admin/offers/${o.id}`, { method: 'PUT', body: { ...toForm(o), isActive: !o.is_active } }, o.is_active ? 'Offer paused' : 'Offer turned on')}>{o.is_active ? 'Pause' : 'Turn on'}</button>
              <button className="btn btn-sm btn-ghost danger" onClick={() => window.confirm(`Delete the offer "${o.title}"? Bills already given keep their discount.`) && run(`/admin/offers/${o.id}`, { method: 'DELETE' }, 'Offer deleted')}>Delete</button>
            </div>
          </div>
        ))}
      </div>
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
      <form className="modal" onSubmit={async (e) => { e.preventDefault(); setBusy(true); await onSave(f); setBusy(false); }}>
        <div className="row between"><h2>{f.id ? 'Edit offer' : 'New offer'}</h2><button type="button" className="btn btn-ghost" onClick={onClose}>Close</button></div>
        <label>Title (shown to guests)<input value={f.title} onChange={set('title')} placeholder="e.g. Happy hour: 20% off drinks" required maxLength={80} autoFocus /></label>
        <div className="seg" role="radiogroup" aria-label="Offer type">
          <button type="button" className={f.kind === 'percent' ? 'on' : ''} onClick={() => setF((x) => ({ ...x, kind: 'percent' }))}>% off</button>
          <button type="button" className={f.kind === 'flat' ? 'on' : ''} onClick={() => setF((x) => ({ ...x, kind: 'flat' }))}>{cur} off</button>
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
          <div className="small field-label">Days <span className="muted">(none picked = every day)</span></div>
          <div className="chips">{DAY_NAMES.map((d, i) => <button type="button" key={d} className={`chip ${f.days.includes(i) ? 'on' : ''}`} onClick={() => toggleDay(i)}>{d}</button>)}</div>
        </div>
        <div className="form-2">
          <label>From <span className="muted small">(optional)</span><input type="time" value={f.startTime} onChange={set('startTime')} /></label>
          <label>Until<input type="time" value={f.endTime} onChange={set('endTime')} /></label>
        </div>
        <label className="check"><input type="checkbox" checked={f.isActive} onChange={set('isActive')} /> Offer is on</label>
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
    <div className="opt-editor">
      <div className="row between gap wrap">
        <span className="field-label small">Options <span className="muted">(spice level, half / full, extras)</span></span>
        <div className="chips">{presets.map(([l, g]) => (
          <button type="button" key={l} className="chip" disabled={groups.some((x) => x.name === g.name)} onClick={() => onChange([...groups, JSON.parse(JSON.stringify(g))])}>+ {l}</button>
        ))}</div>
      </div>
      {groups.map((g, i) => (
        <div key={i} className="opt-group">
          <div className="row gap wrap">
            <input className="grow" value={g.name} placeholder="Group name, e.g. Spice level" maxLength={30} onChange={(e) => setGroup(i, { name: e.target.value })} />
            <label className="check small"><input type="checkbox" checked={g.required} onChange={(e) => setGroup(i, { required: e.target.checked })} /> Must choose</label>
            <label className="check small"><input type="checkbox" checked={g.multi} onChange={(e) => setGroup(i, { multi: e.target.checked })} /> Can pick several</label>
            <button type="button" className="link danger small" onClick={() => onChange(groups.filter((_, n) => n !== i))}>Remove group</button>
          </div>
          {g.choices.map((c, j) => (
            <div key={j} className="opt-choice row gap">
              <input className="grow" value={c.label} placeholder="Choice, e.g. Hot" maxLength={30} onChange={(e) => setChoice(i, j, { label: e.target.value })} />
              <label className="opt-price small">{cur}<input type="number" step="1" value={c.price} onChange={(e) => setChoice(i, j, { price: e.target.value })} aria-label="Price change" /></label>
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
function rangeFor(kind) {
  const end = new Date();
  const start = new Date();
  if (kind === '7d') start.setDate(end.getDate() - 6);
  if (kind === '30d') start.setDate(end.getDate() - 29);
  if (kind === 'month') start.setDate(1);
  return { from: ymd(start), to: ymd(end) };
}
const RANGES = [['today', 'Today'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month']];

export function ReportsTab({ token, push, cur }) {
  const [range, setRange] = useState('today');
  const [dates, setDates] = useState(rangeFor('today'));
  const [r, setR] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let live = true;
    setLoading(true);
    api(`/admin/reports?from=${dates.from}&to=${dates.to}`, { token })
      .then((d) => live && setR(d), (e) => push(e.message, 'error'))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [dates, token, push]);
  const pick = (k) => { setRange(k); setDates(rangeFor(k)); };
  const m = (n) => money(n, cur);
  const s = r?.summary;
  const hours = useMemo(() => fillHours(r), [r]);
  const days = useMemo(() => fillDays(r), [r]);
  const sold = r ? r.dishes.filter((d) => d.qty > 0) : [];
  const slow = r ? [...r.dishes].sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name)).slice(0, 8) : [];
  const maxSold = Math.max(1, ...sold.map((d) => Number(d.qty)));
  const maxStaff = r ? Math.max(1, ...r.waiters.map((w) => Number(w.revenue))) : 1;
  const peak = hours.reduce((b, h) => (h.orders > (b?.orders ?? 0) ? h : b), null);
  const dayAvg = days.length ? days.reduce((a, d) => a + d.revenue, 0) / days.length : 0;
  const today = ymd(new Date());
  const rangeText = r && (r.from === r.to ? longDay(r.from) : `${longDay(r.from)} – ${longDay(r.to)}`);

  return (
    <div className="reports">
      <div className="report-bar">
        <div className="seg-tabs" role="group" aria-label="Report period">
          {RANGES.map(([k, l]) => <button key={k} type="button" className={range === k ? 'on' : ''} aria-pressed={range === k} onClick={() => pick(k)}>{l}</button>)}
        </div>
        <div className="report-dates">
          <label className="small date-in">From<input type="date" value={dates.from} max={dates.to} onChange={(e) => { setRange(''); setDates((d) => ({ ...d, from: e.target.value })); }} /></label>
          <label className="small date-in">To<input type="date" value={dates.to} min={dates.from} onChange={(e) => { setRange(''); setDates((d) => ({ ...d, to: e.target.value })); }} /></label>
        </div>
        <div className="grow" />
        <button className="btn btn-primary" disabled={!r} onClick={() => downloadExcel(r)}><Icon name="download" size={18} />Download for Excel</button>
      </div>
      {!r && (loading ? <div className="admin-loading" aria-busy="true"><span className="skel skel-kpis" /><span className="skel skel-chart" /></div> : <p className="muted pad">No data</p>)}
      {r && (
        <div className={`report-body ${loading ? 'dim' : ''}`} aria-busy={loading}>
          <p className="report-range"><Icon name="calendar" size={16} />{rangeText}</p>
          <div className="kpis">
            <StatTile icon="rupee" label="Revenue" value={m(s.revenue)} tone="gold" sub="from paid bills" spark={days.length > 2 ? days.map((d) => d.revenue) : null} />
            <StatTile icon="bill" label="Paid bills" value={s.bills} sub={`average ${m(Math.round(s.avg_bill))}`} />
            <StatTile icon="receipt" label="Orders" value={s.orders} sub={`${plural(s.items_sold, 'dish', 'dishes')} served`} />
            <StatTile icon="tag" label="Given as offers" value={m(s.discounts)} sub={Number(s.food) ? `${pctText(s.discounts / s.food)} of food sales` : 'no food sales'} />
            <StatTile icon="star" label="Guest rating" value={r.ratings.count ? <>{r.ratings.avg}<small>★</small></> : '–'}
              sub={`${plural(r.ratings.count, 'rating')}${r.ratings.low ? ` · ${r.ratings.low} low` : ''}`} />
          </div>

          <div className="report-grid">
            <section className="card wide">
              <header className="ov-card-head">
                <div>
                  <h3>{days.length > 1 ? 'Revenue by day' : 'Revenue'}</h3>
                  <p className="muted small">{days.length > 1 ? `Paid bills per day · daily average ${m(Math.round(dayAvg))}` : 'Paid bills'}</p>
                </div>
              </header>
              {days.length > 1 ? (
                <>
                  <AreaChart name="Revenue by day" fmt={m} tickFmt={tickMoney(cur, Math.max(...days.map((d) => d.revenue)))}
                    partialLast={r.to >= today} refLine={{ label: 'Daily avg', value: Math.round(dayAvg) }}
                    rows={days.map((d) => ({ key: d.day, label: shortDay(d.day), value: d.revenue, title: d.day === today ? 'Today, so far' : longDay(d.day), extra: plural(d.bills, 'paid bill') }))} />
                  <TableView caption="Revenue by day" cols={[{ label: 'Date' }, { label: 'Paid bills', num: true }, { label: 'Revenue', num: true }]}
                    rows={days.map((d) => [longDay(d.day), d.bills, m(d.revenue)])} />
                </>
              ) : <div className="hero-num">{m(s.revenue)}<span className="muted small"> from {plural(s.bills, 'bill')}</span></div>}
            </section>
            <section className="card">
              <header className="ov-card-head"><div><h3>How guests paid</h3><p className="muted small">Share of money taken</p></div></header>
              <PaymentMix payments={r.payments} m={m} />
            </section>
          </div>

          <div className="report-grid">
            <section className="card wide">
              <header className="ov-card-head">
                <div>
                  <h3>Busiest hours</h3>
                  <p className="muted small">Orders placed per hour{peak ? <> · busiest <b className="ink">{hourLabel(peak.hour)}</b> <i className="swatch hl" /></> : ''}</p>
                </div>
              </header>
              <ColumnChart highlight={peak?.hour}
                rows={hours.map((h) => ({ key: h.hour, label: hourLabel(h.hour, true), value: h.orders, tip: `${plural(h.orders, 'order')} · ${m(h.sales)}`, title: `${hourLabel(h.hour)}–${hourLabel(h.hour + 1)}` }))} />
              <TableView caption="Orders by hour" cols={[{ label: 'Hour' }, { label: 'Orders', num: true }, { label: 'Sales served', num: true }]}
                rows={hours.filter((h) => h.orders).map((h) => [`${hourLabel(h.hour)}–${hourLabel(h.hour + 1)}`, h.orders, m(h.sales)])} />
            </section>
            <section className="card">
              <header className="ov-card-head"><div><h3>Kitchen &amp; service</h3><p className="muted small">Orders in this period</p></div></header>
              <dl className="metrics">
                <div><dt><Icon name="timer" size={16} />Average cooking time</dt><dd>{r.kitchen.avg_prep_min ?? '–'}<small> min</small></dd></div>
                <div><dt><Icon name="wait" size={16} />Wait before cooking starts</dt><dd>{r.kitchen.avg_start_min ?? '–'}<small> min</small></dd></div>
                <div className={r.kitchen.late_in_kitchen ? 'warn' : ''}><dt><Icon name="chef" size={16} />Late in the kitchen</dt><dd>{r.kitchen.late_in_kitchen}</dd></div>
                <div className={s.late ? 'warn' : ''}><dt><Icon name="clock" size={16} />Ran late (any step)</dt><dd>{s.late}</dd></div>
                <div className={s.cancelled ? 'warn' : ''}><dt><Icon name="x" size={16} />Cancelled</dt><dd>{s.cancelled}</dd></div>
                <div className={s.rejected ? 'warn' : ''}><dt><Icon name="cross" size={16} />Rejected by kitchen</dt><dd>{s.rejected}</dd></div>
              </dl>
            </section>
          </div>

          <div className="report-grid two">
            <section className="card">
              <header className="ov-card-head"><div><h3>Best sellers</h3><p className="muted small">Top 10 by dishes served</p></div></header>
              <DishTable rows={sold.slice(0, 10)} m={m} max={maxSold} empty="No dishes served in this period." />
            </section>
            <section className="card">
              <header className="ov-card-head"><div><h3>Slowest movers</h3><p className="muted small">Fewest served: consider a special or a menu change</p></div></header>
              <DishTable rows={slow} m={m} max={maxSold} empty="No dishes on the menu." />
            </section>
          </div>

          <section className="card">
            <header className="ov-card-head"><div><h3>Staff performance</h3><p className="muted small">Bar = revenue from the waiter's tables</p></div></header>
            <div className="table-scroll">
              <table className="grid">
                <thead><tr><th>Waiter</th><th className="num">Tables</th><th className="num">Orders served</th><th className="num">Confirms in</th><th className="num">Picks up food in</th><th className="num">Late orders</th><th className="num">Rating</th><th className="num">Revenue</th></tr></thead>
                <tbody>
                  {r.waiters.map((w) => (
                    <tr key={w.id}>
                      <td><span className="who"><span className="avatar sm" aria-hidden="true">{initials(w.name)}</span>{w.name}</span></td>
                      <td className="num">{w.tables}</td><td className="num">{w.orders_served ?? 0}</td>
                      <td className="num">{w.avg_confirm_min != null ? `${w.avg_confirm_min} min` : '–'}</td>
                      <td className="num">{w.avg_pickup_min != null ? `${w.avg_pickup_min} min` : '–'}</td>
                      <td className={`num ${w.late_orders ? 'warn-txt' : ''}`}>{w.late_orders}</td>
                      <td className="num">{w.rating != null ? `${w.rating}★` : '–'}</td>
                      <td className="num"><CellBar value={Number(w.revenue)} max={maxStaff}><b>{m(w.revenue)}</b></CellBar></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <header className="ov-card-head"><div><h3>What guests said</h3><p className="muted small">{plural(r.comments.length, 'comment')}{r.comments.length >= 50 ? ' (latest 50)' : ''}</p></div></header>
            {!r.comments.length && <Empty icon="star" text="No ratings in this period yet. Guests rate their visit on the thank-you screen." />}
            <div className="comments">
              {r.comments.map((c, i) => (
                <div key={i} className={`comment ${c.stars <= 2 ? 'low' : ''}`}>
                  <div className="row between"><span className="stars-txt" aria-label={`${c.stars} of 5 stars`}>{'★'.repeat(c.stars)}<span className="muted">{'★'.repeat(5 - c.stars)}</span></span>
                    <span className="muted small">Table {c.table_no}{c.waiter_name ? ` · ${c.waiter_name}` : ''} · {new Date(c.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span></div>
                  {c.comment && <p>{c.comment}</p>}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function DishTable({ rows, m, max, empty }) {
  if (!rows.length) return <Empty icon="utensils" text={empty} />;
  return (
    <table className="grid">
      <thead><tr><th>Dish</th><th className="num">Sold</th><th className="num">Sales</th><th className="num">Cook time</th></tr></thead>
      <tbody>{rows.map((d) => (
        <tr key={d.id}>
          <td>{d.name} <span className="muted small">{d.category}</span></td>
          <td className="num"><CellBar value={Number(d.qty)} max={max}><b>{d.qty}</b></CellBar></td>
          <td className="num">{m(d.sales)}</td>
          <td className="num">{d.avg_prep_min != null ? `${d.avg_prep_min} min` : '–'}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}

// CSV with a byte-order mark, so Excel opens ₹ and Indian characters correctly.
function downloadExcel(r) {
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
