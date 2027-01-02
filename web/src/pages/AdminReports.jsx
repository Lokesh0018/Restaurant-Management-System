// Reports: the figures an owner looks at first (sales, money left, average bill), then where the money comes from
// and goes, what sells, when it is busy, and how the team and kitchen did. Everything follows the chosen dates.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, money } from '../lib.js';
import { catInfo } from './AdminExpenses.jsx';
import { ExpensesPanel, RangePicker, rangeFor, DishTable } from './AdminExtras.jsx';
import { downloadReport } from '../reportExport.js'; // styled Excel workbook or CSV for the chosen dates
import {
  Icon, PageHead, Panel, StatTile, AreaChart, ColumnChart, PairColumns, PaymentBreakdown, TableView, CellBar, Empty, Delta, Legend,
  RankBars, Donut, PartList, change, fillDays, fillHours, ymd, addDays, daysBetween, shortDay, longDay, hourLabel, tickMoney,
  plural, pctText, initials, compactMoney,
} from './AdminCharts.jsx';
import './admin-reports.css';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const CHANNEL = { dine: ['Dine-in', '#141516'], parcel: ['Parcel', '#e0b400'] };
const num = (n) => Number(n || 0);

/** Average sales on each weekday: total for that weekday / how many of that weekday the dates hold. */
function weekdayAverages(r) {
  const totals = Array(7).fill(0);
  const counts = Array(7).fill(0);
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) counts[new Date(`${d}T00:00`).getDay()] += 1;
  for (const d of r.days) totals[new Date(`${d.day}T00:00`).getDay()] += num(d.revenue);
  // Monday first, as a restaurant week reads
  return [1, 2, 3, 4, 5, 6, 0].map((i) => ({ i, label: WEEKDAYS[i], avg: counts[i] ? totals[i] / counts[i] : 0, days: counts[i] }));
}

function categorySales(dishes) {
  const map = new Map();
  for (const d of dishes) {
    const c = map.get(d.category) || map.set(d.category, { name: d.category, qty: 0, sales: 0 }).get(d.category);
    c.qty += num(d.qty);
    c.sales += num(d.sales);
  }
  return [...map.values()].filter((c) => c.qty > 0).sort((a, b) => b.sales - a.sales);
}

/** Short answers to the questions asked most: best day, busiest hour, top dish… */
function Glance({ items }) {
  return (
    <ul className="rp-glance" aria-label="At a glance">
      {items.map((x) => (
        <li key={x.key} className={x.tone || ''}>
          <span className="rp-glance-ico" aria-hidden="true"><Icon name={x.icon} size={18} /></span>
          <span className="rp-glance-txt"><small>{x.label}</small><b title={x.value}>{x.value}</b>{x.sub && <em>{x.sub}</em>}</span>
        </li>
      ))}
    </ul>
  );
}

/** Food sales down to money left, one step a line, each with a bar against the biggest figure. */
function MoneyFlow({ s, ex, m }) {
  const food = num(s.food);
  const disc = num(s.discounts);
  const tax = num(s.tax);
  const sales = num(s.revenue);
  const spent = num(ex?.total);
  const left = sales - spent;
  const top = Math.max(1, food + tax, sales);
  const rows = [
    { k: 'food', label: 'Food sold', value: food, sign: '' },
    { k: 'disc', label: 'Offers & discounts', value: disc, sign: '−', tone: 'minus' },
    { k: 'tax', label: 'GST collected', value: tax, sign: '+', tone: 'plus' },
    { k: 'sales', label: 'Collected from guests', value: sales, sign: '=', tone: 'total' },
    { k: 'spent', label: 'Expenses', value: spent, sign: '−', tone: 'minus' },
    { k: 'left', label: left >= 0 ? 'Money left' : 'Loss', value: Math.abs(left), sign: '=', tone: left >= 0 ? 'good' : 'bad' },
  ];
  return (
    <>
      <ol className="rp-flow">
        {rows.map((x) => (
          <li key={x.k} className={x.tone || ''}>
            <span className="rp-flow-sign" aria-hidden="true">{x.sign}</span>
            <span className="rp-flow-l">{x.label}</span>
            <b>{m(x.value)}</b>
            <span className="rp-flow-bar" aria-hidden="true"><i style={{ width: `${(x.value / top) * 100}%` }} /></span>
          </li>
        ))}
      </ol>
      <p className="rp-foot">{sales ? `Discounts were ${pctText(food ? disc / food : 0)} of food sold. ` : ''}Money left includes the GST collected, which is paid on to the government.</p>
    </>
  );
}

