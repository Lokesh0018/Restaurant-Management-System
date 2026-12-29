// Admin "Overview": today at a glance. A big title with today's takings, a yellow hero with a
// stacked-block chart (orders by hour, revenue per day or average bill), top dishes, kitchen and sales,
// the best seller, and on the right the top waiter, who is on shift, dishes running low and a ring of tables.
// Live numbers come from /admin/overview (pushed over the socket); trends from /admin/reports;
// dish photos and stock from /admin/menu.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, money, menuImageUrl, minutesSince, clock } from '../lib.js';
import { Switch } from '../components.jsx';
import {
  Icon, BlockColumns, Empty, TableView, Delta, change, fillDays, fillHours, ymd, daysAgo, shortDay, longDay,
  hourLabel, initials, plural, pad2, pctText,
} from './AdminCharts.jsx';
import { downloadReport } from '../reportExport.js'; // today's report as a styled Excel workbook
import { SalesTrends } from './AdminSales.jsx'; // daily / weekly / monthly / yearly sales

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

const HERO_TABS = [['orders', 'Orders'], ['revenue', 'Revenue'], ['bill', 'Average bill']];

export function OverviewTab({ data, token, push, cur, now, onTab, onOpenTable }) {
  const [rep, setRep] = useState(null); // { today, trend }
  const [menu, setMenu] = useState([]);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('orders'); // what the hero chart shows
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
  const loadMenu = useCallback(() => api('/admin/menu', { token }).then(setMenu).catch(() => {}), [token]);
  useEffect(() => { loadMenu(); }, [loadMenu]);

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
  const nowHour = new Date(now || Date.now()).getHours();
  const byId = useMemo(() => new Map(menu.map((i) => [i.id, i])), [menu]);
  const todayDishes = t ? t.dishes.filter((d) => d.qty > 0) : [];
  const dishSet = todayDishes.length ? todayDishes : rep ? rep.trend.dishes.filter((d) => d.qty > 0) : [];
  const dishWhen = todayDishes.length ? 'today' : `last ${TREND_DAYS} days`;
  const avgBill = t ? Number(t.summary.avg_bill) : 0;
  const bills = t ? Number(t.summary.bills) : 0;
  const sum = (a) => a.reduce((x, d) => x + d.revenue, 0);
  const lastFull = sum(days.slice(-8, -1)); // the 7 finished days before today
  const prevFull = sum(days.slice(-15, -8));
  const billRows = days.slice(-14);
  const rangeBills = billRows.reduce((x, d) => x + d.bills, 0);
  const rangeAvg = rangeBills ? sum(billRows) / rangeBills : 0;
  const peak = hours.reduce((b, h) => (h.orders > (b?.orders ?? 0) ? h : b), null);
  const prep = Number(data.today.avg_prep_min);
  const prep14 = rep ? Number(rep.trend.kitchen.avg_prep_min) : null;
  const served = hours.reduce((x, h) => x + h.sales, 0);
  const prepDishes = (todayDishes.length ? todayDishes : dishSet).filter((d) => Number(d.avg_prep_min) > 0);
  const onShift = data.waiters.filter((w) => w.on_shift);
  const top = [...(t?.waiters || [])].filter((w) => Number(w.revenue) > 0 || Number(w.orders_served) > 0)
    .sort((a, b) => Number(b.revenue) - Number(a.revenue) || Number(b.orders_served) - Number(a.orders_served))[0];

  // ---- the hero chart, by tab
  const hero = !rep ? null : view === 'orders' ? {
    label: 'Busiest hour today',
    value: peak ? hourLabel(peak.hour, true) : '–',
    note: peak ? `${plural(peak.orders, 'order')} in that hour` : 'No orders yet today',
    chart: <BlockColumns height={168} fmt={(v) => plural(v, 'order')}
      highlight={hours.some((h) => h.hour === nowHour && h.orders) ? nowHour : peak?.hour}
      unitText={(u) => plural(u, 'order')}
      rows={hours.map((h) => ({ key: h.hour, label: hourLabel(h.hour, true), value: h.orders, future: h.hour > nowHour, tip: plural(h.orders, 'order'), title: `${hourLabel(h.hour)} to ${hourLabel(h.hour + 1)}` }))} />,
    table: { caption: 'Orders by hour today', cols: [{ label: 'Hour' }, { label: 'Orders', num: true }], rows: hours.filter((h) => h.orders).map((h) => [hourLabel(h.hour), h.orders]) },
  } : view === 'revenue' ? {
    label: 'Last 7 full days',
    value: m(Math.round(lastFull)),
    note: <Delta value={change(lastFull, prevFull)} vs="vs. the 7 days before" />,
    chart: <BlockColumns height={168} whole={false} fmt={(v) => m(Math.round(v))} highlight={today} unitText={(u) => m(u)}
      rows={days.slice(-8).map((d) => ({ key: d.day, label: d.day === today ? 'Today' : shortDay(d.day), value: d.revenue, tip: m(d.revenue), title: `${d.day === today ? 'Today, so far' : longDay(d.day)} · ${plural(d.bills, 'paid bill')}` }))} />,
    table: { caption: 'Revenue per day', cols: [{ label: 'Date' }, { label: 'Revenue', num: true }, { label: 'Bills', num: true }], rows: days.slice(-8).map((d) => [longDay(d.day), m(d.revenue), d.bills]).reverse() },
  } : {
    label: '14-day average bill',
    value: rangeAvg ? m(Math.round(rangeAvg)) : '–',
    note: `${plural(rangeBills, 'bill')} paid in 14 days`,
    chart: <BlockColumns height={168} whole={false} fmt={(v) => m(Math.round(v))} highlight={today} unitText={(u) => m(u)}
      rows={billRows.map((d) => {
        const v = d.bills ? d.revenue / d.bills : 0;
        return { key: d.day, label: d.day === today ? 'Today' : shortDay(d.day), value: v, tip: d.bills ? `${m(Math.round(v))} a bill` : 'No bills', title: `${longDay(d.day)} · ${plural(d.bills, 'bill')}` };
      })} />,
    table: { caption: 'Average bill per day', cols: [{ label: 'Date' }, { label: 'Bills', num: true }, { label: 'Average bill', num: true }], rows: billRows.map((d) => [longDay(d.day), d.bills, d.bills ? m(d.revenue / d.bills) : '–']).reverse() },
  };

  const toggleDish = async (item) => {
    try {
      await api(`/admin/menu/${item.id}`, { method: 'PATCH', token, body: { isAvailable: !item.is_available } });
      push(item.is_available ? `${item.name} marked sold out` : `${item.name} is available again`);
      loadMenu();
    } catch (e) { push(e.message, 'error'); }
  };

  return (
    <div className={`ov${busy && rep ? ' refreshing' : ''}`}>
      <header className="ov-head">
        <div className="ov-title">
          <h1>Today’s service</h1>
          <dl className="ov-inline">
            <div><dt>Revenue today</dt><dd>{m(revenue)}</dd></div>
            <div><dt>Orders today</dt><dd>{orders}</dd></div>
          </dl>
        </div>
        <div className="ov-head-tools">
          <div className="ov-tabs" role="tablist" aria-label="What the chart shows">
            {HERO_TABS.map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>
            ))}
          </div>
          <span className="ov-updated">{updated ? `Updated ${clock(updated)}` : 'Loading…'}</span>
          <button type="button" className="ov-round" onClick={load} disabled={busy} aria-label="Refresh the numbers" title="Refresh">
            <Icon name="refresh" size={19} className={busy ? 'spin' : ''} />
          </button>
          <button type="button" className="ov-round dark" disabled={!t} onClick={() => downloadReport({ token, from: t.from, to: t.to, cur }).catch((e) => push(e.message || 'Could not make the file', 'error'))} aria-label="Download today’s report (Excel)" title="Download today’s report">
            <Icon name="download" size={19} />
          </button>
        </div>
      </header>

      <div className="ov-grid">
        <div className="ov-left">
          <section className="ov-feature" aria-label="Service chart">
            <div className="ov-feature-info">
              {!hero ? <span className="skel skel-line" /> : (
                <>
                  <p className="ov-big"><small>{hero.label}</small><b>{hero.value}</b><span>{hero.note}</span></p>
                  <ul className="ov-facts">
                    <li><Icon name="tables" size={17} /><span>Tables in use</span><b>{floor.inUse}/{floor.total}</b></li>
                    <li><Icon name="wallet" size={17} /><span>Average bill</span><b>{avgBill ? m(Math.round(avgBill)) : '–'}</b></li>
                    <li><Icon name="receipt" size={17} /><span>Bills paid</span><b>{bills}</b></li>
                  </ul>
                </>
              )}
              {attention.length > 0 && (
                <div className="ov-attn">
                  <h3>Needs you <em>{attention.length}</em></h3>
                  <ul>
                    {attention.slice(0, 2).map((a) => (
                      <li key={`${a.no}-${a.issue}`} className={a.tone}>
                        <span className="ov-attn-no">T{a.no}</span>
                        <span className="ov-attn-txt"><b>{a.issue}</b><small>{a.waiter || 'No waiter'}</small></span>
                        <button type="button" onClick={() => onOpenTable(a.no)} aria-label={`View table ${a.no}: ${a.issue}`}>View</button>
                      </li>
                    ))}
                  </ul>
                  {attention.length > 2 && <button type="button" className="ov-link" onClick={() => onTab('floor')}>{attention.length - 2} more on Tables</button>}
                </div>
              )}
            </div>
            <div className="ov-feature-chart">
              {!hero ? <div className="skel skel-chart" /> : <>{hero.chart}<TableView {...hero.table} /></>}
            </div>
            <div className="ov-rail" aria-label="Shortcuts">
              <button type="button" onClick={() => onTab('reports')} aria-label="Open reports" title="Reports"><Icon name="chart" size={19} /></button>
              <button type="button" onClick={() => onTab('floor')} aria-label="Open tables" title="Tables"><Icon name="tables" size={19} /></button>
              <button type="button" onClick={() => onTab('menu')} aria-label="Open the menu" title="Menu"><Icon name="utensils" size={19} /></button>
              <button type="button" onClick={() => onTab('waiters')} aria-label="Open waiters" title="Waiters"><Icon name="users" size={19} /></button>
            </div>
          </section>

          <SalesTrends token={token} cur={cur} push={push} compact onMore={() => onTab('reports')} />

          <div className="ov-row">
            <section className="ov-tile ov-dishes" aria-labelledby="ov-dishes-h">
              <header className="ov-tile-head"><h2 id="ov-dishes-h">Top dishes</h2><small>{dishWhen}</small></header>
              {!rep ? <span className="skel skel-line" /> : !dishSet.length ? <Empty icon="utensils" text="Nothing served yet." /> : <DishBars dishes={dishSet} byId={byId} />}
            </section>

            <section className="ov-tile ov-kitchen" aria-labelledby="ov-kitchen-h">
              <header className="ov-tile-head"><h2 id="ov-kitchen-h">Kitchen &amp; sales</h2></header>
              <div className={`ov-pill sun${prepDishes.length ? '' : ' solo'}`}>
                <p><small>Average prep</small><b>{prep > 0 ? `${Math.round(prep)} min` : '–'}</b>
                  {prep > 0 && prep14 > 0 ? <Delta value={prep - prep14} unit="min" goodWhenUp={false} vs={`vs. ${TREND_DAYS} days`} />
                    : <span>{prep > 0 ? '' : prepDishes.length ? 'None finished today' : 'Shows once a dish is cooked'}</span>}
                </p>
                {prepDishes.length > 0 && <DotPlot dishes={prepDishes} />}
              </div>
              <div className="ov-pill black">
                <p><small>Food served today</small><b>{m(Math.round(served))}</b></p>
                <Wave hours={hours} m={m} nowHour={nowHour} />
              </div>
            </section>

            <BestSeller dish={dishSet[0]} item={byId.get(dishSet[0]?.id)} when={dishWhen} onMenu={() => onTab('menu')} />
          </div>
        </div>

        <aside className="ov-right" aria-label="Team, stock and tables">
          <section className="ov-tile ov-star">
            <span className="ov-frame" aria-hidden="true"><span className="ov-star-av">{top ? initials(top.name) : <Icon name="waiter" size={28} />}</span></span>
            <div className="ov-star-txt">
              <small>Top waiter today</small>
              <b>{top ? top.name : 'No sales yet'}</b>
              {top ? (
                <ul aria-label={`${top.name} today`}>
                  <li><b>{top.tables}</b> tables</li>
                  <li><b>{top.orders_served}</b> served</li>
                  <li><Icon name="star" size={14} /><b>{top.rating ?? '–'}</b></li>
                </ul>
              ) : <span>Shows once orders are served</span>}
            </div>
          </section>

          <button type="button" className="ov-shift" onClick={() => onTab('waiters')}>
            <span className="ov-avatars" aria-hidden="true">
              {onShift.slice(0, 4).map((w, i) => <i key={w.id} className={`a${i % 3}`}>{initials(w.name)}</i>)}
              {onShift.length > 4 && <i className="more">+{onShift.length - 4}</i>}
              {!onShift.length && <i className="a2"><Icon name="users" size={16} /></i>}
            </span>
            <span className="ov-shift-txt"><b>{onShift.length} on shift</b><small>of {plural(data.waiters.length, 'waiter')}</small></span>
            <Icon name="arrow" size={18} />
          </button>

          <section className="ov-tile ov-stock" aria-labelledby="ov-stock-h">
            <header className="ov-tile-head"><h2 id="ov-stock-h">Running low</h2><button type="button" className="ov-link" onClick={() => onTab('menu')}>Menu</button></header>
            <StockList menu={menu} onToggle={toggleDish} />
          </section>

          <TableRing data={data} floor={floor} attention={attention} onOpenTable={onOpenTable} onTab={onTab} />
        </aside>
      </div>
    </div>
  );
}

