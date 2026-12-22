// Admin "Overview": today at a glance. KPI tiles, revenue trend, floor and kitchen right now,
// orders by hour, best sellers, payment mix, waiters on shift and live alerts.
// Live numbers come from /admin/overview (pushed over the socket); trends from /admin/reports.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, money, clock, ORDER_LABEL } from '../lib.js';
import {
  Icon, StatTile, AreaChart, ColumnChart, RankBars, SegmentBar, PaymentMix, Legend, Delta, Empty, TableView,
  change, fillDays, fillHours, ymd, daysAgo, shortDay, longDay, hourLabel, tickMoney, plural, initials,
} from './AdminCharts.jsx';

// Table states on the floor. Busy states validated as a set on the card surface (#0e1d46);
// "Free" is a context grey. Same hue families as the floor tiles.
const FLOOR = [
  ['INACTIVE', 'Free', '#33467f'],
  ['OPENED', 'Opened', '#e76624'],
  ['ACTIVE', 'Active', '#2f6fd6'],
  ['BILL_REQUESTED', 'Bill requested', '#9887ef'],
  ['PAID', 'Paid', '#0aac23'],
];
const PIPELINE = ['PENDING', 'ACCEPTED', 'PREPARING', 'PREPARED', 'READY'];
const TREND_DAYS = 15; // today + 14 full days: last 7 full days vs the 7 before

