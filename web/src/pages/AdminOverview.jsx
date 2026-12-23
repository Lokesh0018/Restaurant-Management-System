// Admin "Overview": today at a glance. KPI tiles, revenue this week vs last, tables right now,
// top dishes and the tables that need someone. Live numbers come from /admin/overview (pushed over the
// socket); trends from /admin/reports; dish photos from /admin/menu.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, money, menuImageUrl, minutesSince } from '../lib.js';
import {
  Icon, PageHead, Panel, StatTile, AreaChart, Donut, PartList, Legend, Delta, Empty, TableView,
  change, fillDays, fillHours, ymd, daysAgo, shortDay, longDay, tickMoney, plural, pad2,
} from './AdminCharts.jsx';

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
  const sum = (a) => a.reduce((s, d) => s + d.revenue, 0);
  const week = days.slice(-7);
  const before = days.slice(-14, -7);
  const lastFull = sum(days.slice(-8, -1));
  const prevFull = sum(days.slice(-15, -8));
  const yesterday = days.length > 1 ? days[days.length - 2] : null;
  const nowHour = new Date().getHours();
  const prep = Number(data.today.avg_prep_min);
  const prep14 = rep ? Number(rep.trend.kitchen.avg_prep_min) : null;
  const byId = useMemo(() => new Map(menu.map((i) => [i.id, i])), [menu]);
  const todayBest = t ? t.dishes.filter((d) => d.qty > 0) : [];
  const best = (todayBest.length ? todayBest : rep ? rep.trend.dishes.filter((d) => d.qty > 0) : []).slice(0, 4);
  const bestWhen = todayBest.length ? 'today' : `in the last ${TREND_DAYS} days`;
  const donutParts = [
    { key: 'dining', label: 'Dining', sub: floor.counts.OPENED ? `${floor.counts.OPENED} just opened` : null, value: floor.counts.ACTIVE + floor.counts.OPENED, color: '#1d7744' },
    { key: 'bill', label: 'Bill requested', value: floor.counts.BILL_REQUESTED, color: '#e0914a' },
    ...(floor.counts.PAID ? [{ key: 'paid', label: 'Paid, to clear', value: floor.counts.PAID, color: '#4f7fbf' }] : []),
    { key: 'free', label: 'Available', value: floor.counts.INACTIVE, color: '#d9d3c3' },
  ];

  return (
    <div className={`adm-overview ${busy && rep ? 'refreshing' : ''}`}>
      <section className="adm-hero" aria-labelledby="adm-hero-title">
        <div className="adm-hero-txt">
          <h1 id="adm-hero-title">{greeting(now)}{userName ? `, ${userName.split(' ')[0]}` : ''}</h1>
          <p>
            {attention.length
              ? `${plural(attention.length, 'table needs', 'tables need')} you right now · ${floor.inUse} of ${floor.total} tables in use.`
              : floor.inUse ? `Service is running smoothly · ${floor.inUse} of ${floor.total} tables in use.` : 'The floor is quiet. Every table is free.'}
          </p>
        </div>
        <div className="adm-hero-actions">
          <button type="button" className="btn adm-hero-ghost" onClick={() => onTab('floor')}><Icon name="grid" size={19} />Floor plan</button>
          <button type="button" className="btn adm-hero-cta" onClick={() => onTab('reports')}><Icon name="chart" size={19} />View reports</button>
        </div>
      </section>

      <div className="adm-kpis">
        <StatTile icon="wallet" label="Revenue today" value={m(revenue)} loading={!rep}
          sub={yesterday ? `Yesterday ${m(yesterday.revenue)}` : null} spark={days.length > 2 ? days.map((d) => d.revenue) : null} />
        <StatTile icon="concierge" label="Orders today" value={orders} loading={!rep}
          sub={t && `${plural(t.summary.items_sold, 'dish', 'dishes')} served`} spark={hours.filter((h) => h.hour <= Math.max(nowHour, 12)).map((h) => h.orders)} />
        <StatTile icon="tables" label="Tables in use" value={<>{floor.inUse}<small>/{floor.total}</small></>}
          meter={floor.total ? floor.inUse / floor.total : 0}
          sub={floor.counts.BILL_REQUESTED ? `${plural(floor.counts.BILL_REQUESTED, 'table')} waiting for the bill` : `${floor.total - floor.inUse} free`} />
        <StatTile icon="chef" label="Avg prep" value={prep ? `${Math.round(prep)} min` : '–'} loading={!rep}
          delta={prep > 0 && prep14 > 0 && <Delta value={prep - prep14} unit="min" goodWhenUp={false} vs="vs. 15-day average" />}
          sub={prep > 0 ? null : 'Nothing cooked yet today'} />
      </div>

      <div className="adm-ov-grid">
        <Panel className="ov-trend" title="Revenue trend" sub="Daily revenue for the last 7 days. Today is still filling up."
          tools={rep && (
            <div className="adm-trend-fig">
              <Legend items={[{ key: 'w', label: 'This week', kind: 'line', color: 'var(--viz-1)' }, { key: 'p', label: 'Previous week', kind: 'dash', color: 'var(--viz-prev)' }]} />
              <span className="adm-trend-sum"><b>{m(Math.round(lastFull))}</b> last 7 full days <Delta value={change(lastFull, prevFull)} vs="vs. week before" /></span>
            </div>
          )}>
          {!rep ? <div className="skel skel-chart" /> : (
            <>
              <AreaChart height={330} name="Revenue per day, this week against the week before" fmt={m} prevName="Previous week" partialLast
                tickFmt={tickMoney(cur, Math.max(...week.map((d) => d.revenue), ...before.map((d) => d.revenue)))}
                rows={week.map((d, i) => ({
                  key: d.day, label: i === week.length - 1 ? 'Today' : shortDay(d.day), value: d.revenue,
                  title: i === week.length - 1 ? 'Today, so far' : longDay(d.day), extra: plural(d.bills, 'paid bill'),
                  prev: before[i]?.revenue ?? 0, prevTitle: before[i] ? shortDay(before[i].day) : '',
                }))} />
              <TableView caption="Revenue per day, this week and the week before" cols={[{ label: 'Date' }, { label: 'Revenue', num: true }, { label: 'Same day last week', num: true }]}
                rows={week.map((d, i) => [longDay(d.day), m(d.revenue), before[i] ? m(before[i].revenue) : '–']).reverse()} />
            </>
          )}
        </Panel>

        <Panel className="ov-status" title="Table status" sub="Current table occupancy."
          tools={<button type="button" className="btn btn-sm adm-outline" onClick={() => onTab('floor')}>Open floor<Icon name="arrow" size={16} /></button>}>
          <div className="viz-split">
            <Donut parts={donutParts} label="Tables by status" fmt={(n) => plural(n, 'table')} center={{ value: floor.inUse, caption: 'In use' }} />
            <PartList parts={donutParts} />
          </div>
          <p className="adm-status-foot">{floor.inUse} of {floor.total} tables in use ({floor.total ? Math.round((floor.inUse / floor.total) * 100) : 0}%).</p>
        </Panel>

        <Panel className="ov-dishes" title="Top dishes" sub={`Best-selling dishes ${bestWhen}.`}
          tools={<button type="button" className="link adm-more" onClick={() => onTab('menu')}>View full menu<Icon name="arrow" size={17} /></button>}>
          {!rep ? <div className="skel skel-list" /> : !best.length ? <Empty icon="utensils" text="Nothing served yet. The best sellers show here once orders are served." /> : (
            <ul className="adm-top-dishes">
              {best.map((d, i) => {
                const item = byId.get(d.id);
                const src = menuImageUrl(item);
                return (
                  <li key={d.id} style={{ '--d': `${i * 60}ms` }}>
                    <span className="adm-top-img">{src ? <img src={src} alt="" loading="lazy" /> : <Icon name="utensils" size={26} strokeWidth={1.5} />}</span>
                    <span className="adm-top-txt"><b>{d.name}</b><span>{item?.description || d.category}</span></span>
                    <span className="adm-sold"><Icon name="trendUp" size={18} />{d.qty} sold</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel className="ov-attn" title="Needs attention" sub="Tables that need a quick action from the team."
          tools={attention.length > 0 && <span className="adm-count-pill">{attention.length}</span>}>
          {!attention.length ? <Empty icon="check" text="Nothing waiting. Every table is looked after." /> : (
            <div className="adm-scroll">
              <table className="adm-table attn">
                <thead><tr><th>Table</th><th>Issue</th><th>Waiter</th><th>Action</th></tr></thead>
                <tbody>
                  {attention.slice(0, 6).map((a) => (
                    <tr key={`${a.no}-${a.issue}`}>
                      <td><span className="adm-tno">T{a.no}</span></td>
                      <td className={`adm-issue ${a.tone}`}>{a.issue}</td>
                      <td><span className="adm-who-sm"><Icon name="person" size={18} />{a.waiter || <span className="muted">None</span>}</span></td>
                      <td><button type="button" className={`btn btn-sm ${a.p === 0 ? 'btn-primary' : 'adm-outline'}`} onClick={() => onOpenTable(a.no)}><Icon name={a.icon} size={16} />{a.action}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {attention.length > 6 && <button type="button" className="link adm-more" onClick={() => onTab('floor')}>{plural(attention.length - 6, 'more item')} on the floor<Icon name="arrow" size={17} /></button>}
        </Panel>
      </div>
    </div>
  );
}