/** Top dishes as capsules: photo and name inside, the length is the dish's share of everything sold. */
function DishBars({ dishes, byId }) {
  const total = dishes.reduce((x, d) => x + Number(d.qty), 0);
  const rows = dishes.slice(0, 4);
  const maxShare = Number(rows[0].qty) / total;
  return (
    <ul className="ov-caps">
      {rows.map((d, i) => {
        const share = Number(d.qty) / total;
        const src = menuImageUrl(byId.get(d.id));
        return (
          <li key={d.id} className={i === 0 ? 'first' : ''} title={`${d.name}: ${plural(d.qty, 'sold', 'sold')} (${pctText(share)} of dishes sold)`}>
            <span className="ov-cap">
              <span className="ov-cap-fill" style={{ width: `${Math.max(18, (share / maxShare) * 100)}%` }} />
              <span className="ov-cap-img">{src ? <img src={src} alt="" loading="lazy" /> : <Icon name="utensils" size={15} />}</span>
              <span className="ov-cap-name">{d.name}<small>{plural(d.qty, 'sold', 'sold')}</small></span>
            </span>
            <b className="ov-cap-pct">{pctText(share)}</b>
          </li>
        );
      })}
    </ul>
  );
}

/** Dot plot: one dot per dish, stacked by how many minutes it takes to cook. */
function DotPlot({ dishes }) {
  if (!dishes.length) return <span className="ov-dots-empty">Prep times show once dishes are cooked.</span>;
  const mins = dishes.map((d) => Math.max(1, Math.round(Number(d.avg_prep_min))));
  const lo = Math.min(...mins);
  const hi = Math.max(...mins);
  const step = Math.max(1, Math.ceil((hi - lo + 1) / 9)); // at most 9 columns
  const cols = [];
  dishes.forEach((d, i) => {
    const c = Math.floor((mins[i] - lo) / step);
    (cols[c] ||= []).push({ name: d.name, min: mins[i] });
  });
  const n = Math.floor((hi - lo) / step) + 1;
  return (
    <div className="ov-dots" role="img" aria-label={`Prep time per dish, from ${lo} to ${hi} minutes`}>
      <div className="ov-dots-cols">
        {Array.from({ length: n }, (_, c) => (
          <span key={c}>{(cols[c] || []).slice(0, 6).map((d) => <i key={d.name} title={`${d.name}: ${d.min} min`} />)}</span>
        ))}
      </div>
      <div className="ov-dots-x" aria-hidden="true"><span>{lo} min</span>{hi > lo && <span>{hi} min</span>}</div>
    </div>
  );
}

