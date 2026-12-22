// Charts and KPI tiles for the admin dashboard. Hand-built SVG / HTML, no chart library.
// Rules (colours and specs are listed at the top of admin.css):
//  - one series = one colour (royal blue); gold marks the one thing to look at (today, this hour, the peak)
//  - thin marks, hairline grid, 2 px surface gap between touching fills
//  - every value is reachable without hovering: direct labels, lists, or a "Show as table" view
//  - hover and keyboard focus show the same tooltip
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TrendingUp, TrendingDown, Table2, Wallet, Settings, TriangleAlert, CalendarDays, Download } from 'lucide-react';
import { Icon as BaseIcon } from '../icons.jsx';

// The shared icon set plus the few the dashboard needs (kept here so icons.jsx stays as it is).
const EXTRA = {
  trendUp: TrendingUp, trendDown: TrendingDown, table: Table2, wallet: Wallet, settings: Settings, warn: TriangleAlert,
  calendar: CalendarDays, download: Download,
};
export function Icon({ name, size = 22, className = '', title, strokeWidth = 1.9 }) {
  const C = EXTRA[name];
  if (!C) return <BaseIcon name={name} size={size} className={className} title={title} strokeWidth={strokeWidth} />;
  return <C className={`ico ${className}`} size={size} strokeWidth={strokeWidth} aria-hidden={title ? undefined : true} aria-label={title} />;
}

// ---------------------------------------------------------------- helpers
export const ymd = (d) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in this device's time zone
export const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
export const shortDay = (d) => new Date(`${d}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
export const longDay = (d) => new Date(`${d}T00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
export const hourLabel = (h, short) => {
  const hh = ((h % 24) + 24) % 24;
  const ap = hh < 12 ? 'am' : 'pm';
  const n = hh % 12 || 12;
  return short ? `${n}${ap[0]}` : `${n} ${ap}`;
};
const compactFmt = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
/** Axis ticks: in full under 10,000, compact (12K, 1.2L, 2.5Cr) on an axis that reaches it. */
export const tickMoney = (cur, top) => (n) => (top >= 10000 ? `${cur}${compactFmt.format(n)}` : `${cur}${Number(n).toLocaleString('en-IN')}`);
export const pctText = (share) => `${share >= 0.095 || share === 0 ? Math.round(share * 100) : (share * 100).toFixed(1).replace(/\.0$/, '')}%`;
/** "Ravi Kumar" → RK; "Waiter W2" → W2 (a short numbered last word tells staff apart better than WW). */
export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  const last = parts[parts.length - 1] || '?';
  if (parts.length > 1 && last.length <= 3 && /\d/.test(last)) return last.toUpperCase();
  if (parts.length === 1) return last.slice(0, 2).toUpperCase();
  return (parts[0][0] + last[0]).toUpperCase();
}
export const plural = (n, one, many = `${one}s`) => `${n} ${Number(n) === 1 ? one : many}`;

/** Every day of a report's range, days with no sales included (longer than `cap` days: only days with sales). */
export function fillDays(r, cap = 62) {
  if (!r) return [];
  const by = new Map(r.days.map((d) => [d.day, d]));
  const out = [];
  for (let d = new Date(`${r.from}T00:00`); ymd(d) <= r.to && out.length < cap; d.setDate(d.getDate() + 1)) {
    const k = ymd(d);
    const row = by.get(k);
    out.push({ day: k, bills: Number(row?.bills || 0), revenue: Number(row?.revenue || 0) });
  }
  return out.length >= cap ? r.days.map((d) => ({ ...d, bills: Number(d.bills), revenue: Number(d.revenue) })) : out;
}

/** Orders per hour from 11 am to 11 pm (wider if orders came in outside those hours). */
export function fillHours(r) {
  if (!r) return [];
  const by = new Map(r.hours.map((h) => [Number(h.hour), h]));
  const used = [...by.keys()];
  const lo = Math.min(11, ...used);
  const hi = Math.max(23, ...used);
  return Array.from({ length: hi - lo + 1 }, (_, i) => {
    const h = by.get(lo + i);
    return { hour: lo + i, orders: Number(h?.orders || 0), sales: Number(h?.sales || 0) };
  });
}

