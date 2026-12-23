// Icons come from Lucide (lucide.dev, ISC licence): a hand-drawn, open-source icon set.
import logoWide from './assets/logo.webp';
import logoMark from './assets/logo-mark.webp';
import {
  ReceiptText, Timer, IndianRupee, Armchair, Users, ClipboardList, Bell, CircleCheck, CircleUserRound, FileText, Utensils, UtensilsCrossed,
  ChefHat, Flame, Search, ShoppingBag, HandPlatter, Plus, Minus, Monitor, ChartColumn, Soup, Salad, Drumstick, CookingPot, Croissant, CupSoda,
  IceCreamCone, Coffee, Cake, Leaf, X, LogOut, QrCode, ConciergeBell, Sparkles, ArrowRight, Check, Clock, Trash2, ImagePlus, Star, BellRing,
  Receipt, Hourglass, Pencil, LayoutDashboard, Wheat, Globe, Tag, Printer, Package, Lock, Mail, Eye, EyeOff, ArrowLeft, CircleAlert, Crown, LogIn, User,
  Layers, ChevronDown, ChevronRight, Settings, CalendarDays, MapPin, Phone, Percent, SlidersHorizontal, ArrowUpDown, ClipboardCheck, ListChecks,
  Wallet, Banknote, CreditCard, Smartphone, PhoneCall, Info, Upload, Save, Store, Monitor as MonitorIcon, BellDot, Grid2x2, Boxes, Heart, Flag, RefreshCw, MessageSquareText, ShoppingCart
} from 'lucide-react';

const MAP = {
  globe: Globe, tag: Tag, printer: Printer, stock: Package, lock: Lock, mail: Mail, eye: Eye, eyeOff: EyeOff, back: ArrowLeft, alert: CircleAlert, crown: Crown, login: LogIn, person: User,
  receipt: ReceiptText, bill: Receipt, timer: Timer, rupee: IndianRupee, tables: Armchair, users: Users, clipboard: ClipboardList, bell: Bell,
  ring: BellRing, check: CircleCheck, tick: Check, user: CircleUserRound, file: FileText, utensils: Utensils, cross: UtensilsCrossed, chef: ChefHat,
  flame: Flame, search: Search, bag: ShoppingBag, serve: HandPlatter, plus: Plus, minus: Minus, monitor: Monitor, chart: ChartColumn, soup: Soup,
  salad: Salad, drumstick: Drumstick, pot: CookingPot, bread: Croissant, drink: CupSoda, icecream: IceCreamCone, coffee: Coffee, cake: Cake,
  leaf: Leaf, x: X, logout: LogOut, qr: QrCode, concierge: ConciergeBell, sparkles: Sparkles, arrow: ArrowRight, clock: Clock, trash: Trash2,
  photo: ImagePlus, star: Star, wait: Hourglass, edit: Pencil, dashboard: LayoutDashboard, wheat: Wheat,
  layers: Layers, down: ChevronDown, chevron: ChevronRight, settings: Settings, calendar: CalendarDays, pin: MapPin, phone: Phone, percent: Percent,
  sliders: SlidersHorizontal, sort: ArrowUpDown, clipCheck: ClipboardCheck, listCheck: ListChecks, wallet: Wallet, cash: Banknote, card: CreditCard,
  mobile: Smartphone, call: PhoneCall, info: Info, upload: Upload, save: Save, store: Store, screen: MonitorIcon, bellDot: BellDot, grid: Grid2x2,
  boxes: Boxes, heart: Heart, flag: Flag, refresh: RefreshCw, chat: MessageSquareText, cart: ShoppingCart,
};

export function Icon({ name, size = 22, className = '', title, strokeWidth = 1.9 }) {
  const C = MAP[name] || Utensils;
  return <C className={`ico ${className}`} size={size} strokeWidth={strokeWidth} aria-hidden={title ? undefined : true} aria-label={title} />;
}

/** The restaurant's emblem (fork and spoon in the ring), cut from the logo. Square. */
export function Logo({ size = 40, className = '' }) {
  return <img className={`logo ${className}`} src={logoMark} width={size} height={size} alt="" aria-hidden="true" decoding="async" />;
}

/** The full Euphoria Fine Dine logo, with the tagline under it when given. Its size is set by the wrapper class in CSS.
 *  `shine` sends one sweep of light across the logo artwork when it appears. */
export function Brand({ name, tagline, className = '', shine = false }) {
  const img = (
    <img className="brand-logo" src={logoWide} width={1200} height={266} alt={name || 'Euphoria Fine Dine'} decoding="async"
      onLoad={shine ? (e) => e.currentTarget.parentElement?.classList.add('lit') : undefined} />
  );
  return (
    <div className={`brand-mark ${className}`}>
      {shine ? <span className="brand-shine" style={{ '--logo-url': `url("${logoWide}")` }}>{img}</span> : img}
      {tagline && <span className="brand-tag">{String(tagline).replace(/ · /g, '\xa0· ')}</span>}
    </div>
  );
}

/** A dining table with two chairs (waiter table cards, home feature strip). */
export function TableIcon({ size = 20, className = '' }) {
  return (
    <svg className={`ico ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.5 8.5h11M8.5 8.5V19M15.5 8.5V19" /><path d="M3 5v14M3 13h3.2v6M21 5v14M21 13h-3.2v6" />
    </svg>
  );
}

// ---- A gold leaf sprig ornament (from ref/concepts) ----
const leaf = (x, y, a, l, w) => ({ d: `M0 0C${l * 0.3} ${-w} ${l * 0.72} ${-w} ${l} 0C${l * 0.72} ${w} ${l * 0.3} ${w} 0 0Z`, t: `translate(${x} ${y}) rotate(${a})` });
const LEAVES = [
  leaf(16.4, 51.4, -6, 16, 5.4), leaf(20.2, 46.8, -118, 15, 5.2), leaf(25.4, 39.8, -12, 15, 5.2), leaf(29.1, 34.8, -114, 14, 5),
  leaf(34.4, 27.7, -18, 13, 4.7), leaf(38.1, 23, -108, 12, 4.5), leaf(44.4, 15.4, -54, 12.5, 4.4),
];
/** The gold leaf sprig of the wordmark. Colour comes from CSS (currentColor). */
export function Sprig({ className = '' }) {
  return (
    <svg className={`sprig ${className}`} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path d="M10.5 60.5C19 47 28.5 32.5 46.5 12.5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
      {LEAVES.map((l) => <path key={l.t} d={l.d} transform={l.t} fill="currentColor" />)}
    </svg>
  );
}

/** "Euphoria" in the serif face with the sprig; the rest of the name (or the tagline) as the small letter-spaced line under it.
 *  layout: 'row' (sprig left of the name) or 'stack' (sprig above). sub: show the small line. */

