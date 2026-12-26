/**
 * Euphoria: a thin Android shell around the live website.
 *
 * The app holds no restaurant screens of its own. It opens SITE_URL in a
 * WebView, so every deploy to the website shows up in the app on its own:
 * the site sends index.html with "Cache-Control: no-cache", and the script
 * injected below reloads the page when a new build goes live while the app
 * is open (kitchen and waiter phones can stay open all shift).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Image,
  Linking,
  NativeModules,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView, WebViewMessageEvent, WebViewNavigation } from 'react-native-webview';

export const SITE_URL = 'https://euphoria.shmtech.in/';
const SITE_HOST = 'euphoria.shmtech.in';

const INK = '#141516';
const SUN = '#f7d70a';

type Bridge = { print(title: string): void; keepAwake(on: boolean): void };
const bridge: Bridge | undefined = NativeModules.EuphoriaBridge;

// Runs inside every page the WebView loads.
const INJECTED = `
(function () {
  if (window.__euphoriaApp) return; window.__euphoriaApp = true;
  var post = function (m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); };

  // window.print() does nothing in an Android WebView: hand it to the app.
  window.print = function () { post({ type: 'print', title: document.title }); };

  // Keep the screen on for the kitchen display.
  var lastPath = '';
  var route = function () {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    post({ type: 'route', path: lastPath });
  };
  ['pushState', 'replaceState'].forEach(function (k) {
    var orig = history[k];
    history[k] = function () { var r = orig.apply(this, arguments); route(); return r; };
  });
  window.addEventListener('popstate', route);
  route();

  // Reload when a new build is deployed. Each build's script and stylesheet
  // names carry a hash, so a changed name means a new deploy. (A deploy can
  // change only the CSS, so both are compared.)
  var current = function (doc) {
    var names = [];
    doc.querySelectorAll('script[src*="/assets/"], link[rel="stylesheet"][href*="/assets/"]').forEach(function (el) {
      names.push(el.getAttribute('src') || el.getAttribute('href'));
    });
    return names.length ? names.sort().join('|') : null;
  };
  // This script first runs before the page exists, so read this page's build
  // the first time it is needed, not now.
  var mine = null;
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
  window.addEventListener('load', function () { mine = current(document); });
  setInterval(check, 2 * 60 * 1000);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') check();
  });
})();
true;
`;

function Offline({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.offline}>
      <Image source={require('./assets/logo.png')} style={styles.logo} resizeMode="contain" />
      <Text style={styles.offTitle}>You're offline</Text>
      <Text style={styles.offText}>
        Euphoria needs the internet. Check Wi-Fi or mobile data, then try again.
      </Text>
      <Pressable
        onPress={onRetry}
        style={({ pressed }) => [styles.retry, pressed && { opacity: 0.85 }]}
        accessibilityRole="button">
        <Text style={styles.retryText}>Try again</Text>
      </Pressable>
    </View>
  );
}

function Shell() {
  const web = useRef<WebView>(null);
  const canGoBack = useRef(false);
  const [failed, setFailed] = useState(false);
  const [booting, setBooting] = useState(true);
  const [key, setKey] = useState(0);

  // Android back button walks back through the site before closing the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack.current && web.current && !failed) {
        web.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [failed]);

  // Coming back to the app: look for a new deploy straight away.
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') {
        web.current?.injectJavaScript('window.__euphoriaCheck && window.__euphoriaCheck(); true;');
      }
    });
    return () => sub.remove();
  }, []);

  const retry = useCallback(() => {
    setFailed(false);
    setBooting(true);
    setKey(k => k + 1);
  }, []);

  const onMessage = useCallback((e: WebViewMessageEvent) => {
    let msg: { type?: string; title?: string; path?: string };
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === 'print') bridge?.print(msg.title || 'Euphoria');
    if (msg.type === 'route') bridge?.keepAwake(/^\/(kds|kitchen)/.test(msg.path || ''));
  }, []);

  // Links that leave the site (Google review, maps, tel:, upi:, WhatsApp)
  // open in the phone's own apps.
  const onShouldStart = useCallback((req: WebViewNavigation) => {
    const url = req.url;
    if (url.startsWith('about:') || url.startsWith('blob:') || url.startsWith('data:')) return true;
    let host = '';
    try {
      host = new URL(url).host;
    } catch {
      /* not a URL we can read */
    }
    const http = /^https?:/i.test(url);
    if (http && host === SITE_HOST) return true;
    Linking.openURL(url).catch(() => {});
    return false;
  }, []);

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" />
      {failed ? (
        <Offline onRetry={retry} />
      ) : (
        <WebView
          key={key}
          ref={web}
          source={{ uri: SITE_URL }}
          style={styles.web}
          originWhitelist={['https://*', 'about:*', 'blob:*', 'data:*']}
          mixedContentMode="never"
          injectedJavaScriptBeforeContentLoaded={INJECTED}
          injectedJavaScript={INJECTED}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={onShouldStart}
          onNavigationStateChange={s => {
            canGoBack.current = s.canGoBack;
          }}
          onLoadEnd={() => setBooting(false)}
          onError={() => setFailed(true)}
          onHttpError={e => {
            if (e.nativeEvent.statusCode >= 500 && e.nativeEvent.url.replace(/\/$/, '') === SITE_URL.replace(/\/$/, '')) {
              setFailed(true);
            }
          }}
          onRenderProcessGone={() => retry()}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          cacheEnabled
          cacheMode="LOAD_DEFAULT"
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          allowsBackForwardNavigationGestures
          mediaPlaybackRequiresUserAction={false}
          setSupportMultipleWindows={false}
          pullToRefreshEnabled={false}
          overScrollMode="never"
          textZoom={100}
          applicationNameForUserAgent="EuphoriaApp/1.0"
        />
      )}
      {booting && !failed && (
        <View style={styles.splash} pointerEvents="none">
          <Image source={require('./assets/logo.png')} style={styles.logo} resizeMode="contain" />
          <ActivityIndicator color={SUN} size="large" />
        </View>
      )}
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Shell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: INK },
  web: { flex: 1, backgroundColor: INK },
  splash: {
    ...StyleSheet.absoluteFill,
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 28,
  },
  logo: { width: 180, height: 120 },
  offline: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    backgroundColor: INK,
  },
  offTitle: { color: '#fff', fontSize: 22, fontWeight: '700', marginTop: 24 },
  offText: {
    color: '#c9cbcd',
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
    marginTop: 8,
    maxWidth: 320,
  },
  retry: {
    marginTop: 28,
    backgroundColor: SUN,
    borderRadius: 999,
    paddingHorizontal: 32,
    minHeight: 48,
    justifyContent: 'center',
  },
  retryText: { color: INK, fontSize: 16, fontWeight: '700' },
});
