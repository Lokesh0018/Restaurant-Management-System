// "Thank you for visiting" screen, shown on the guest's phone once the table is paid and closed.
// Bubbly lettering on grid paper; little "window" chips, sparkles and a steaming-bowl mascot pop in one after another.
import '@fontsource/pacifico';
import { useState } from 'react';
import { Icon } from './icons.jsx';
import { api } from './lib.js';

function Letters({ text, from = 0, step = 55 }) {
  return [...text].map((ch, i) => (
    <span key={i} className="ty-ch" style={{ '--d': `${from + i * step}ms` }}>{ch === ' ' ? ' ' : ch}</span>
  ));
}

function Bowl() {
  return (
    <svg className="ty-bowl" viewBox="0 0 80 64" aria-hidden="true">
      <g className="ty-steam" fill="none" stroke="#c9b6ff" strokeWidth="3" strokeLinecap="round">
        <path d="M28 14c-4-4 4-6 0-11" /><path d="M40 14c-4-4 4-6 0-11" /><path d="M52 14c-4-4 4-6 0-11" />
      </g>
      <path d="M8 30h64a32 26 0 0 1-64 0Z" fill="#f9c6dd" stroke="#3a2f55" strokeWidth="2.5" />
      <path d="M8 30h64" stroke="#3a2f55" strokeWidth="2.5" />
      <ellipse cx="40" cy="29" rx="31" ry="4" fill="#fde68a" stroke="#3a2f55" strokeWidth="2" />
      <circle cx="31" cy="41" r="2.6" fill="#3a2f55" /><circle cx="49" cy="41" r="2.6" fill="#3a2f55" />
      <path d="M36 46q4 4 8 0" fill="none" stroke="#3a2f55" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="26" cy="46" r="3" fill="#f472b6" opacity=".55" /><circle cx="54" cy="46" r="3" fill="#f472b6" opacity=".55" />
    </svg>
  );
}

const en = (key, v = {}) => ({ tyHope: `We hope you enjoyed your meal at ${v.name}.`, tyClosed: `Table ${v.n} is now closed. Come back soon!`, newOrder: 'Start a new order' }[key] || key);

export default function ThankYou({ restaurantName, tableNo, k, t = en, onNewOrder }) {
  const site = (restaurantName || 'our-kitchen').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return (
    <div className="ty">
      <div className="ty-stage" role="img" aria-label="Thank you for visiting!">
        <div className="ty-url ty-pop" style={{ '--d': '1100ms' }}>
          <span>https://{site}.thanks/see-you-soon</span><b>+</b>
        </div>
        <div className="ty-win ty-btns ty-pop" style={{ '--d': '1300ms' }}><i>–</i><i>▢</i><i>×</i></div>
        <div className="ty-win ty-ico ty-l1 ty-pop" style={{ '--d': '1450ms' }}><Icon name="receipt" size={20} /></div>
        <div className="ty-win ty-ico ty-l2 ty-pop" style={{ '--d': '1600ms' }}><Icon name="utensils" size={18} /></div>
        <div className="ty-win ty-ico ty-r1 ty-pop" style={{ '--d': '1750ms' }}><Icon name="chef" size={20} /></div>

        <Bowl />
        <h1 className="ty-word"><Letters text="Thank you" /></h1>
        <div className="ty-sub"><Letters text="for visiting!" from={600} step={35} /></div>

        <div className="ty-win ty-arrows ty-pop" style={{ '--d': '1900ms' }}><i>←</i><i>→</i></div>
        <div className="ty-win ty-soon ty-pop" style={{ '--d': '2050ms' }}>see you soon<span className="ty-dots"><i>.</i><i>.</i><i>.</i></span></div>

        {[
          ['8%', '30%', 'plus', 2200, '#fde68a'], ['88%', '22%', 'plus', 2350, '#c9b6ff'], ['92%', '66%', 'dot', 2450, '#f9a8d4'],
          ['4%', '70%', 'dot', 2300, '#c9b6ff'], ['20%', '86%', 'plus', 2550, '#f9a8d4'], ['74%', '90%', 'dot', 2650, '#fde68a'],
          ['60%', '8%', 'dot', 2500, '#f9a8d4'], ['30%', '6%', 'plus', 2700, '#c9b6ff'],
        ].map(([x, y, kind, d, c], i) => (
          <span key={i} className={`ty-spark ty-${kind}`} style={{ left: x, top: y, '--d': `${d}ms`, '--c': c }} />
        ))}
      </div>

      <div className="ty-card ty-pop" style={{ '--d': '1500ms' }}>
        <p>{t('tyHope', { name: restaurantName || 'our restaurant' })}</p>
        <p className="muted small">{t('tyClosed', { n: tableNo })}</p>
        {k && <Rating tableNo={tableNo} k={k} t={t} />}
        <button className="btn btn-primary btn-lg" onClick={onNewOrder}>{t('newOrder')}</button>
      </div>
    </div>
  );
}

// 1–5 stars + optional comment. Low ratings alert the manager straight away.
function Rating({ tableNo, k, t }) {
  const [stars, setStars] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState('');
  const [state, setState] = useState('idle'); // idle | sending | done
  const [error, setError] = useState('');
  async function send() {
    setState('sending');
    setError('');
    try {
      await api(`/public/tables/${tableNo}/feedback`, { method: 'POST', body: { k, stars, comment } });
      setState('done');
    } catch (e) {
      if (e.status === 409) { setState('done'); return; } // already rated / nothing to rate: just say thanks
      setError(e.message);
      setState('idle');
    }
  }
  if (state === 'done') return <div className="rate-done pop"><Icon name="check" size={20} /> {t('rateThanks')}</div>;
  const shown = hover || stars;
  return (
    <div className="rate">
      <div className="rate-title">{t('rateTitle')}</div>
      <div className="rate-stars" role="radiogroup" aria-label={t('rateTitle')} onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button type="button" key={n} role="radio" aria-checked={stars === n} aria-label={t('rateStars', { n })}
            className={`rate-star ${n <= shown ? 'on' : ''}`} style={{ '--d': `${n * 40}ms` }}
            onMouseEnter={() => setHover(n)} onClick={() => setStars(n)}>
            <Icon name="star" size={34} strokeWidth={1.6} />
          </button>
        ))}
      </div>
      {!stars && <div className="muted small">{t('rateHint')}</div>}
      {stars > 0 && (
        <div className="rate-more pop">
          <textarea rows={2} maxLength={500} placeholder={t('rateComment')} value={comment} onChange={(e) => setComment(e.target.value)} />
          {error && <p className="form-error">{error}</p>}
          <button className="btn btn-dark" disabled={state === 'sending'} onClick={send}>{t('rateSend')}</button>
        </div>
      )}
    </div>
  );
}