export function ReportsTab({ token, push, cur, tableCount, tick = 0 }) {
  const [range, setRange] = useState('7d');
  const [dates, setDates] = useState(rangeFor('7d'));
  const [r, setR] = useState(null);
  const seenTick = useRef(tick);
  const [prev, setPrev] = useState(null);
  const [loading, setLoading] = useState(false);
  const [allComments, setAllComments] = useState(false);
  const [exporting, setExporting] = useState('');
  async function exportAs(kind) {
    setExporting(kind);
    try {
      await downloadReport({ token, from: dates.from, to: dates.to, cur, kind });
      push(kind === 'csv' ? 'CSV downloaded' : 'Excel report downloaded', 'ok');
    } catch (e) {
      push(e.message || 'Could not make the file', 'error');
    } finally {
      setExporting('');
    }
  }
  const span = daysBetween(dates.from, dates.to) + 1;
  const prevDates = useMemo(() => ({ from: addDays(dates.from, -span), to: addDays(dates.from, -1) }), [dates, span]);
  useEffect(() => {
    let live = true;
    // a reload after a bill change keeps the figures on screen until the new ones arrive; new dates show loading
    if (seenTick.current === tick) setLoading(true);
    seenTick.current = tick;
    Promise.all([
      api(`/admin/reports?from=${dates.from}&to=${dates.to}`, { token }),
      api(`/admin/reports?from=${prevDates.from}&to=${prevDates.to}`, { token }).catch(() => null),
    ]).then(([d, p]) => { if (live) { setR(d); setPrev(p); } }, (e) => push(e.message, 'error'))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [dates, prevDates, token, push, tick]);

  const m = (n) => money(n, cur);
  const cm = compactMoney(cur);
  const s = r?.summary;
  const ps = prev?.summary;
  const hours = useMemo(() => fillHours(r), [r]);
  const days = useMemo(() => fillDays(r), [r]);
  const pdays = useMemo(() => fillDays(prev), [prev]);
  const weekdays = useMemo(() => (r ? weekdayAverages(r) : []), [r]);
  const cats = useMemo(() => (r ? categorySales(r.dishes) : []), [r]);
  if (!r) {
    return (
      <div className="adm-reports-page">
        <PageHead title="Reports" sub="Sales, money left after expenses, what sells and how the team did." />
        {loading ? <div className="adm-loading" aria-busy="true"><span className="skel skel-kpis" /><span className="skel skel-chart" /></div> : <p className="muted pad">No data</p>}
      </div>
    );
  }

  const sold = r.dishes.filter((d) => d.qty > 0);
  const slow = [...r.dishes].sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name)).slice(0, 8);
  const maxSold = Math.max(1, ...sold.map((d) => num(d.qty)));
  const waiters = [...r.waiters].sort((a, b) => b.revenue - a.revenue);
  const maxStaff = Math.max(1, ...waiters.map((w) => num(w.revenue)));
  const peak = hours.reduce((b, h) => (h.orders > (b?.orders ?? 0) ? h : b), null);
  const bestDay = r.days.reduce((b, d) => (num(d.revenue) > num(b?.revenue) ? d : b), null);
  const bestWeekday = weekdays.reduce((b, w) => (w.avg > (b?.avg ?? 0) ? w : b), null);
  const today = ymd(new Date());
  const rangeText = r.from === r.to ? longDay(r.from) : `${shortDay(r.from)} – ${longDay(r.to)}`;
  const vs = span === 1 ? 'vs. previous day' : `vs. previous ${span} days`;
  const sales = num(s.revenue);
  const ex = r.expenses || { total: 0, categories: [], profit: sales };
  const left = ex.profit;
  const pleft = prev?.expenses?.profit;
  const turn = s.bills && tableCount ? num(s.bills) / tableCount / span : null;
  const channels = (r.channels || []).map((c) => ({ key: c.kind, label: CHANNEL[c.kind]?.[0] || c.kind, value: c.revenue, color: CHANNEL[c.kind]?.[1] || '#9a9f94', sub: plural(c.bills, 'bill') }));
  const topCost = ex.categories[0];

  const glance = [
    { key: 'day', icon: 'calendar', label: 'Best day', value: bestDay ? longDay(bestDay.day) : '–', sub: bestDay ? m(bestDay.revenue) : 'no sales yet' },
    { key: 'hour', icon: 'clock', label: 'Busiest hour', value: peak?.orders ? `${hourLabel(peak.hour)}–${hourLabel(peak.hour + 1)}` : '–', sub: peak?.orders ? plural(peak.orders, 'order') : 'no orders yet' },
    { key: 'dish', icon: 'concierge', label: 'Top dish', value: sold[0]?.name || '–', sub: sold[0] ? `${sold[0].qty} sold · ${m(sold[0].sales)}` : 'nothing served yet' },
    { key: 'cat', icon: 'grid', label: 'Top category', value: cats[0]?.name || '–', sub: cats[0] ? `${pctText(cats[0].sales / Math.max(1, cats.reduce((n, c) => n + c.sales, 0)))} of food sold` : '' },
    { key: 'waiter', icon: 'person', label: 'Top waiter', value: waiters[0] && num(waiters[0].revenue) ? waiters[0].name : '–', sub: waiters[0] && num(waiters[0].revenue) ? m(waiters[0].revenue) : '' },
    { key: 'cost', icon: 'wallet', label: 'Biggest cost', value: topCost ? catInfo(topCost.category)[0] : '–', sub: topCost ? m(topCost.amount) : 'no expenses added' },
    { key: 'rating', icon: 'star', label: 'Guest rating', value: r.ratings.count ? `${r.ratings.avg} ★` : '–', sub: r.ratings.count ? plural(r.ratings.count, 'rating') : 'no ratings yet', tone: r.ratings.count && r.ratings.avg < 3.5 ? 'warn' : '' },
    { key: 'issues', icon: 'warn', label: 'Problems', value: plural(num(s.late) + num(s.cancelled) + num(s.rejected), 'order'),
      sub: `${num(s.late)} late · ${num(s.cancelled)} cancelled · ${num(s.rejected)} rejected`, tone: num(s.late) + num(s.cancelled) + num(s.rejected) ? 'warn' : '' },
  ];
  const comments = allComments ? r.comments : r.comments.slice(0, 6);

  return (
    <div className="adm-reports-page rp">
      <PageHead title="Reports" sub="Sales, money left after expenses, what sells and how the team did.">
        <RangePicker range={range} dates={dates} onPreset={(k) => { setRange(k); setDates(rangeFor(k)); }} onDates={(d) => { setRange(''); setDates(d); }} />
        <div className="rp-export" role="group" aria-label="Download this report">
          <button type="button" className="btn btn-ghost adm-outline btn-big" disabled={!!exporting} onClick={() => exportAs('csv')} title="Plain CSV, the same tables one after another">
            {exporting === 'csv' ? 'Making…' : 'CSV'}
          </button>
          <button type="button" className="btn btn-primary btn-big" disabled={!!exporting} onClick={() => exportAs('xlsx')} title="Excel workbook: summary, day by day, bills and payments, expenses, dishes, busy times, team, feedback">
            <Icon name="download" size={20} />{exporting === 'xlsx' ? 'Making…' : 'Export Excel'}
          </button>
        </div>
      </PageHead>

      <div className={`adm-report ${loading ? 'dim' : ''}`} aria-busy={loading}>
        {/* ---- the four numbers looked at first */}
        <div className="adm-kpis rp-kpis">
          <StatTile icon="wallet" label="Sales" value={m(sales)}
            delta={ps && <Delta value={change(sales, num(ps.revenue))} vs={vs} />} sub={!ps || !num(ps.revenue) ? plural(s.bills, 'paid bill') : null}
            spark={days.length > 2 && days.filter((d) => d.revenue > 0).length > 1 ? days.map((d) => d.revenue) : null} />
          <StatTile icon={left >= 0 ? 'trendUp' : 'trendDown'} label={left >= 0 ? 'Money left' : 'Loss'} value={m(Math.abs(left))} tone={left >= 0 ? '' : 'bad'}
            delta={pleft > 0 && <Delta value={change(left, pleft)} vs={vs} />}
            sub={!(pleft > 0) ? (sales ? `after ${m(ex.total)} expenses · ${Math.round((left / sales) * 100)}% of sales` : `after ${m(ex.total)} expenses`) : null} />
          <StatTile icon="receipt" label="Average bill" value={s.bills ? m(Math.round(s.avg_bill)) : '–'}
            delta={ps && s.bills > 0 && num(ps.avg_bill) > 0 && <Delta value={change(num(s.avg_bill), num(ps.avg_bill))} vs={vs} />} sub={plural(s.bills, 'paid bill')} />
          <StatTile icon="concierge" label="Orders" value={num(s.orders).toLocaleString('en-IN')}
            delta={ps && <Delta value={change(num(s.orders), num(ps.orders))} vs={vs} />}
            sub={`${plural(s.items_sold, 'dish', 'dishes')} served${turn >= 0.05 ? ` · ${turn.toFixed(1)} bills a table a day` : ''}`} />
        </div>

        <Panel title="At a glance" sub={rangeText}>
          <Glance items={glance} />
        </Panel>

        {/* ---- money: by day, and where it went */}
        <div className="adm-rep-grid a">
          <Panel title="Sales by day" sub={`Paid bills, ${rangeText}, against the ${span === 1 ? 'day' : `${span} days`} before.`}
            tools={<Legend items={[{ key: 'c', label: 'Sales', color: 'var(--viz-1)' }, { key: 'p', label: span === 1 ? 'Previous day' : `Previous ${span} days`, color: 'var(--viz-soft)', kind: days.length > 14 ? 'dash' : 'box' }]} />}>
            {days.length > 14 ? (
              <AreaChart name="Sales by day" fmt={m} tickFmt={tickMoney(cur, Math.max(...days.map((d) => d.revenue), ...pdays.map((d) => d.revenue)))} partialLast={r.to >= today}
                prevName={`Previous ${span} days`}
                rows={days.map((d, i) => ({ key: d.day, label: shortDay(d.day), value: d.revenue, title: d.day === today ? 'Today, so far' : longDay(d.day), extra: plural(d.bills, 'paid bill'), prev: pdays[i]?.revenue ?? 0, prevTitle: pdays[i] ? shortDay(pdays[i].day) : '' }))} />
            ) : (
              <PairColumns name="Sales by day against the previous period" fmt={m} prevName={span === 1 ? 'Previous day' : `Previous ${span} days`}
                tickFmt={tickMoney(cur, Math.max(...days.map((d) => d.revenue), ...pdays.map((d) => d.revenue)))}
                rows={days.map((d, i) => ({ key: d.day, label: d.day === today ? 'Today' : shortDay(d.day), title: d.day === today ? 'Today, so far' : longDay(d.day), value: d.revenue, prev: pdays[i]?.revenue ?? 0, prevTitle: pdays[i] ? shortDay(pdays[i].day) : '' }))} />
            )}
            <TableView caption="Sales by day" cols={[{ label: 'Date' }, { label: 'Paid bills', num: true }, { label: 'Sales', num: true }, { label: 'Previous period', num: true }]}
              rows={days.map((d, i) => [longDay(d.day), d.bills, m(d.revenue), pdays[i] ? m(pdays[i].revenue) : '–'])} />
          </Panel>
          <Panel title="Where the money went" sub="From food sold to what is left after expenses.">
            <MoneyFlow s={s} ex={ex} m={m} />
          </Panel>
        </div>

        {/* ---- where sales come from */}
        <div className="adm-rep-grid c">
          <Panel title="Sales by category" sub="Food sold in each menu category.">
            {!cats.length ? <Empty icon="utensils" text="No dishes served in this period." /> : (
              <RankBars rows={cats.slice(0, 8).map((c) => ({ key: c.name, label: c.name, sub: `${c.qty} sold`, value: c.sales, display: m(c.sales) }))} />
            )}
          </Panel>
          <Panel title="Dine-in vs parcel" sub="Sales from paid bills.">
            {!channels.length ? <Empty icon="bag" text="No paid bills in this period." /> : (
              <div className="rp-donut">
                <Donut parts={channels} label="Sales by dine-in and parcel" fmt={m} center={{ value: cm(sales), caption: 'Sales' }} size={170} />
                <PartList parts={channels} fmt={m} shares />
              </div>
            )}
          </Panel>
          <Panel title="Payment methods" sub="How guests paid.">
            <PaymentBreakdown payments={r.payments} m={m} cur={cur} />
          </Panel>
        </div>

        {/* ---- when it is busy */}
        <div className="adm-rep-grid d">
          <Panel title="Peak hours" sub={`Orders by hour${peak?.orders ? `. Busiest: ${hourLabel(peak.hour)}–${hourLabel(peak.hour + 1)}` : ''}.`}>
            <ColumnChart highlight={peak?.hour} callout={(row) => plural(row.value, 'order')}
              rows={hours.map((h) => ({ key: h.hour, label: hourLabel(h.hour, true), value: h.orders, tip: `${plural(h.orders, 'order')} · ${m(h.sales)}`, title: `${hourLabel(h.hour)}–${hourLabel(h.hour + 1)}` }))} />
            <TableView caption="Orders by hour" cols={[{ label: 'Hour' }, { label: 'Orders', num: true }, { label: 'Sales served', num: true }]}
              rows={hours.filter((h) => h.orders).map((h) => [`${hourLabel(h.hour)}–${hourLabel(h.hour + 1)}`, h.orders, m(h.sales)])} />
          </Panel>
          <Panel title="Busiest weekdays" sub={span < 7 ? 'Average sales on each weekday.' : `Average sales on each weekday${bestWeekday?.avg ? `. Best: ${WEEKDAY_LONG[bestWeekday.i]}` : ''}.`}>
            {span < 7 ? <Empty icon="calendar" text="Pick 7 days or more to compare weekdays." /> : (
              <>
                <ColumnChart highlight={bestWeekday?.avg ? bestWeekday.i : undefined} whole={false} tickFmt={tickMoney(cur, Math.max(...weekdays.map((w) => w.avg)))}
                  callout={(row) => cm(row.value)}
                  rows={weekdays.map((w) => ({ key: w.i, label: w.label, value: Math.round(w.avg), tip: `${m(Math.round(w.avg))} a day on average`, title: `${WEEKDAY_LONG[w.i]} (${plural(w.days, 'day')})` }))} />
                <TableView caption="Average sales by weekday" cols={[{ label: 'Weekday' }, { label: 'Days', num: true }, { label: 'Average sales', num: true }]}
                  rows={weekdays.map((w) => [WEEKDAY_LONG[w.i], w.days, m(Math.round(w.avg))])} />
              </>
            )}
          </Panel>
        </div>

        {/* ---- what sells */}
        <div className="adm-rep-grid d">
          <Panel title="Best sellers" sub="Top 10 by dishes served.">
            <DishTable rows={sold.slice(0, 10)} m={m} max={maxSold} empty="No dishes served in this period." />
          </Panel>
          <Panel title="Slowest movers" sub="Fewest served: consider a special or a menu change.">
            <DishTable rows={slow} m={m} max={maxSold} empty="No dishes on the menu." />
          </Panel>
        </div>

        <ExpensesPanel r={r} prev={prev} m={m} cur={cur} vs={vs} rangeText={rangeText} />

        {/* ---- the team, sales and speed in one table */}
        <Panel title="Team performance" sub="Sales, speed and ratings of each waiter in this period.">
          {!waiters.length ? <Empty icon="users" text="No waiter served a table in this period." /> : (
            <div className="adm-scroll">
              <table className="adm-table perf rp-team">
                <thead><tr>
                  <th>Waiter</th><th className="num">Tables</th><th className="num">Orders</th><th className="num">Sales ({cur})</th><th className="num">Avg table ({cur})</th>
                  <th className="num">Confirms in</th><th className="num">Picks up in</th><th className="num">Late</th><th className="num">Rating</th>
                </tr></thead>
                <tbody>
                  {waiters.map((w) => (
                    <tr key={w.id}>
                      <td><span className="adm-who"><span className="adm-avatar sm" aria-hidden="true">{initials(w.name)}</span><b>{w.name}</b></span></td>
                      <td className="num">{w.tables}</td>
                      <td className="num">{w.orders_served ?? 0}</td>
                      <td className="num"><CellBar value={num(w.revenue)} max={maxStaff}><b>{num(w.revenue).toLocaleString('en-IN')}</b></CellBar></td>
                      <td className="num">{w.tables ? Math.round(num(w.revenue) / w.tables).toLocaleString('en-IN') : '–'}</td>
                      <td className="num">{w.avg_confirm_min != null ? `${w.avg_confirm_min} min` : '–'}</td>
                      <td className="num">{w.avg_pickup_min != null ? `${w.avg_pickup_min} min` : '–'}</td>
                      <td className={`num ${w.late_orders ? 'adm-warn-txt' : ''}`}>{w.late_orders}</td>
                      <td className="num">{w.rating != null ? <span className="adm-soft-pill">{w.rating}★</span> : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* ---- kitchen and guests */}
        <div className="adm-rep-grid e">
          <Panel title="Kitchen & service" sub="Orders in this period.">
            <dl className="adm-metrics">
              <div><dt><Icon name="timer" size={18} />Average cooking time</dt><dd>{r.kitchen.avg_prep_min ?? '–'}<small> min</small></dd></div>
              <div><dt><Icon name="wait" size={18} />Wait before cooking starts</dt><dd>{r.kitchen.avg_start_min ?? '–'}<small> min</small></dd></div>
              <div className={r.kitchen.late_in_kitchen ? 'warn' : ''}><dt><Icon name="chef" size={18} />Late in the kitchen</dt><dd>{r.kitchen.late_in_kitchen}</dd></div>
              <div className={s.late ? 'warn' : ''}><dt><Icon name="clock" size={18} />Ran late (any step)</dt><dd>{s.late}</dd></div>
              <div className={s.cancelled ? 'warn' : ''}><dt><Icon name="x" size={18} />Cancelled</dt><dd>{s.cancelled}</dd></div>
              <div className={s.rejected ? 'warn' : ''}><dt><Icon name="cross" size={18} />Rejected by kitchen</dt><dd>{s.rejected}</dd></div>
            </dl>
          </Panel>
          <Panel title="What guests said" sub={r.ratings.count ? `${r.ratings.avg}★ average from ${plural(r.ratings.count, 'rating')}${r.ratings.low ? `, ${r.ratings.low} low (1–2★)` : ''}.` : 'Ratings from the thank-you screen.'}>
            {!r.comments.length && <Empty icon="star" text="No ratings in this period yet. Guests rate their visit on the thank-you screen." />}
            <div className="adm-comments">
              {comments.map((c, i) => (
                <div key={i} className={`adm-comment ${c.stars <= 2 ? 'low' : ''}`}>
                  <div className="row between gap wrap"><span className="adm-stars" aria-label={`${c.stars} of 5 stars`}>{'★'.repeat(c.stars)}<span>{'★'.repeat(5 - c.stars)}</span></span>
                    <span className="muted small">Table {c.table_no}{c.waiter_name ? ` · ${c.waiter_name}` : ''} · {new Date(c.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span></div>
                  {c.comment && <p>{c.comment}</p>}
                </div>
              ))}
            </div>
            {r.comments.length > 6 && (
              <button type="button" className="btn btn-ghost adm-outline rp-more" onClick={() => setAllComments((v) => !v)}>
                {allComments ? 'Show fewer' : `Show all ${plural(r.comments.length, 'comment')}`}
              </button>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
