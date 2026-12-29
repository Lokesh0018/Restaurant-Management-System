// Charts, KPI tiles and page furniture for the admin dashboard. Hand-built SVG / HTML, no chart library.
// Rules (colours are listed at the top of admin.css):
//  - one series = one colour (forest green); orange marks the one thing to look at (the peak, today)
//  - a comparison period is the same hue, lighter (bars) or dashed (lines): never a second colour
//  - thin marks, hairline grid, 2 px surface gap between touching fills
//  - every value is reachable without hovering: direct labels, legends with figures, or a "Show as table" view
//  - hover and keyboard focus show the same tooltip
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  TrendingUp, TrendingDown, Table2, TriangleAlert, Download, ExternalLink, Link2, Copy, ArrowLeftRight, UserRound, Bell, House, Rows3,
  Zap, Fuel, Wrench, Megaphone, Ellipsis, Landmark,
} from 'lucide-react';
import { Icon as BaseIcon } from '../icons.jsx';

// The shared icon set plus the few the dashboard needs (kept here so icons.jsx stays as it is).
const EXTRA = {
  trendUp: TrendingUp, trendDown: TrendingDown, table: Table2, warn: TriangleAlert, download: Download,
  external: ExternalLink, link: Link2, copy: Copy, swap: ArrowLeftRight, waiter: UserRound, bellOutline: Bell, home: House, rows: Rows3,
  zap: Zap, fuel: Fuel, wrench: Wrench, megaphone: Megaphone, more: Ellipsis, bank: Landmark,
};
export function Icon({ name, size = 22, className = '', title, strokeWidth = 1.8 }) {
  const C = EXTRA[name];
  if (!C) return <BaseIcon name={name} size={size} className={className} title={title} strokeWidth={strokeWidth} />;
  return <C className={`ico ${className}`} size={size} strokeWidth={strokeWidth} aria-hidden={title ? undefined : true} aria-label={title} />;
}

// ---------------------------------------------------------------- helpers
export const ymd = (d) => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in this device's time zone
export const daysAgo = (n, from = new Date()) => { const d = new Date(from); d.setDate(d.getDate() - n); return ymd(d); };
export const addDays = (day, n) => { const d = new Date(`${day}T00:00`); d.setDate(d.getDate() + n); return ymd(d); };
export const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00`) - new Date(`${a}T00:00`)) / 864e5);
export const shortDay = (d) => new Date(`${d}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
export const longDay = (d) => new Date(`${d}T00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
export const fullDate = (d) => new Date(`${d}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const hourLabel = (h, short) => {
  const hh = ((h % 24) + 24) % 24;
  const ap = hh < 12 ? 'AM' : 'PM';
  const n = hh % 12 || 12;
  return short ? `${n} ${ap}` : `${n} ${ap.toLowerCase()}`;
};
const compactFmt = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
/** Axis ticks: in full under 10,000, compact (12K, 1.2L, 2.5Cr) on an axis that reaches it. */
export const tickMoney = (cur, top) => (n) => (top >= 10000 ? `${cur}${compactFmt.format(n)}` : `${cur}${Number(n).toLocaleString('en-IN')}`);
export const compactMoney = (cur) => (n) => (Math.abs(n) >= 1000 ? `${cur}${compactFmt.format(n)}` : `${cur}${Math.round(n).toLocaleString('en-IN')}`);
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
export const pad2 = (n) => String(n).padStart(2, '0');

/** Every day from `from` to `to`, days with no sales included (longer than `cap` days: only days with sales). */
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
  const hi = Math.max(22, ...used);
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

/** Smooth line through the points that never overshoots them (monotone cubic). Returns one "C…" per segment. */
function monotoneSegs(pts) {
  const n = pts.length;
  if (n < 2) return [];
  const dx = []; const m = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0] || 1e-6;
    m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i];
  }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) {
    t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  }
  t[n - 1] = m[n - 2];
  const f = (v) => v.toFixed(1);
  return pts.slice(0, -1).map(([x0, y0], i) => {
    const [x1, y1] = pts[i + 1];
    const h = dx[i] / 3;
    return `C${f(x0 + h)},${f(y0 + t[i] * h)} ${f(x1 - h)},${f(y1 - t[i + 1] * h)} ${f(x1)},${f(y1)}`;
  });
}
const startAt = (p) => `M${p[0].toFixed(1)},${p[1].toFixed(1)}`;

