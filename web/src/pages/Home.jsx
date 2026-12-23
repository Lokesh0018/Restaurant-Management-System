// Staff portal home (ref/concepts/home.png): top bar with the wordmark, the dining-room photo,
// "Staff Portal" and one card per app, each with three things it does. The page fits the screen: the photo banner takes
// whatever height the rest leaves (styles.css, .home), and phones get a compact list with a shorter line per app.
import { useInfo } from '../lib.js';
import { Icon, Brand } from '../icons.jsx';
import banner from '../assets/home-banner.webp';

const line = { viewBox: '0 0 48 48', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' };
/** Cloche on a hand (waiter). */
const Cloche = () => (
  <svg className="home-art" {...line}>
    <path d="M24 9.5v3.5M21.5 9.5h5M9 30c0-8.3 6.7-15 15-15s15 6.7 15 15M6.5 30h35a2 2 0 0 1 0 4h-35a2 2 0 0 1 0-4Z" />
    <path d="M8 40.5h7.5l6.5-2.5h7.5a2.2 2.2 0 0 0 0-4.4H24M15.5 40.5 9 44.5" />
  </svg>
);
/** Laptop with a bar chart (admin). */
const LaptopChart = () => (
  <svg className="home-art" {...line}>
    <rect x="9" y="11" width="30" height="21" rx="2" /><path d="M4.5 36.5h39l-2 3h-35Z" />
    <path d="M17 27v-4M22 27v-7M27 27v-10M32 27v-5" />
  </svg>
);
/** Dining table (feature strip). */
const TableIcon = () => (
  <svg className="ico" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.5" y="6" width="19" height="3" rx="1" /><path d="M5 9v10M19 9v10M5 14h3v5M19 14h-3v5" />
  </svg>
);

const APPS = [
  { href: '/waiter', art: Cloche, kicker: 'Waiter app', title: 'Waiter App', text: 'Take orders, manage tables, and serve guests better.', short: 'Take orders and look after your tables.',
    feats: [[TableIcon, 'Table service'], ['receipt', 'Order & billing'], ['rupee', 'Quick checkout']] },
  { href: '/kds', art: () => <Icon name="chef" className="home-art" strokeWidth={1.3} />, kicker: 'Kitchen display', title: 'Kitchen Display',
    text: 'See incoming orders, prepare on time, and keep service flowing.', short: 'See and cook incoming orders on time.', feats: [['pot', 'Live orders'], ['concierge', 'Prep & ready'], ['check', 'Order status']] },
  { href: '/admin', art: LaptopChart, kicker: 'Admin dashboard', title: 'Admin Dashboard', text: 'Oversee operations, sales, menu, and team in one place.', short: 'Sales, menu and team in one place.',
    feats: [['chart', 'Sales & reports'], ['layers', 'Menu & inventory'], ['users', 'Team & access']] },
];

export default function Home() {
  const info = useInfo();
  const name = info.restaurantName || 'Euphoria Fine Dine';
  // "Multicuisine Restaurant · Indian · Chinese · Tandoori · Biryani" → the cuisines after the first part
  const cuisines = String(info.tagline || '').split(' · ').slice(1);
  return (
    <div className="home">
      <header className="home-top">
        <a href="/" className="home-brand" aria-label={`${name} staff portal`}><Brand name={name} shine /></a>
        {cuisines.length > 0 && <p className="home-nav">{cuisines.map((c) => <span key={c}>{c}</span>)}</p>}
        <span className="home-who"><span className="home-who-ico"><Icon name="person" size={20} strokeWidth={1.7} /></span><span><b>Staff Portal</b><small>{name}</small></span></span>
      </header>
      <div className="home-banner"><img src={banner} alt="" width="1672" height="331" decoding="async" /></div>
      <main className="home-main">
        <p className="kicker">{name}</p>
        <h1>Staff Portal</h1>
        <p className="home-lead">Restaurant operations, in sync: take orders, manage the kitchen, and run the restaurant.</p>
        <div className="home-grid">
          {APPS.map(({ href, art: Art, kicker, title, text, short, feats }) => (
            <a key={href} href={href} className="home-card">
              <div className="home-card-main">
                <span className="home-card-art"><Art /></span>
                <span className="home-card-text">
                  <span className="kicker-sm">{kicker}</span>
                  <h2>{title}</h2>
                  <span className="home-card-desc"><span className="desc-long">{text}</span><span className="desc-short">{short}</span></span>
                </span>
                <span className="round-go" aria-hidden="true"><Icon name="arrow" size={20} strokeWidth={2} /></span>
              </div>
              <ul className="home-feats">
                {feats.map(([ic, label]) => (
                  <li key={label}>{typeof ic === 'string' ? <Icon name={ic} size={20} strokeWidth={1.6} /> : ic()}<span>{label}</span></li>
                ))}
              </ul>
            </a>
          ))}
        </div>
        <p className="home-note"><Icon name="qr" size={17} />Guests don’t come here: they scan the QR code on their table. Print the codes from Admin → QR codes.</p>
      </main>
    </div>
  );
}