/** Food served per hour as a waveform: one mirrored bar per hour, later hours faint. */
function Wave({ hours, m, nowHour }) {
  const max = Math.max(0, ...hours.map((h) => h.sales));
  return (
    <div className="ov-wave" role="img" aria-label="Food served per hour today">
      {hours.map((h) => (
        <i key={h.hour} className={h.hour > nowHour ? 'later' : ''} title={`${hourLabel(h.hour)}: ${m(Math.round(h.sales))}`}
          style={{ '--v': max ? Math.max(0.06, h.sales / max) : 0.06 }} />
      ))}
    </div>
  );
}

function BestSeller({ dish, item, when, onMenu }) {
  const src = menuImageUrl(item);
  return (
    <section className={`ov-tile ov-photo${src ? '' : ' plain'}`} aria-label="Best seller">
      {src && <img src={src} alt="" loading="lazy" />}
      <div className="ov-photo-txt">
        <small>Best seller · {when}</small>
        <b>{dish ? dish.name : 'No sales yet'}</b>
        {dish && <span>{plural(dish.qty, 'sold', 'sold')}</span>}
      </div>
      <button type="button" className="ov-round light" onClick={onMenu} aria-label="Open the menu" title="Menu"><Icon name="arrow" size={18} /></button>
    </section>
  );
}

