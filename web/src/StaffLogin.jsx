import { useEffect, useState } from 'react';
import {
  ArrowRight, ChefHat, CircleAlert, ConciergeBell, Eye, EyeOff, Info, LoaderCircle, LockKeyhole, Mail, QrCode, ShieldCheck,
} from 'lucide-react';
import { api, enableSound } from './lib.js';
import logo from './assets/logo.webp';
import './staff-login.css';

// One sign-in for every team: the server's answer carries the role, and main.jsx opens that team's workspace.
const PORTALS = [[ShieldCheck, 'Admin'], [ChefHat, 'Kitchen'], [ConciergeBell, 'Waiter']];

function Branch() {
  return <svg className="signin-leaves" viewBox="0 0 245 140" fill="none" stroke="currentColor" aria-hidden="true">
    <path d="M247 135 Q165 -20 7 61" />
    {[[37,48,-5],[62,39,36],[88,34,60],[120,34,40],[152,43,60],[181,59,80],[210,84,78],[232,111,92],
      [49,45,-40],[85,35,-47],[114,34,-55],[150,42,-30],[186,61,-12],[216,89,4]].map(([x,y,a]) =>
      <path key={`${x}-${a}`} transform={`translate(${x} ${y}) rotate(${a})`} d="M0 0 Q-13 -13 -36 0 Q-16 9 0 0 M0 0 Q-11 -3 -30 0" />)}
  </svg>;
}

export function StaffLogin({ onLogin }) {
  const [show, setShow] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [caps, setCaps] = useState(false);
  const [bad, setBad] = useState({}); // our own field messages instead of the browser's popup bubbles
  const [cuisines, setCuisines] = useState([]);

  // The photo caption shows the restaurant's own cuisines (Admin → Settings tagline), nothing invented.
  useEffect(() => {
    api('/public/info').then((info) => setCuisines(String(info?.tagline || '').split('·').map((s) => s.trim()).filter(Boolean))).catch(() => {});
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

  return <main className="signin">
    <div className="signin-brand">
      <img className="signin-logo" src={logo} alt="Euphoria Fine Dine" width="1200" height="266" />
    </div>

    <form className="signin-card" onSubmit={submit} noValidate
      onInput={(e) => { if (error) setError(''); if (bad[e.target.name]) setBad({ ...bad, [e.target.name]: undefined }); }}
      aria-labelledby="signin-title" aria-describedby="signin-sub" aria-busy={busy}>
      <Branch />
      <div className="signin-head">
        <p className="signin-kicker">Staff portal</p>
        <h1 id="signin-title">Welcome back</h1>
        <p id="signin-sub" className="signin-sub">Sign in and we’ll open your workspace.</p>
        <ul className="signin-portals" aria-label="One sign-in for every team">
          {PORTALS.map(([Icon, name]) => <li key={name}><Icon aria-hidden="true" />{name}</li>)}
        </ul>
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
      <p className="signin-secure"><LockKeyhole aria-hidden="true" />Staff only · your session stays on this device</p>
    </form>

    {cuisines.length > 0 && <div className="signin-caption" aria-hidden="true">
      <span>{cuisines[0]}</span>
      <p>{cuisines.slice(1).join(' · ')}</p>
    </div>}

    <p className="signin-guest"><QrCode aria-hidden="true" />Guest? Scan the QR code on your table to see the menu.</p>
  </main>;
}