// ---------------------------------------------------------------- page furniture
/** Page title (serif), one-line description and the page's actions on the right. */
export function PageHead({ title, sub, children }) {
  return (
    <header className="adm-page-head">
      <div className="adm-page-title">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="adm-page-actions">{children}</div>}
    </header>
  );
}

/** Card with a serif title, a description line and optional tools on the right. */
export function Panel({ title, sub, icon, tools, className = '', children, as: Tag = 'section' }) {
  return (
    <Tag className={`adm-card ${className}`}>
      {(title || tools) && (
        <header className="adm-card-head">
          {icon && <span className="adm-card-ico"><Icon name={icon} size={26} strokeWidth={1.6} /></span>}
          <div className="adm-card-title">
            {title && <h2>{title}</h2>}
            {sub && <p>{sub}</p>}
          </div>
          {tools && <div className="adm-card-tools">{tools}</div>}
        </header>
      )}
      {children}
    </Tag>
  );
}

export function Empty({ icon = 'chart', text, children }) {
  return (
    <div className="viz-empty">
      <span className="viz-empty-ico"><Icon name={icon} size={26} /></span>
      <p>{text}</p>
      {children}
    </div>
  );
}

/** Signed change against a named period: a filled triangle, the signed figure, then the period in plain text. */
export function Delta({ value, goodWhenUp = true, vs, unit = '%', digits = 0 }) {
  if (value == null || !Number.isFinite(value)) return null;
  const shown = unit === '%' ? Math.round(value * 100) : +value.toFixed(digits);
  const dir = Math.sign(shown);
  const tone = dir === 0 ? 'flat' : (dir > 0) === goodWhenUp ? 'good' : 'bad';
  return (
    <span className={`delta ${tone}`}>
      <svg width="11" height="10" viewBox="0 0 11 10" aria-hidden="true" className={dir < 0 ? 'down' : dir === 0 ? 'flat' : ''}>
        {dir === 0 ? <rect x="1" y="4" width="9" height="2" rx="1" /> : <path d="M5.5 0.8 10.6 9.2H0.4Z" />}
      </svg>
      <b>{dir > 0 ? '+' : dir < 0 ? '−' : ''}{Math.abs(shown)}{unit === '%' ? '%' : ` ${unit}`}</b>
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
      <div className="adm-scroll">
        <table className="adm-table compact">
          <caption className="sr-only">{caption}</caption>
          <thead><tr>{cols.map((c) => <th key={c.label} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={cols[j].num ? 'num' : ''}>{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

/** Inline legend for a chart header: a line, a dashed line or a swatch per series. */
export function Legend({ items }) {
  return (
    <ul className="viz-legend">
      {items.map((it) => (
        <li key={it.key}>
          <i className={`key ${it.kind || 'box'}`} style={{ '--c': it.color }} />
          <span>{it.label}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- KPI tile
/**
 * icon + label, the big number, a delta (vs a named period) or a sub line, and a small trend on the right
 * (or a fill meter). The trend is decoration for what the foot line states.
 */
export function StatTile({ icon, label, value, sub, delta, spark, meter, loading, tone = '' }) {
  return (
    <div className={`adm-kpi ${tone}`}>
      <div className="adm-kpi-head">
        <Icon name={icon} size={24} strokeWidth={1.6} />
        <span className="adm-kpi-label">{label}</span>
      </div>
      <div className="adm-kpi-body">
        <div className="adm-kpi-main">
          <div className="adm-kpi-value">{value}</div>
          <div className="adm-kpi-foot">
            {loading ? <span className="skel skel-line" /> : <>{delta}{sub && <span className="adm-kpi-sub">{sub}</span>}</>}
          </div>
        </div>
        {spark && (loading ? <span className="skel skel-spark" /> : <Sparkline values={spark} />)}
      </div>
      {meter != null && (
        <div className="adm-kpi-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(meter * 100)} aria-label={`${label}: ${Math.round(meter * 100)}%`}>
          <i style={{ width: `${Math.min(1, Math.max(0, meter)) * 100}%` }} />
        </div>
      )}
    </div>
  );
}

/** Small smooth trend with a soft fill, no axes. */
export function Sparkline({ values, height = 52 }) {
  const [ref, w] = useWidth();
  const gid = useId().replace(/:/g, '');
  const n = values.length;
  const max = Math.max(1, ...values);
  const pad = 3;
  const pts = values.map((v, i) => [pad + (n > 1 ? (i * (w - pad * 2)) / (n - 1) : 0), height - 3 - (v / max) * (height - 10)]);
  const segs = monotoneSegs(pts);
  const line = n > 1 ? startAt(pts[0]) + segs.join('') : '';
  return (
    <div ref={ref} className="spark" aria-hidden="true">
      {w > 0 && n > 1 && (
        <svg width={w} height={height}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: 'var(--viz-1)', stopOpacity: 0.26 }} />
              <stop offset="1" style={{ stopColor: 'var(--viz-1)', stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          <path d={`${line}L${pts[n - 1][0]},${height}L${pts[0][0]},${height}Z`} fill={`url(#${gid})`} />
          <path d={line} className="spark-line" pathLength="1" />
        </svg>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- area chart (trend over time)
/**
 * One series over time, optionally against the same days of an earlier period (dashed line, no fill).
 * Crosshair snaps to the nearest point; arrow keys walk the points.
 * rows: [{ key, label (x tick), title (full date), value, prev?, prevTitle?, extra? }]
 * partialLast: the last point is still filling up (today), so its segment is dashed.
 */
export function AreaChart({ rows, fmt, tickFmt, name, partialLast, height = 230, labelMax = true, prevName = 'Previous' }) {
  const [ref, width] = useWidth();
  const [idx, setIdx] = useState(null);
  const gid = useId().replace(/:/g, '');
  const n = rows.length;
  const hasPrev = rows.some((r) => r.prev != null);
  const max = Math.max(0, ...rows.map((r) => r.value), ...rows.map((r) => r.prev || 0));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const tf = tickFmt || fmt;
  const M = { l: Math.max(...ticks.map((t) => tf(t).length)) * 7 + 14, r: 14, t: 24, b: 30 };
  const W = Math.max(width, 240);
  const pw = W - M.l - M.r;
  const ph = height - M.t - M.b;
  const x = (i) => M.l + (n > 1 ? (i * pw) / (n - 1) : pw / 2);
  const y = (v) => M.t + ph - (v / top) * ph;
  const pts = rows.map((r, i) => [x(i), y(r.value)]);
  const segs = monotoneSegs(pts);
  const split = partialLast && n > 2;
  const solid = n > 1 ? startAt(pts[0]) + (split ? segs.slice(0, -1) : segs).join('') : '';
  const partial = split ? startAt(pts[n - 2]) + segs[n - 2] : '';
  const prevPts = hasPrev ? rows.map((r, i) => [x(i), y(r.prev || 0)]) : [];
  const prevLine = prevPts.length > 1 ? startAt(prevPts[0]) + monotoneSegs(prevPts).join('') : '';
  const maxI = labelMax && max > 0 ? rows.reduce((b, r, i) => (r.value > rows[b].value ? i : b), 0) : -1;
  const cur = idx != null ? rows[idx] : null;

  // x labels: first and last always; in between every k-th, dropping any that would touch a neighbour
  const xLabels = useMemo(() => {
    if (!n) return [];
    const every = Math.ceil(n / Math.max(2, Math.floor(pw / 64)));
    const box = (i) => {
      const w = String(rows[i].label).length * 7;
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
              <stop offset="0" style={{ stopColor: 'var(--viz-1)', stopOpacity: 0.24 }} />
              <stop offset="1" style={{ stopColor: 'var(--viz-1)', stopOpacity: 0.03 }} />
            </linearGradient>
          </defs>
          {n > 1 && n <= 31 && rows.map((r, i) => {
            const bw = Math.max(6, Math.min(22, (pw / n) * 0.42));
            return <rect key={`band-${r.key}`} className={`viz-band${idx === i ? ' on' : ''}`} x={x(i) - bw / 2} y={M.t - 6} width={bw} height={ph + 6} rx={bw / 2} />;
          })}
          {ticks.map((t) => (
            <g key={t}>
              <line className={t ? 'viz-gridline' : 'viz-baseline'} x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} />
              <text className="viz-tick" x={M.l - 10} y={y(t)} dy="0.32em" textAnchor="end">{tf(t)}</text>
            </g>
          ))}
          {xLabels.map(({ i, anchor }) => (
            <text key={rows[i].key} className="viz-tick" x={x(i)} y={height - 8} textAnchor={anchor}>{rows[i].label}</text>
          ))}
          {n > 1 && <path d={`${startAt(pts[0])}${segs.join('')}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill={`url(#${gid})`} className="viz-fill" />}
          {prevLine && <path d={prevLine} className="viz-prev" />}
          <path d={solid} className="viz-line draw" pathLength="1" />
          {partial && <path d={partial} className="viz-line partial" />}
          {maxI >= 0 && idx == null && (
            <g className="viz-peak">
              <text x={x(maxI)} y={y(rows[maxI].value) - 12} textAnchor={maxI === 0 ? 'start' : maxI >= n - 1 ? 'end' : 'middle'}>{fmt(rows[maxI].value)}</text>
            </g>
          )}
          {n > 0 && idx == null && <circle className="viz-end-halo" cx={x(n - 1)} cy={y(rows[n - 1].value)} r="11" />}
          {n > 0 && idx == null && <circle className="viz-end" cx={x(n - 1)} cy={y(rows[n - 1].value)} r="5" />}
          {cur && (
            <g className="viz-cross">
              <line x1={x(idx)} x2={x(idx)} y1={M.t - 6} y2={y(0)} />
              {hasPrev && <circle className="prev" cx={x(idx)} cy={y(cur.prev || 0)} r="4.5" />}
              <circle cx={x(idx)} cy={y(cur.value)} r="5.5" />
            </g>
          )}
        </svg>
      )}
      {cur && (
        <div className={`viz-tip float ${flip ? 'flip' : ''}`} role="tooltip" style={{ left: x(idx) + (flip ? -14 : 14), top: M.t }}>
          <span className="viz-tip-title">{cur.title}</span>
          <b><i className="key line" />{fmt(cur.value)}</b>
          {hasPrev && <span><i className="key dash" />{fmt(cur.prev || 0)} {cur.prevTitle ? `· ${cur.prevTitle}` : prevName}</span>}
          {cur.extra && <span>{cur.extra}</span>}
        </div>
      )}
      <span className="sr-only" aria-live="polite">{cur ? `${cur.title}: ${fmt(cur.value)}${hasPrev ? `, ${prevName} ${fmt(cur.prev || 0)}` : ''}${cur.extra ? `, ${cur.extra}` : ''}` : ''}</span>
    </div>
  );
}

// ---------------------------------------------------------------- column chart (values per hour)
/**
 * Thin columns from one baseline. In the default "focus" look every column is a light tint and the
 * highlighted one (the peak, or this hour) is solid forest with its value in an orange callout above it.
 * Each column is focusable and shows a tooltip.  rows: [{ key, label, value, tip, title }]
 */
export function ColumnChart({ rows, tickFmt = String, highlight, height = 220, callout, whole = true }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(0, ...rows.map((r) => r.value));
  const ticks = niceTicks(max, whole);
  const top = ticks[ticks.length - 1];
  const every = Math.ceil(rows.length / 5); // a label every 3 hours, so "10 AM 12 PM" never touch
  const yW = Math.max(...ticks.map((t) => tickFmt(t).length)) * 7 + 6;
  return (
    <div className="viz-cols" style={{ '--h': `${height}px` }} onPointerLeave={() => setHover(null)}>
      <div className="viz-cols-y" style={{ width: yW }} aria-hidden="true">
        {ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{tickFmt(t)}</span>)}
      </div>
      <div className="viz-cols-area">
        {ticks.map((t) => <i key={t} className={t ? 'viz-grid' : 'viz-grid base'} style={{ bottom: `${(t / top) * 100}%` }} />)}
        {rows.length > 1 && (
          <svg className="viz-cols-line" viewBox={`0 0 ${rows.length} 100`} preserveAspectRatio="none" aria-hidden="true">
            <polyline points={rows.map((r, i) => `${i + 0.5},${100 - (r.value / top) * 100}`).join(' ')} vectorEffect="non-scaling-stroke" />
          </svg>
        )}
        {rows.map((r, i) => {
          const hl = r.key === highlight;
          return (
            <button type="button" key={r.key} aria-label={`${r.title}: ${r.tip}`}
              className={`viz-col ${hover === i ? 'on' : ''} ${hl ? 'hl' : ''} ${i < 2 ? 'edge-l' : i > rows.length - 3 ? 'edge-r' : ''}`}
              onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
              <span className="viz-col-track" aria-hidden="true" />
              <span className={`viz-col-bar${r.value ? '' : ' zero'}`} style={{ height: `${(r.value / top) * 100}%`, '--d': `${i * 22}ms` }}>
                {hl && callout && r.value > 0 && hover !== i && <em className="viz-callout">{callout(r)}</em>}
              </span>
              {hover === i && <span className="viz-tip" role="tooltip"><b>{r.tip}</b><span>{r.title}</span></span>}
            </button>
          );
        })}
      </div>
      <div className="viz-cols-x" aria-hidden="true">
        {rows.map((r, i) => <span key={r.key}>{i % every === 0 ? r.label : ''}</span>)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- stacked-block columns (Overview hero)
/** A round block size so a column is at most `levels` blocks tall: 1, 2, 5, 10, 20, 50 … */
export function blockUnit(max, levels = 8, whole = true) {
  if (!(max > 0)) return 1;
  const raw = max / levels;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  const unit = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  return whole ? Math.max(1, Math.round(unit)) : unit;
}

/**
 * Each column is a stack of equal blocks (one block = `unit`); the top block fills only as far as the
 * value goes, so the height stays exact. Empty slots are hatched, columns still to come (later hours)
 * are hatched all the way, and the highlighted column is black with its value in a pill above it.
 * rows: [{ key, label, value, tip, title, future }]
 */
export function BlockColumns({ rows, fmt = String, highlight, height = 230, whole = true, unitText }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(0, ...rows.map((r) => r.value));
  const unit = blockUnit(max, 8, whole);
  const levels = Math.max(4, Math.ceil(max / unit));
  const every = Math.ceil(rows.length / 7);
  return (
    <div className="viz-blocks" style={{ '--h': `${height}px` }} onPointerLeave={() => setHover(null)}>
      <div className="viz-blocks-area">
        {rows.map((r, i) => {
          const hl = r.key === highlight;
          const filled = r.future ? 0 : r.value / unit;
          return (
            <button type="button" key={r.key} aria-label={`${r.title}: ${r.tip}`}
              className={`viz-bcol${hl ? ' hl' : ''}${r.future ? ' future' : ''}${hover === i ? ' on' : ''}${i < 2 ? ' edge-l' : i > rows.length - 3 ? ' edge-r' : ''}`}
              onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
              <span className="viz-bstack" aria-hidden="true">
                {Array.from({ length: levels }, (_, s) => {
                  const f = Math.max(0, Math.min(1, filled - s));
                  return (
                    <span key={s} className={`viz-blk${f >= 1 ? ' full' : f > 0 ? ' part' : ''}`} data-lv={Math.min(3, Math.floor((s / levels) * 4))}
                      style={f > 0 && f < 1 ? { '--f': f } : undefined} />
                  );
                })}
                {hl && r.value > 0 && hover !== i && <em className="viz-bcall" style={{ bottom: `${(Math.min(filled, levels) / levels) * 100}%` }}>{fmt(r.value)}</em>}
              </span>
              {hover === i && <span className="viz-tip" role="tooltip"><b>{r.tip}</b><span>{r.title}</span></span>}
            </button>
          );
        })}
      </div>
      <div className="viz-blocks-x" aria-hidden="true">
        {rows.map((r, i) => {
          // every few columns, plus the highlighted one; a regular label next to the highlight gives way
          const hi = rows.findIndex((x) => x.key === highlight);
          const show = i === hi || (i % every === 0 && (hi < 0 || Math.abs(i - hi) > 1));
          return <span key={r.key} className={i === hi ? 'hl' : ''}>{show ? r.label : ''}</span>;
        })}
      </div>
      {unitText && <p className="viz-blocks-key"><i aria-hidden="true" />One block = {unitText(unit)}<i className="empty" aria-hidden="true" />{rows.some((r) => r.future) ? 'still to come' : 'empty'}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- grouped columns (this period vs the one before)
/**
 * Two thin columns per day: this period (forest) and the same day of the previous period (light tint).
 * With room, every current column carries its value; the best day's value is orange.
 * rows: [{ key, label, title, value, prev, prevTitle }]
 */
export function PairColumns({ rows, fmt, tickFmt, height = 230, name, prevName = 'Previous period' }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(0, ...rows.map((r) => Math.max(r.value, r.prev || 0)));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const tf = tickFmt || fmt;
  const yW = Math.max(...ticks.map((t) => tf(t).length)) * 7 + 6;
  const labels = rows.length <= 10;
  const best = max > 0 ? rows.reduce((b, r, i) => (r.value > rows[b].value ? i : b), 0) : -1;
  const every = Math.ceil(rows.length / 10);
  return (
    <div className={`viz-cols pair ${labels ? 'labelled' : ''}`} style={{ '--h': `${height}px` }} onPointerLeave={() => setHover(null)} role="group" aria-label={name}>
      <div className="viz-cols-y" style={{ width: yW }} aria-hidden="true">
        {ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{tf(t)}</span>)}
      </div>
      <div className="viz-cols-area">
        {ticks.map((t) => <i key={t} className={t ? 'viz-grid' : 'viz-grid base'} style={{ bottom: `${(t / top) * 100}%` }} />)}
        {rows.map((r, i) => (
          <button type="button" key={r.key}
            aria-label={`${r.title}: ${fmt(r.value)}. ${prevName}${r.prevTitle ? ` (${r.prevTitle})` : ''}: ${fmt(r.prev || 0)}`}
            className={`viz-col ${hover === i ? 'on' : ''} ${i < 2 ? 'edge-l' : i > rows.length - 3 ? 'edge-r' : ''}`}
            onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
            <span className="viz-col-track" aria-hidden="true" />
            <span className="viz-col-bar" style={{ height: `${(r.value / top) * 100}%`, '--d': `${i * 30}ms` }}>
              {labels && r.value > 0 && <em className={`viz-col-cap ${i === best ? 'best' : ''}`}>{tf(r.value)}</em>}
            </span>
            <span className="viz-col-bar prev" style={{ height: `${((r.prev || 0) / top) * 100}%`, '--d': `${i * 30 + 60}ms` }} />
            {hover === i && (
              <span className="viz-tip" role="tooltip">
                <span className="viz-tip-title">{r.title}</span>
                <b><i className="key box" />{fmt(r.value)}</b>
                <span><i className="key box soft" />{fmt(r.prev || 0)}{r.prevTitle ? ` · ${r.prevTitle}` : ''}</span>
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="viz-cols-x" aria-hidden="true">
        {rows.map((r, i) => <span key={r.key}>{i % every === 0 ? r.label : ''}</span>)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- donut (a few parts of one whole)
/**
 * At most four parts, always next to a legend that prints every figure (the ring alone is never the only read).
 * parts: [{ key, label, value, color }]; center: { value, caption }.
 */
export function Donut({ parts, center, size = 196, thickness = 22, label, fmt = String }) {
  const [hover, setHover] = useState(null);
  const total = parts.reduce((s, p) => s + p.value, 0);
  const r = size / 2 - thickness / 2 - 2;
  const c = size / 2;
  const shown = parts.filter((p) => p.value > 0);
  const gap = shown.length > 1 ? (thickness + 5) / r : 0; // round caps need the cap width plus a 5 px gap
  let a = -Math.PI / 2;
  const arcs = shown.map((p) => {
    const sweep = (p.value / total) * Math.PI * 2;
    const a0 = a + gap / 2;
    const a1 = Math.max(a0 + 0.001, a + sweep - gap / 2); // too small for an arc: the round cap draws a dot
    a += sweep;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    const pt = (t) => `${(c + r * Math.cos(t)).toFixed(2)},${(c + r * Math.sin(t)).toFixed(2)}`;
    const d = shown.length === 1 ? `M${c},${c - r}A${r},${r} 0 1 1 ${c - 0.01},${c - r}` : `M${pt(a0)}A${r},${r} 0 ${big} 1 ${pt(a1)}`;
    return { ...p, d };
  });
  const cur = hover ? shown.find((p) => p.key === hover) : null;
  return (
    <div className="viz-donut" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${fmt(p.value)}`).join(', ')}`}>
      <svg width={size} height={size} aria-hidden="true">
        <circle cx={c} cy={c} r={r} className="viz-donut-track" strokeWidth={thickness} />
        {arcs.map((p) => (
          <path key={p.key} d={p.d} stroke={p.color} strokeWidth={hover === p.key ? thickness + 6 : thickness} fill="none" strokeLinecap="round"
            onPointerEnter={() => setHover(p.key)} onPointerLeave={() => setHover(null)} className="viz-donut-arc" />
        ))}
      </svg>
      <div className="viz-donut-center">
        {cur ? <><b>{fmt(cur.value)}</b><span>{cur.label}</span></> : <><b>{center?.value}</b><span>{center?.caption}</span></>}
      </div>
    </div>
  );
}

/** Legend rows for a donut: dot, name, figure, share. */
export function PartList({ parts, fmt = String, shares = false }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <ul className="viz-parts">
      {parts.map((p) => (
        <li key={p.key} className={p.value ? '' : 'zero'}>
          <i className="dot" style={{ background: p.color }} />
          <span className="viz-parts-l">{p.label}{p.sub && <small>{p.sub}</small>}</span>
          <b>{fmt(p.value)}</b>
          {shares && <span className="viz-parts-pct">{pctText(total ? p.value / total : 0)}</span>}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- ranked bars and cell bars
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

// ---------------------------------------------------------------- payment breakdown (Reports)
// Validated as a set on the card surface (#fffdf8), all pairs: UPI forest green, card blue, cash orange.
// Cash is a light step (2.5:1 on the card), so the list beside the ring always prints every figure.
export const PAY = { upi: ['UPI', '#1d7744'], card: ['Card', '#4f7fbf'], cash: ['Cash', '#e0914a'] };
export const payInfo = (m) => PAY[m] || [m === 'other' ? 'Other' : String(m).toUpperCase(), '#9a9f94'];

export function PaymentBreakdown({ payments, m, cur }) {
  const rows = payments.map((p) => ({ ...p, amount: Number(p.amount), bills: Number(p.bills) })).sort((a, b) => b.amount - a.amount);
  const total = rows.reduce((s, p) => s + p.amount, 0);
  if (!rows.length) return <Empty icon="wallet" text="No paid bills in this period yet." />;
  const parts = rows.map((p) => ({ key: p.method, label: payInfo(p.method)[0], value: p.amount, color: payInfo(p.method)[1], sub: plural(p.bills, 'bill') }));
  return (
    <div className="viz-split">
      <Donut parts={parts} label="Money taken by payment method" fmt={m} center={{ value: compactMoney(cur)(total), caption: 'Total sales' }} />
      <PartList parts={parts} fmt={m} shares />
    </div>
  );
}

// ---------------------------------------------------------------- lollipops (one value per day)
/**
 * A thin stem from the baseline with a round head on each value: lighter than columns when the values
 * sit close together. One colour (terracotta), the highlighted head is filled; hover and focus show a tip.
 * rows: [{ key, label, value, tip, title }]
 */
export function Lollipop({ rows, tickFmt = String, highlight, height = 200 }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(0, ...rows.map((r) => r.value));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const every = Math.ceil(rows.length / 5);
  const yW = Math.max(...ticks.map((t) => tickFmt(t).length)) * 7 + 6;
  return (
    <div className="viz-cols viz-pops" style={{ '--h': `${height}px` }} onPointerLeave={() => setHover(null)}>
      <div className="viz-cols-y" style={{ width: yW }} aria-hidden="true">
        {ticks.map((t) => <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>{tickFmt(t)}</span>)}
      </div>
      <div className="viz-cols-area">
        {ticks.map((t) => <i key={t} className={t ? 'viz-grid' : 'viz-grid base'} style={{ bottom: `${(t / top) * 100}%` }} />)}
        {rows.map((r, i) => (
          <button type="button" key={r.key} aria-label={`${r.title}: ${r.tip}`}
            className={`viz-col ${hover === i ? 'on' : ''} ${r.key === highlight ? 'hl' : ''} ${i < 2 ? 'edge-l' : i > rows.length - 3 ? 'edge-r' : ''}`}
            onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
            <span className={`viz-pop${r.value ? '' : ' zero'}`} style={{ height: `${(r.value / top) * 100}%`, '--d': `${i * 30}ms` }} />
            {hover === i && <span className="viz-tip" role="tooltip"><b>{r.tip}</b><span>{r.title}</span></span>}
          </button>
        ))}
      </div>
      <div className="viz-cols-x" aria-hidden="true">
        {rows.map((r, i) => <span key={r.key}>{(rows.length - 1 - i) % every === 0 ? r.label : ''}</span>)}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- dial gauge (a share of a whole, right now)
const STAGE_W = 360;
const STAGE_H = 200;
/**
 * Half-circle of ticks filled up to value/max, with a dial of the neighbouring whole numbers along the
 * arc and the current one raised in the middle. The figure and caption are always printed, so the ticks
 * are decoration for them. The stage is drawn at one size and scaled to the card.
 */
export function Gauge({ value, max, unit, label, ticks = 46 }) {
  const [ref, w] = useWidth();
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const cx = STAGE_W / 2;
  const cy = STAGE_H - 4;
  const r1 = 168;
  const pos = (i, r) => {
    const a = Math.PI + (i / (ticks - 1)) * Math.PI;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  const mark = Math.round(share * (ticks - 1));
  const dial = [-2, -1, 1, 2].map((d) => value + d).filter((v) => v >= 0 && v <= max);
  const s = w ? Math.min(1.1, w / STAGE_W) : 1;
  return (
    <div className="viz-gauge" ref={ref} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}
      aria-label={`${label}: ${value} of ${max} ${unit}`} style={{ height: STAGE_H * s }}>
      <div className="viz-gauge-stage" style={{ width: STAGE_W, height: STAGE_H, transform: `translateX(-50%) scale(${s})` }} aria-hidden="true">
        <svg width={STAGE_W} height={STAGE_H}>
          {Array.from({ length: ticks }, (_, i) => {
            const major = i % 5 === 0;
            const [x1, y1] = pos(i, r1 - (i === mark ? 26 : major ? 18 : 11));
            const [x2, y2] = pos(i, r1);
            return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className={`g-tick${i <= mark && value > 0 ? ' on' : ''}${i === mark ? ' mark' : ''}${major ? ' major' : ''}`} />;
          })}
          <path className="g-hub" d={`M${cx - 76},${cy} A76,76 0 0 1 ${cx + 76},${cy} Z`} />
        </svg>
        <div className="g-dial">
          {dial.map((v) => {
            const off = v - value;
            return <span key={v} className={`g-card far${Math.abs(off)}`} style={{ '--a': `${off * 30}deg` }}>{v}</span>;
          })}
          <span className="g-card now"><b>{value}</b><small>{unit}</small></span>
        </div>
        <span className="g-end l">0</span>
        <span className="g-end r">{max}</span>
      </div>
    </div>
  );
}
