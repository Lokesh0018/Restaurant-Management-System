// One staff login form for every portal (Admin, Kitchen, Waiter): email + password.
import { useEffect, useState } from 'react';
import { api, enableSound } from './lib.js';
import { Icon, Brand } from './icons.jsx';

// Demo installs show the demo logins under the form; a live install gets random passwords instead.
const DEMO_HINTS = { ADMIN: 'Admin: admin@gmail.com / Admin@123', CHEF: 'Chef: chef@gmail.com / Chef@123', WAITER: 'Waiters: waiter1–6@gmail.com / Waiter@123' };

/** Email + password login. `title` names the portal; `roles` are the roles allowed in it. */
export function StaffLogin({ title, roles, onLogin }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [info, setInfo] = useState({});

  useEffect(() => { api('/public/info').then(setInfo).catch(() => {}); }, []);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setError(''); setBusy(true);
    try {
      const r = await api('/auth/login', { method: 'POST', body: { email: email.trim(), password } });
      if (!roles.includes(r.user.role)) throw new Error(`${title} is not open to your account`);
      enableSound();
      onLogin(r);
    } catch (err) {
      setError(err.message);
      setShake((n) => n + 1);
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  const hints = ['ADMIN', ...roles.filter((r) => r === 'CHEF' || r === 'WAITER')].map((r) => DEMO_HINTS[r]);
  return (
    <div className="login-wrap">
      <form key={shake} className={`code-card login-card ${shake ? 'shake' : ''}`} onSubmit={submit}>
        <Brand name={info.restaurantName} tagline={info.tagline} />
        <div className="code-title">
          <h1>Sign in</h1>
          <p>{title}</p>
        </div>
        <label className="login-field">
          <span>Email</span>
          <div className="login-input"><Icon name="user" size={18} />
            <input type="email" autoComplete="username" autoFocus required placeholder="you@example.com"
              value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }} />
          </div>
        </label>
        <label className="login-field">
          <span>Password</span>
          <div className="login-input"><Icon name="lock" size={18} />
            <input type={show ? 'text' : 'password'} autoComplete="current-password" required placeholder="Password"
              value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }} />
            <button type="button" className="login-eye" onClick={() => setShow((s) => !s)}>{show ? 'Hide' : 'Show'}</button>
          </div>
        </label>
        {error ? <p className="error code-msg">{error}</p> : <p className="code-msg" />}
        <button className="btn btn-primary btn-lg login-submit" type="submit" disabled={busy || !email || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="code-help">
          {info.demo ? <>Demo logins:<br />{hints.map((h) => <span key={h}>{h}<br /></span>)}</> : <>Forgot your password? Ask your manager.</>}
        </p>
      </form>
    </div>
  );
}
