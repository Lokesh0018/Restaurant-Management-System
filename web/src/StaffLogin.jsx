import { useEffect, useState } from 'react';
import {
  ArrowRight, ChefHat, CircleAlert, Clock3, ConciergeBell, Eye, EyeOff, Flame, Info, LoaderCircle, LockKeyhole, Mail, Moon, QrCode, ShieldCheck, Sun, Sunrise,
} from 'lucide-react';
import { api, enableSound, menuImageUrl, money } from './lib.js';
import logo from './assets/logo.webp';
import logoMark from './assets/logo-mark.webp';
import './staff-login.css';
import './login-theme.css'; // logo theme: black, sunflower yellow, leaf green (after staff-login.css)
import { AppDownload } from './AppDownload.jsx'; // "Get the Android app" card (hidden inside the app and on iPhone)

// One sign-in for every team: the server's answer carries the role, and main.jsx opens that team's workspace.
// The panel's live bits: today's date and time, and the three dishes guests order most (with a photo).
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t); }, []);
  return now;
}

function Favourites({ menu, currency }) {
  const items = menu.flatMap((c) => c.items);
  const top = items.filter((i) => i.image_v && i.is_available)
    .sort((a, b) => Number(b.ordered) - Number(a.ordered)).slice(0, 3);
  if (top.length < 2) return null;
  return <section className="signin-fav" aria-hidden="true">
    <header className="signin-fav-head">
      <span className="signin-fav-ico"><Flame /></span>
      <b>Guest favourites</b>
      <small>{items.length} dishes · {menu.length} categories</small>
    </header>
    <ol>
      {top.map((i, n) => <li key={i.id} style={{ animationDelay: `${260 + n * 90}ms` }}>
        <img src={menuImageUrl(i)} alt="" width="56" height="56" loading="lazy" />
        <span className="signin-fav-txt">
          <b><i className={`signin-veg ${i.is_veg ? 'v' : 'nv'}`} />{i.name}</b>
          <small>{Number(i.ordered) > 0 ? `${i.ordered} ordered lately` : 'On the menu today'}</small>
        </span>
        <span className="signin-fav-price">{money(i.price, currency)}</span>
      </li>)}
    </ol>
  </section>;
}

const PORTALS = [
  [ShieldCheck, 'Admin', 'Tables, menu and reports'],
  [ChefHat, 'Kitchen', 'Live orders and stock'],
  [ConciergeBell, 'Waiter', 'Tables, orders and bills'],
];

