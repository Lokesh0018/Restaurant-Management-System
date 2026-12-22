import { useInfo } from '../lib.js';
import { Icon, Brand } from '../icons.jsx';

const APPS = [
  ['/kds', 'chef', 'Kitchen Display', 'Live order board for the kitchen monitor: start dishes, tick items and send them out.'],
  ['/waiter', 'serve', 'Waiter App', 'On each waiter’s phone: confirm orders at the table, serve, bill and close tables.'],
  ['/admin', 'dashboard', 'Admin Dashboard', 'Floor plan, waiters, menu, offers, reports, restaurant settings and table QR codes.'],
];

export default function Home() {
  const info = useInfo();
  return (
    <main className="home">
      <h1 className="sr-only">{info.restaurantName || 'Restaurant'}: staff portals</h1>
      <section className="home-hero">
        <Brand name={info.restaurantName} tagline={info.tagline} className="brand-lg" />
        <p className="home-lead">Staff portals for orders, kitchen and billing. Choose your screen and sign in with your email and password.</p>
      </section>
      <div className="home-grid">
        {APPS.map(([href, icon, name, hint]) => (
          <a key={href} href={href} className="card home-card">
            <div className="home-icon"><Icon name={icon} size={28} /></div>
            <h2>{name}</h2>
            <p className="muted">{hint}</p>
            <span className="home-open">Open <Icon name="arrow" size={16} /></span>
          </a>
        ))}
      </div>
      <p className="home-note"><Icon name="qr" size={18} />Guests don’t come here: they scan the QR code on their table. Print the codes from Admin → QR codes.</p>
    </main>
  );
}