/** Clean axis ticks from 0 to just above max. `whole`: counts, so never a fractional step (no "0.25 orders"). */
export function niceTicks(max, whole = false) {
  if (!(max > 0)) return whole ? [0, 1] : [0, 1, 2, 3, 4];
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= raw) || p * 10;
  if (whole) step = Math.max(1, step === 2.5 ? 2 : Math.ceil(step));
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => +(i * step).toFixed(6));
}

/** Width of an element, kept up to date. */
export function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// Text on a coloured fill: white or near-black, whichever reads better.
function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function inkOn(hex) {
  const L = lum(hex);
  return (1.05) / (L + 0.05) >= (L + 0.05) / (lum('#0b0b0b') + 0.05) ? '#ffffff' : '#0b0b0b';
}

// ---------------------------------------------------------------- small pieces
export function Empty({ icon = 'chart', text, children }) {
  return (
    <div className="viz-empty">
      <span className="viz-empty-ico"><Icon name={icon} size={26} /></span>
      <p>{text}</p>
      {children}
    </div>
  );
}

/** Signed change against a named period. Colour = direction × whether up is good; always with an arrow and text. */
export function Delta({ value, goodWhenUp = true, vs }) {
  if (value == null || !Number.isFinite(value)) return null;
  const pct = Math.round(value * 100);
  const dir = Math.sign(pct);
  const tone = dir === 0 ? 'flat' : (dir > 0) === goodWhenUp ? 'good' : 'bad';
  return (
    <span className={`delta ${tone}`}>
      <Icon name={dir > 0 ? 'trendUp' : dir < 0 ? 'trendDown' : 'minus'} size={14} strokeWidth={2.2} />
      {dir > 0 ? '+' : dir < 0 ? '−' : ''}{Math.abs(pct)}%
      {vs && <span className="delta-vs">{vs}</span>}
    </span>
  );
}
export const change = (cur, base) => (base > 0 && cur != null ? (cur - base) / base : null);

