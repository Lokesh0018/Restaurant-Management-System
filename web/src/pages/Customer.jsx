import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react';
import { api, useSocket, useToasts, money, clock, menuImageUrl } from '../lib.js';
import { StatusPill, TablePill, Toasts, ConfirmDialog } from '../components.jsx';
import { Icon, Brand, TableIcon } from '../icons.jsx';
import { useLang, LANGS } from '../i18n.js';
import ThankYou from '../ThankYou.jsx';
import '../guest-theme.css'; // logo theme for the guest pages (after styles.css and bento.css)
import '../guest-menu.css'; // menu tab polish: dish cards, section heads, offer coupon, search focus
import '../guest-hero.css'; // the hero's cross-fade, slow zoom and timer dots (after the other guest styles)

// The cart is kept on the phone (per table) so it survives leaving the page and scanning again.
// It is cleared once the order is placed or the table closes, and forgotten after 3 hours.
// One cart line per dish + chosen options: key "12" or "12|Half|Hot" → { id, qty, note, options: [{ group, label }] }
// The note for the kitchen (for the whole order) is kept with it.
const CART_TTL_MS = 3 * 60 * 60 * 1000;
function readSavedCart(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && Date.now() - saved.savedAt < CART_TTL_MS) {
      const cart = saved.cart || {};
      // carts saved before dish options existed were keyed by dish id only
      for (const [k, v] of Object.entries(cart)) if (v && v.id == null) cart[k] = { ...v, id: Number(k), options: [] };
      return { cart, note: typeof saved.note === 'string' ? saved.note : '' };
    }
    localStorage.removeItem(key);
  } catch { /* private mode or bad data: start empty */ }
  return { cart: {}, note: '' };
}
const lineKey = (id, options = []) => (options.length ? `${id}|${options.map((o) => `${o.group}:${o.label}`).join('|')}` : String(id));
const optionExtra = (item, options = []) => options.reduce((n, o) => {
  const c = item.options?.find((g) => g.name === o.group)?.choices.find((x) => x.label === o.label);
  return n + Number(c?.price || 0);
}, 0);
const pad2 = (n) => String(n).padStart(2, '0');
// Smooth scrolling, unless the phone asks for less motion.
const smooth = () => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
const TABS = [['menu', 'utensils', 'tabMenu'], ['orders', 'clipboard', 'tabOrders'], ['bill', 'bill', 'tabBill']];
// What the guests had this visit, kept (in this browser tab only) for the thank-you screen once the table closes.
const visitKey = (no) => `rms.visit.${no}`;
function readVisit(no) {
  try { return JSON.parse(sessionStorage.getItem(visitKey(no)) || 'null'); } catch { return null; }
}
function saveVisit(no, v) {
  try {
    if (v) sessionStorage.setItem(visitKey(no), JSON.stringify(v));
    else sessionStorage.removeItem(visitKey(no));
  } catch { /* private mode: the summary just won't survive a reload */ }
}
function visitSummary(tbl) {
  const lines = new Map();
  for (const o of (tbl?.orders || []).filter((x) => x.status === 'SERVED')) {
    for (const i of o.items) {
      const l = lines.get(i.name) || { name: i.name, qty: 0, amount: 0 };
      l.qty += i.qty;
      l.amount += Number(i.unitPrice) * i.qty;
      lines.set(i.name, l);
    }
  }
  if (!lines.size) return null;
  const rows = [...lines.values()];
  return { lines: rows, total: tbl.bill ? Number(tbl.bill.total) : rows.reduce((n, l) => n + l.amount, 0), paid: tbl.bill?.status === 'PAID' };
}

