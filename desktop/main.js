/**
 * Euphoria for Windows: a thin desktop shell around the live website, like the Android app in mobile/.
 *
 * The app holds no restaurant screens of its own. It opens SITE_URL in a Chromium window, so every deploy to the
 * website shows up here on its own, and the page reloads itself when a new build goes live while it is open
 * (kitchen and billing PCs can stay open all shift). Printing (bills, kitchen slips) is Chromium's own print
 * window, so the PC's installed printers just work.
 */
const { app, BrowserWindow, Menu, shell, powerSaveBlocker, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');

const SITE_URL = process.env.EUPHORIA_URL || 'https://euphoria.shmtech.in/';
const SITE_HOST = new URL(SITE_URL).host;
const INK = '#141516';

// "EuphoriaApp/" lets the website know it is inside one of our apps (it hides the APK download then).
const UA_SUFFIX = ' EuphoriaApp/' + app.getVersion() + ' EuphoriaDesktop/' + app.getVersion();

// Same script as the Android app: reload when a new build is deployed. Each build's script and stylesheet names
// carry a hash, so a changed name means a new deploy. It waits while someone is typing.
const INJECTED = String.raw`
(function () {
  if (window.__euphoriaApp) return; window.__euphoriaApp = true;
  var current = function (doc) {
    var names = [];
    doc.querySelectorAll('script[src*="/assets/"], link[rel="stylesheet"][href*="/assets/"]').forEach(function (el) {
      names.push(el.getAttribute('src') || el.getAttribute('href'));
    });
    return names.length ? names.sort().join('|') : null;
  };
  var mine = current(document);
  var busy = function () {
    var a = document.activeElement;
    return a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
  };
  var check = function () {
    if (!mine) mine = current(document);
    if (!mine || !navigator.onLine) return;
    fetch('/', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (html) {
        if (!html) return;
        var next = current(new DOMParser().parseFromString(html, 'text/html'));
        if (next && next !== mine) {
          if (busy()) { setTimeout(check, 60000); return; }
          location.reload();
        }
      })
      .catch(function () {});
  };
  window.__euphoriaCheck = check;
  setInterval(check, 2 * 60 * 1000);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') check();
  });
})();
true;
`;

const isSite = (url) => {
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.host === SITE_HOST;
  } catch {
    return false;
  }
};

// ------------------------------------------------------------ window size, kept between runs
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
function loadState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return { width: 1366, height: 860, maximized: true };
  }
}
function saveState(win) {
  try {
    const b = win.getNormalBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized(), fullscreen: win.isFullScreen() }));
  } catch {
    /* not worth failing over */
  }
}

// ------------------------------------------------------------ one copy at a time
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  let awake = null; // powerSaveBlocker id while the kitchen screen is open
  let failed = false;

  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  const keepAwake = (on) => {
    if (on && awake === null) awake = powerSaveBlocker.start('prevent-display-sleep');
    if (!on && awake !== null) {
      powerSaveBlocker.stop(awake);
      awake = null;
    }
  };
  const onRoute = (url) => {
    if (!isSite(url)) return;
    keepAwake(/^\/(kds|kitchen)/.test(new URL(url).pathname));
  };

  const showOffline = () => {
    failed = true;
    keepAwake(false);
    win.loadFile(path.join(__dirname, 'offline.html'));
  };
  const loadSite = () => {
    failed = false;
    win.loadURL(SITE_URL);
  };

  function createWindow() {
    const st = loadState();
    win = new BrowserWindow({
      x: st.x,
      y: st.y,
      width: st.width || 1366,
      height: st.height || 860,
      minWidth: 360,
      minHeight: 560,
      show: false,
      title: 'Euphoria',
      backgroundColor: INK,
      autoHideMenuBar: true,
      icon: path.join(__dirname, 'assets', 'icon.png'),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        autoplayPolicy: 'no-user-gesture-required', // new-order sounds on the kitchen / waiter screens
      },
    });
    win.webContents.setUserAgent(win.webContents.getUserAgent() + UA_SUFFIX);
    if (st.maximized) win.maximize();
    if (st.fullscreen) win.setFullScreen(true);
    win.once('ready-to-show', () => win.show());
    win.on('close', () => saveState(win));

    const wc = win.webContents;

    // Links that leave the site (Google review, maps, tel:, upi:, WhatsApp) open in the PC's own apps.
    wc.setWindowOpenHandler(({ url }) => {
      if (isSite(url) || url.startsWith('about:blank')) {
        return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#ffffff' } };
      }
      shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e, url) => {
      if (isSite(url) || url.startsWith('file:') || url.startsWith('about:') || url.startsWith('blob:') || url.startsWith('data:')) return;
      e.preventDefault();
      shell.openExternal(url).catch(() => {});
    });

    wc.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
      // -3 is "aborted" (a navigation replaced by another one), not a failure.
      if (isMainFrame && code !== -3 && !failed && isSite(url)) showOffline();
    });
    wc.on('did-finish-load', () => {
      if (!failed && isSite(wc.getURL())) wc.executeJavaScript(INJECTED).catch(() => {});
    });
    wc.on('did-navigate', (_e, url, status) => {
      onRoute(url);
      if (status >= 500 && isSite(url) && new URL(url).pathname === '/') showOffline();
    });
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => isMainFrame && onRoute(url));
    wc.on('render-process-gone', () => loadSite());

    // Keyboard: F5 reload, F11 full screen (kitchen display), Ctrl +/-/0 zoom, Alt+Left/Right history.
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return;
      const k = input.key;
      const ctrl = input.control || input.meta;
      let handled = true;
      if (k === 'F5' || (ctrl && k.toLowerCase() === 'r')) failed ? loadSite() : wc.reload();
      else if (k === 'F11') win.setFullScreen(!win.isFullScreen());
      else if (k === 'Escape' && win.isFullScreen()) win.setFullScreen(false);
      else if (ctrl && (k === '=' || k === '+')) wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 5));
      else if (ctrl && k === '-') wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3));
      else if (ctrl && k === '0') wc.setZoomLevel(0);
      else if (input.alt && k === 'ArrowLeft' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      else if (input.alt && k === 'ArrowRight' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      else if (ctrl && input.shift && k.toLowerCase() === 'i') wc.toggleDevTools();
      else handled = false;
      if (handled) e.preventDefault();
    });

    // Back on the window: look for a new deploy straight away.
    win.on('focus', () => {
      if (!failed) wc.executeJavaScript('window.__euphoriaCheck && window.__euphoriaCheck(); true;').catch(() => {});
    });

    loadSite();
  }

  ipcMain.on('euphoria:retry', () => win && loadSite());

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    // Only sound and notifications are ever granted; camera, location and the rest are refused.
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
      cb(isSite(wc.getURL()) && ['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen'].includes(permission));
    });
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
