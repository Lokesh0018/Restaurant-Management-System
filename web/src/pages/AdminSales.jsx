// Sales trends: paid bills by day (30 days), week (12), month (12) or year (5), each next to the period before it,
// with the dine-in / parcel split and the figures as a table. Used on Reports (full) and the dashboard (compact).
import { useEffect, useMemo, useState } from 'react';
import { api, money } from '../lib.js';
import {
  Icon, Panel, Legend, Delta, change, AreaChart, PairColumns, TableView, Empty, tickMoney, shortDay, longDay, pctText,
} from './AdminCharts.jsx';
import './admin-sales.css';

const GROUPS = [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly'], ['year', 'Yearly']];
const SPAN_TEXT = { day: 'last 30 days', week: 'last 12 weeks', month: 'last 12 months', year: 'last 5 years' };
const UNIT = { day: 'day', week: 'week', month: 'month', year: 'year' };
const PARCEL = '#c45b20';
const monthName = (ym, long) => new Date(`${ym}-01T00:00`).toLocaleDateString('en-IN', long ? { month: 'long', year: 'numeric' } : { month: 'short' });

/** How a bucket is named: on the axis (short), in the tooltip and table (long). */
function names(by, b, multiYear) {
  if (by === 'day') return { label: shortDay(b.key), title: longDay(b.key), prevTitle: shortDay(b.prevKey) };
  if (by === 'week') return { label: shortDay(b.from), title: `Week of ${shortDay(b.from)} – ${shortDay(b.to)}`, prevTitle: `week of ${shortDay(b.prevKey)}` };
  if (by === 'month') {
    const short = monthName(b.key);
    return { label: multiYear && b.key.endsWith('-01') ? `${short} ${b.key.slice(2, 4)}` : short, title: monthName(b.key, true), prevTitle: monthName(b.prevKey, true) };
  }
  return { label: b.key, title: b.key, prevTitle: b.prevKey };
}

function toCsv(res, rows) {
  const head = ['Period', 'Sales', 'Previous', 'Bills', 'Average bill', 'Dine-in', 'Parcels', 'Parcel bills', 'Discounts', 'Tax', 'Orders'];
  const body = rows.map((r) => [r.title, r.revenue, r.prev, r.bills, r.avg, r.dine, r.parcel, r.parcels, r.discount, r.tax, r.orders]);
  const csv = [head, ...body].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `sales-${res.by}-${res.today}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function SalesTrends({ token, cur, push, compact = false, onMore }) {
  const [by, setBy] = useState('day');
  const [res, setRes] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let live = true;
    setLoading(true);
    api(`/admin/sales?by=${by}`, { token })
      .then((r) => live && setRes(r), (e) => push?.(e.message, 'error'))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [by, token, push]);
  const m = (n) => money(n, cur);
  const ok = res && res.by === by;
  const rows = useMemo(() => {
    if (!ok) return [];
    const multiYear = new Set(res.buckets.map((b) => b.key.slice(0, 4))).size > 1;
    return res.buckets.map((b) => {
      const n = names(by, b, multiYear);
      return { ...b, ...n, title: b.current ? `${n.title} (so far)` : n.title };
    });
  }, [res, ok, by]);
  const t = ok ? res.totals : null;
  const p = ok ? res.previous : null;
  const best = rows.find((r) => r.key === res?.best);
  const top = Math.max(0, ...rows.map((r) => Math.max(r.revenue, r.prev)));
  const vs = `vs. previous ${SPAN_TEXT[by].replace('last ', '')}`;
  const parcelShare = t && t.revenue ? t.parcel / t.revenue : 0;
  const chartRows = rows.map((r) => ({ key: r.key, label: r.label, title: r.title, value: r.revenue, prev: r.prev, prevTitle: r.prevTitle, extra: `${r.bills} bill${r.bills === 1 ? '' : 's'}` }));

  const tabs = (
    <div className="adm-sales-tabs" role="tablist" aria-label="Group sales by">
      {GROUPS.map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={by === k} className={by === k ? 'on' : ''} onClick={() => setBy(k)}>{l}</button>
      ))}
    </div>
  );

  return (
    <Panel className={`adm-sales ${compact ? 'compact' : ''}`} title="Sales trends"
      sub={`Paid bills, ${SPAN_TEXT[by]}, against the period before.`} tools={tabs}>
      {!ok ? <div className="adm-loading" aria-busy="true"><span className="skel skel-kpis" /><span className="skel skel-chart" /></div> : (
        <div className={`adm-sales-body ${loading ? 'dim' : ''}`} aria-busy={loading}>
          <div className="adm-sales-kpis">
            <div className="lead">
              <span>Total sales</span><b>{m(t.revenue)}</b>
              <Delta value={change(t.revenue, p.revenue)} vs={vs} />
              {!p.revenue && <small>Nothing to compare with yet</small>}
            </div>
            <div><span>Bills paid</span><b>{t.bills.toLocaleString('en-IN')}</b><Delta value={change(t.bills, p.bills)} vs={vs} /></div>
            <div><span>Average bill</span><b>{t.bills ? m(t.avg) : '–'}</b>{t.bills > 0 && p.bills > 0 && <Delta value={change(t.avg, p.avg)} vs={vs} />}</div>
            <div><span>Best {UNIT[by]}</span><b>{best ? m(best.revenue) : '–'}</b><small>{best ? best.title.replace(' (so far)', '') : 'No sales yet'}</small></div>
          </div>

          {!t.revenue && !p.revenue ? <Empty icon="chart" text={`No paid bills in the ${SPAN_TEXT[by]}.`} /> : (
            <>
              <div className="adm-sales-chart">
                <Legend items={[{ key: 'c', label: 'Sales', color: 'var(--viz-1)' }, { key: 'p', label: `The ${UNIT[by]} before`, color: 'var(--viz-soft)', kind: by === 'day' ? 'dash' : 'box' }]} />
                {by === 'day' ? (
                  <AreaChart name="Sales by day" fmt={m} tickFmt={tickMoney(cur, top)} partialLast prevName="Day before"
                    height={compact ? 200 : 250} rows={chartRows} />
                ) : (
                  <PairColumns name={`Sales by ${UNIT[by]} against the ${UNIT[by]} before`} fmt={m} tickFmt={tickMoney(cur, top)}
                    prevName={`Previous ${UNIT[by]}`} height={compact ? 200 : 250} rows={chartRows} />
                )}
              </div>

              <div className="adm-sales-split" aria-label="Dine-in and parcel sales">
                <div className="adm-sales-split-bar" aria-hidden="true">
                  <i style={{ flexGrow: Math.max(t.dine, 0.0001) }} />
                  <i className="parcel" style={{ flexGrow: Math.max(t.parcel, t.revenue ? 0 : 0.0001), '--c': PARCEL }} />
                </div>
                <ul>
                  <li><i className="key box" style={{ '--c': 'var(--viz-1)' }} /><span>Dine-in</span><b>{m(t.dine)}</b><small>{pctText(t.revenue ? t.dine / t.revenue : 0)}</small></li>
                  <li><i className="key box" style={{ '--c': PARCEL }} /><span>Parcels</span><b>{m(t.parcel)}</b><small>{pctText(parcelShare)} · {t.parcels} bill{t.parcels === 1 ? '' : 's'}</small></li>
                  <li><Icon name="tag" size={16} /><span>Discounts given</span><b>{m(t.discount)}</b></li>
                  <li><Icon name="percent" size={16} /><span>Tax collected</span><b>{m(Math.round(t.tax))}</b></li>
                </ul>
              </div>
            </>
          )}

          {compact ? (
            <div className="adm-sales-foot">
              <TableView caption={`Sales by ${UNIT[by]}`}
                cols={[{ label: 'Period' }, { label: 'Sales', num: true }, { label: 'Bills', num: true }, { label: 'Avg bill', num: true }]}
                rows={[...rows].reverse().map((r) => [r.title, m(r.revenue), r.bills, r.bills ? m(r.avg) : '–'])} />
              {onMore && <button type="button" className="ov-link adm-sales-more" onClick={onMore}>Full sales report<Icon name="chevron" size={16} /></button>}
            </div>
          ) : (
            <div className="adm-sales-table-wrap">
              <div className="adm-sales-table-head">
                <h3>By {UNIT[by]}</h3>
                <button type="button" className="btn btn-sm btn-ghost adm-outline" onClick={() => toCsv(res, rows)}><Icon name="download" size={16} />CSV</button>
              </div>
              <div className="adm-scroll">
                <table className="adm-table compact adm-sales-table">
                  <caption className="sr-only">Sales by {UNIT[by]}, newest first</caption>
                  <thead><tr>
                    <th scope="col">{UNIT[by][0].toUpperCase() + UNIT[by].slice(1)}</th><th scope="col" className="num">Sales</th><th scope="col">vs. before</th>
                    <th scope="col" className="num">Bills</th><th scope="col" className="num">Avg bill</th><th scope="col" className="num">Dine-in</th><th scope="col" className="num">Parcels</th>
                    <th scope="col" className="num">Tax</th>
                  </tr></thead>
                  <tbody>
                    {[...rows].reverse().map((r) => (
                      <tr key={r.key} className={`${r.key === res.best ? 'best' : ''} ${r.revenue ? '' : 'zero'}`}>
                        <th scope="row">{r.title}{r.key === res.best && <em>Best</em>}</th>
                        <td className="num"><span className="adm-sales-cell" style={{ '--w': top ? `${(r.revenue / top) * 100}%` : '0%' }}><b>{m(r.revenue)}</b></span></td>
                        <td>{r.prev > 0 ? <Delta value={change(r.revenue, r.prev)} /> : <span className="muted small">{r.revenue ? 'new' : '–'}</span>}</td>
                        <td className="num">{r.bills}</td>
                        <td className="num">{r.bills ? m(r.avg) : '–'}</td>
                        <td className="num">{m(r.dine)}</td>
                        <td className="num">{r.parcel ? m(r.parcel) : '–'}</td>
                        <td className="num">{m(Math.round(r.tax))}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr>
                    <th scope="row">Total</th><td className="num"><b>{m(t.revenue)}</b></td><td><Delta value={change(t.revenue, p.revenue)} /></td>
                    <td className="num">{t.bills}</td><td className="num">{t.bills ? m(t.avg) : '–'}</td><td className="num">{m(t.dine)}</td>
                    <td className="num">{m(t.parcel)}</td><td className="num">{m(Math.round(t.tax))}</td>
                  </tr></tfoot>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