export default function Customer({ tableNo, k }) {
  const { lang, setLang, t, cat } = useLang();
  const [info, setInfo] = useState({ restaurantName: '', currency: '₹', taxPercent: 0 });
  // Category buttons stay pinned under the header while the menu scrolls.
  const headRef = useRef(null);
  const chipSentinel = useRef(null);
  const [chipsStuck, setChipsStuck] = useState(false);
  // pinned tiles are shorter than the full ones: keep the space the full row took, so the dishes below don't jump up
  const catsH = useRef(0);
  const [activeCat, setActiveCat] = useState(null);
  useEffect(() => {
    const h = headRef.current;
    if (!h) return undefined;
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--cust-head-h', `${h.offsetHeight}px`));
    ro.observe(h);
    return () => ro.disconnect();
  });
  useEffect(() => {
    const el = chipSentinel.current;
    if (!el) return undefined;
    // the marker sits just above the category tiles: once it passes under the header, the tiles are pinned
    const io = new IntersectionObserver(([e]) => {
      const stuck = !e.isIntersecting && e.boundingClientRect.top < 300;
      const full = document.querySelector('.g-cats:not(.stuck)');
      if (stuck && full) catsH.current = full.offsetHeight; // the full row's height, measured just before it shrinks
      setChipsStuck(stuck);
    },
      { rootMargin: `-${(headRef.current?.offsetHeight || 0) + 17}px 0px 0px 0px` });
    io.observe(el);
    return () => io.disconnect();
  });
  useEffect(() => {
    const onScroll = () => {
      const line = (headRef.current?.offsetHeight || 0) + (document.querySelector('.g-cats')?.offsetHeight || 0) + 60;
      let cur = null;
      for (const sec of document.querySelectorAll('section[id^="cat-"]')) if (sec.getBoundingClientRect().top <= line) cur = Number(sec.id.slice(4));
      setActiveCat((p) => (p === cur ? p : cur));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useLayoutEffect(() => {
    const nav = document.querySelector('.g-cats');
    if (!nav) return;
    if (!chipsStuck) { nav.style.marginBottom = ''; catsH.current = nav.offsetHeight; return; }
    nav.style.marginBottom = `${Math.max(0, catsH.current - nav.offsetHeight)}px`;
  }, [chipsStuck]);
  useEffect(() => {
    // keep the highlighted category tile visible in the sideways-scrolling row
    const nav = document.querySelector('.g-cats');
    const b = nav?.querySelector('button.on');
    if (nav && b) nav.scrollTo({ left: b.offsetLeft - (nav.clientWidth - b.offsetWidth) / 2, behavior: smooth() });
  }, [activeCat]);
  const [menu, setMenu] = useState([]);
  const [offers, setOffers] = useState([]);
  const [table, setTable] = useState(null);
  const tableRef = useRef(null);
  tableRef.current = table;
  const cartKey = `rms.cart.${tableNo}`;
  const [saved] = useState(() => readSavedCart(cartKey));
  const [cart, setCart] = useState(saved.cart);
  const [orderNote, setOrderNote] = useState(saved.note);
  const [notesOpen, setNotesOpen] = useState(() => new Set()); // cart lines showing their own note box
  const restored = useRef(Object.values(saved.cart).some((v) => v.qty > 0));
  const [tab, setTab] = useState('menu');
  const [showCart, setShowCart] = useState(false);
  const [picking, setPicking] = useState(null); // dish whose options sheet is open
  const [busy, setBusy] = useState(false);
  const [fatal, setFatal] = useState('');
  // ?thanks in the address shows the thank-you screen on a closed table (handy to preview it)
  const [thanks, setThanks] = useState(() => new URLSearchParams(window.location.search).has('thanks'));
  const [visit, setVisit] = useState(() => readVisit(tableNo));
  const { toasts, push, dismiss } = useToasts();
  const [ask, setAsk] = useState(null); // open "are you sure?" dialog
  const [query, setQuery] = useState('');
  const cur = info.currency;

  useEffect(() => {
    try {
      if (Object.values(cart).some((v) => v.qty > 0)) localStorage.setItem(cartKey, JSON.stringify({ cart, note: orderNote, savedAt: Date.now() }));
      else localStorage.removeItem(cartKey);
    } catch { /* storage full / blocked: the cart still works, it just isn't saved */ }
  }, [cart, orderNote, cartKey]);
  useEffect(() => {
    if (restored.current) push(t('cartKept'), 'info', 7000);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const seq = useRef(0);
  const selfCancel = useRef(false); // the guest cancelled it themselves: no extra "sorry" message
  const loadTable = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const tb = await api(`/public/tables/${tableNo}?k=${encodeURIComponent(k)}`);
      if (mine === seq.current) setTable(tb); // ignore a slower, older response
    } catch (e) {
      if ([400, 403, 404].includes(e.status)) setFatal(e.message); // bad QR code; other errors: next re-sync retries
    }
  }, [tableNo, k]);
  const loadMenu = useCallback(() => {
    api('/public/info').then(setInfo).catch(() => {});
    api('/public/menu').then(setMenu).catch(() => {});
    api('/public/offers').then(setOffers).catch(() => {});
  }, []);

  useEffect(() => { loadMenu(); loadTable(); }, [loadMenu, loadTable]);
  // offers start and stop by the clock: look again every few minutes
  useEffect(() => {
    const id = setInterval(() => api('/public/offers').then(setOffers).catch(() => {}), 5 * 60000);
    return () => clearInterval(id);
  }, []);

  useSocket(fatal ? null : { tableNo, k }, (name, p) => {
    if (name === 'auth_error') { setFatal('This QR code is not valid any more. Please ask your waiter.'); return; }
    if (name === 'menu.changed') { loadMenu(); return; }
    if (name === 'table.closed' && p?.auto) {
      // nothing could be served: no thank-you screen, the guests can just order again
      setTab('menu');
      if (p.rejected) push('Sorry, your order could not be made. You can order something else from the menu.', 'warn', 9000);
      else if (!selfCancel.current) push('Your order was cancelled. You can order again from the menu.', 'warn', 9000);
      selfCancel.current = false;
    } else if (name === 'table.closed') {
      // remember what they had before the table reloads empty
      const v = visitSummary(tableRef.current);
      setVisit(v);
      saveVisit(tableNo, v);
      setThanks(true);
      setCart({});
      setOrderNote('');
    }
    if (name === 'bill.issued') {
      setTab('bill');
      push(t('billReady'), 'ok');
    }
    loadTable();
  });

  const items = useMemo(() => menu.flatMap((c) => c.items), [menu]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const catName = useMemo(() => Object.fromEntries(menu.map((c) => [c.id, c.name])), [menu]);
  // ordered dishes carry their name, not their menu id: find their photo by name
  const photoByName = useMemo(() => new Map(items.map((i) => [i.name, menuImageUrl(i)])), [items]);
  const imageFor = useCallback((name) => photoByName.get(name) || null, [photoByName]);
  const q = query.trim().toLowerCase();
  const shownMenu = useMemo(() => (!q ? menu : menu.map((c) => ({
    ...c,
    items: c.items.filter((i) => `${i.name} ${i.description || ''} ${c.name} ${cat(c.name)}`.toLowerCase().includes(q)),
  })).filter((c) => c.items.length)), [menu, q, cat]);
  // "Popular right now": the most-ordered dishes of the last 60 days, topped up with dishes that have a photo.
  const popular = useMemo(() => {
    const open = items.filter((i) => i.is_available);
    const top = open.filter((i) => i.ordered > 0).sort((a, b) => b.ordered - a.ordered).slice(0, 8);
    const fill = open.filter((i) => !top.includes(i) && i.image_v).slice(0, Math.max(0, 6 - top.length));
    return [...top, ...fill];
  }, [items]);
  // the big cards at the top: the three most popular dishes that have a photo
  const heroes = useMemo(() => {
    const withPhoto = popular.filter((i) => i.image_v).slice(0, 3);
    return withPhoto.length ? withPhoto : popular.slice(0, 1);
  }, [popular]);
  const cartLines = Object.entries(cart).filter(([, v]) => v.qty > 0)
    .map(([key, v]) => {
      const item = byId.get(Number(v.id));
      return item && { key, ...v, item, unit: Number(item.price) + optionExtra(item, v.options) };
    }).filter(Boolean);
  const cartCount = cartLines.reduce((n, l) => n + l.qty, 0);
  const cartTotal = cartLines.reduce((n, l) => n + l.qty * l.unit, 0);
  const qtyOf = (id) => cartLines.filter((l) => l.item.id === id).reduce((n, l) => n + l.qty, 0);
  const roomFor = (item, extra = 0) => (item.stock_left == null ? 50 : item.stock_left - qtyOf(item.id) + extra);

  // the cart sheet: Escape closes it, and it closes by itself once the last dish is removed
  useEffect(() => {
    if (!showCart) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setShowCart(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCart]);
  useEffect(() => { if (showCart && cartCount === 0) setShowCart(false); }, [showCart, cartCount]);

  const status = table?.status || 'INACTIVE';
  const canOrder = ['INACTIVE', 'OPENED', 'ACTIVE'].includes(status);
  const orders = table?.orders || [];
  const billable = orders.some((o) => !['REJECTED', 'CANCELLED'].includes(o.status));

  function setLineQty(key, id, qty, options = []) {
    setCart((c) => {
      const line = c[key] || { id, qty: 0, note: '', options };
      const item = byId.get(id);
      const max = item?.stock_left == null ? 50 : Math.min(50, item.stock_left - (qtyOf(id) - line.qty));
      return { ...c, [key]: { ...line, qty: Math.max(0, Math.min(max, qty)) } };
    });
  }
  // dishes without options: + / − straight on the card. Dishes with options: open the picker.
  function addDish(item) {
    if (item.options?.length) { setPicking(item); return; }
    setLineQty(String(item.id), item.id, (cart[String(item.id)]?.qty || 0) + 1);
  }

  async function placeOrder() {
    setBusy(true);
    try {
      const o = await api(`/public/tables/${tableNo}/orders`, {
        method: 'POST',
        body: {
          k,
          note: orderNote.trim() || undefined,
          items: cartLines.map((l) => ({ menuItemId: l.item.id, qty: l.qty, note: l.note?.trim() || undefined, options: l.options || [] })),
        },
      });
      setCart({});
      setOrderNote('');
      setNotesOpen(new Set());
      setShowCart(false);
      setTab('orders');
      setThanks(false);
      push(t('sent', { n: o.order_no, name: o.waiter_name || t('yourWaiterName') }), 'ok', 7000);
      loadTable();
    } catch (e) {
      push(e.message, 'error', 7000);
      loadMenu();
    } finally {
      setBusy(false);
    }
  }

  async function action(path, okText) {
    try {
      await api(`/public/tables/${tableNo}/${path}`, { method: 'POST', body: { k } });
      if (okText) push(okText, 'ok');
      loadTable();
    } catch (e) {
      push(e.message, 'error');
    }
  }

  if (fatal) {
    return (
      <div className="cust">
        <header className="g-top bar-dark"><div className="g-top-in g-top-center"><Brand name={info.restaurantName} className="g-logo" /></div></header>
        <div className="g-wrap">
          <div className="g-empty" role="alert"><Icon name="qr" size={42} strokeWidth={1.5} /><h2>{fatal}</h2></div>
        </div>
      </div>
    );
  }

  if (thanks && status === 'INACTIVE') {
    return (
      <div className="cust">
        <ThankYou restaurantName={info.restaurantName} tableNo={tableNo} k={k} t={t} cur={info.currency} summary={visit} googleReviewUrl={info.googleReviewUrl}
          onNewOrder={() => { setThanks(false); setTab('menu'); setVisit(null); saveVisit(tableNo, null); }} />
      </div>
    );
  }

  const cardProps = { cur, t, canOrder, qtyOf, addDish, roomFor, setLineQty };
  const goCat = (id) => document.getElementById(`cat-${id}`)?.scrollIntoView({ behavior: smooth(), block: 'start' });
  const callWaiter = () => action('call-waiter', t('calledWaiter'));
  const requestBill = () => action('request-bill', t('billRequestedOk'));
  return (
    <div className="cust">
      <header className="g-top bar-dark" ref={headRef}>
        <div className="g-top-in">
          <h1 className="sr-only">{info.restaurantName || 'Our restaurant'}</h1>
          <Brand name={info.restaurantName} className="g-logo" />
          <label className="g-lang" title={t('language')}>
            <Icon name="globe" size={17} />
            <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label={t('language')}>
              {LANGS.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
            <Icon name="down" size={15} className="g-lang-caret" />
          </label>
        </div>
      </header>

      <div className="g-wrap">
        <div className="g-info">
          <span className="g-table"><TableIcon size={22} />{t('table', { n: pad2(tableNo) })}</span>
          {status !== 'INACTIVE' && <TablePill status={status} label={t(`tb_${status}`)} />}
          {table?.waiterName && <span className="g-waiter"><Icon name="person" size={15} />{t('yourWaiter', { name: table.waiterName })}</span>}
        </div>

        {status === 'BILL_REQUESTED' && !table?.bill && (
          <div className="banner banner-info"><Icon name="bill" size={18} /> {t('billRequested', { name: table.waiterName || t('yourWaiterName') })}</div>
        )}
        {status === 'PAID' && <div className="banner banner-ok"><Icon name="check" size={18} /> {t('paymentReceived')}</div>}

        <nav className="g-tabs" aria-label={info.restaurantName || 'Sections'}>
          {TABS.map(([key, ico, label]) => (
            <button key={key} type="button" className={tab === key ? 'on' : ''} aria-pressed={tab === key} onClick={() => setTab(key)}>
              <span className="g-tab-ico">
                <Icon name={ico} size={20} strokeWidth={1.8} />
                {key === 'orders' && orders.length > 0 && <b className="g-tab-n">{orders.length}</b>}
              </span>
              <span>{t(label)}</span>
            </button>
          ))}
        </nav>

        {tab === 'menu' && (
          <main className="g-menu">
            {!canOrder && <p className="banner banner-warn">{t('orderingClosed')}</p>}

            {!q && heroes.length > 0 && <Hero slides={heroes} {...cardProps} />}

            <div className="g-search">
              <Icon name="search" size={20} />
              <input type="search" placeholder={t('search')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('search')} />
              {query && <button type="button" className="g-search-x" aria-label={t('clearSearch')} onClick={() => setQuery('')}><Icon name="x" size={16} /></button>}
            </div>

            {!q && offers.length > 0 && (
              <section className="g-offers rise" aria-label={t('offersNow')}>
                {offers.map((o) => (
                  <div key={o.id} className="g-offer">
                    <span className="g-offer-ico"><Icon name="tag" size={18} /></span>
                    <span><b>{o.title}</b><small>{o.detail}</small></span>
                  </div>
                ))}
              </section>
            )}

            {!q && (
              <>
                <div ref={chipSentinel} aria-hidden="true" />
                {/* the category tiles stay pinned under the header while the menu scrolls (compact while pinned) */}
                <nav className={`g-cats${chipsStuck ? ' stuck' : ''}`} aria-label="Menu categories">
                  {menu.map((c) => (
                    <button key={c.id} type="button" className={(activeCat ?? menu[0]?.id) === c.id ? 'on' : ''}
                      aria-current={(activeCat ?? menu[0]?.id) === c.id ? 'true' : undefined} onClick={() => goCat(c.id)}>
                      <Icon name={catIcon(c.name)} size={28} strokeWidth={1.5} />
                      <span>{cat(c.name)}</span>
                    </button>
                  ))}
                </nav>
              </>
            )}

            {!q && popular.length > 0 && (
              <section className="g-sec">
                <h2 className="g-sec-title"><Icon name="flame" size={22} /> {t('popular')}</h2>
                <div className="g-hscroll">
                  {popular.map((i, n) => <Dish mini n={n} key={i.id} item={i} icon={catIcon(catName[i.category_id])} {...cardProps} />)}
                </div>
              </section>
            )}

            {shownMenu.map((c) => (
              <section key={c.id} id={`cat-${c.id}`} className="g-sec">
                <h2 className="g-sec-title"><Icon name={catIcon(c.name)} size={22} /> {cat(c.name)} <span className="g-sec-count">{c.items.length}</span></h2>
                <div className="g-dishes">
                  {c.items.map((i, n) => <Dish n={n} key={i.id} item={i} icon={catIcon(c.name)} {...cardProps} />)}
                </div>
              </section>
            ))}
            {q && !shownMenu.length && <p className="g-nomatch">{t('noMatch', { q: query.trim() })}</p>}
            <div className="g-spacer" aria-hidden="true" />
          </main>
        )}

        {tab === 'orders' && (
          <main className="g-orders">
            <h2 className="g-title">{t('tabOrders')}</h2>
            <p className="g-lead">{t('ordersLead', { n: pad2(tableNo) })}</p>
            {!orders.length && (
              <div className="g-empty">
                <Icon name="clipboard" size={42} strokeWidth={1.5} />
                <p>{t('noOrders')}</p>
                <button type="button" className="btn btn-primary" onClick={() => setTab('menu')}><Icon name="utensils" size={18} />{t('browseMenu')}</button>
              </div>
            )}
            {[...orders].reverse().map((o) => (
              <OrderCard key={o.id} o={o} t={t} cur={cur} imageFor={imageFor} onCancel={() => setAsk({
                title: `${t('cancelOrder')} (#${o.order_no})?`,
                items: o.items,
                text: 'These items will not be made. This cannot be undone.',
                keepLabel: 'No, keep my order',
                confirmLabel: 'Yes, cancel this order',
                onConfirm: () => { selfCancel.current = true; return action(`orders/${o.id}/cancel`, t('cancelled')); },
              })} />
            ))}
            {orders.length > 0 && (
              <div className="g-actions">
                {canOrder && <button type="button" className="btn btn-ghost" onClick={() => setTab('menu')}><Icon name="utensils" size={18} />{t('orderMore')}</button>}
                {['OPENED', 'ACTIVE'].includes(status) && billable && (
                  <button type="button" className="btn btn-ghost" onClick={requestBill}><Icon name="bill" size={18} />{t('requestBill')}</button>
                )}
                <button type="button" className="btn btn-primary g-big" onClick={callWaiter}>
                  <Icon name="concierge" size={24} /><span className="g-sep" aria-hidden="true" />{t('callWaiter')}
                </button>
              </div>
            )}
          </main>
        )}

        {tab === 'bill' && (
          <main className="g-billtab">
            {table?.bill ? (
              <>
                <BillView bill={table.bill} orders={orders} cur={cur} taxPercent={info.taxPercent} details={info} tableNo={tableNo} waiterName={table.waiterName}
                  title={t('yourBill')} lead={t('billLead', { name: info.restaurantName || 'our restaurant' })} imageFor={imageFor} />
                {table.bill.status === 'ISSUED' && info.upi && (
                  <UpiPay tableNo={tableNo} k={k} bill={table.bill} cur={cur} t={t} claimed={!!table.upiClaimedAt}
                    onClaim={() => action('upi-paid', t('upiWaiting'))} />
                )}
                <button type="button" className="btn btn-ghost g-big" onClick={callWaiter}>
                  <Icon name="concierge" size={24} /><span className="g-sep" aria-hidden="true" />{t('callWaiter')}
                </button>
              </>
            ) : (
              <div className="g-empty">
                <Icon name="bill" size={42} strokeWidth={1.4} />
                <h2>{t('yourBill')}</h2>
                <p>{status === 'BILL_REQUESTED' ? t('preparingBill') : t('tapRequestBill')}</p>
                {['OPENED', 'ACTIVE'].includes(status) && billable && (
                  <button type="button" className="btn btn-primary btn-lg" onClick={requestBill}>{t('requestBill')}</button>
                )}
              </div>
            )}
          </main>
        )}
      </div>

      {tab === 'menu' && cartCount > 0 && !showCart && (
        <button type="button" className="g-cartbar" onClick={() => setShowCart(true)}>
          <span className="g-cartbar-ico"><Icon name="cart" size={25} strokeWidth={1.8} /><b key={cartCount}>{cartCount}</b></span>
          <span className="g-cartbar-txt">
            <strong>{t('viewCart')}</strong>
            <small>{cartCount > 1 ? t('itemsMany', { n: cartCount }) : t('items', { n: cartCount })} · {money(cartTotal, cur)}</small>
          </span>
          <span className="g-cartbar-go" aria-hidden="true"><Icon name="arrow" size={22} /></span>
        </button>
      )}

      {picking && <OptionSheet item={picking} cur={cur} t={t} room={roomFor(picking)} onClose={() => setPicking(null)}
        onAdd={(options, qty) => {
          const key = lineKey(picking.id, options);
          setLineQty(key, picking.id, (cart[key]?.qty || 0) + qty, options);
          setPicking(null);
        }} />}

      {showCart && (
        <div className="sheet-bg" onClick={() => setShowCart(false)}>
          <div className="sheet g-sheet" role="dialog" aria-modal="true" aria-labelledby="cart-title" onClick={(e) => e.stopPropagation()}>
            <div className="g-sheet-head">
              <div>
                <h2 id="cart-title">{t('yourOrder', { n: pad2(tableNo) })}</h2>
                <p>{t('cartLead')}</p>
                <span className="dash" aria-hidden="true" />
              </div>
              <button type="button" className="icon-btn" aria-label={t('close')} onClick={() => setShowCart(false)} autoFocus><Icon name="x" size={20} /></button>
            </div>
            <ul className="g-lines">
              {cartLines.map((l) => {
                const src = menuImageUrl(l.item);
                const noteShown = notesOpen.has(l.key) || !!l.note;
                return (
                  <li key={l.key} className="g-line">
                    {src ? <img className="g-line-img" src={src} alt="" /> : <span className="g-line-img g-ph"><Icon name="utensils" size={26} /></span>}
                    <div className="g-line-body">
                      <div className="g-line-top">
                        <h3><span className={`veg ${l.item.is_veg ? 'v' : 'nv'}`} role="img" aria-label={l.item.is_veg ? 'Veg' : 'Non-veg'} />{l.item.name}</h3>
                        <button type="button" className="g-line-del" aria-label={`${t('remove')} ${l.item.name}`} onClick={() => setLineQty(l.key, l.item.id, 0, l.options)}>
                          <Icon name="trash" size={19} />
                        </button>
                      </div>
                      {l.options?.length > 0 && <span className="g-opts">{l.options.map((o) => o.label).join(' · ')}</span>}
                      <div className="g-line-foot">
                        <span className="g-line-amt">{money(l.qty * l.unit, cur)}</span>
                        <div className="stepper">
                          <button type="button" aria-label={`One less ${l.item.name}`} onClick={() => setLineQty(l.key, l.item.id, l.qty - 1, l.options)}><Icon name="minus" size={17} /></button>
                          <span>{l.qty}</span>
                          <button type="button" aria-label={`One more ${l.item.name}`} disabled={roomFor(l.item) <= 0} onClick={() => setLineQty(l.key, l.item.id, l.qty + 1, l.options)}><Icon name="plus" size={17} /></button>
                        </div>
                      </div>
                      {noteShown ? (
                        <input className="g-line-note" placeholder={t('noteKitchen')} aria-label={`${t('noteKitchen')}: ${l.item.name}`} maxLength={200} value={l.note || ''}
                          autoFocus={!l.note} onFocus={() => setNotesOpen((s) => (s.has(l.key) ? s : new Set(s).add(l.key)))}
                          onChange={(e) => setCart((c) => ({ ...c, [l.key]: { ...c[l.key], note: e.target.value } }))} />
                      ) : (
                        <button type="button" className="g-note-btn" onClick={() => setNotesOpen((s) => new Set(s).add(l.key))}><Icon name="edit" size={14} />{t('addNote')}</button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <label className="g-kitchen">
              <span className="g-kitchen-head"><Icon name="chef" size={22} strokeWidth={1.7} />{t('kitchenNote')}</span>
              <textarea rows={2} maxLength={300} placeholder={t('noteKitchen')} value={orderNote} onChange={(e) => setOrderNote(e.target.value)} />
            </label>
            <div className="g-total"><span>{t('subtotal')}</span><strong>{money(cartTotal, cur)}</strong></div>
            <p className="g-hint">{t('waiterConfirms')}</p>
            <button type="button" className="btn btn-primary g-big" disabled={busy || !cartLines.length} onClick={placeOrder}>
              <Icon name="concierge" size={24} /><span className="g-sep" aria-hidden="true" />{busy ? t('sending') : t('placeOrder')}
            </button>
          </div>
        </div>
      )}
      {ask && <ConfirmDialog {...ask} onClose={() => setAsk(null)} />}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </div>
  );
}

// Icon for a menu category, picked from its name (works for categories the admin adds later too).
const CAT_ICONS = [
  [/starter|appeti|snack|tikka|kabab/i, 'drumstick'], [/soup|shorba/i, 'soup'], [/rice|biryani|pulao/i, 'pot'],
  [/chinese|noodle|wok/i, 'cross'], [/bread|naan|roti|paratha/i, 'wheat'], [/beverage|drink|juice|shake|tea/i, 'drink'], [/coffee/i, 'coffee'],
  [/dessert|sweet|ice/i, 'icecream'], [/main|curry|thali/i, 'chef'], [/salad/i, 'salad'], [/cake|bake/i, 'cake'],
];
const catIcon = (name = '') => (CAT_ICONS.find(([re]) => re.test(name)) || [null, 'utensils'])[1];

// The big "chef's pick" cards at the top of the menu. One dish at a time: the next one cross-fades in while its photo
// slowly zooms out and its words rise in, every few seconds; the lit dot fills up as a timer. Swipe or tap a dot to
// change it; touching, hovering or focusing the card pauses it. With reduced motion it only changes when asked.
const HERO_MS = 5500;
function Hero({ slides, cur, t, canOrder, qtyOf, addDish, roomFor }) {
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [cycle, setCycle] = useState(0); // restarts the dot timer when the dish is changed by hand
  const start = useRef(null);
  const still = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const count = slides.length;
  const go = useCallback((n) => { setAt(((n % count) + count) % count); setCycle((c) => c + 1); }, [count]);

  useEffect(() => { if (at >= count) setAt(0); }, [at, count]);
  useEffect(() => {
    if (count < 2 || paused || still) return undefined;
    const timer = setTimeout(() => setAt((n) => (n + 1) % count), HERO_MS);
    return () => clearTimeout(timer);
  }, [at, count, paused, still, cycle]);
  useEffect(() => { // no turning while the guest is on another tab
    const vis = () => setPaused(document.hidden);
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, []);

  const down = (e) => { start.current = { x: e.clientX, y: e.clientY }; };
  const up = (e) => {
    const s0 = start.current; start.current = null;
    if (!s0) return;
    const dx = e.clientX - s0.x;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - s0.y)) go(at + (dx < 0 ? 1 : -1));
  };

  return (
    <section className={`g-hero rise${paused ? ' paused' : ''}`} aria-roledescription="carousel" aria-label={t('popular')}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setPaused(true)} onPointerLeave={() => setPaused(document.hidden)}
      onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <div className="g-hero-stage" onPointerDown={down} onPointerUp={up} onPointerCancel={() => { start.current = null; }}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') go(at + 1); if (e.key === 'ArrowLeft') go(at - 1); }}>
        {slides.map((i, n) => {
          const src = menuImageUrl(i);
          const qty = qtyOf(i.id);
          const on = n === at;
          return (
            <article key={i.id} className={`g-hero-slide${on ? ' on' : ''}`} aria-roledescription="slide"
              aria-label={`${n + 1} / ${count}`} aria-hidden={on ? undefined : 'true'} inert={on ? undefined : ''}>
              {src && <img className="g-hero-img" src={src} alt="" loading={n === 0 ? 'eager' : 'lazy'} onLoad={(e) => e.currentTarget.classList.add('in')} />}
              <div className="g-hero-text">
                <span className="g-hero-kicker">{i.ordered > 0 ? t('mostLoved') : t('chefsPick')}</span>
                <h2>{i.name}</h2>
                <p>{i.description || t('heroLine')}</p>
                <div className="g-hero-foot">
                  {i.is_available && canOrder && roomFor(i) > 0 && (
                    <button type="button" className="btn btn-primary g-hero-btn" onClick={() => addDish(i)}>
                      {qty ? t('addedN', { n: qty }) : <>{t('addToOrder')}<Icon name="arrow" size={17} /></>}
                    </button>
                  )}
                  <span className="g-hero-price">{money(i.price, cur)}</span>
                </div>
              </div>
            </article>
          );
        })}
      </div>
      {count > 1 && (
        <div className="g-hero-dots">
          {slides.map((i, n) => (
            <button key={`${i.id}-${n === at ? cycle : 0}`} type="button" className={n === at ? 'on' : ''} style={{ '--hero-ms': `${HERO_MS}ms` }}
              aria-label={i.name} aria-current={n === at ? 'true' : undefined} onClick={() => go(n)} />
          ))}
        </div>
      )}
    </section>
  );
}

function Dish({ item: i, cur, t, canOrder, qtyOf, addDish, roomFor, setLineQty, icon, n = 0, mini = false }) {
  const src = menuImageUrl(i);
  const qty = qtyOf(i.id);
  const hasOptions = i.options?.length > 0;
  const low = i.is_available && i.stock_left != null && i.stock_left <= 5;
  return (
    <article className={`g-dish rise${mini ? ' mini' : ''}${i.is_available ? '' : ' soldout'}${qty ? ' incart' : ''}`} style={{ '--d': `${Math.min(n, 8) * 45}ms` }}>
      <div className="g-dish-img">
        {src
          ? <img src={src} alt="" loading="lazy" decoding="async" onLoad={(e) => e.currentTarget.classList.add('in')} />
          : <span className="g-ph"><Icon name={icon} size={mini ? 34 : 30} strokeWidth={1.5} /></span>}
        {!i.is_available && <span className="g-tag sold">{t('soldOut')}</span>}
        {low && <span className="g-tag low">{t('onlyLeft', { n: i.stock_left })}</span>}
      </div>
      <div className="g-dish-body">
        <h3><span className={`veg ${i.is_veg ? 'v' : 'nv'}`} role="img" aria-label={i.is_veg ? 'Veg' : 'Non-veg'} />{i.name}</h3>
        {!mini && i.description && <p className="g-dish-desc">{i.description}</p>}
        {hasOptions && <span className={`g-dish-custom${qty ? ' in' : ''}`}>{qty ? t('inCart', { n: qty }) : t('customisable')}</span>}
        <div className="g-dish-foot">
          <span className="g-price">{money(i.price, cur)}</span>
          {i.is_available && canOrder && (hasOptions || qty === 0
            ? (
              <button type="button" className="g-add" disabled={roomFor(i) <= 0} aria-label={`${t('add')} ${i.name}`} onClick={() => addDish(i)}>
                {t('add')}<Icon name="plus" size={17} strokeWidth={2.4} />
              </button>
            ) : (
              <div className="stepper sm pop">
                <button type="button" aria-label={`One less ${i.name}`} onClick={() => setLineQty(String(i.id), i.id, qty - 1)}><Icon name="minus" size={16} /></button>
                <span>{qty}</span>
                <button type="button" aria-label={`One more ${i.name}`} disabled={roomFor(i) <= 0} onClick={() => setLineQty(String(i.id), i.id, qty + 1)}><Icon name="plus" size={16} /></button>
              </div>
            ))}
        </div>
      </div>
    </article>
  );
}

// Where an order is, as a line of steps. "Prepared" (cooked, not yet sent out) shows on the Preparing step.
const TRACK = [
  { label: 'stReceived', desc: 'tdReceived', icon: 'receipt', at: 'created_at' },
  { label: 'stConfirmed', desc: 'tdConfirmed', icon: 'chef', at: 'accepted_at' },
  { label: 'os_PREPARING', desc: 'tdPreparing', icon: 'pot', at: 'preparing_at' },
  { label: 'os_READY', desc: 'tdReady', icon: 'concierge', at: 'ready_at' },
  { label: 'os_SERVED', desc: 'tdServed', icon: 'serve', at: 'served_at' },
];
const TRACK_AT = { PENDING: 0, ACCEPTED: 1, PREPARING: 2, PREPARED: 2, READY: 3, SERVED: 4 };

function OrderCard({ o, t, cur, imageFor, onCancel }) {
  const at = TRACK_AT[o.status];
  const live = at != null;
  const count = o.items.reduce((n, i) => n + i.qty, 0);
  return (
    <article className={`g-order rise${live ? '' : ' bad'}`}>
      <header className="g-order-head">
        <div>
          <h3>{t('order', { n: o.order_no })}</h3>
          <span className="g-order-time">{t('placedAt', { time: clock(o.created_at) })}</span>
        </div>
        <StatusPill status={o.status} label={t(`os_${o.status}`)} />
      </header>
      {live ? (
        <ol className="g-track">
          {TRACK.map((s, n) => {
            const state = n < at || o.status === 'SERVED' ? 'done' : n === at ? 'now' : 'todo';
            const when = n === 2 && o.status === 'PREPARED' ? o.prepared_at : o[s.at];
            return (
              <li key={s.label} className={`g-step ${state}`} aria-current={state === 'now' ? 'step' : undefined}>
                <span className="g-dot">{state === 'done' && <Icon name="check" size={14} strokeWidth={3} />}</span>
                <div className="g-step-row">
                  <Icon name={s.icon} size={24} strokeWidth={1.6} />
                  <div className="g-step-txt">
                    <b>{t(s.label)}</b>
                    <small>{state === 'now' ? t(`st_${o.status}`) : t(s.desc)}</small>
                  </div>
                  {state !== 'todo' && when && <time dateTime={when}>{clock(when)}</time>}
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className={`banner ${o.status === 'REJECTED' ? 'banner-warn' : 'banner-info'}`}>
          <Icon name="info" size={18} />{t(`st_${o.status}`)}{o.status_reason ? `: ${o.status_reason}` : ''}
        </p>
      )}
      <h4 className="g-items-title">{t('orderedItems', { n: count })}</h4>
      <ul className="g-oitems">
        {o.items.map((i) => {
          const src = imageFor(i.name);
          const opts = (i.options || []).map((x) => x.label).join(' · ');
          return (
            <li key={i.id} className="g-oitem">
              {src ? <img src={src} alt="" loading="lazy" /> : <span className="g-ph"><Icon name="utensils" size={20} /></span>}
              <div className="g-oitem-txt">
                <b>{i.name}</b>
                {opts && <small className="g-opts">{opts}</small>}
                {i.note && <small>{i.note}</small>}
              </div>
              <span className="g-qty">{t('qty', { n: i.qty })}</span>
              <span className="g-oitem-amt">{money(Number(i.unitPrice) * i.qty, cur)}</span>
            </li>
          );
        })}
      </ul>
      {o.customer_note && <p className="g-onote"><Icon name="chef" size={18} /><span><b>{t('kitchenNote')}:</b> {o.customer_note}</span></p>}
      <div className="g-total"><span>{t('orderTotal')}</span><strong>{money(o.subtotal, cur)}</strong></div>
      {o.status === 'PENDING' && <button type="button" className="btn btn-ghost btn-sm g-cancel" onClick={onCancel}>{t('cancelOrder')}</button>}
    </article>
  );
}

// Bottom sheet to pick spice level / portion / extras before adding a dish.
function OptionSheet({ item, cur, t, room, onClose, onAdd }) {
  const [picked, setPicked] = useState(() => Object.fromEntries(item.options.map((g) => [g.name, g.required && !g.multi ? [g.choices[0].label] : []])));
  const [qty, setQty] = useState(1);
  const toggle = (g, label) => setPicked((p) => {
    const cur2 = p[g.name] || [];
    if (!g.multi) return { ...p, [g.name]: cur2[0] === label && !g.required ? [] : [label] };
    return { ...p, [g.name]: cur2.includes(label) ? cur2.filter((x) => x !== label) : [...cur2, label] };
  });
  const options = item.options.flatMap((g) => (picked[g.name] || []).map((label) => ({ group: g.name, label })));
  const unit = Number(item.price) + optionExtra(item, options);
  const missing = item.options.some((g) => g.required && !(picked[g.name] || []).length);
  const max = Math.max(1, Math.min(50, room));
  const src = menuImageUrl(item);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet g-sheet opt-sheet" role="dialog" aria-modal="true" aria-labelledby="opt-title" onClick={(e) => e.stopPropagation()}>
        <div className="opt-head">
          {src && <img src={src} alt="" />}
          <div className="opt-title">
            <h2 id="opt-title"><span className={`veg ${item.is_veg ? 'v' : 'nv'}`} role="img" aria-label={item.is_veg ? 'Veg' : 'Non-veg'} />{item.name}</h2>
            <span className="opt-sub">{money(item.price, cur)}{item.stock_left != null && item.stock_left <= 5 ? ` · ${t('onlyLeft', { n: item.stock_left })}` : ''}</span>
          </div>
          <button type="button" className="icon-btn" aria-label={t('close')} onClick={onClose} autoFocus><Icon name="x" size={20} /></button>
        </div>
        {item.description && <p className="opt-desc">{item.description}</p>}
        {item.options.map((g) => (
          <fieldset key={g.name} className="opt-fs">
            <legend>{g.name} <span className={`opt-need ${g.required ? 'req' : ''}`}>{g.required ? t('required') : g.multi ? t('pickAny') : t('optional')}</span></legend>
            <div className="opt-choices">
              {g.choices.map((c) => {
                const on = (picked[g.name] || []).includes(c.label);
                return (
                  <button type="button" key={c.label} role={g.multi ? 'checkbox' : 'radio'} aria-checked={on} className={`opt-chip ${on ? 'on' : ''}`} onClick={() => toggle(g, c.label)}>
                    <span className={`opt-mark ${g.multi ? 'sq' : ''}`} />
                    <span className="opt-label">{c.label}</span>
                    {Number(c.price) !== 0 && <span className="opt-delta">{Number(c.price) > 0 ? '+' : '−'}{money(Math.abs(c.price), cur)}</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
        <div className="opt-foot">
          <div className="stepper">
            <button type="button" aria-label="One less" onClick={() => setQty((x) => Math.max(1, x - 1))}><Icon name="minus" size={18} /></button>
            <span>{qty}</span>
            <button type="button" aria-label="One more" disabled={qty >= max} onClick={() => setQty((x) => Math.min(max, x + 1))}><Icon name="plus" size={18} /></button>
          </div>
          <button type="button" className="btn btn-primary opt-add" disabled={missing || room <= 0} onClick={() => onAdd(options, qty)}>{t('addPrice', { price: money(unit * qty, cur) })}</button>
        </div>
      </div>
    </div>
  );
}

// Pay the exact bill with any UPI app, straight to the restaurant's UPI ID; the waiter confirms the money arrived.
function UpiPay({ tableNo, k, bill, cur, t, claimed, onClaim }) {
  const [upi, setUpi] = useState(null);
  const [showQr, setShowQr] = useState(false);
  useEffect(() => {
    api(`/public/tables/${tableNo}/upi?k=${encodeURIComponent(k)}`).then(setUpi).catch(() => setUpi(null));
  }, [tableNo, k, bill.total]);
  if (!upi) return null;
  const amount = `${cur}${Number(bill.total).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <section className="g-pay rise" aria-label="UPI">
      {claimed ? (
        <p className="banner banner-ok" role="status"><Icon name="clock" size={20} />{t('upiWaiting')}</p>
      ) : (
        <>
          <a className="btn btn-primary g-big" href={upi.link}><Icon name="mobile" size={24} /><span className="g-sep" aria-hidden="true" />{t('payUpi', { amount })}</a>
          <p className="g-hint">{t('payUpiHint')}</p>
          <button type="button" className="g-link" aria-expanded={showQr} onClick={() => setShowQr((x) => !x)}><Icon name="qr" size={17} />{showQr ? t('hideQr') : t('showQr')}</button>
          {showQr && (
            <div className="g-qr pop">
              <img src={upi.qr} alt={`UPI QR code for ${amount}`} width="210" height="210" />
              <small>{t('scanQr')} · {upi.upiId}</small>
            </div>
          )}
          <button type="button" className="btn btn-ghost g-big" onClick={onClaim}><Icon name="check" size={22} /><span className="g-sep" aria-hidden="true" />{t('paidUpi')}</button>
          <p className="g-hint">{t('orPayWaiter')}</p>
        </>
      )}
    </section>
  );
}

// The bill (a tax invoice): dishes served, taxes and the restaurant's registration details.
// Used on the guest's phone and in the waiter app. imageFor(name) adds dish photos.
const PAY_LABEL = { cash: 'Cash', upi: 'UPI', card: 'Card' };
export function BillView({ bill, orders, cur, taxPercent, details = {}, restaurantName, tableNo, waiterName, title, lead, imageFor }) {
  const lines = {};
  for (const o of orders.filter((x) => x.status === 'SERVED')) {
    for (const i of o.items) {
      const opts = (i.options || []).map((x) => x.label).join(', ');
      const key = `${i.name}|${opts}|${i.unitPrice}`;
      lines[key] = lines[key] || { name: i.name, opts, price: Number(i.unitPrice), qty: 0 };
      lines[key].qty += i.qty;
    }
  }
  const rows = Object.values(lines);
  const qtyTotal = rows.reduce((n, l) => n + l.qty, 0);
  const issued = new Date(bill.issued_at);
  const date = issued.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const time = issued.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
  const tax = Number(bill.tax);
  const discount = Number(bill.discount || 0);
  const extraOff = Number(bill.extra_discount || 0);
  const offerOff = Math.round((discount - extraOff) * 100) / 100;
  const gst = cur === '₹';
  const paid = bill.status === 'PAID';
  const name = details.restaurantName || restaurantName;
  const heading = title || name || 'Bill';
  // rounded to the whole rupee, the same total the printed bill shows
  const total = `${cur}${Math.round(Number(bill.total)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <article className="bill" aria-label={`Bill ${bill.bill_no}`}>
      <header className="bill-head">
        <div className="bill-title">
          <h2>{heading}</h2>
          <span className={`bill-stamp ${paid ? 'paid' : 'due'}`}>
            <Icon name={paid ? 'check' : 'clock'} size={15} strokeWidth={2.2} />
            {paid ? `Paid${bill.payment_split?.length ? ` · ${bill.payment_split.map((p) => PAY_LABEL[p.method] || p.method).join(' + ')}` : bill.payment_method ? ` · ${PAY_LABEL[bill.payment_method] || bill.payment_method}` : ''}` : 'Payment due'}
          </span>
        </div>
        {lead && <p className="bill-lead">{lead}</p>}
        <span className="dash" aria-hidden="true" />
      </header>
      <dl className="bill-meta">
        <div><dt>Bill no</dt><dd>{bill.bill_no}</dd></div>
        {tableNo != null && <div><dt>Table</dt><dd>{pad2(tableNo)}</dd></div>}
        <div><dt>Date</dt><dd>{date}</dd></div>
        <div><dt>Time</dt><dd>{time}</dd></div>
      </dl>
      <ul className="bill-lines">
        {rows.map((l, n) => {
          const src = imageFor?.(l.name);
          return (
            <li key={l.name + l.opts + l.price} style={{ '--d': `${n * 50 + 120}ms` }}>
              {imageFor && (src ? <img src={src} alt="" loading="lazy" /> : <span className="bill-ph"><Icon name="utensils" size={20} /></span>)}
              <div className="bill-line">
                <b>{l.name}</b>
                {l.opts && <small className="bill-opts">{l.opts}</small>}
                <small>{l.qty} × {money(l.price, cur)}</small>
              </div>
              <span className="bill-amt">{money(l.qty * l.price, cur)}</span>
            </li>
          );
        })}
      </ul>
      <div className="bill-sums">
        <div><span>Subtotal <small>({qtyTotal} item{qtyTotal === 1 ? '' : 's'})</small></span><span>{money(bill.subtotal, cur)}</span></div>
        {offerOff > 0 && <div className="bill-disc"><span>{bill.offer_text || 'Offer'}</span><span>−{money(offerOff, cur)}</span></div>}
        {extraOff > 0 && <div className="bill-disc"><span>Discount{bill.extra_kind === 'percent' ? ` ${+Number(bill.extra_value)}%` : ''}{bill.extra_note ? ` (${bill.extra_note})` : ''}</span><span>−{money(extraOff, cur)}</span></div>}
        <div><span>{gst ? 'GST' : 'Tax'}{taxPercent ? ` (${taxPercent}%)` : ''}</span><span>{money(tax, cur)}</span></div>
      </div>
      <div className="bill-total"><span>Total</span><strong>{total}</strong></div>
      {discount > 0 && <p className="bill-saved">You saved {money(discount, cur)}{bill.offer_text && offerOff > 0 ? ` with “${bill.offer_text}”` : ''}</p>}
      <footer className="bill-foot">
        <p className="bill-kind">Tax invoice{heading !== name && name ? ` · ${name}` : ''}</p>
        {details.address && <p>{details.address}</p>}
        {details.phone && <p>Phone: {details.phone}</p>}
        {(details.fssai || details.gstin) && (
          <p>{[details.fssai && `FSSAI: ${details.fssai}`, details.gstin && `GSTIN: ${details.gstin}`].filter(Boolean).join(' · ')}</p>
        )}
        {waiterName && <p>Served by {waiterName}</p>}
        <p className="bill-thanks"><span aria-hidden="true">😊</span> Thank you, visit again!</p>
      </footer>
    </article>
  );
}
