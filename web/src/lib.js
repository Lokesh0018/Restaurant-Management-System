import { useEffect, useRef, useState, useCallback } from 'react';
import { io } from 'socket.io-client';

export const ORDER_STEPS = ['PENDING', 'ACCEPTED', 'PREPARING', 'PREPARED', 'READY', 'SERVED'];

export const ORDER_LABEL = {
  PENDING: 'Pending', ACCEPTED: 'Accepted', PREPARING: 'Preparing', PREPARED: 'Prepared',
  READY: 'Ready', SERVED: 'Served', REJECTED: 'Rejected', CANCELLED: 'Cancelled',
};

export const ORDER_HINT = {
  PENDING: 'Order received, waiting for your waiter to confirm',
  ACCEPTED: 'Confirmed, sent to the kitchen',
  PREPARING: 'The kitchen is preparing your food',
  PREPARED: 'Food preparation completed',
  READY: 'Ready, your waiter is bringing it',
  SERVED: 'Served. Enjoy your meal!',
  REJECTED: 'Sorry, the kitchen could not make this order',
  CANCELLED: 'Cancelled',
};

export const TABLE_LABEL = {
  INACTIVE: 'Inactive', OPENED: 'Opened', ACTIVE: 'Active', BILL_REQUESTED: 'Bill requested', PAID: 'Paid', CLOSED: 'Inactive',
};

export async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    if (data.code) err.code = data.code;
    throw err;
  }
  return data;
}

// Dish photos are stored in the database; image_v changes whenever the photo does, so the URL can be cached.
export const menuImageUrl = (item) => (item?.image_v ? `/api/public/menu/${item.id}/image?v=${item.image_v}` : null);

// Shrink a photo in the browser before upload (long side max 1000 px, JPEG), so the database stays small.
export async function shrinkImage(file, maxSide = 1000, quality = 0.82) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read this photo'))), 'image/jpeg', quality));
}

