import { Download, Smartphone } from 'lucide-react';
import './app-download.css';

// The staff Android app (mobile/ in this repo): a full-screen window onto this website.
// Build it with `npm run build:apk` in mobile/, which copies the APK to web/public/downloads/
// and is the place to bump VERSION and SIZE_MB below.
export const APP_URL = '/downloads/euphoria.apk';
const VERSION = '1.1';
const SIZE_MB = 28;

const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
const inApp = /EuphoriaApp\//.test(ua);
// iPhones and iPads can't install an APK (iPadOS reports itself as a Mac with touch).
const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);

export function AppDownload({ className = '' }) {
  if (inApp || apple) return null;
  return <a className={`app-dl ${className}`} href={APP_URL} download="Euphoria.apk"
    aria-label={`Download the Euphoria Android app, version ${VERSION}, ${SIZE_MB} MB`}>
    <span className="app-dl-ico" aria-hidden="true"><Smartphone /></span>
    <span className="app-dl-text">
      <b>Get the Android app</b>
      <small>Version {VERSION} · {SIZE_MB} MB<span className="app-dl-more"> · updates with the website</span></small>
    </span>
    <span className="app-dl-go" aria-hidden="true"><Download /></span>
  </a>;
}