/** "Show as table": the same numbers as the chart, readable without hovering or seeing colour. */
export function TableView({ caption, cols, rows }) {
  return (
    <details className="viz-table">
      <summary><Icon name="table" size={15} />Show as table</summary>
      <div className="table-scroll">
        <table className="grid">
          <caption className="sr-only">{caption}</caption>
          <thead><tr>{cols.map((c) => <th key={c.label} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={cols[j].num ? 'num' : ''}>{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

export function Legend({ items }) {
  return (
    <ul className="viz-legend">
      {items.map((it) => (
        <li key={it.key} className={it.dim ? 'dim' : ''}>
          <i className="swatch" style={{ background: it.color }} />
          <span>{it.label}</span>
          {it.value != null && <b>{it.value}</b>}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- KPI tile
/**
 * label · value · optional delta (vs a named period) · optional sub line · optional sparkline or meter.
 * The big number uses proportional figures; the sparkline is decoration for the trend the sub line states.
 */
export function StatTile({ icon, label, value, sub, delta, spark, meter, tone = '', loading, style }) {
  return (
    <div className={`kpi ${tone}`} style={style}>
      <div className="kpi-head">
        <span className="kpi-ico"><Icon name={icon} size={18} /></span>
        <span className="kpi-label">{label}</span>
      </div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-foot">
        {loading ? <span className="skel skel-line" /> : <>{delta}{sub && <span className="kpi-sub">{sub}</span>}</>}
      </div>
      {spark && (loading ? <span className="skel skel-spark" /> : <Sparkline values={spark} />)}
      {meter != null && (
        <div className="kpi-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(meter * 100)} aria-label={`${label}: ${Math.round(meter * 100)}%`}>
          <i style={{ width: `${Math.min(1, Math.max(0, meter)) * 100}%` }} />
        </div>
      )}
    </div>
  );
}

/** Tiny trend line: de-emphasis blue, the latest point in gold. */
export function Sparkline({ values, height = 34 }) {
  const [ref, w] = useWidth();
  const gid = useId().replace(/:/g, '');
  const n = values.length;
  const max = Math.max(1, ...values);
  const pad = 5;
  const x = (i) => pad + (n > 1 ? (i * (w - pad * 2)) / (n - 1) : 0);
  const y = (v) => height - 4 - (v / max) * (height - 10);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  return (
    <div ref={ref} className="spark" aria-hidden="true">
      {w > 0 && n > 1 && (
        <svg width={w} height={height}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: 'var(--viz-1)', stopOpacity: 0.3 }} />
              <stop offset="1" style={{ stopColor: 'var(--viz-1)', stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          <path d={`M${pts.join('L')}L${x(n - 1)},${height}L${x(0)},${height}Z`} fill={`url(#${gid})`} />
          <path d={`M${pts.join('L')}`} className="spark-line" pathLength="1" />
          <circle cx={x(n - 1)} cy={y(values[n - 1])} r="4" className="spark-dot" />
        </svg>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- area chart (trend over time)
/**
 * One series over time. Crosshair snaps to the nearest point; arrow keys walk the points.
 * rows: [{ key, label (x tick), title (full date), value, extra? }]
 * refLine: { label, value } drawn dashed, named at its right end.
 * partialLast: the last point is still filling up (today), so its segment is dashed.
 */
export function AreaChart({ rows, fmt, tickFmt, name, refLine, partialLast, height = 220, labelMax = true }) {
  const [ref, width] = useWidth();
  const [idx, setIdx] = useState(null);
  const gid = useId().replace(/:/g, '');
  const n = rows.length;
  const max = Math.max(0, ...rows.map((r) => r.value), refLine?.value || 0);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const tf = tickFmt || fmt;
  const M = { l: Math.max(...ticks.map((t) => tf(t).length)) * 6.8 + 12, r: 16, t: 22, b: 28 };
  const W = Math.max(width, 240);
  const pw = W - M.l - M.r;
  const ph = height - M.t - M.b;
  const x = (i) => M.l + (n > 1 ? (i * pw) / (n - 1) : pw / 2);
  const y = (v) => M.t + ph - (v / top) * ph;
  const pts = rows.map((r, i) => [x(i), y(r.value)]);
  const path = (p) => p.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join('');
  const solid = partialLast && n > 2 ? pts.slice(0, -1) : pts;
  const maxI = labelMax && max > 0 ? rows.reduce((b, r, i) => (r.value > rows[b].value ? i : b), 0) : -1;
  const cur = idx != null ? rows[idx] : null;

  // x labels: first and last always; in between every k-th, dropping any that would touch a neighbour
  const xLabels = useMemo(() => {
    if (!n) return [];
    const every = Math.ceil(n / Math.max(2, Math.floor(pw / 62)));
    const box = (i) => {
      const w = String(rows[i].label).length * 6.4;
      const anchor = i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle';
      const l = anchor === 'start' ? x(i) : anchor === 'end' ? x(i) - w : x(i) - w / 2;
      return { i, anchor, l, r: l + w };
    };
    const last = box(n - 1);
    const out = [];
    for (let i = 0; i < n - 1; i += every) {
      const b = box(i);
      if ((!out.length || b.l >= out[out.length - 1].r + 10) && b.r <= last.l - 10) out.push(b);
    }
    return n > 1 ? [...out, last] : [last];
  }, [rows, n, pw]); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(clientX) {
    const box = ref.current?.getBoundingClientRect();
    if (!box || n < 1) return;
    const i = n > 1 ? Math.round(((clientX - box.left - M.l) / pw) * (n - 1)) : 0;
    setIdx(Math.max(0, Math.min(n - 1, i)));
  }
  function onKey(e) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) { e.preventDefault(); setIdx((i) => Math.max(0, Math.min(n - 1, (i ?? n - 1) + step))); }
    if (e.key === 'Home') { e.preventDefault(); setIdx(0); }
    if (e.key === 'End') { e.preventDefault(); setIdx(n - 1); }
    if (e.key === 'Escape') setIdx(null);
  }
  const flip = cur ? x(idx) > W * 0.55 : false; // tooltip goes on the roomier side of the crosshair

  return (
    <div className="viz-area" ref={ref} tabIndex={0} role="group" aria-roledescription="chart"
      aria-label={`${name}. Use the left and right arrow keys to read each point.`}
      onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setIdx(null)}
      onFocus={() => setIdx((i) => i ?? n - 1)} onBlur={() => setIdx(null)} onKeyDown={onKey}>
      {width > 0 && (
        <svg width={W} height={height} aria-hidden="true">
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: 'var(--viz-1)', stopOpacity: 0.32 }} />
              <stop offset="1" style={{ stopColor: 'var(--viz-1)', stopOpacity: 0.02 }} />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line className={t ? 'viz-gridline' : 'viz-baseline'} x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} />
              <text className="viz-tick" x={M.l - 10} y={y(t)} dy="0.32em" textAnchor="end">{tf(t)}</text>
            </g>
          ))}
          {xLabels.map(({ i, anchor }) => (
            <text key={rows[i].key} className="viz-tick" x={x(i)} y={height - 8} textAnchor={anchor}>{rows[i].label}</text>
          ))}
          <path d={`${path(pts)}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill={`url(#${gid})`} className="viz-fill" />
          <path d={path(solid)} className="viz-line draw" pathLength="1" />
          {solid !== pts && <path d={path(pts.slice(-2))} className="viz-line partial" />}
          {refLine && refLine.value > 0 && (
            <g className="viz-ref">
              <line x1={M.l} x2={W - M.r} y1={y(refLine.value)} y2={y(refLine.value)} />
              <text x={W - M.r} y={y(refLine.value) - 7} textAnchor="end">{refLine.label} {fmt(refLine.value)}</text>
            </g>
          )}
          {maxI >= 0 && idx == null && (
            <g className="viz-peak">
              <circle cx={x(maxI)} cy={y(rows[maxI].value)} r="4.5" />
              <text x={x(maxI)} y={y(rows[maxI].value) - 11} textAnchor={maxI === 0 ? 'start' : maxI >= n - 2 ? 'end' : 'middle'}>{fmt(rows[maxI].value)}</text>
            </g>
          )}
          {n > 0 && (maxI !== n - 1 || idx != null) && <circle className="viz-end" cx={x(n - 1)} cy={y(rows[n - 1].value)} r="5" />}
          {cur && (
            <g className="viz-cross">
              <line x1={x(idx)} x2={x(idx)} y1={M.t - 6} y2={y(0)} />
              <circle cx={x(idx)} cy={y(cur.value)} r="5.5" />
            </g>
          )}
        </svg>
      )}
      {cur && (
        <div className={`viz-tip float ${flip ? "flip" : ""}`} role="tooltip" style={{ left: x(idx) + (flip ? -12 : 12), top: M.t }}>
          <b><i className="viz-key" />{fmt(cur.value)}</b>
          <span>{cur.title}</span>
          {cur.extra && <span>{cur.extra}</span>}
        </div>
      )}
      <span className="sr-only" aria-live="polite">{cur ? `${cur.title}: ${fmt(cur.value)}${cur.extra ? `, ${cur.extra}` : ''}` : ''}</span>
    </div>
  );
}

// ---------------------------------------------------------------- column chart (values per hour / per day)
/**
 * Thin columns (max 24 px) from one baseline. `highlight` paints one column gold (this hour, the peak);
 * the tallest column carries its value on the cap. Each column is focusable and shows a tooltip.
 * rows: [{ key, label, value, tip, title }]
 */
export function ColumnChart({ rows, tickFmt = String, highlight, height = 200, labelPeak = true, whole = true }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(0, ...rows.map((r) => r.value));
  const ticks = niceTicks(max, whole);
  const top = ticks[ticks.length - 1];
  const every = Math.ceil(rows.length / 12);
  const peak = labelPeak && max > 0 ? rows.findIndex((r) => r.value === max) : -1;
  const yW = Math.max(...ticks.map((t) => tickFmt(t).length)) * 6.8 + 4;
  return (
    <div className="viz-cols" style={{ '--h': `${height}px` }} onPointerLeave={() => setHover(null)}>
      <div className="viz-cols-y" style={{ width: yW }} aria-hidden="true">
        {ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{tickFmt(t)}</span>)}
      </div>
      <div className="viz-cols-area">
        {ticks.map((t) => <i key={t} className={t ? 'viz-grid' : 'viz-grid base'} style={{ bottom: `${(t / top) * 100}%` }} />)}
        {rows.map((r, i) => (
          <button type="button" key={r.key} aria-label={`${r.title}: ${r.tip}`}
            className={`viz-col ${hover === i ? 'on' : ''} ${r.key === highlight ? 'hl' : ''} ${i < 2 ? 'edge-l' : i > rows.length - 3 ? 'edge-r' : ''}`}
            onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
            <span className="viz-col-bar" style={{ height: `${(r.value / top) * 100}%`, '--d': `${i * 22}ms` }}>
              {i === peak && <em className="viz-col-cap">{tickFmt(r.value)}</em>}
            </span>
            {hover === i && <span className="viz-tip" role="tooltip"><b>{r.tip}</b><span>{r.title}</span></span>}
          </button>
        ))}
      </div>
      <div className="viz-cols-x" aria-hidden="true">
        {rows.map((r, i) => <span key={r.key}>{i % every === 0 ? r.label : ''}</span>)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- ranked bars (top dishes, staff)
/** Largest first, one hue, the value printed at the bar's end. rows: [{ key, label, sub, value, display }] */
export function RankBars({ rows, max }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <ol className="rank">
      {rows.map((r, i) => (
        <li key={r.key} className="rank-row" style={{ '--d': `${i * 50}ms` }}>
          <span className="rank-n" aria-hidden="true">{i + 1}</span>
          <div className="rank-main">
            <div className="rank-top">
              <span className="rank-l">{r.label}{r.sub && <span className="rank-sub">{r.sub}</span>}</span>
              <b className="rank-v">{r.display ?? r.value}</b>
            </div>
            <span className="rank-track" aria-hidden="true"><i style={{ width: `${(r.value / top) * 100}%` }} /></span>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** A thin bar inside a table cell, so a column of numbers also reads as lengths. */
export function CellBar({ value, max, children }) {
  return (
    <span className="cellbar">
      <span>{children}</span>
      <span className="cellbar-track" aria-hidden="true"><i style={{ width: `${max > 0 ? (value / max) * 100 : 0}%` }} /></span>
    </span>
  );
}

// ---------------------------------------------------------------- segmented bar (one whole, split into parts)
/**
 * tall: 28 px blocks with the share printed inside where it fits (a legend names the parts).
 * thin: 8 px, no text, for use above a list that already gives each part's figures.
 * parts: [{ key, label, value, color }]; zero parts draw nothing.
 */
export function SegmentBar({ parts, fmt = String, tall, label }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const total = parts.reduce((s, p) => s + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  const room = w - Math.max(0, shown.length - 1) * 2;
  return (
    <div ref={ref} className={`segbar ${tall ? 'tall' : 'thin'}`} role="group" aria-label={label}>
      {total === 0 && <span className="segbar-empty" />}
      {shown.map((p) => {
        const share = p.value / total;
        const pct = pctText(share);
        const fits = tall && share * room >= pct.length * 7.8 + 16;
        return (
          <button type="button" key={p.key} className={`seg ${hover === p.key ? 'on' : ''}`}
            style={{ flexGrow: p.value, background: p.color, color: inkOn(p.color) }}
            aria-label={`${p.label}: ${fmt(p.value)}, ${pct}`}
            onPointerEnter={() => setHover(p.key)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(p.key)} onBlur={() => setHover(null)}>
            {fits && <span className="seg-txt">{pct}</span>}
            {hover === p.key && <span className="viz-tip" role="tooltip"><b>{fmt(p.value)} · {pct}</b><span>{p.label}</span></span>}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- payment mix (shared by Overview and Reports)
// Validated on the card surface (#0e1d46), all pairs: cash royal blue, UPI gold, card aqua. Anything else is context grey.
const PAY = { cash: ['Cash', '#3d68e6'], upi: ['UPI', '#d28e05'], card: ['Card', '#00a888'] };
const payInfo = (m) => PAY[m] || [m === 'other' ? 'Other' : String(m).toUpperCase(), '#4b5b8f'];

export function PaymentMix({ payments, m }) {
  const rows = payments.map((p) => ({ ...p, amount: Number(p.amount), bills: Number(p.bills) }));
  const total = rows.reduce((s, p) => s + p.amount, 0);
  if (!rows.length) return <Empty icon="wallet" text="No paid bills in this period yet." />;
  return (
    <div className="paymix">
      <SegmentBar label="Share of money taken by payment method" fmt={m}
        parts={rows.map((p) => ({ key: p.method, label: payInfo(p.method)[0], value: p.amount, color: payInfo(p.method)[1] }))} />
      <ul className="pay-list">
        {rows.map((p) => (
          <li key={p.method}>
            <i className="swatch" style={{ background: payInfo(p.method)[1] }} />
            <span className="pay-name">{payInfo(p.method)[0]}<span className="muted small">{plural(p.bills, 'bill')}</span></span>
            <b>{m(p.amount)}</b>
            <span className="pay-pct">{pctText(total ? p.amount / total : 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
