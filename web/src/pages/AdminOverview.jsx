// Admin "Overview": today at a glance. KPI tiles, revenue this week vs last, tables right now,
// top dishes and the tables that need someone. Live numbers come from /admin/overview (pushed over the
// socket); trends from /admin/reports; dish photos from /admin/menu.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, money, menuImageUrl, minutesSince, clock } from '../lib.js';
import { Brand } from '../icons.jsx';
import {
  Icon, AreaChart, ColumnChart, Lollipop, Gauge, Legend, Empty, TableView, StatTile, Delta, change,
  fillDays, fillHours, ymd, daysAgo, shortDay, longDay, tickMoney, hourLabel, initials, plural, pad2,
} from './AdminCharts.jsx';
import { downloadExcel } from './AdminExtras.jsx';

/**
 * Table states, in the order the floor lists them. The three busy colours are the validated set
 * (dining green, bill orange, paid blue, checked on the card surface #fffdf8); "Opened" shares the
 * dining hue family in a lighter amber-free step, and "Available" is a context tint, not a series.
 */
export const FLOOR_STATES = [
  { key: 'ACTIVE', label: 'Active', color: '#1d7744' },
  { key: 'OPENED', label: 'Opened', color: '#8fb873' },
  { key: 'BILL_REQUESTED', label: 'Bill requested', color: '#e0914a' },
  { key: 'PAID', label: 'Paid', color: '#4f7fbf' },
  { key: 'INACTIVE', label: 'Available', color: '#d9d3c3' },
];
export const tableState = (t) => t.session?.status || 'INACTIVE';
/** 46 min · 1 h 05 min */
export const durText = (min) => {
  const m = Math.max(0, Math.floor(min));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad2(m % 60)} min`;
};
/** What the table has ordered so far (cancelled and rejected orders left out). */
export const orderValue = (s) => s.orders
  .filter((o) => !['REJECTED', 'CANCELLED'].includes(o.status))
  .reduce((sum, o) => sum + (o.subtotal != null ? Number(o.subtotal) : o.items.reduce((a, i) => a + Number(i.unitPrice) * Number(i.qty), 0)), 0);

const TREND_DAYS = 15; // today + 14 full days: this week (incl. today) vs the week before, and full-week totals

/** Everything on the floor that needs a person, most urgent first. */
function needsAttention(data, now) {
  const out = [];
  for (const t of data.tables) {
    const s = t.session;
    if (!s) continue;
    const base = { no: t.table_no, waiter: s.waiter_name };
    const since = (d) => Math.floor(minutesSince(d, now));
    if (s.status === 'BILL_REQUESTED') out.push({ ...base, p: 0, min: since(s.bill_requested_at), issue: 'Bill requested', tone: 'hot', action: s.bill ? 'View bill' : 'Generate bill', icon: 'file' });
    if (s.upi_claimed_at && s.bill?.status !== 'PAID') out.push({ ...base, p: 1, min: since(s.upi_claimed_at), issue: 'Says paid by UPI', tone: 'hot', action: 'Confirm payment', icon: 'mobile' });
    const pending = s.orders.filter((o) => o.status === 'PENDING');
    if (pending.length) {
      const m = since(pending[0].created_at);
      out.push({ ...base, p: 2, min: m, issue: `Order not confirmed (${durText(m)})`, tone: m >= 3 ? 'warn' : '', action: 'Check order', icon: 'bellOutline' });
    }
    const ready = s.orders.filter((o) => o.status === 'READY');
    if (ready.length) {
      const m = since(ready[0].ready_at);
      out.push({ ...base, p: 3, min: m, issue: `Food ready to serve (${durText(m)})`, tone: m >= 4 ? 'warn' : '', action: 'Check order', icon: 'concierge' });
    }
    if (!s.waiter_id) out.push({ ...base, p: 4, min: since(s.opened_at), issue: 'No waiter yet', tone: 'warn', action: 'Assign waiter', icon: 'person' });
    if (s.status === 'PAID') out.push({ ...base, p: 5, min: since(s.paid_at), issue: 'Paid, waiting to be cleared', tone: '', action: 'Close table', icon: 'check' });
  }
  return out.sort((a, b) => a.p - b.p || b.min - a.min);
}

const greeting = (now) => {
  const h = new Date(now || Date.now()).getHours();
  return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export function OverviewTab({ data, token, push, cur, now, onTab, onOpenTable, userName = '' }) {
  const [rep, setRep] = useState(null); // { today, trend }
  const [menu, setMenu] = useState([]);
  const [busy, setBusy] = useState(false);
  const [layout, setLayout] = useState('grid'); // chart cards in a 2 × 2 grid, or one per row
  const [revView, setRevView] = useState('week');
  const [ordView, setOrdView] = useState('today');
  const [billDays, setBillDays] = useState(7);
  const [updated, setUpdated] = useState(null);
  const today = ymd(new Date());
  const m = useCallback((n) => money(n, cur), [cur]);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [t, w] = await Promise.all([
        api(`/admin/reports?from=${today}&to=${today}`, { token }),
        api(`/admin/reports?from=${daysAgo(TREND_DAYS - 1)}&to=${today}`, { token }),
      ]);
      setRep({ today: t, trend: w });
      setUpdated(new Date());
    } catch (e) {
      push(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }, [token, push, today]);
  useEffect(() => { api('/admin/menu', { token }).then(setMenu).catch(() => {}); }, [token]);

  // reload the trend numbers when today's orders or takings change (debounced), and every 2 minutes
  const orders = Number(data.today.orders);
  const revenue = Number(data.today.revenue);
  useEffect(() => { const t = setTimeout(load, rep ? 1200 : 0); return () => clearTimeout(t); }, [load, orders, revenue]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setInterval(load, 120000); return () => clearInterval(t); }, [load]);

  // ---- live floor (from the overview payload)
  const floor = useMemo(() => {
    const counts = Object.fromEntries(FLOOR_STATES.map((s) => [s.key, 0]));
    for (const t of data.tables) counts[tableState(t)] += 1;
    return { counts, inUse: data.tables.length - counts.INACTIVE, total: data.tables.length };
  }, [data]);
  const attention = useMemo(() => needsAttention(data, now), [data, now]);

  // ---- trends (from the reports)
  const t = rep?.today;
  const days = useMemo(() => fillDays(rep?.trend), [rep]);
  const hours = useMemo(() => fillHours(t), [t]);
  const hours15 = useMemo(() => fillHours(rep?.trend), [rep]);
  const week = days.slice(-7);
  const before = days.slice(-14, -7);
  const yesterday = days.length > 1 ? days[days.length - 2] : null;
  const nowHour = new Date().getHours();
  const byId = useMemo(() => new Map(menu.map((i) => [i.id, i])), [menu]);
  const todayBest = t ? t.dishes.filter((d) => d.qty > 0) : [];
  const best = (todayBest.length ? todayBest : rep ? rep.trend.dishes.filter((d) => d.qty > 0) : []).slice(0, 4);
  const bestWhen = todayBest.length ? 'today' : `in the last ${TREND_DAYS} days`;
  const billRows = days.slice(-billDays);
  const avgBill = t ? Number(t.summary.avg_bill) : 0;
  const bills = t ? Number(t.summary.bills) : 0;
  const ordRows = ordView === 'today' ? hours : hours15;
  const ordPeak = ordRows.reduce((b, h) => (h.orders > (b?.orders ?? 0) ? h : b), null);
  const sum = (a) => a.reduce((x, d) => x + d.revenue, 0);
  const lastFull = sum(days.slice(-8, -1)); // the 7 finished days before today
  const prevFull = sum(days.slice(-15, -8));
  const rangeBills = billRows.reduce((x, d) => x + d.bills, 0);
  const rangeAvg = rangeBills ? sum(billRows) / rangeBills : 0;
  const prep = Number(data.today.avg_prep_min);
  const prep14 = rep ? Number(rep.trend.kitchen.avg_prep_min) : null;

  const first = userName ? userName.split(' ')[0] : '';
  return (
    <div className={`adm-overview dash-wrap ${busy && rep ? 'refreshing' : ''}`}>
      <div className="dash-main">
        <section className="adm-hero dash-hero" aria-labelledby="adm-hero-title">
          <div className="adm-hero-txt">
            <h1 id="adm-hero-title">{greeting(now)}{first ? `, ${first}` : ''}</h1>
            <p>
              {attention.length
                ? `${plural(attention.length, 'table needs', 'tables need')} you right now · ${floor.inUse} of ${floor.total} tables in use.`
                : floor.inUse ? `Service is running smoothly · ${floor.inUse} of ${floor.total} tables in use.` : 'The floor is quiet. Every table is free.'}
            </p>
          </div>
          <Brand className="dash-hero-logo" />
        </section>

        <div className="adm-kpis dash-kpis">
          <StatTile icon="wallet" label="Revenue today" value={m(revenue)} loading={!rep}
            sub={yesterday ? `Yesterday ${m(yesterday.revenue)}` : null} spark={days.length > 2 ? days.slice(-8).map((d) => d.revenue) : null} />
          <StatTile icon="concierge" label="Orders today" value={orders} loading={!rep}
            sub={t && `${plural(t.summary.items_sold, 'dish', 'dishes')} served${Number(t.summary.cancelled) ? ` · ${t.summary.cancelled} cancelled` : ''}`}
            spark={hours.length ? hours.filter((h) => h.hour <= Math.max(nowHour, 12)).map((h) => h.orders) : null} />
          <StatTile icon="receipt" label="Average bill" value={avgBill ? m(Math.round(avgBill)) : '–'} loading={!rep}
            sub={bills ? `${plural(bills, 'bill')} paid today` : 'No bills paid yet today'} />
          <StatTile icon="chef" label="Avg prep time" value={prep > 0 ? `${Math.round(prep)} min` : '–'} loading={!rep}
            delta={prep > 0 && prep14 > 0 && <Delta value={prep - prep14} unit="min" goodWhenUp={false} vs={`vs. ${TREND_DAYS}-day average`} />}
            sub={prep > 0 ? null : 'Nothing cooked yet today'} />
        </div>

        <div className="dash-sec-head">
          <h2>Trends <small>{updated ? `Updated ${clock(updated)}` : 'Loading…'}</small></h2>
          <div className="dash-sec-tools">
            <button type="button" className="dash-icon-btn" onClick={load} disabled={busy} aria-label="Refresh the numbers" title="Refresh">
              <Icon name="refresh" size={18} className={busy ? 'spin' : ''} />
            </button>
            <div className="dash-toggle" role="group" aria-label="Chart layout">
              <button type="button" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')} title="Two per row"><Icon name="grid" size={19} /><span className="sr-only">Two per row</span></button>
              <button type="button" aria-pressed={layout === 'rows'} onClick={() => setLayout('rows')} title="One per row"><Icon name="rows" size={19} /><span className="sr-only">One per row</span></button>
            </div>
            <button type="button" className="btn dash-pill-btn" disabled={!t} onClick={() => downloadExcel(t)}>Export<Icon name="download" size={18} /></button>
          </div>
        </div>

        <div className={`dash-charts ${layout}`}>
          <ChartCard title="Revenue" icon="wallet"
            select={<PillSelect label="Revenue range" value={revView} onChange={setRevView} options={[['week', 'This week'], ['hours', 'Today by hour']]} />}
            figure={revView === 'week'
              ? { value: m(Math.round(lastFull)), unit: 'last 7 full days', note: <Delta value={change(lastFull, prevFull)} vs="vs. the 7 before" /> }
              : { value: m(Math.round(hours.reduce((x, h) => x + h.sales, 0))), unit: 'food served today', note: 'Counted when the order is served' }}>
            {!rep ? <div className="skel skel-chart" /> : revView === 'week' ? (
              <>
                <Legend items={[{ key: 'w', label: 'This week', kind: 'line', color: 'var(--viz-1)' }, { key: 'p', label: 'Previous week', kind: 'dash', color: 'var(--viz-prev)' }]} />
                <AreaChart height={210} name="Revenue per day, this week against the week before" fmt={m} prevName="Previous week" partialLast
                  tickFmt={tickMoney(cur, Math.max(...week.map((d) => d.revenue), ...before.map((d) => d.revenue)))}
                  rows={week.map((d, i) => ({
                    key: d.day, label: i === week.length - 1 ? 'Today' : shortDay(d.day), value: d.revenue,
                    title: i === week.length - 1 ? 'Today, so far' : longDay(d.day), extra: plural(d.bills, 'paid bill'),
                    prev: before[i]?.revenue ?? 0, prevTitle: before[i] ? shortDay(before[i].day) : '',
                  }))} />
                <TableView caption="Revenue per day, this week and the week before" cols={[{ label: 'Date' }, { label: 'Revenue', num: true }, { label: 'Same day last week', num: true }]}
                  rows={week.map((d, i) => [longDay(d.day), m(d.revenue), before[i] ? m(before[i].revenue) : '–']).reverse()} />
              </>
            ) : (
              <>
                <AreaChart height={226} name="Food served by hour today" fmt={m} labelMax={false}
                  tickFmt={tickMoney(cur, Math.max(...hours.map((h) => h.sales)))}
                  rows={hours.map((h) => ({ key: h.hour, label: hourLabel(h.hour, true), value: h.sales, title: `${hourLabel(h.hour)} to ${hourLabel(h.hour + 1)}`, extra: plural(h.orders, 'order') }))} />
                <TableView caption="Food served by hour today" cols={[{ label: 'Hour' }, { label: 'Served', num: true }, { label: 'Orders', num: true }]}
                  rows={hours.filter((h) => h.orders).map((h) => [hourLabel(h.hour), m(h.sales), h.orders])} />
              </>
            )}
          </ChartCard>

          <ChartCard title="Orders by hour" icon="concierge"
            select={<PillSelect label="Orders range" value={ordView} onChange={setOrdView} options={[['today', 'Today'], ['15', `Last ${TREND_DAYS} days`]]} />}
            figure={ordPeak ? { value: hourLabel(ordPeak.hour, true), unit: 'busiest hour', note: `${plural(ordPeak.orders, 'order')}${ordView === 'today' ? ' today' : ` in ${TREND_DAYS} days`}` }
              : { value: '–', unit: 'busiest hour', note: 'No orders yet' }}>
            {!rep ? <div className="skel skel-chart" /> : (
              <>
                <ColumnChart height={206}
                  highlight={ordView === 'today' && ordRows.some((h) => h.hour === nowHour && h.orders) ? nowHour : ordPeak?.hour}
                  callout={(r) => plural(r.value, 'order')}
                  rows={ordRows.map((h) => ({ key: h.hour, label: hourLabel(h.hour, true), value: h.orders, tip: plural(h.orders, 'order'), title: `${hourLabel(h.hour)} to ${hourLabel(h.hour + 1)}` }))} />
                <TableView caption="Orders by hour" cols={[{ label: 'Hour' }, { label: 'Orders', num: true }]}
                  rows={ordRows.filter((h) => h.orders).map((h) => [hourLabel(h.hour), h.orders])} />
              </>
            )}
          </ChartCard>

          <ChartCard title="Average bill" icon="receipt"
            select={<PillSelect label="Average bill range" value={String(billDays)} onChange={(v) => setBillDays(Number(v))} options={[['7', 'Last 7 days'], ['14', 'Last 14 days']]} />}
            figure={{ value: rangeAvg ? m(Math.round(rangeAvg)) : '–', unit: `${billDays}-day average`, note: `${plural(rangeBills, 'bill')} paid` }}>
            {!rep ? <div className="skel skel-chart" /> : (
              <>
                <Lollipop height={206} tickFmt={tickMoney(cur, Math.max(...billRows.map((d) => (d.bills ? d.revenue / d.bills : 0))))} highlight={today}
                  rows={billRows.map((d) => {
                    const v = d.bills ? Math.round(d.revenue / d.bills) : 0;
                    return { key: d.day, label: d.day === today ? 'Today' : shortDay(d.day), value: v, tip: d.bills ? `${m(v)} a bill` : 'No bills', title: `${longDay(d.day)} · ${plural(d.bills, 'bill')}` };
                  })} />
                <TableView caption="Average bill per day" cols={[{ label: 'Date' }, { label: 'Bills', num: true }, { label: 'Average bill', num: true }]}
                  rows={billRows.map((d) => [longDay(d.day), d.bills, d.bills ? m(d.revenue / d.bills) : '–']).reverse()} />
              </>
            )}
          </ChartCard>

          <ChartCard title="Tables in use" icon="tables" className="gauge"
            select={<button type="button" className="dash-pill-sm" onClick={() => onTab('floor')}>Open floor<Icon name="arrow" size={15} /></button>}>
            <Gauge value={floor.inUse} max={floor.total} unit={floor.inUse === 1 ? 'table' : 'tables'} label="Tables in use" />
            <p className="dash-gauge-note">
              <b>{floor.total ? Math.round((floor.inUse / floor.total) * 100) : 0}%</b> of the floor · {floor.total - floor.inUse} free
              {floor.counts.BILL_REQUESTED ? ` · ${plural(floor.counts.BILL_REQUESTED, 'bill')} asked for` : ''}
            </p>
          </ChartCard>
        </div>

        <div className="dash-sec-head">
          <h2>Top dishes <small>{bestWhen}</small></h2>
          <button type="button" className="dash-plus" onClick={() => onTab('menu')} aria-label="Add or edit dishes on the menu" title="Menu"><Icon name="plus" size={22} /></button>
        </div>
        <section className="adm-card dash-dishes" aria-label="Top dishes">
          {!rep ? <div className="skel skel-line" /> : !best.length ? <Empty icon="utensils" text="Nothing served yet. The best sellers show here once orders are served." /> : (
            <ul>
              {best.map((d, i) => {
                const item = byId.get(d.id);
                const src = menuImageUrl(item);
                return (
                  <li key={d.id} style={{ '--d': `${i * 60}ms` }}>
                    <span className="dash-dish-img">{src ? <img src={src} alt="" loading="lazy" /> : <Icon name="utensils" size={20} />}</span>
                    <span className="dash-dish-txt"><b>{d.name}</b><small>{plural(d.qty, 'sold', 'sold')} · {d.category}</small></span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <FloorPanel data={data} floor={floor} attention={attention} waiters={t?.waiters || []} onOpenTable={onOpenTable} onTab={onTab} />
    </div>
  );
}

/** A chart card: title and a pill control on top, the chart, and the headline figure beside it. */
function ChartCard({ title, icon, select, figure, className = '', children }) {
  return (
    <section className={`adm-card dash-card ${className}`}>
      <header className="dash-card-head">
        <span className="dash-card-ico"><Icon name={icon} size={18} /></span>
        <h3>{title}</h3>
        {select}
      </header>
      <div className={`dash-card-body ${figure ? 'has-fig' : ''}`}>
        <div className="dash-card-chart">{children}</div>
        {figure && (
          <p className="dash-fig">
            <b>{figure.value}</b><small>{figure.unit}</small>
            {figure.note && <span>{figure.note}</span>}
          </p>
        )}
      </div>
    </section>
  );
}

function PillSelect({ label, value, onChange, options }) {
  return (
    <label className="dash-select">
      <Icon name="clock" size={14} />
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <Icon name="down" size={15} />
    </label>
  );
}

const SPOT = { INACTIVE: 'free', OPENED: 'dining', ACTIVE: 'dining', BILL_REQUESTED: 'bill', PAID: 'paid' };
const SPOT_LABEL = { free: 'Available', dining: 'Dining', bill: 'Bill requested', paid: 'Paid, to clear' };

/** The dark side panel: find a table, the best waiter today, every table as a dot, and what needs doing. */
function FloorPanel({ data, floor, attention, waiters, onOpenTable, onTab }) {
  const [q, setQ] = useState('');
  const [busyOnly, setBusyOnly] = useState(false);
  const query = q.trim().toLowerCase().replace(/^(table|t)\s*/, '');
  const urgent = new Set(attention.filter((a) => a.p <= 1).map((a) => a.no));
  const match = (tb) => (!busyOnly || tb.session) && (!query
    || String(tb.table_no) === query || (tb.session?.waiter_name || '').toLowerCase().includes(query));
  const shown = data.tables.filter(match).length;
  const top = [...waiters].filter((w) => Number(w.revenue) > 0 || Number(w.orders_served) > 0)
    .sort((a, b) => Number(b.revenue) - Number(a.revenue) || Number(b.orders_served) - Number(a.orders_served))[0];
  const spots = Object.fromEntries(Object.keys(SPOT_LABEL).map((k) => [k, 0]));
  for (const tb of data.tables) spots[SPOT[tableState(tb)]] += 1;

  return (
    <aside className="dash-side" aria-labelledby="dash-side-title">
      <h2 id="dash-side-title">Tables right now</h2>

      <div className="dash-find">
        <Icon name="search" size={18} />
        <label className="sr-only" htmlFor="dash-find">Find a table or waiter</label>
        <input id="dash-find" type="search" placeholder="Table no. or waiter" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
        <button type="button" aria-pressed={busyOnly} onClick={() => setBusyOnly((b) => !b)} title={busyOnly ? 'Show every table' : 'Only tables in use'}>
          <Icon name="sliders" size={18} /><span className="sr-only">Only tables in use</span>
        </button>
      </div>

      <div className="dash-star">
        <span className="dash-star-av" aria-hidden="true">{top ? initials(top.name) : <Icon name="waiter" size={24} />}</span>
        <span className="dash-star-txt">
          <b>{top ? top.name : 'No sales yet'}</b>
          <small>{top ? 'Top waiter today' : 'The top waiter of the day shows here'}</small>
        </span>
      </div>
      {top && (
        <ul className="dash-star-stats" aria-label={`${top.name} today`}>
          <li><Icon name="tables" size={16} /><b>{top.tables}</b><span className="sr-only">tables</span></li>
          <li><Icon name="concierge" size={16} /><b>{top.orders_served}</b><span className="sr-only">orders served</span></li>
          <li><Icon name="star" size={16} /><b>{top.rating ?? '–'}</b><span className="sr-only">guest rating</span></li>
        </ul>
      )}

      <div className="dash-side-head">
        <h3>Floor</h3>
        <span>{query || busyOnly ? `${shown} of ${floor.total} shown` : `${floor.inUse} of ${floor.total} in use`}</span>
      </div>
      <ul className="dash-spots">
        {data.tables.map((tb) => {
          const kind = SPOT[tableState(tb)];
          const who = tb.session?.waiter_name;
          const text = `Table ${tb.table_no}, ${SPOT_LABEL[kind]}${who ? `, ${who}` : ''}`;
          return (
            <li key={tb.id ?? tb.table_no}>
              <button type="button" className={`s-${kind}${urgent.has(tb.table_no) ? ' urgent' : ''}${match(tb) ? '' : ' dim'}`}
                aria-label={text} title={text} onClick={() => onOpenTable(tb.table_no)}>{tb.table_no}</button>
            </li>
          );
        })}
      </ul>
      <ul className="dash-spot-key">
        {Object.entries(SPOT_LABEL).map(([k, l]) => <li key={k}><i className={`k-${k}`} aria-hidden="true" />{l} <b>{spots[k]}</b></li>)}
      </ul>

      <div className="dash-side-head">
        <h3>Needs attention</h3>
        {attention.length > 0 && <span className="dash-count">{attention.length}</span>}
      </div>
      {!attention.length ? <p className="dash-calm"><Icon name="check" size={18} />Nothing waiting. Every table is looked after.</p> : (
        <ul className="dash-todo">
          {attention.slice(0, 4).map((a) => (
            <li key={`${a.no}-${a.issue}`}>
              <button type="button" className={a.tone} onClick={() => onOpenTable(a.no)}>
                <span className="dash-todo-no">T{a.no}</span>
                <span className="dash-todo-txt"><b>{a.issue}</b><small>{a.waiter || 'No waiter'} · {a.action}</small></span>
                <Icon name="chevron" size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {attention.length > 4 && <button type="button" className="dash-more" onClick={() => onTab('floor')}>{plural(attention.length - 4, 'more item')} on the floor</button>}

      <button type="button" className="dash-cta" onClick={() => onTab('floor')}><Icon name="grid" size={20} />Open floor plan</button>
    </aside>
  );
}
