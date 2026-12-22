import { useEffect, useState } from 'react';
import { api } from '../lib.js';
import { Icon, Logo } from '../icons.jsx';

export default function Home() {
  // PIN hints only on a demo install, never on the live restaurant
  const [demo, setDemo] = useState(false);
  useEffect(() => { api('/public/info').then((i) => setDemo(!!i.demo)).catch(() => {}); }, []);
  const apps = [
    ['/kds', 'chef', 'Kitchen Display', 'Open on the kitchen monitor.', 'Chef PIN 1111'],
    ['/waiter', 'serve', 'Waiter App', 'Open on each waiter phone.', 'W1–W6: PINs 2001–2006'],
    ['/admin', 'dashboard', 'Admin Dashboard', 'Floor, waiters, menu, QR codes.', 'Manager PIN 9999'],
  ];
  return (
    <div className="home">
      <h1 className="brand-title"><Logo size={44} />Restaurant Management</h1>
      <p className="muted">Customers don't come here. They scan the QR code on their table. Print the 17 QR codes from Admin → QR codes.</p>
      <div className="home-grid">
        {apps.map(([href, icon, name, hint, demoPin]) => (
          <a key={href} href={href} className="card home-card">
            <div className="home-icon"><Icon name={icon} size={28} /></div>
            <h2>{name}</h2>
            <p className="muted">{hint}{demo ? ` ${demoPin}` : ''}</p>
          </a>
        ))}
      </div>
    </div>
  );
}