/** Dishes that are sold out or nearly gone (5 or fewer portions left), with an on/off switch each. */
function StockList({ menu, onToggle }) {
  const low = menu
    .filter((i) => !i.is_available || (i.stock_left != null && i.stock_left <= 5))
    .sort((a, b) => Number(!!a.is_available) - Number(!!b.is_available) || (a.stock_left ?? 99) - (b.stock_left ?? 99))
    .slice(0, 5);
  if (!low.length) return <p className="ov-muted ok"><Icon name="check" size={18} />Every dish is in stock.</p>;
  return (
    <ul className="ov-stock-list">
      {low.map((i) => {
        const src = menuImageUrl(i);
        return (
          <li key={i.id}>
            <span className="ov-stock-img">{src ? <img src={src} alt="" loading="lazy" /> : <Icon name="utensils" size={15} />}</span>
            <span className="ov-stock-txt"><b>{i.name}</b><small className={i.is_available ? '' : 'out'}>{!i.is_available ? 'Sold out' : `${i.stock_left} left`}</small></span>
            <Switch on={!!i.is_available} onChange={() => onToggle(i)} ariaLabel={`${i.name} available to order`} />
          </li>
        );
      })}
    </ul>
  );
}

const SPOT = { INACTIVE: 'free', OPENED: 'dining', ACTIVE: 'dining', BILL_REQUESTED: 'bill', PAID: 'paid' };
const SPOT_LABEL = { dining: 'Dining', bill: 'Bill asked', paid: 'Paid', free: 'Free' };

