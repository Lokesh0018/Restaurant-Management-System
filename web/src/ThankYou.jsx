// "Thank you for visiting" screen, shown on the guest's phone once the table is paid and closed.
import { useState } from 'react';
import { Icon, Brand, Sprig } from './icons.jsx';
import { api, money } from './lib.js';
import './thankyou-google.css';

const en = (key, v = {}) => ({
  tyTitle: 'Thank you for visiting!', tyHope: `We hope you enjoyed your meal at ${v.name}.`, tyClosed: `Table ${v.n} is now closed. Come back soon!`,
  newOrder: 'Start a new order', rateTitle: 'How was your visit?', rateHint: 'Tap the stars', rateComment: 'Anything we can do better? (optional)',
  rateSend: 'Send rating', rateThanks: 'Thank you for your feedback!', rateStars: `${v.n} of 5 stars`, feedbackLabel: 'Share your feedback',
  googleAsk: 'Would you share it on Google too? It helps other diners find us.', googleBtn: 'Review us on Google', googleCopied: 'Your comment is copied. Paste it on Google.',
  tyOrder: 'Your order', tyDone: 'Completed', tyPaid: 'Total paid', tyDineIn: 'Dine-in', table: `Table ${v.n}`, total: 'Total',
}[key] || key);

export default function ThankYou({ restaurantName, tableNo, k, t = en, cur = '₹', summary, onNewOrder, googleReviewUrl }) {
  return (
    <div className="g-ty">
      <header className="g-top bar-dark"><div className="g-top-in g-top-center"><Brand name={restaurantName} className="g-logo" /></div></header>
      <main className="g-ty-main">
        {summary && <Visit summary={summary} tableNo={tableNo} cur={cur} t={t} />}
        <section className="g-ty-hero">
          <div className="g-ty-mark" aria-hidden="true">
            <Sprig className="g-ty-sprig" />
            <span className="g-ty-check"><Icon name="check" size={32} strokeWidth={2.2} /></span>
            <Sprig className="g-ty-sprig flip" />
          </div>
          <h1>{t('tyTitle')}</h1>
          <span className="dash" aria-hidden="true" />
          <p>{t('tyHope', { name: restaurantName || 'our restaurant' })}</p>
          <p className="g-ty-small">{t('tyClosed', { n: String(tableNo).padStart(2, '0') })}</p>
        </section>
        {k && <Rating tableNo={tableNo} k={k} t={t} googleReviewUrl={googleReviewUrl} />}
        <button type="button" className="btn btn-ghost g-big" onClick={onNewOrder}>
          <Icon name="concierge" size={24} /><span className="g-sep" aria-hidden="true" />{t('newOrder')}
        </button>
      </main>
    </div>
  );
}

// What they had: shown when this phone was at the table as it closed.
function Visit({ summary, tableNo, cur, t }) {
  return (
    <section className="g-visit rise" aria-label={t('tyOrder')}>
      <header className="g-visit-head">
        <Icon name="concierge" size={26} strokeWidth={1.5} />
        <span className="g-sep" aria-hidden="true" />
        <div>
          <h2>{t('tyOrder')}</h2>
          <small>{t('table', { n: String(tableNo).padStart(2, '0') })} · {t('tyDineIn')}</small>
        </div>
        <span className="g-visit-done"><Icon name="check" size={15} strokeWidth={2.4} />{t('tyDone')}</span>
      </header>
      <ul className="g-visit-lines">
        {summary.lines.map((l) => (
          <li key={l.name}><span>{l.name}{l.qty > 1 ? ` (${l.qty})` : ''}</span><span>{money(l.amount, cur)}</span></li>
        ))}
      </ul>
      <div className="g-total"><span>{t(summary.paid ? 'tyPaid' : 'total')}</span><strong>{money(summary.total, cur)}</strong></div>
    </section>
  );
}

// 1–5 stars + optional comment. Low ratings alert the manager straight away.
function Rating({ tableNo, k, t, googleReviewUrl }) {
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
  if (state === 'done') {
    return (
      <section className="g-rate done pop" role="status">
        <span className="g-rate-ok"><Icon name="check" size={24} strokeWidth={2.4} /></span>
        <p>{t('rateThanks')}</p>
        {googleReviewUrl && <GoogleReview url={googleReviewUrl} comment={comment} t={t} />}
      </section>
    );
  }
  const shown = hover || stars;
  return (
    <section className="g-rate" aria-labelledby="rate-title">
      <div className="g-rate-head">
        <Icon name="star" size={24} strokeWidth={1.6} />
        <div>
          <h2 id="rate-title">{t('rateTitle')}</h2>
          <p>{t('rateHint')}</p>
        </div>
      </div>
      <div className="g-stars" role="radiogroup" aria-labelledby="rate-title" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button type="button" key={n} role="radio" aria-checked={stars === n} aria-label={t('rateStars', { n })}
            className={`g-star${n <= shown ? ' on' : ''}`} style={{ '--d': `${n * 50}ms` }}
            onMouseEnter={() => setHover(n)} onClick={() => setStars(n)}>
            <Icon name="star" size={36} strokeWidth={1.5} />
          </button>
        ))}
      </div>
      <label className="g-rate-label" htmlFor="rate-comment"><Icon name="chat" size={21} strokeWidth={1.7} />{t('feedbackLabel')}</label>
      <div className="g-ta">
        <textarea id="rate-comment" rows={3} maxLength={500} placeholder={t('rateComment')} value={comment} onChange={(e) => setComment(e.target.value)} />
        <span className="g-ta-count" aria-hidden="true">{comment.length}/500</span>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary btn-lg g-rate-send" disabled={!stars || state === 'sending'} onClick={send}>
        {t('rateSend')}<Icon name="arrow" size={18} />
      </button>
    </section>
  );
}

// After every rating (good or bad, as Google's review rules require), invite the guest to post it on Google.
// Google has no way for a website to post a review for someone: the guest writes it in their own Google account.
function GoogleReview({ url, comment, t }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    const text = comment.trim();
    if (!text || !navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(() => setCopied(true), () => {});
  }
  return (
    <div className="g-google">
      <p>{t('googleAsk')}</p>
      <a className="g-google-btn" href={url} target="_blank" rel="noopener noreferrer" onClick={copy}>
        <GoogleG />{t('googleBtn')}<Icon name="arrow" size={18} />
      </a>
      {copied && <small role="status">{t('googleCopied')}</small>}
    </div>
  );
}

function GoogleG() {
  return (
    <svg className="g-google-g" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.57-5.17 3.57-8.82z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75z" />
    </svg>
  );
}
