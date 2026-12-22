import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/playfair-display'; // headings
import './styles.css';
import Customer from './pages/Customer.jsx';
import Kitchen from './pages/Kitchen.jsx';
import Waiter from './pages/Waiter.jsx';
import Admin from './pages/Admin.jsx';
import Home from './pages/Home.jsx';

function App() {
  const path = window.location.pathname;
  const table = path.match(/^\/t\/(\d+)\/?$/);
  if (table) return <Customer tableNo={Number(table[1])} k={new URLSearchParams(window.location.search).get('k') || ''} />;
  if (path.startsWith('/kds')) return <Kitchen />;
  if (path.startsWith('/waiter')) return <Waiter />;
  if (path.startsWith('/admin')) return <Admin />;
  return <Home />;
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
