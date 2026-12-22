// Admin screens added on top of the floor / waiters / menu / QR tabs:
// Settings (bill details, UPI, tax), Offers, Reports, and the dish options editor used in the menu form.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, money } from '../lib.js';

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
const ymd = (d) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in this device's time zone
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
  const hours = useMemo(() => {
    if (!r) return [];
    const by = new Map(r.hours.map((h) => [h.hour, h]));
    const used = r.hours.map((h) => h.hour);
    const lo = used.length ? Math.min(...used, 11) : 11;
    const hi = used.length ? Math.max(...used, 23) : 23;
    return Array.from({ length: hi - lo + 1 }, (_, i) => by.get(lo + i) || { hour: lo + i, orders: 0, sales: 0 });
  }, [r]);
  // every day of the range, including days with no sales (max ~62 bars, longer ranges show only days with sales)
  const days = useMemo(() => {
    if (!r) return [];
    const by = new Map(r.days.map((d) => [d.day, d]));
    const out = [];
    for (let d = new Date(`${r.from}T00:00`); ymd(d) <= r.to && out.length < 62; d.setDate(d.getDate() + 1)) {
      const k = ymd(d);
      out.push(by.get(k) || { day: k, bills: 0, revenue: 0 });
    }
    return out.length >= 62 ? r.days : out;
  }, [r]);
  const sold = r ? r.dishes.filter((d) => d.qty > 0) : [];
  const slow = r ? [...r.dishes].sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name)).slice(0, 8) : [];

  return (
    <div className="reports">
      <div className="row between gap wrap report-bar">
        <div className="chips">
          {RANGES.map(([k, l]) => <button key={k} type="button" className={`chip ${range === k ? 'on' : ''}`} onClick={() => pick(k)}>{l}</button>)}
        </div>
        <div className="row gap wrap">
          <label className="small date-in">From<input type="date" value={dates.from} max={dates.to} onChange={(e) => { setRange(''); setDates((d) => ({ ...d, from: e.target.value })); }} /></label>
          <label className="small date-in">To<input type="date" value={dates.to} min={dates.from} onChange={(e) => { setRange(''); setDates((d) => ({ ...d, to: e.target.value })); }} /></label>
          <button className="btn btn-primary" disabled={!r} onClick={() => downloadExcel(r)}>Download for Excel</button>
        </div>
      </div>
      {!r && <p className="muted pad">{loading ? 'Loading…' : 'No data'}</p>}
      {r && (
        <div className={`report-body ${loading ? 'dim' : ''}`}>
          <div className="stats report-stats">
            <div className="stat"><b>{m(s.revenue)}</b><span>revenue (paid bills)</span></div>
            <div className="stat"><b className="accent">{s.bills}</b><span>bills · avg {m(s.avg_bill)}</span></div>
            <div className="stat"><b className="accent">{s.orders}</b><span>orders · {s.items_sold} dishes served</span></div>
            <div className="stat"><b>{m(s.discounts)}</b><span>given as offers</span></div>
            <div className="stat"><b className="accent">{r.ratings.count ? `${r.ratings.avg}★` : '–'}</b><span>{r.ratings.count} rating{r.ratings.count === 1 ? '' : 's'}{r.ratings.low ? ` · ${r.ratings.low} low` : ''}</span></div>
          </div>

          <div className="report-grid">
            <section className="card">
              <h3>{days.length > 1 ? 'Revenue by day' : 'Revenue'}</h3>
              {days.length > 1
                ? <BarChart rows={days.map((d) => ({ key: d.day, label: shortDay(d.day), value: d.revenue, tip: `${m(d.revenue)} · ${d.bills} bill${d.bills === 1 ? '' : 's'}`, title: longDay(d.day) }))} fmt={m} />
                : <div className="hero-num">{m(s.revenue)}<span className="muted small"> from {s.bills} bill{s.bills === 1 ? '' : 's'}</span></div>}
            </section>
            <section className="card">
              <h3>Busiest hours <span className="muted small">(orders placed)</span></h3>
              <BarChart rows={hours.map((h) => ({ key: h.hour, label: hourLabel(h.hour, true), value: h.orders, tip: `${h.orders} order${h.orders === 1 ? '' : 's'} · ${m(h.sales)}`, title: `${hourLabel(h.hour)}–${hourLabel(h.hour + 1)}` }))} fmt={(n) => String(n)} />
            </section>
            <section className="card">
              <h3>How guests paid</h3>
              {!r.payments.length && <p className="muted small">No paid bills in this period.</p>}
              {r.payments.map((p) => {
                const max = Math.max(...r.payments.map((x) => x.amount));
                return (
                  <div key={p.method} className="hbar" title={`${p.method.toUpperCase()}: ${m(p.amount)} from ${p.bills} bills`}>
                    <span className="hbar-l">{p.method.toUpperCase()}</span>
                    <span className="hbar-track"><i style={{ width: `${(p.amount / max) * 100}%` }} /></span>
                    <span className="hbar-v">{m(p.amount)} <span className="muted">· {p.bills}</span></span>
                  </div>
                );
              })}
              <div className="kitchen-mini">
                <h3>Kitchen</h3>
                <div className="muted small">Average cooking time <b className="ink">{r.kitchen.avg_prep_min ?? '–'} min</b> · waits before cooking starts <b className="ink">{r.kitchen.avg_start_min ?? '–'} min</b> · late in kitchen <b className="ink">{r.kitchen.late_in_kitchen}</b></div>
                <div className="muted small">Cancelled orders <b className="ink">{s.cancelled}</b> · rejected <b className="ink">{s.rejected}</b> · ran late <b className="ink">{s.late}</b></div>
              </div>
            </section>
          </div>

          <div className="report-grid two">
            <section className="card">
              <h3>Best sellers</h3>
              <DishTable rows={sold.slice(0, 10)} m={m} empty="No dishes served in this period." />
            </section>
            <section className="card">
              <h3>Slowest movers</h3>
              <DishTable rows={slow} m={m} empty="No dishes on the menu." />
            </section>
          </div>

          <section className="card">
            <h3>Staff performance</h3>
            <div className="table-scroll">
              <table className="grid">
                <thead><tr><th>Waiter</th><th className="num">Tables</th><th className="num">Orders served</th><th className="num">Confirms in</th><th className="num">Picks up food in</th><th className="num">Late orders</th><th className="num">Rating</th><th className="num">Revenue</th></tr></thead>
                <tbody>
                  {r.waiters.map((w) => (
                    <tr key={w.id}>
                      <td>{w.name}</td><td className="num">{w.tables}</td><td className="num">{w.orders_served}</td>
                      <td className="num">{w.avg_confirm_min != null ? `${w.avg_confirm_min} min` : '–'}</td>
                      <td className="num">{w.avg_pickup_min != null ? `${w.avg_pickup_min} min` : '–'}</td>
                      <td className={`num ${w.late_orders ? 'warn-txt' : ''}`}>{w.late_orders}</td>
                      <td className="num">{w.rating != null ? `${w.rating}★` : '–'}</td>
                      <td className="num"><b>{m(w.revenue)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <h3>What guests said</h3>
            {!r.comments.length && <p className="muted small">No ratings in this period yet. Guests rate their visit on the thank-you screen.</p>}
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

function DishTable({ rows, m, empty }) {
  if (!rows.length) return <p className="muted small">{empty}</p>;
  return (
    <table className="grid">
      <thead><tr><th>Dish</th><th className="num">Sold</th><th className="num">Sales</th><th className="num">Cook time</th></tr></thead>
      <tbody>{rows.map((d) => (
        <tr key={d.id}><td>{d.name} <span className="muted small">{d.category}</span></td><td className="num">{d.qty}</td><td className="num">{m(d.sales)}</td><td className="num">{d.avg_prep_min != null ? `${d.avg_prep_min} min` : '–'}</td></tr>
      ))}</tbody>
    </table>
  );
}

// One-series bar chart: thin bars rounded at the top, recessive gridlines, hover/focus tooltip per bar.
function BarChart({ rows, fmt }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...rows.map((r) => r.value));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const every = Math.ceil(rows.length / 12); // thin the x labels on long ranges
  return (
    <div className="bars" onMouseLeave={() => setHover(null)}>
      <div className="bars-y">{[...ticks].reverse().map((t) => <span key={t}>{fmt(t)}</span>)}</div>
      <div className="bars-plot">
        {ticks.map((t) => <i key={t} className="bars-grid" style={{ bottom: `${(t / top) * 100}%` }} />)}
        <div className="bars-row">
          {rows.map((r, i) => (
            <button type="button" key={r.key} className={`bar-hit ${hover === i ? 'on' : ''}`} aria-label={`${r.title}: ${r.tip}`}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
              <span className="bar" style={{ height: `${(r.value / top) * 100}%`, '--d': `${i * 25}ms` }} />
              {hover === i && <span className="bar-tip" role="tooltip"><b>{r.tip}</b><span>{r.title}</span></span>}
            </button>
          ))}
        </div>
        <div className="bars-x">{rows.map((r, i) => <span key={r.key}>{i % every === 0 ? r.label : ''}</span>)}</div>
      </div>
    </div>
  );
}
function niceStep(max) {
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= raw) || p * 10;
}
const hourLabel = (h, short) => {
  const hh = ((h % 24) + 24) % 24;
  const ap = hh < 12 ? 'am' : 'pm';
  const n = hh % 12 || 12;
  return short ? `${n}${ap[0]}` : `${n} ${ap}`;
};
const shortDay = (d) => new Date(`${d}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const longDay = (d) => new Date(`${d}T00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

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
