// Staff login: pick your name, type your staff code into the boxes. A slowly turning globe of digits sits on top.
import { useEffect, useRef, useState } from 'react';
import { api, enableSound } from './lib.js';
import { Icon } from './icons.jsx';

// Demo installs print these codes on the home page too; a live install gets random 6-digit codes instead.
const DEMO_HINTS = { CHEF: 'Chef 1111', WAITER: 'Waiters W1–W6: 2001–2006', MANAGER: 'Manager 9999' };

function DigitGlobe({ size = 190 }) {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = size * dpr; cv.height = size * dpr;
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    const N = 170;
    const pts = Array.from({ length: N }, (_, i) => {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const t = i * Math.PI * (3 - Math.sqrt(5));
      return { x: Math.cos(t) * r, y, z: Math.sin(t) * r, d: String(Math.floor(Math.random() * 10)) };
    });
    const sparks = Array.from({ length: 7 }, () => ({ a: Math.random() * Math.PI * 2, r: 0.62 + Math.random() * 0.4, s: 0.5 + Math.random(), p: Math.random() * 6 }));
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const R = size * 0.4; const c = size / 2;
    let raf; let t0 = performance.now();
    const draw = (now) => {
      const t = (now - t0) / 1000;
      const ay = t * 0.35; const ax = 0.35;
      g.clearRect(0, 0, size, size);
      const glow = g.createRadialGradient(c, c, 0, c, c, R * 1.1);
      glow.addColorStop(0, 'rgba(107, 238, 243, .22)'); glow.addColorStop(1, 'rgba(107, 238, 243, 0)');
      g.fillStyle = glow; g.beginPath(); g.arc(c, c, R * 1.1, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(200, 240, 255, .55)'; g.lineWidth = 1.2; g.beginPath(); g.arc(c, c, R + 10, 0, Math.PI * 2); g.stroke();
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const cy = Math.cos(ay); const sy = Math.sin(ay); const cx = Math.cos(ax); const sx = Math.sin(ax);
      const proj = pts.map((p) => {
        const x1 = p.x * cy + p.z * sy; const z1 = -p.x * sy + p.z * cy;
        const y2 = p.y * cx - z1 * sx; const z2 = p.y * sx + z1 * cx;
        return { x: c + x1 * R, y: c + y2 * R, z: z2, d: p.d };
      }).sort((a, b) => a.z - b.z);
      for (const p of proj) {
        const k = (p.z + 1) / 2; // 0 back … 1 front
        g.fillStyle = `rgba(${Math.round(150 + 105 * k)}, ${Math.round(220 + 35 * k)}, 255, ${0.12 + 0.8 * k})`;
        g.font = `600 ${Math.round(6 + 7 * k)}px Inter Variable, Inter, system-ui, sans-serif`;
        g.fillText(p.d, p.x, p.y);
      }
      for (const s of sparks) {
        const a = s.a + t * 0.15 * s.s; const tw = 0.5 + 0.5 * Math.sin(t * 2 * s.s + s.p);
        const x = c + Math.cos(a) * R * s.r * 1.25; const y = c + Math.sin(a) * R * s.r * 1.25;
        const sg = g.createRadialGradient(x, y, 0, x, y, 7);
        sg.addColorStop(0, `rgba(255,255,255,${0.9 * tw})`); sg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = sg; g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fill();
      }
      if (!still) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size]);
  return <canvas ref={ref} className="globe" style={{ width: size, height: size }} aria-hidden="true" />;
}

/** PIN login for staff apps. `roles` limits which staff appear. */
export function StaffLogin({ title, roles, onLogin }) {
  const [staff, setStaff] = useState([]);
  const [staffId, setStaffId] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [demo, setDemo] = useState(false);
  const [shown, setShown] = useState(-1); // index of the digit shown for a moment before it turns into a dot
  const input = useRef(null);
  const boxes = Math.min(8, Math.max(demo ? 4 : 6, pin.length + (pin.length < 8 && pin.length >= (demo ? 4 : 6) ? 1 : 0)));

  useEffect(() => {
    api('/auth/staff').then((list) => {
      const l = list.filter((s) => roles.includes(s.role));
      setStaff(l);
      if (l.length) setStaffId(String(l[0].id));
    }).catch((e) => setError(e.message));
    api('/public/info').then((i) => setDemo(!!i.demo)).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (shown < 0) return undefined;
    const t = setTimeout(() => setShown(-1), 600);
    return () => clearTimeout(t);
  }, [shown, pin]);

  async function submit(code = pin) {
    if (busy || code.length < 4) return;
    setError(''); setBusy(true);
    try {
      const r = await api('/auth/login', { method: 'POST', body: { staffId: Number(staffId), pin: code } });
      if (!roles.includes(r.user.role)) throw new Error('This screen is not for your role');
      enableSound();
      onLogin(r);
    } catch (err) {
      setError(err.message.replace(/\bPIN\b/g, 'code'));
      setShake((n) => n + 1);
      setPin('');
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  function type(v) {
    const code = v.replace(/\D/g, '').slice(0, 8);
    setError('');
    if (code.length > pin.length) setShown(code.length - 1);
    setPin(code);
    if (demo && code.length === 4) submit(code); // demo codes are always 4 digits
  }

  return (
    <div className="login-wrap">
      <form className="code-card" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <DigitGlobe />
        <div className="code-title">
          <h1>Enter your code</h1>
          <p>{title}: choose your name, then type your staff code.</p>
        </div>
        <label className="code-who"><span className="sr-only">Who are you?</span>
          <Icon name="user" size={18} />
          <select value={staffId} onChange={(e) => { setStaffId(e.target.value); setPin(''); setError(''); input.current?.focus(); }}>
            {staff.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.role.toLowerCase()}</option>)}
          </select>
        </label>
        <div key={shake} className={`code-boxes ${shake ? 'shake' : ''}`} onClick={() => input.current?.focus()}>
          {Array.from({ length: boxes }, (_, i) => (
            <span key={i} className={`code-box ${i === pin.length ? 'on' : ''} ${i < pin.length ? 'full' : ''} ${error ? 'bad' : ''}`}>
              {i < pin.length ? (i === shown ? pin[i] : <i className="code-dot" />) : ''}
            </span>
          ))}
          <input ref={input} className="code-input" type="password" inputMode="numeric" autoComplete="one-time-code" autoFocus
            aria-label="Staff code" value={pin} onChange={(e) => type(e.target.value)} maxLength={8} />
        </div>
        {error ? <p className="error code-msg">{error}</p> : <p className="code-msg muted small">{busy ? 'Checking…' : 'Codes are 4 to 8 digits.'}</p>}
        <button className="btn btn-primary btn-lg" type="submit" disabled={busy || pin.length < 4}>{busy ? 'Checking…' : 'Log in'}</button>
        <p className="code-help">
          {demo
            ? <>Demo codes: {roles.map((r) => DEMO_HINTS[r]).filter(Boolean).join(' · ')}</>
            : <>Need help? Ask your manager for your code.</>}
        </p>
      </form>
    </div>
  );
}
