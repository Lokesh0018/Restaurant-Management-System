import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { api, useSocket, useToasts, money, clock, ORDER_STEPS, menuImageUrl } from '../lib.js';
import { StatusPill, TablePill, Toasts, ItemsList, ConfirmDialog } from '../components.jsx';
import { Icon, Brand } from '../icons.jsx';
import { useLang, LANGS } from '../i18n.js';
import ThankYou from '../ThankYou.jsx';

// The cart is kept on the phone (per table) so it survives leaving the page and scanning again.
// It is cleared once the order is placed or the table closes, and forgotten after 3 hours.
// One cart line per dish + chosen options: key "12" or "12|Half|Hot" → { id, qty, note, options: [{ group, label }] }
const CART_TTL_MS = 3 * 60 * 60 * 1000;
function readSavedCart(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && Date.now() - saved.savedAt < CART_TTL_MS) {
      const cart = saved.cart || {};
      // carts saved before dish options existed were keyed by dish id only
      for (const [k, v] of Object.entries(cart)) if (v && v.id == null) cart[k] = { ...v, id: Number(k), options: [] };
      return cart;
    }
    localStorage.removeItem(key);
  } catch { /* private mode or bad data: start empty */ }
  return {};
}
const lineKey = (id, options = []) => (options.length ? `${id}|${options.map((o) => `${o.group}:${o.label}`).join('|')}` : String(id));
const optionExtra = (item, options = []) => options.reduce((n, o) => {
  const c = item.options?.find((g) => g.name === o.group)?.choices.find((x) => x.label === o.label);
  return n + Number(c?.price || 0);
}, 0);

