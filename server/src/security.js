// Security headers and the WebSocket origin check (VAPT report, 23 Dec 2026: findings 01, 03, 05, 06, 11, 12, 13).
import { config } from './config.js';

const prod = process.env.NODE_ENV === 'production';
const publicOrigin = (() => { try { return new URL(config.publicUrl).origin; } catch { return ''; } })();
// Extra origins allowed to open the real-time socket, comma separated (e.g. a second domain).
const extraOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const allowed = new Set([publicOrigin, ...extraOrigins].filter(Boolean));

/** True when a browser Origin may talk to this server: our public URL, an allowed extra origin,
 *  or the same host the request came to (covers localhost and LAN use in development). */
export function originAllowed(origin, host) {
  if (!origin) return true; // not a browser (curl, server-to-server): nothing to hijack
  if (allowed.has(origin)) return true;
  try { return new URL(origin).host === host; } catch { return false; }
}

const wsSelf = publicOrigin ? publicOrigin.replace(/^http/, 'ws') : '';
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  // inline styles: React style props and the kitchen ticket printed through a srcdoc frame
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${wsSelf ? ' ' + wsSelf : ''}`,
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  ...(prod ? ['upgrade-insecure-requests'] : []),
].join('; ');

export function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), browsing-topics=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (prod) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

/** API answers carry live orders and staff data: never cache them (the photo route sets its own long cache). */
export function noStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

// General per-visitor limit on the API (the login and guest-order routes have tighter limits of their own).
// 600 requests a minute is far above what a busy screen needs; it stops scripted flooding.
const hits = new Map();
const WINDOW_MS = 60000;
const MAX_HITS = 600;
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (now - v.start > WINDOW_MS) hits.delete(k); }, WINDOW_MS).unref();
export function apiRateLimit(req, res, next) {
  const key = req.ip || 'unknown';
  const now = Date.now();
  let h = hits.get(key);
  if (!h || now - h.start > WINDOW_MS) { h = { start: now, n: 0 }; hits.set(key, h); }
  h.n += 1;
  res.setHeader('RateLimit-Limit', String(MAX_HITS));
  res.setHeader('RateLimit-Remaining', String(Math.max(0, MAX_HITS - h.n)));
  if (h.n > MAX_HITS) {
    res.setHeader('Retry-After', String(Math.ceil((h.start + WINDOW_MS - now) / 1000)));
    return res.status(429).json({ error: 'Too many requests, please wait a minute' });
  }
  next();
}

/** Static files: the hashed build files never change, so cache them for a year; everything else revalidates. */
export function staticCacheHeaders(res, filePath) {
  if (/[\\/]assets[\\/]/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  else res.setHeader('Cache-Control', 'no-cache');
}
