// Admin → Waiters: how each waiter did over today / 7 days / 30 days (time worked, orders served, guest rating).
import { useEffect, useState } from 'react';
import { api, money } from '../lib.js';
import { Icon } from '../icons.jsx';
import { waiterCode } from './AdminWaitersManage.jsx';

const PERIODS = [[1, 'Today'], [7, '7 days'], [30, '30 days']];
const hm = (min) => {
  const m = Math.round(min || 0);
  if (m < 60) return `${m}m`;
  if (m >= 6000) return `${Math.round(m / 60)}h`; // 100 h and more: whole hours, so the figure fits its box
  return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
};
const initials = (n) => n.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();

function Stars({ value, count }) {
  if (value == null) return <span className="adm-wp-norate">No ratings yet</span>;
  const full = Math.round(value);
  return (
    <span className="adm-wp-rate" aria-label={`Rated ${value} out of 5 by ${count} ${count === 1 ? 'table' : 'tables'}`}>
      <span className="adm-wp-stars" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((i) => <Icon key={i} name="star" size={15} className={i <= full ? 'on' : ''} />)}
      </span>
      <b>{value.toFixed(1)}</b><small>({count})</small>
    </span>
  );
}

export function WaiterPerformance({ token, cur, refresh }) {
  const [days, setDays] = useState(7);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api(`/admin/waiters/performance?days=${days}`, { token })
      .then((r) => { if (live) { setRes(r); setError(''); } })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [token, days, refresh]);

  const list = (res?.days === days ? res.waiters : null);
  const rows = list ? [...list].sort((a, b) => b.orders_served - a.orders_served || b.worked_min - a.worked_min || a.name.localeCompare(b.name)) : [];
  const top = Math.max(1, ...rows.map((w) => w.orders_served));
  const leader = rows[0]?.orders_served ? rows[0].id : null;
  const sum = rows.reduce((t, w) => ({ min: t.min + w.worked_min, served: t.served + w.orders_served, stars: t.stars + (w.rating || 0) * w.ratings, n: t.n + w.ratings }), { min: 0, served: 0, stars: 0, n: 0 });
  const label = PERIODS.find(([d]) => d === days)[1].toLowerCase();

  return (
    <section className="adm-card adm-wp" aria-labelledby="adm-wp-title">
      <div className="adm-wp-head">
        <div>
          <h2 id="adm-wp-title">Waiter performance</h2>
          <p>Time worked, orders served and guest ratings {days === 1 ? 'today' : `over the last ${label}`}.</p>
        </div>
        <div className="adm-seg" role="group" aria-label="Period">
          {PERIODS.map(([d, l]) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{l}</button>)}
        </div>
      </div>

      {error && <p className="banner-warn">{error}</p>}
      {!list && !error && <div className="adm-wp-grid" aria-busy="true">{[0, 1, 2].map((i) => <span key={i} className="skel adm-wp-skel" />)}</div>}
      {list && (
        <>
          <dl className="adm-wp-sum">
            <div><dt><Icon name="clock" size={17} />Time worked</dt><dd>{hm(sum.min)}</dd></div>
            <div><dt><Icon name="serve" size={17} />Orders served</dt><dd>{sum.served}</dd></div>
            <div><dt><Icon name="star" size={17} />Team rating</dt><dd>{sum.n ? (sum.stars / sum.n).toFixed(1) : '–'}<small>{sum.n ? ` from ${sum.n}` : ''}</small></dd></div>
          </dl>
          {!rows.length ? <p className="adm-wp-empty">No waiters yet.</p> : (
            <ul className="adm-wp-grid">
              {rows.map((w) => (
                <li key={w.id} className={`adm-wp-card${w.id === leader ? ' lead' : ''}`}>
                  <div className="adm-wp-who">
                    <span className="adm-avatar" aria-hidden="true">{initials(w.name)}</span>
                    <span><b>{w.name}</b><small>ID {waiterCode(w.id)}</small></span>
                    {w.id === leader && <span className="adm-wp-badge"><Icon name="crown" size={14} />Most served</span>}
                  </div>
                  <Stars value={w.rating} count={w.ratings} />
                  <dl className="adm-wp-kpis">
                    <div><dt>Worked</dt><dd>{hm(w.worked_min)}</dd><small>{w.shifts} {w.shifts === 1 ? 'shift' : 'shifts'}</small></div>
                    <div><dt>Served</dt><dd>{w.orders_served}</dd><small>orders</small></div>
                    <div><dt>Tables</dt><dd>{w.tables_served}</dd><small>{money(w.revenue, res.currency || cur)}</small></div>
                  </dl>
                  <div className="adm-wp-bar" role="img" aria-label={`${w.orders_served} of ${top} orders, compared with the busiest waiter`}>
                    <i style={{ width: `${(w.orders_served / top) * 100}%` }} />
                  </div>
                  <p className="adm-wp-foot">
                    <Icon name="timer" size={15} />
                    {w.avg_pickup_min == null ? 'No ready orders picked up yet' : `Picks up ready food in ${w.avg_pickup_min < 1 ? 'under a minute' : `${w.avg_pickup_min} min`} on average`}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
