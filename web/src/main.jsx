import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope'; // UI and body text (styles.css --font-sans, --font-num)
import '@fontsource-variable/cormorant-garamond'; // headings and dish names (--font-display)
import './legacy.css';
import './styles.css';
import './bento.css'; // dashboard look for the kitchen, waiter and guest pages (scoped to their roots)
import Customer from './pages/Customer.jsx';
import Kitchen from './pages/Kitchen.jsx';
import Waiter from './pages/Waiter.jsx';
import Admin from './pages/Admin.jsx';
import { StaffLogin } from './StaffLogin.jsx';
import { useStaffAuth } from './lib.js';
import './euphoria.css'; // admin look (scoped to .admin); loads after admin.css on purpose
import './pages/admin-qr.css'; // admin Table QR codes page; after admin.css so it wins
import './pages/admin-reports.css'; // admin Reports page; after admin.css so it wins
import './pages/admin-side-motion.css'; // admin sidebar expand/collapse motion; after admin-side.css and admin-frame.css
import './toasts.css'; // toasts on every screen; after the older .toast rules


function App() {
  const path = window.location.pathname;
  const table = path.match(/^\/t\/(\d+)\/?$/);
  if (table) return <Customer tableNo={Number(table[1])} k={new URLSearchParams(window.location.search).get('k') || ''} />;
  return <StaffApp />;
}

const workspaces = { admin: Admin, kds: Kitchen, waiter: Waiter };
const byRole = new Map([
  ['SUPER_ADMIN', 'admin'], ['ADMIN', 'admin'], ['MANAGER', 'admin'], ['CHEF', 'kds'], ['EXPO', 'kds'], ['WAITER', 'waiter'],
]);

function StaffApp() {
  const { auth, login, logout } = useStaffAuth();
  const home = byRole.get(auth?.user?.role);
  const requested = window.location.pathname.split('/')[1];
  const workspace = home === 'admin' && Object.hasOwn(workspaces, requested) ? requested : home;
  React.useEffect(() => {
    const target = workspace ? '/' + workspace : '/';
    if (window.location.pathname !== target) window.history.replaceState(null, '', target);
  }, [workspace]);
  if (!home) return <StaffLogin onLogin={(result, remember) => {
    if (!byRole.has(result.user?.role) || !result.token) throw new Error('This account has no staff access.');
    login(result, remember);
  }} />;
  const Page = workspaces[workspace];
  return <Page auth={auth} logout={logout} />;
}

// Ripple from the touch point on every button (styles: .ripple in styles.css).
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest?.('.btn, .food-add, .hero-btn, .cartbar');
  if (!b || b.disabled) return;
  const r = b.getBoundingClientRect();
  const size = Math.max(r.width, r.height) * 2.2;
  const s = document.createElement('span');
  s.className = 'ripple';
  s.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
  b.appendChild(s);
  s.addEventListener('animationend', () => s.remove());
  setTimeout(() => s.remove(), 1000);
}, { passive: true });

createRoot(document.getElementById('root')).render(<App />);