function greeting(h) {
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function OverviewTab({ data, token, push, cur, alerts, user, onTab, onOpenTable }) {
  const [rep, setRep] = useState(null); // { today, trend }
  const [busy, setBusy] = useState(false);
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
    } catch (e) {
      push(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }, [token, push, today]);

  // reload the trend numbers when today's orders or takings change (debounced), and every 2 minutes
  const orders = Number(data.today.orders);
  const revenue = Number(data.today.revenue);
  useEffect(() => { const t = setTimeout(load, rep ? 1200 : 0); return () => clearTimeout(t); }, [load, orders, revenue]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setInterval(load, 120000); return () => clearInterval(t); }, [load]);

  // ---- live floor & kitchen (from the overview payload)
  const floor = useMemo(() => {
    const counts = Object.fromEntries(FLOOR.map(([k]) => [k, 0]));
    const pipe = Object.fromEntries(PIPELINE.map((k) => [k, 0]));
    const attention = [];
    for (const t of data.tables) {
      const s = t.session;
      counts[s?.status || 'INACTIVE'] = (counts[s?.status || 'INACTIVE'] || 0) + 1;
      if (!s) continue;
      for (const o of s.orders) if (o.status in pipe) pipe[o.status] += 1;
      if (s.status === 'BILL_REQUESTED') attention.push([t.table_no, 'Bill requested', 'bill']);
      if (s.upi_claimed_at && s.bill?.status !== 'PAID') attention.push([t.table_no, 'Says paid by UPI', 'rupee']);
      if (s.orders.some((o) => o.status === 'READY')) attention.push([t.table_no, 'Food ready to serve', 'serve']);
      if (!s.waiter_id) attention.push([t.table_no, 'No waiter yet', 'user']);
    }
    return { counts, pipe, attention, inUse: data.tables.length - counts.INACTIVE, total: data.tables.length };
  }, [data]);

  // ---- trends (from the reports)
  const t = rep?.today;
  const days = useMemo(() => fillDays(rep?.trend), [rep]);
  const hours = useMemo(() => fillHours(t), [t]);
  const full = days.slice(0, -1); // completed days only
  const sum = (a) => a.reduce((s, d) => s + d.revenue, 0);
  const last7 = sum(full.slice(-7));
  const prev7 = sum(full.slice(-14, -7));
  const dailyAvg = full.length ? sum(full) / full.length : 0;
  const avg7 = full.length ? sum(full.slice(-7)) / Math.min(7, full.length) : 0;
  const nowHour = new Date().getHours();
  const best = t ? t.dishes.filter((d) => d.qty > 0).slice(0, 6) : [];
  const onShift = data.waiters.filter((w) => w.on_shift).sort((a, b) => b.open_tables - a.open_tables || b.active_orders - a.active_orders);
  const maxTables = Math.max(1, ...onShift.map((w) => w.open_tables));
  const rating = t?.ratings.count ? { ...t.ratings, when: 'today' } : rep?.trend.ratings.count ? { ...rep.trend.ratings, when: 'last 15 days' } : null;
  const todayAvgBill = t && t.summary.bills ? Number(t.summary.avg_bill) : null;
  const prep = Number(data.today.avg_prep_min);
  const dateText = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className={`overview ${busy && rep ? 'refreshing' : ''}`}>
      <section className="ov-hero">
        <div>
          <p className="ov-date"><Icon name="calendar" size={16} />{dateText}</p>
          <h2>{greeting(nowHour)}, {user.name.split(' ')[0]}</h2>
          <p className="muted">
            {floor.inUse ? `${plural(floor.inUse, 'table')} in use, ` : 'No tables in use yet, '}
            {plural(Object.values(floor.pipe).reduce((a, b) => a + b, 0), 'order')} in progress
            {floor.attention.length ? `, ${plural(floor.attention.length, 'thing')} needs attention.` : '. Everything is on track.'}
          </p>
        </div>
        <div className="ov-hero-actions">
          <button className="btn btn-ghost" onClick={() => onTab('floor')}><Icon name="tables" size={18} />Floor plan</button>
          <button className="btn btn-primary" onClick={() => onTab('reports')}><Icon name="chart" size={18} />Full reports</button>
        </div>
      </section>

      <div className="kpis">
        <StatTile icon="rupee" label="Revenue today" value={m(revenue)} tone="gold" loading={!rep}
          sub={rep && `7-day average ${m(Math.round(avg7))}`} spark={days.map((d) => d.revenue)} />
        <StatTile icon="receipt" label="Orders today" value={orders} loading={!rep}
          sub={t && `${plural(t.summary.items_sold, 'dish', 'dishes')} served`} spark={hours.filter((h) => h.hour <= Math.max(nowHour, 11)).map((h) => h.orders)} />
        <StatTile icon="bill" label="Average bill" value={todayAvgBill != null ? m(Math.round(todayAvgBill)) : '–'} loading={!rep}
          delta={todayAvgBill != null && <Delta value={change(todayAvgBill, Number(rep.trend.summary.avg_bill))} vs="vs 15-day avg" />}
          sub={t && !t.summary.bills ? 'No paid bills yet' : null} />
        <StatTile icon="tables" label="Tables in use" value={<>{floor.inUse}<small> / {floor.total}</small></>}
          meter={floor.total ? floor.inUse / floor.total : 0}
          sub={floor.counts.BILL_REQUESTED ? `${plural(floor.counts.BILL_REQUESTED, 'table')} waiting for the bill` : `${floor.total - floor.inUse} free`} />
        <StatTile icon="timer" label="Avg cooking time" value={prep ? `${prep.toFixed(1)} min` : '–'} loading={!rep}
          delta={prep > 0 && rep && <Delta value={change(prep, Number(rep.trend.kitchen.avg_prep_min))} goodWhenUp={false} vs="vs 15-day avg" />}
          sub={t && `${plural(t.kitchen.late_in_kitchen, 'order')} late in kitchen`} />
        <StatTile icon="star" label="Guest rating" value={rating ? <>{rating.avg}<small>★</small></> : '–'} loading={!rep}
          sub={rating ? `${plural(rating.count, 'rating')} ${rating.when}${rating.low ? ` · ${rating.low} low` : ''}` : 'No ratings yet'} />
      </div>

      <div className="ov-grid">
        <section className="card ov-card wide">
          <header className="ov-card-head">
            <div>
              <h3>Revenue, last {TREND_DAYS} days</h3>
              <p className="muted small">Paid bills per day. Today is still filling up, so its line is dashed.</p>
            </div>
            {rep && (
              <div className="ov-figure">
                <b>{m(Math.round(last7))}</b>
                <span className="muted small">last 7 full days</span>
                <Delta value={change(last7, prev7)} vs="vs the 7 days before" />
              </div>
            )}
          </header>
          {!rep ? <div className="skel skel-chart" /> : (
            <>
              <AreaChart name="Revenue per day" fmt={m} tickFmt={tickMoney(cur, Math.max(...days.map((d) => d.revenue), dailyAvg))} partialLast
                refLine={{ label: 'Daily avg', value: Math.round(dailyAvg) }}
                rows={days.map((d, i) => ({ key: d.day, label: i === days.length - 1 ? 'Today' : shortDay(d.day), value: d.revenue,
                  title: i === days.length - 1 ? 'Today, so far' : longDay(d.day), extra: plural(d.bills, 'paid bill') }))} />
              <TableView caption="Revenue per day" cols={[{ label: 'Date' }, { label: 'Paid bills', num: true }, { label: 'Revenue', num: true }]}
                rows={[...days].reverse().map((d) => [longDay(d.day), d.bills, m(d.revenue)])} />
            </>
          )}
        </section>

        <section className="card ov-card">
          <header className="ov-card-head">
            <div>
              <h3>Floor right now</h3>
              <p className="muted small">{floor.inUse} of {floor.total} tables in use</p>
            </div>
            <button className="btn btn-sm btn-ghost" onClick={() => onTab('floor')}>Open<Icon name="arrow" size={15} /></button>
          </header>
          <SegmentBar tall label="Tables by state" fmt={(n) => plural(n, 'table')}
            parts={FLOOR.map(([k, l, c]) => ({ key: k, label: l, value: floor.counts[k], color: c }))} />
          <Legend items={FLOOR.map(([k, l, c]) => ({ key: k, label: l, color: c, value: floor.counts[k], dim: !floor.counts[k] }))} />
          <h4 className="ov-sub">Orders in progress</h4>
          <div className="pipe">
            {PIPELINE.map((s) => (
              <div key={s} className={`pipe-step st-${s} ${floor.pipe[s] ? '' : 'zero'}`}>
                <b>{floor.pipe[s]}</b>
                <span>{s === 'READY' ? 'Ready to serve' : ORDER_LABEL[s]}</span>
              </div>
            ))}
          </div>
          {floor.attention.length > 0 && (
            <>
              <h4 className="ov-sub">Needs attention</h4>
              <div className="attn">
                {floor.attention.slice(0, 8).map(([no, text, icon]) => (
                  <button key={`${no}-${text}`} type="button" className="attn-chip" onClick={() => onOpenTable(no)}>
                    <Icon name={icon} size={15} /><b>T{no}</b>{text}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>

        <section className="card ov-card">
          <header className="ov-card-head">
            <div>
              <h3>Orders by hour, today</h3>
              <p className="muted small"><i className="swatch hl" />This hour</p>
            </div>
          </header>
          {!rep ? <div className="skel skel-chart" /> : (
            <>
              <ColumnChart height={170} highlight={nowHour}
                rows={hours.map((h) => ({ key: h.hour, label: hourLabel(h.hour, true), value: h.orders,
                  tip: `${plural(h.orders, 'order')} · ${m(h.sales)}`, title: `${hourLabel(h.hour)}–${hourLabel(h.hour + 1)}` }))} />
              <TableView caption="Orders by hour today" cols={[{ label: 'Hour' }, { label: 'Orders', num: true }, { label: 'Sales served', num: true }]}
                rows={hours.filter((h) => h.orders).map((h) => [`${hourLabel(h.hour)}–${hourLabel(h.hour + 1)}`, h.orders, m(h.sales)])} />
            </>
          )}
        </section>

        <section className="card ov-card">
          <header className="ov-card-head">
            <div>
              <h3>Best sellers today</h3>
              <p className="muted small">Dishes served</p>
            </div>
          </header>
          {!rep ? <div className="skel skel-list" /> : best.length
            ? <RankBars rows={best.map((d) => ({ key: d.id, label: d.name, sub: d.category, value: Number(d.qty), display: `${d.qty}` }))} />
            : <Empty icon="utensils" text="Nothing served yet today." />}
        </section>

        <section className="card ov-card">
          <header className="ov-card-head">
            <div>
              <h3>Payments today</h3>
              <p className="muted small">{t ? `${m(t.summary.revenue)} from ${plural(t.summary.bills, 'bill')}` : ' '}</p>
            </div>
          </header>
          {!rep ? <div className="skel skel-list" /> : <PaymentMix payments={t.payments} m={m} />}
        </section>

        <section className="card ov-card wide soft">
          <header className="ov-card-head">
            <div>
              <h3>Waiters on shift</h3>
              <p className="muted small">{onShift.length ? `${plural(onShift.length, 'waiter')} working · bar = open tables` : ' '}</p>
            </div>
            <button className="btn btn-sm btn-ghost" onClick={() => onTab('waiters')}>Manage<Icon name="arrow" size={15} /></button>
          </header>
          {!onShift.length ? <Empty icon="users" text="Nobody is clocked in." /> : (
            <ul className="crew">
              {onShift.map((w) => (
                <li key={w.id}>
                  <span className="avatar" aria-hidden="true">{initials(w.name)}</span>
                  <div className="crew-main">
                    <div className="crew-top">
                      <b>{w.name}</b>
                      <span className="muted small">{plural(w.open_tables, 'open table')} · {plural(w.active_orders, 'active order')} · {plural(w.tables_today, 'table')} today</span>
                    </div>
                    <span className="rank-track" aria-hidden="true"><i style={{ width: `${(w.open_tables / maxTables) * 100}%` }} /></span>
                  </div>
                  {w.ready_not_served > 0 && <span className="crew-warn"><Icon name="warn" size={15} />{plural(w.ready_not_served, 'dish', 'dishes')} waiting</span>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card ov-card">
          <header className="ov-card-head">
            <div>
              <h3>Live alerts</h3>
              <p className="muted small">Since you opened this page</p>
            </div>
          </header>
          {!alerts.length ? <Empty icon="check" text="No alerts. All quiet." /> : (
            <ul className="feed">
              {alerts.slice(0, 7).map((a, i) => (
                <li key={i}><span className="feed-dot" /><span className="feed-t">{clock(a.at)}</span><span>{a.text}</span></li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