export function StaffLogin({ onLogin }) {
  const [show, setShow] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [caps, setCaps] = useState(false);
  const [bad, setBad] = useState({}); // our own field messages instead of the browser's popup bubbles
  const [cuisines, setCuisines] = useState([]);
  const [currency, setCurrency] = useState('₹');
  const [menu, setMenu] = useState([]);
  const [brand, setBrand] = useState('Euphoria Fine Dine');
  const now = useNow();

  // The forest panel shows the restaurant's own cuisines (Admin → Settings tagline), nothing invented.
  useEffect(() => {
    api('/public/info').then((info) => {
      setCuisines(String(info?.tagline || '').split('·').map((s) => s.trim()).filter(Boolean));
      if (info?.currency) setCurrency(info.currency);
      if (info?.restaurantName) setBrand(info.restaurantName);
    }).catch(() => {});
    api('/public/menu').then((m) => setMenu(Array.isArray(m) ? m : [])).catch(() => {});
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const email = String(values.get('email') || '').trim();
    const next = {};
    if (!email) next.email = 'Enter your email address.';
    else if (!/^\S+@\S+\.\S+$/.test(email)) next.email = 'That email doesn’t look right.';
    if (!values.get('password')) next.password = 'Enter your password.';
    setBad(next);
    if (next.email || next.password) { form.elements[next.email ? 'email' : 'password'].focus(); return; }
    setError('');
    setForgot(false); // one message at a time, so the card never grows past the screen
    setBusy(true);
    try {
      const result = await api('/auth/login', {
        method: 'POST', body: { email, password: values.get('password') },
      });
      onLogin(result, values.has('remember'));
      if (window.AudioContext || window.webkitAudioContext) enableSound();
    } catch (err) {
      setError(err.message || 'Could not sign in. Please try again.');
      setBusy(false);
      form.elements.password.value = '';
      form.elements.password.focus();
    }
  }

  const checkCaps = (event) => setCaps(Boolean(event.getModifierState?.('CapsLock')));
  const invalid = error ? true : undefined;
  const hour = now.getHours();
  const [Greet, greeting] = hour < 5 || hour >= 18 ? [Moon, 'Good evening'] : hour < 12 ? [Sunrise, 'Good morning'] : [Sun, 'Good afternoon'];

  return <main className="signin">
    {/* forest panel: the logo needs a dark ground (white "FINE DINE" lettering) */}
    <aside className="signin-panel">
      <div className="signin-panel-top">
        <img className="signin-logo" src={logo} alt="Euphoria Fine Dine" width="1200" height="266" />
        <p className="signin-now" aria-hidden="true">
          <Clock3 />
          <b>{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</b>
          <small>{now.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</small>
        </p>
      </div>
      <Favourites menu={menu} currency={currency} />
      <div className="signin-panel-copy">
        <p className="signin-panel-kicker">{cuisines[0] || 'Staff workspace'}</p>
        <p className="signin-panel-title">{cuisines.length > 1 ? cuisines.slice(1).join(' · ') : 'The tables, the kitchen and the office in one place.'}</p>
      </div>
      <ul className="signin-portals" aria-label="One sign-in for every team">
        {PORTALS.map(([Icon, name, what]) => <li key={name}>
          <span className="signin-portal-ico"><Icon aria-hidden="true" /></span>
          <span><b>{name}</b><small>{what}</small></span>
        </li>)}
      </ul>
      <p className="signin-guest"><QrCode aria-hidden="true" />Guest? Scan the QR code on your table to see the menu.</p>
    </aside>

    <form className="signin-card" onSubmit={submit} noValidate
      onInput={(e) => { if (error) setError(''); if (bad[e.target.name]) setBad({ ...bad, [e.target.name]: undefined }); }}
      aria-labelledby="signin-title" aria-describedby="signin-sub" aria-busy={busy}>
      <div className="signin-card-top" aria-hidden="true">
        <span className="signin-mark"><img src={logoMark} alt="" width="40" height="40" /></span>
        <span className="signin-card-brand"><b>{brand}</b><small>Staff workspace</small></span>
        <span className="signin-badge"><ShieldCheck />Secure sign-in</span>
      </div>
      <div className="signin-head">
        <p className="signin-kicker"><Greet aria-hidden="true" />{greeting} · Staff portal</p>
        <h1 id="signin-title">Welcome back</h1>
        <p id="signin-sub" className="signin-sub">Sign in and we’ll open your workspace.</p>
      </div>

      <label className="signin-label" htmlFor="email">Email address</label>
      <div className={`signin-field${error || bad.email ? ' bad' : ''}`}>
        <Mail aria-hidden="true" />
        <input id="email" name="email" type="email" inputMode="email" autoComplete="username" autoCapitalize="none"
          spellCheck="false" placeholder="Enter your email" required aria-invalid={bad.email ? true : invalid}
          aria-describedby={bad.email ? 'email-msg' : error ? 'signin-error' : undefined} />
      </div>
      {bad.email && <p id="email-msg" className="signin-fieldmsg"><CircleAlert aria-hidden="true" />{bad.email}</p>}

      <div className="signin-label-row">
        <label className="signin-label" htmlFor="password">Password</label>
        <span className="signin-caps" role="status">{caps ? 'Caps Lock is on' : ''}</span>
      </div>
      <div className={`signin-field${error || bad.password ? ' bad' : ''}`}>
        <LockKeyhole aria-hidden="true" />
        <input id="password" name="password" type={show ? 'text' : 'password'} autoComplete="current-password"
          placeholder="Enter your password" required aria-invalid={bad.password ? true : invalid}
          aria-describedby={bad.password ? 'password-msg' : error ? 'signin-error' : undefined}
          onKeyDown={checkCaps} onKeyUp={checkCaps} onBlur={() => setCaps(false)} />
        <button type="button" className="signin-eye" aria-label={show ? 'Hide password' : 'Show password'}
          aria-pressed={show} onClick={() => setShow(!show)}>
          {show ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </button>
      </div>
      {bad.password && <p id="password-msg" className="signin-fieldmsg"><CircleAlert aria-hidden="true" />{bad.password}</p>}

      <div className="signin-options">
        <label className="signin-remember"><input type="checkbox" name="remember" />Remember me</label>
        <button type="button" className="signin-link" aria-expanded={forgot} aria-controls="signin-forgot"
          onClick={() => setForgot(!forgot)}>Forgot password?</button>
      </div>
      {forgot && <p id="signin-forgot" className="signin-note">
        <Info aria-hidden="true" />Ask your restaurant manager to reset your password.
      </p>}
      {error && <p id="signin-error" className="signin-error" role="alert"><CircleAlert aria-hidden="true" />{error}</p>}

      <button className="signin-submit" disabled={busy}>
        {busy
          ? <><LoaderCircle className="signin-spin" aria-hidden="true" />Signing in…</>
          : <>Sign in<span className="signin-go"><ArrowRight aria-hidden="true" /></span></>}
      </button>
      <ul className="signin-teams" aria-label="This sign-in opens the workspace for your team">
        {PORTALS.map(([Icon, name]) => <li key={name}><Icon aria-hidden="true" />{name}</li>)}
      </ul>
      <AppDownload />
      <footer className="signin-card-foot">
        <span>© {now.getFullYear()} {brand}</span>
        <span className="signin-secure"><LockKeyhole aria-hidden="true" />Staff only · your session stays on this device</span>
      </footer>
    </form>

  </main>;
}