export default function Customer({ tableNo, k }) {
  const { lang, setLang, t, cat } = useLang();
  const [info, setInfo] = useState({ restaurantName: '', currency: '₹', taxPercent: 0 });
  // Category buttons stay pinned under the header while the menu scrolls.
  const headRef = useRef(null);
  const chipSentinel = useRef(null);
  const [chipsStuck, setChipsStuck] = useState(false);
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
    const io = new IntersectionObserver(([e]) => setChipsStuck(!e.isIntersecting && e.boundingClientRect.top < 200),
      { rootMargin: `-${(headRef.current?.offsetHeight || 0) + 1}px 0px 0px 0px` });
    io.observe(el);
    return () => io.disconnect();
  });
  useEffect(() => {
    const onScroll = () => {
      const line = (headRef.current?.offsetHeight || 0) + 120;
      let cur = null;
      for (const sec of document.querySelectorAll('section[id^="cat-"]')) if (sec.getBoundingClientRect().top <= line) cur = Number(sec.id.slice(4));
      setActiveCat((p) => (p === cur ? p : cur));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    // keep the highlighted category button visible in the sideways-scrolling row
    const nav = document.querySelector('.cat-chips');
    const b = nav?.querySelector('button.on');
    if (nav && b) nav.scrollTo({ left: b.offsetLeft - (nav.clientWidth - b.offsetWidth) / 2, behavior: 'smooth' });
  }, [activeCat]);
  const [menu, setMenu] = useState([]);
  const [offers, setOffers] = useState([]);
  const [table, setTable] = useState(null);
  const cartKey = `rms.cart.${tableNo}`;
  const [cart, setCart] = useState(() => readSavedCart(cartKey));
  const restored = useRef(Object.values(cart).some((v) => v.qty > 0));
  const [tab, setTab] = useState('menu');
  const [showCart, setShowCart] = useState(false);
  const [picking, setPicking] = useState(null); // dish whose options sheet is open
  const [busy, setBusy] = useState(false);
  const [fatal, setFatal] = useState('');
  // ?thanks in the address shows the thank-you screen on a closed table (handy to preview it)
  const [thanks, setThanks] = useState(() => new URLSearchParams(window.location.search).has('thanks'));
  const { toasts, push, dismiss } = useToasts();
  const [ask, setAsk] = useState(null); // open "are you sure?" dialog
  const [query, setQuery] = useState('');
  const cur = info.currency;

  useEffect(() => {
    try {
      if (Object.values(cart).some((v) => v.qty > 0)) localStorage.setItem(cartKey, JSON.stringify({ cart, savedAt: Date.now() }));
      else localStorage.removeItem(cartKey);
    } catch { /* storage full / blocked: the cart still works, it just isn't saved */ }
  }, [cart, cartKey]);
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
      setThanks(true);
      setCart({});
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
  const featured = popular.find((i) => i.image_v) || popular[0];
  const credits = useMemo(() => items.filter((i) => i.image_v && i.image_credit), [items]);
  const cartLines = Object.entries(cart).filter(([, v]) => v.qty > 0)
    .map(([key, v]) => {
      const item = byId.get(Number(v.id));
      return item && { key, ...v, item, unit: Number(item.price) + optionExtra(item, v.options) };
    }).filter(Boolean);
  const cartCount = cartLines.reduce((n, l) => n + l.qty, 0);
  const cartTotal = cartLines.reduce((n, l) => n + l.qty * l.unit, 0);
  const qtyOf = (id) => cartLines.filter((l) => l.item.id === id).reduce((n, l) => n + l.qty, 0);
  const roomFor = (item, extra = 0) => (item.stock_left == null ? 50 : item.stock_left - qtyOf(item.id) + extra);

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
        body: { k, items: cartLines.map((l) => ({ menuItemId: l.item.id, qty: l.qty, note: l.note || undefined, options: l.options || [] })) },
      });
      setCart({});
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
    return <div className="cust"><div className="card center-msg"><h2>{fatal}</h2></div></div>;
  }

  if (thanks && status === 'INACTIVE') {
    return (
      <div className="cust">
        <ThankYou restaurantName={info.restaurantName} tableNo={tableNo} k={k} t={t} onNewOrder={() => { setThanks(false); setTab('menu'); }} />
      </div>
    );
  }

  const cardProps = { cur, t, canOrder, qtyOf, addDish, roomFor, setLineQty };
  return (
    <div className="cust">
      <header className="cust-head" ref={headRef}>
        <div>
          <div className="muted small">{t('welcome')}</div>
          <h1 className="sr-only">{info.restaurantName || 'Our restaurant'}</h1>
          <Brand name={info.restaurantName} tagline={info.tagline} className="brand-sm" />
        </div>
        <div className="right">
          <div className="row gap head-row">
            <label className="lang-pick" title={t('language')}>
              <Icon name="globe" size={15} />
              <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label={t('language')}>
                {LANGS.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </select>
            </label>
            <span className="table-chip">{t('table', { n: tableNo })}</span>
          </div>
          <TablePill status={status} label={t(`tb_${status}`)} />
          {table?.waiterName && <div className="small muted">{t('yourWaiter', { name: table.waiterName })}</div>}
        </div>
      </header>

      {status === 'BILL_REQUESTED' && !table?.bill && (
        <div className="banner banner-info"><Icon name="bill" size={18} /> {t('billRequested', { name: table.waiterName || t('yourWaiterName') })}</div>
      )}
      {status === 'PAID' && <div className="banner banner-ok"><Icon name="check" size={18} /> {t('paymentReceived')}</div>}

      <nav className="tabs">
        <button className={tab === 'menu' ? 'on' : ''} onClick={() => setTab('menu')}>{t('tabMenu')}</button>
        <button className={tab === 'orders' ? 'on' : ''} onClick={() => setTab('orders')}>{t('tabOrders')} {orders.length ? `(${orders.length})` : ''}</button>
        <button className={tab === 'bill' ? 'on' : ''} onClick={() => setTab('bill')}>{t('tabBill')}</button>
      </nav>

      {tab === 'menu' && (
        <main className="menu">
          {!canOrder && <p className="banner banner-warn">{t('orderingClosed')}</p>}

          <div className="search">
            <Icon name="search" size={19} />
            <input type="search" placeholder={t('search')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('search')} />
            {query && <button type="button" className="search-x" aria-label={t('clearSearch')} onClick={() => setQuery('')}><Icon name="x" size={16} /></button>}
          </div>

          {!q && offers.length > 0 && (
            <section className="offer-strip rise" aria-label={t('offersNow')}>
              {offers.map((o) => (
                <div key={o.id} className="offer-pill">
                  <span className="offer-ico"><Icon name="tag" size={18} /></span>
                  <span><b>{o.title}</b><small>{o.detail}</small></span>
                </div>
              ))}
            </section>
          )}

          {!q && featured && (
            <section className="hero rise">
              {menuImageUrl(featured) && <img className="hero-img" src={menuImageUrl(featured)} alt="" onLoad={(e) => e.currentTarget.classList.add('in')} />}
              <div className="hero-text">
                <span className="hero-kicker"><Icon name="flame" size={15} /> {featured.ordered > 0 ? t('mostLoved') : t('chefsPick')}</span>
                <h2>{featured.name}</h2>
                <p>{money(featured.price, cur)} · {t('heroLine')}</p>
                {featured.is_available && canOrder && roomFor(featured) > 0 && (
                  <button className="btn btn-primary hero-btn" onClick={() => addDish(featured)}>
                    {qtyOf(featured.id) ? t('addedN', { n: qtyOf(featured.id) }) : t('addToOrder')}
                  </button>
                )}
              </div>
            </section>
          )}

          {!q && (
            <>
              <div ref={chipSentinel} aria-hidden="true" />
              <nav className={`cat-chips rise${chipsStuck ? ' stuck' : ''}`} aria-label="Menu categories">
                {menu.map((c) => (
                  <button key={c.id} type="button" className={activeCat === c.id ? 'on' : ''} aria-current={activeCat === c.id ? 'true' : undefined}
                    onClick={() => document.getElementById(`cat-${c.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                    <span className="cat-ico"><Icon name={catIcon(c.name)} size={26} strokeWidth={1.7} /></span>{cat(c.name)}
                  </button>
                ))}
              </nav>
            </>
          )}

          {!q && popular.length > 0 && (
            <section className="menu-sec">
              <h2 className="sec-title"><Icon name="flame" size={20} /> {t('popular')}</h2>
              <div className="hscroll">
                {popular.map((i, n) => <FoodCard n={n} key={i.id} item={i} icon={catIcon(catName[i.category_id])} {...cardProps} />)}
              </div>
            </section>
          )}

          {shownMenu.map((c) => (
            <section key={c.id} id={`cat-${c.id}`} className="menu-sec">
              <h2 className="sec-title"><Icon name={catIcon(c.name)} size={20} /> {cat(c.name)} <span className="sec-count">{c.items.length}</span></h2>
              <div className="food-grid">
                {c.items.map((i, n) => <FoodCard n={n} key={i.id} item={i} icon={catIcon(c.name)} {...cardProps} />)}
              </div>
            </section>
          ))}
          {q && !shownMenu.length && <p className="muted center pad">{t('noMatch', { q: query.trim() })}</p>}
          {credits.length > 0 && (
            <details className="credits">
              <summary>{t('photoCredits')}</summary>
              <ul>{credits.map((i) => <li key={i.id}>{i.name}: {i.image_source ? <a href={i.image_source} target="_blank" rel="noopener noreferrer">{i.image_credit}</a> : i.image_credit}</li>)}</ul>
            </details>
          )}
          <div style={{ height: 90 }} />
        </main>
      )}

      {tab === 'orders' && (
        <main className="orders">
          {!orders.length && <p className="muted center">{t('noOrders')}</p>}
          {[...orders].reverse().map((o) => (
            <div key={o.id} className="card order-card">
              <div className="row between">
                <strong>{t('order', { n: o.order_no })}</strong>
                <span className="muted small">{clock(o.created_at)}</span>
              </div>
              <StatusPill status={o.status} label={t(`os_${o.status}`)} />
              <p className="muted small">{t(`st_${o.status}`)}</p>
              {ORDER_STEPS.includes(o.status) && (
                <div className="progress">
                  {ORDER_STEPS.map((s, i) => (
                    <div key={s} className={`step ${i <= ORDER_STEPS.indexOf(o.status) ? 'on' : ''}`} title={t(`os_${s}`)} />
                  ))}
                </div>
              )}
              <ItemsList items={o.items} />
              {o.status === 'PENDING' && (
                <button className="btn btn-ghost small" onClick={() => setAsk({
                  title: `${t('cancelOrder')} (#${o.order_no})?`,
                  items: o.items,
                  text: 'These items will not be made. This cannot be undone.',
                  keepLabel: 'No, keep my order',
                  confirmLabel: 'Yes, cancel this order',
                  onConfirm: () => { selfCancel.current = true; return action(`orders/${o.id}/cancel`, t('cancelled')); },
                })}>{t('cancelOrder')}</button>
              )}
            </div>
          ))}
          {orders.length > 0 && (
            <div className="cust-actions">
              <button className="btn btn-ghost" onClick={() => action('call-waiter', t('calledWaiter'))}>{t('callWaiter')}</button>
              {canOrder && <button className="btn btn-ghost" onClick={() => setTab('menu')}>{t('orderMore')}</button>}
              {['OPENED', 'ACTIVE'].includes(status) && billable && (
                <button className="btn btn-primary" onClick={() => action('request-bill', t('billRequestedOk'))}>{t('requestBill')}</button>
              )}
            </div>
          )}
        </main>
      )}

      {tab === 'bill' && (
        <main className="orders">
          {table?.bill ? (
            <>
              <BillView bill={table.bill} orders={orders} cur={cur} taxPercent={info.taxPercent} details={info} tableNo={tableNo} waiterName={table.waiterName} />
              {table.bill.status === 'ISSUED' && info.upi && (
                <UpiPay tableNo={tableNo} k={k} bill={table.bill} cur={cur} t={t} claimed={!!table.upiClaimedAt}
                  onClaim={() => action('upi-paid', t('upiWaiting'))} />
              )}
            </>
          ) : (
            <div className="card center-msg">
              <p className="muted">{status === 'BILL_REQUESTED' ? t('preparingBill') : t('tapRequestBill')}</p>
              {['OPENED', 'ACTIVE'].includes(status) && billable && (
                <button className="btn btn-primary" onClick={() => action('request-bill', t('billRequestedOk'))}>{t('requestBill')}</button>
              )}
            </div>
          )}
        </main>
      )}

      {tab === 'menu' && cartCount > 0 && (
        <div className="cartbar" onClick={() => setShowCart(true)}>
          <span className="cartbar-l"><span className="cartbar-n" key={cartCount}>{cartCount}</span> {cartCount > 1 ? t('itemsMany', { n: '' }).trim() : t('items', { n: '' }).trim()} · {money(cartTotal, cur)}</span>
          <strong className="cartbar-cta">{t('viewCart')}</strong>
        </div>
      )}

      {picking && <OptionSheet item={picking} cur={cur} t={t} room={roomFor(picking)} onClose={() => setPicking(null)}
        onAdd={(options, qty) => {
          const key = lineKey(picking.id, options);
          setLineQty(key, picking.id, (cart[key]?.qty || 0) + qty, options);
          setPicking(null);
        }} />}

      {showCart && (
        <div className="sheet-bg" onClick={() => setShowCart(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <h2>{t('yourOrder', { n: tableNo })}</h2>
            {cartLines.map((l) => (
              <div key={l.key} className="cart-line">
                <div className="row between gap">
                  {menuImageUrl(l.item) && <img className="cart-thumb" src={menuImageUrl(l.item)} alt="" />}
                  <span className="grow">
                    {l.item.name}
                    {l.options?.length > 0 && <span className="cart-opts">{l.options.map((o) => o.label).join(' · ')}</span>}
                  </span>
                  <div className="stepper sm">
                    <button type="button" aria-label={`One less ${l.item.name}`} onClick={() => setLineQty(l.key, l.item.id, l.qty - 1, l.options)}>−</button>
                    <span>{l.qty}</span>
                    <button type="button" aria-label={`One more ${l.item.name}`} disabled={roomFor(l.item) <= 0} onClick={() => setLineQty(l.key, l.item.id, l.qty + 1, l.options)}>+</button>
                  </div>
                  <span className="cart-amt">{money(l.qty * l.unit, cur)}</span>
                </div>
                <input placeholder={t('noteKitchen')} value={l.note || ''}
                  onChange={(e) => setCart((c) => ({ ...c, [l.key]: { ...c[l.key], note: e.target.value } }))} />
              </div>
            ))}
            <div className="row between total"><span>{t('total')}</span><strong>{money(cartTotal, cur)}</strong></div>
            <p className="muted small">{t('waiterConfirms')}</p>
            <button className="btn btn-primary btn-lg" disabled={busy || !cartLines.length} onClick={placeOrder}>{busy ? t('sending') : t('placeOrder')}</button>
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

function FoodCard({ item: i, cur, t, canOrder, qtyOf, addDish, roomFor, setLineQty, icon, n = 0 }) {
  const src = menuImageUrl(i);
  const qty = qtyOf(i.id);
  const hasOptions = i.options?.length > 0;
  const low = i.is_available && i.stock_left != null && i.stock_left <= 5;
  return (
    <article className={`food rise ${i.is_available ? '' : 'soldout'}`} style={{ '--d': `${Math.min(n, 8) * 45}ms` }}>
      <div className="food-img">
        {src
          ? <img src={src} alt={i.name} loading="lazy" decoding="async" onLoad={(e) => e.currentTarget.classList.add('in')} />
          : <span className="food-ph"><Icon name={icon} size={40} strokeWidth={1.5} /></span>}
        <span className={`food-veg veg ${i.is_veg ? 'v' : 'nv'}`} title={i.is_veg ? 'Veg' : 'Non-veg'} />
        {!i.is_available && <span className="food-sold">{t('soldOut')}</span>}
        {low && <span className="food-left">{t('onlyLeft', { n: i.stock_left })}</span>}
      </div>
      <div className="food-body">
        <h3>{i.name}</h3>
        {i.description && <p className="food-desc">{i.description}</p>}
        {hasOptions && <span className="food-custom">{qty ? t('inCart', { n: qty }) : t('customisable')}</span>}
        <div className="food-foot">
          <span className="food-price">{money(i.price, cur)}</span>
          {i.is_available && canOrder && (hasOptions || qty === 0
            ? <button type="button" className="food-add" disabled={roomFor(i) <= 0} aria-label={`${t('add')} ${i.name}`} onClick={() => addDish(i)}>{t('add')}</button>
            : (
              <div className="stepper sm pop">
                <button type="button" aria-label={`One less ${i.name}`} onClick={() => setLineQty(String(i.id), i.id, qty - 1)}>−</button>
                <span>{qty}</span>
                <button type="button" aria-label={`One more ${i.name}`} disabled={roomFor(i) <= 0} onClick={() => setLineQty(String(i.id), i.id, qty + 1)}>+</button>
              </div>
            ))}
        </div>
      </div>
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
      <div className="sheet opt-sheet" role="dialog" aria-modal="true" aria-labelledby="opt-title" onClick={(e) => e.stopPropagation()}>
        <div className="opt-head">
          {src && <img src={src} alt="" />}
          <div>
            <h2 id="opt-title">{item.name}</h2>
            <div className="muted small">{money(item.price, cur)}{item.stock_left != null && item.stock_left <= 5 ? ` · ${t('onlyLeft', { n: item.stock_left })}` : ''}</div>
          </div>
        </div>
        {item.options.map((g) => (
          <fieldset key={g.name} className="opt-fs">
            <legend>{g.name} <span className={`opt-need ${g.required ? 'req' : ''}`}>{g.required ? t('required') : g.multi ? t('pickAny') : t('optional')}</span></legend>
            <div className="opt-choices">
              {g.choices.map((c) => {
                const on = (picked[g.name] || []).includes(c.label);
                return (
                  <button type="button" key={c.label} role={g.multi ? 'checkbox' : 'radio'} aria-checked={on} className={`opt-chip ${on ? 'on' : ''}`} onClick={() => toggle(g, c.label)}>
                    <span className={`opt-mark ${g.multi ? 'sq' : ''}`} />
                    <span className="grow">{c.label}</span>
                    {Number(c.price) !== 0 && <span className="opt-delta">{Number(c.price) > 0 ? '+' : '−'}{money(Math.abs(c.price), cur)}</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
        <div className="row between gap opt-foot">
          <div className="stepper">
            <button type="button" aria-label="One less" onClick={() => setQty((x) => Math.max(1, x - 1))}>−</button>
            <span>{qty}</span>
            <button type="button" aria-label="One more" disabled={qty >= max} onClick={() => setQty((x) => Math.min(max, x + 1))}>+</button>
          </div>
          <button className="btn btn-primary grow" disabled={missing || room <= 0} onClick={() => onAdd(options, qty)}>{t('addPrice', { price: money(unit * qty, cur) })}</button>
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
    <section className="card upi-card rise">
      {claimed ? (
        <div className="upi-wait"><Icon name="clock" size={22} /><p>{t('upiWaiting')}</p></div>
      ) : (
        <>
          <a className="btn btn-primary btn-lg upi-btn" href={upi.link}>{t('payUpi', { amount })}</a>
          <p className="muted small center">{t('payUpiHint')}</p>
          <button type="button" className="link small" onClick={() => setShowQr((x) => !x)}>{showQr ? t('hideQr') : t('showQr')}</button>
          {showQr && (
            <div className="upi-qr pop">
              <img src={upi.qr} alt={`UPI QR code for ${amount}`} />
              <div className="small muted">{t('scanQr')} · {upi.upiId}</div>
            </div>
          )}
          <button className="btn btn-ghost upi-done" onClick={onClaim}>{t('paidUpi')}</button>
          <p className="muted small center">{t('orPayWaiter')}</p>
        </>
      )}
    </section>
  );
}

// The bill, laid out like a printed restaurant receipt (tax invoice).
export function BillView({ bill, orders, cur, taxPercent, details = {}, restaurantName, tableNo, waiterName }) {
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
  const amt = (n) => Number(n).toFixed(2);
  const issued = new Date(bill.issued_at);
  const date = issued.toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '.');
  const time = issued.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
  // In India restaurant GST is split half central (CGST), half state (SGST).
  const tax = Number(bill.tax);
  const discount = Number(bill.discount || 0);
  const gst = cur === '₹';
  const half = Math.round((tax / 2) * 100) / 100;
  const paid = bill.status === 'PAID';
  const name = details.restaurantName || restaurantName;
  return (
    <div className="receipt-wrap">
      <div className="receipt-slot" aria-hidden="true" />
      <article className="receipt" aria-label={`Bill ${bill.bill_no}`}>
        <header className="rc-head">
          <h2>{name || 'Our restaurant'}</h2>
          {details.tagline && <p className="rc-addr">{details.tagline}</p>}
          {details.address && <p className="rc-addr">{details.address}</p>}
          {details.phone && <p className="rc-addr">Phone: {details.phone}</p>}
          {(details.fssai || details.gstin) && (
            <p className="rc-addr">{[details.fssai && `FSSAI: ${details.fssai}`, details.gstin && `GSTIN: ${details.gstin}`].filter(Boolean).join('  ')}</p>
          )}
          <span className="rc-kind">Tax Invoice</span>
        </header>
        <dl className="rc-meta">
          <div><dt>Bill No</dt><dd>{bill.bill_no}</dd></div>
          <div><dt>Date</dt><dd>{date}</dd></div>
          {tableNo != null && <div><dt>Table No</dt><dd>{tableNo}</dd></div>}
          <div><dt>Time</dt><dd>{time}</dd></div>
        </dl>
        <table className="rc-items">
          <thead><tr><th>Item(s)</th><th>Qty</th><th>Rate</th><th>Amt</th></tr></thead>
          <tbody>
            {rows.map((l, n) => (
              <tr key={l.name + l.opts + l.price} style={{ '--d': `${n * 60 + 500}ms` }}>
                <td>{l.name}{l.opts && <span className="rc-opts">{l.opts}</span>}</td><td>{l.qty}</td><td>{amt(l.price)}</td><td>{amt(l.qty * l.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="rc-sums">
          <div><span>Total <small>({qtyTotal} item{qtyTotal === 1 ? '' : 's'})</small></span><span>{amt(bill.subtotal)}</span></div>
          {discount > 0 && <div className="rc-disc"><span>{bill.offer_text || 'Offer'}</span><span>−{amt(discount)}</span></div>}
          {gst && tax > 0 ? (<>
            <div><span>{taxPercent / 2}% CGST</span><span>{amt(half)}</span></div>
            <div><span>{taxPercent / 2}% SGST</span><span>{amt(tax - half)}</span></div>
          </>) : <div><span>Tax {taxPercent ? `(${taxPercent}%)` : ''}</span><span>{amt(tax)}</span></div>}
        </div>
        <div className="rc-net"><span>Net Amount</span><strong>{cur}{Number(bill.total).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
        {discount > 0 && <p className="rc-saved">You saved {cur}{amt(discount)} with "{bill.offer_text}"</p>}
        <div className={`rc-stamp ${paid ? 'is-paid' : 'is-due'}`}>{paid ? `Paid · ${bill.payment_method || ''}` : 'Payment due'}</div>
        <footer className="rc-foot">
          <p className="rc-thanks">Thank you – Visit Again</p>
          {waiterName && <p>Served by {waiterName}</p>}
        </footer>
      </article>
    </div>
  );
}