/** Black card: every table is a dot on a ring (click one to open it), the count in the middle. */
function TableRing({ data, floor, attention, onOpenTable, onTab }) {
  const urgent = new Set(attention.filter((a) => a.p <= 1).map((a) => a.no));
  const n = data.tables.length || 1;
  const R = 41; // % of the ring box
  const dot = Math.max(10, Math.min(24, Math.floor((2 * Math.PI * 92) / n) - 6));
  const spots = Object.fromEntries(Object.keys(SPOT_LABEL).map((k) => [k, 0]));
  for (const tb of data.tables) spots[SPOT[tableState(tb)]] += 1;
  return (
    <section className="ov-ring-card" aria-labelledby="ov-ring-h">
      <header><h2 id="ov-ring-h">Tables right now</h2><button type="button" className="ov-round light" onClick={() => onTab('floor')} aria-label="Open tables" title="Open tables"><Icon name="arrow" size={18} /></button></header>
      <div className="ov-ring" style={{ '--dot': `${dot}px` }}>
        {data.tables.map((tb, i) => {
          const a = (i / n) * Math.PI * 2 - Math.PI / 2;
          const kind = SPOT[tableState(tb)];
          const who = tb.session?.waiter_name;
          const text = `Table ${tb.table_no}, ${SPOT_LABEL[kind]}${who ? `, ${who}` : ''}`;
          return (
            <button key={tb.id ?? tb.table_no} type="button" className={`r-${kind}${urgent.has(tb.table_no) ? ' urgent' : ''}`}
              style={{ left: `${50 + R * Math.cos(a)}%`, top: `${50 + R * Math.sin(a)}%` }}
              aria-label={text} title={text} onClick={() => onOpenTable(tb.table_no)}>
              {dot >= 22 ? tb.table_no : ''}
            </button>
          );
        })}
        <p className="ov-ring-mid"><b>{floor.inUse}<small>/{floor.total}</small></b><span>tables in use</span></p>
      </div>
      <ul className="ov-ring-key">
        {Object.entries(SPOT_LABEL).map(([k, l]) => <li key={k}><i className={`r-${k}`} aria-hidden="true" />{l}<b>{spots[k]}</b></li>)}
      </ul>
    </section>
  );
}