export async function uploadMenuImage(itemId, blob, token) {
  const res = await fetch(`/api/admin/menu/${itemId}/image`, {
    method: 'PUT', headers: { 'Content-Type': blob.type || 'image/jpeg', Authorization: `Bearer ${token}` }, body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
  return data;
}

const RESYNC_MS = 20000; // live connection up: safety re-check every 20 s
const OFFLINE_RESYNC_MS = 4000; // live connection down: re-check every 4 s until it is back

/**
 * Connect to the real-time gateway and call onEvent(name, payload) for every event.
 * Besides live events the screen is told to re-sync ('connect' / 'resync'):
 *  - after every (re)connect, every 20 s (every 4 s while the live connection is down),
 *    when the network comes back, and when the tab or phone screen comes back into view,
 *    so a screen can never keep showing an old state (e.g. a closed table as Active).
 * A refused login gives onEvent('auth_error'): staff screens log out, the customer page shows an error.
 */
export function useSocket(auth, onEvent) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [connected, setConnected] = useState(false);
  const key = JSON.stringify(auth || null);

  useEffect(() => {
    if (!auth) return undefined;
    const socket = io({ auth, transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      setConnected(true);
      handler.current('connect', {}); // re-sync after (re)connect so no event is ever missed
    });
    socket.on('disconnect', (reason) => {
      setConnected(false);
      if (reason === 'io server disconnect') socket.connect(); // the client won't retry this case by itself
    });
    socket.on('connect_error', (err) => {
      if (err?.message === 'unauthorized') handler.current('auth_error', {});
    });
    socket.onAny((name, payload) => handler.current(name, payload));

    const resync = () => handler.current('resync', {});
    const onVisible = () => { if (document.visibilityState === 'visible') resync(); };
    let last = Date.now();
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const every = socket.connected ? RESYNC_MS : OFFLINE_RESYNC_MS;
      if (Date.now() - last >= every) { last = Date.now(); resync(); }
    }, 1000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', resync);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', resync);
      socket.disconnect();
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return connected;
}

const STAFF_KEY = 'rms.auth.staff';

export function useStaffAuth() {
  const [auth, setAuth] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STAFF_KEY) || localStorage.getItem(STAFF_KEY));
      return saved?.token && saved.user ? saved : null;
    } catch {
      return null;
    }
  });
  const logout = useCallback(() => {
    // tell the server first so the sign-out shows in the activity log (an expired token is just refused)
    try {
      const saved = JSON.parse(sessionStorage.getItem(STAFF_KEY) || localStorage.getItem(STAFF_KEY));
      if (saved?.token) fetch('/api/auth/logout', { method: 'POST', keepalive: true, headers: { Authorization: `Bearer ${saved.token}` } }).catch(() => {});
    } catch { /* nothing saved */ }
    sessionStorage.removeItem(STAFF_KEY);
    localStorage.removeItem(STAFF_KEY);
    setAuth(null);
  }, []);
  useEffect(() => {
    for (const app of ['admin', 'kds', 'waiter']) localStorage.removeItem('rms.auth.' + app);
    function sync(event) {
      if (event.key === STAFF_KEY && !sessionStorage.getItem(STAFF_KEY)) window.location.reload();
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const login = useCallback((result, remember) => {
    const store = remember ? localStorage : sessionStorage;
    store.setItem(STAFF_KEY, JSON.stringify(result));
    setAuth(result);
  }, []);
  return { auth, login, logout };
}

/** Re-render every `ms` (for live timers). */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function elapsed(from, now = Date.now()) {
  if (!from) return '';
  const s = Math.max(0, Math.floor((now - new Date(from).getTime()) / 1000));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function minutesSince(from, now = Date.now()) {
  return from ? (now - new Date(from).getTime()) / 60000 : 0;
}

export function clock(d) {
  return d ? new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}

export function money(n, cur = '₹') {
  const v = Number(n || 0);
  const paise = Math.round(Math.abs(v) * 100) % 100 !== 0;
  return `${cur}${v.toLocaleString('en-IN', { minimumFractionDigits: paise ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/** Time the order entered its current status. */
export function statusSince(o) {
  return { PENDING: o.created_at, ACCEPTED: o.accepted_at, PREPARING: o.preparing_at, PREPARED: o.prepared_at,
    READY: o.ready_at, SERVED: o.served_at }[o.status] || o.created_at;
}

// ---- sound: always on. Browsers keep audio locked until someone first touches the page, so the first tap,
// click or key press anywhere unlocks it (no button to find), and it is woken again whenever the screen
// comes back to the front (phones and tablets suspend audio in the background).
let audioCtx = null;
const soundSubs = new Set();
function audio() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
    audioCtx.onstatechange = () => soundSubs.forEach((fn) => fn());
  }
  return audioCtx;
}
function wakeSound() {
  const c = audio();
  if (c && c.state !== 'running') c.resume().catch(() => {});
}
if (typeof window !== 'undefined') {
  for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, wakeSound, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && audioCtx) wakeSound(); });
}
export function enableSound() {
  wakeSound();
  chime('soft');
}
export function soundEnabled() {
  return !!audioCtx && audioCtx.state === 'running';
}
/** Calls fn whenever sound turns on or off; returns the unsubscribe function. */
export function onSoundChange(fn) {
  soundSubs.add(fn);
  return () => soundSubs.delete(fn);
}
export function chime(kind = 'new') {
  if (navigator.vibrate && kind !== 'soft') navigator.vibrate([120, 60, 120]);
  const c = audio();
  if (!c) return;
  const notes = { new: [880, 1175, 1568], confirm: [660, 990], ready: [988, 1319, 988], soft: [740] }[kind] || [880];
  const play = () => notes.forEach((f, i) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.value = f;
    o.type = 'sine';
    const t = c.currentTime + i * 0.16;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.16);
  });
  if (c.state === 'running') { play(); return; }
  // suspended (screen was in the background): wake it and play, but never play a stale alert much later
  const asked = performance.now();
  c.resume().then(() => { if (performance.now() - asked < 1500) play(); }, () => {});
}

/** Small toast list. Each toast closes itself after ms (0 = stays until dismissed); the timer runs in <Toasts>,
 *  so it pauses while the pointer is over the toast. */
export function useToasts() {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((text, tone = 'info', ms = 5000) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, text, tone, ms }]);
  }, []);
  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  return { toasts, push, dismiss };
}

// Restaurant name and tagline for headers (fetched once per page load, shared by every screen).
let infoPromise = null;
export function useInfo() {
  const [info, setInfo] = useState({});
  useEffect(() => {
    infoPromise = infoPromise || api('/public/info').catch(() => ({}));
    let alive = true;
    infoPromise.then((i) => { if (alive) setInfo(i); });
    return () => { alive = false; };
  }, []);
  return info;
}
