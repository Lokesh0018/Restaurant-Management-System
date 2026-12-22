// Icons come from Lucide (lucide.dev, ISC licence): a hand-drawn, open-source icon set.
import logoWide from './assets/logo.webp';
import logoMark from './assets/logo-mark.webp';
import {
  ReceiptText, Timer, IndianRupee, Armchair, Users, ClipboardList, Bell, CircleCheck, CircleUserRound, FileText, Utensils, UtensilsCrossed,
  ChefHat, Flame, Search, ShoppingBag, HandPlatter, Plus, Minus, Monitor, ChartColumn, Soup, Salad, Drumstick, CookingPot, Croissant, CupSoda,
  IceCreamCone, Coffee, Cake, Leaf, X, LogOut, QrCode, ConciergeBell, Sparkles, ArrowRight, Check, Clock, Trash2, ImagePlus, Star, BellRing,
  Receipt, Hourglass, Pencil, LayoutDashboard, Wheat, Globe, Tag, Printer, Package, Lock,
} from 'lucide-react';

const MAP = {
  globe: Globe, tag: Tag, printer: Printer, stock: Package, lock: Lock,
  receipt: ReceiptText, bill: Receipt, timer: Timer, rupee: IndianRupee, tables: Armchair, users: Users, clipboard: ClipboardList, bell: Bell,
  ring: BellRing, check: CircleCheck, tick: Check, user: CircleUserRound, file: FileText, utensils: Utensils, cross: UtensilsCrossed, chef: ChefHat,
  flame: Flame, search: Search, bag: ShoppingBag, serve: HandPlatter, plus: Plus, minus: Minus, monitor: Monitor, chart: ChartColumn, soup: Soup,
  salad: Salad, drumstick: Drumstick, pot: CookingPot, bread: Croissant, drink: CupSoda, icecream: IceCreamCone, coffee: Coffee, cake: Cake,
  leaf: Leaf, x: X, logout: LogOut, qr: QrCode, concierge: ConciergeBell, sparkles: Sparkles, arrow: ArrowRight, clock: Clock, trash: Trash2,
  photo: ImagePlus, star: Star, wait: Hourglass, edit: Pencil, dashboard: LayoutDashboard, wheat: Wheat,
};

export function Icon({ name, size = 22, className = '', title, strokeWidth = 1.9 }) {
  const C = MAP[name] || Utensils;
  return <C className={`ico ${className}`} size={size} strokeWidth={strokeWidth} aria-hidden={title ? undefined : true} aria-label={title} />;
}

// Euphoria Fine Dine emblem: gold chef's hat over crossed fork and spoon on a royal-blue badge.
/** The restaurant's emblem (fork and spoon in the ring), cut from the logo. Square. */
export function Logo({ size = 40, className = '' }) {
  return <img className={`logo ${className}`} src={logoMark} width={size} height={size} alt="" aria-hidden="true" decoding="async" />;
}

/** The full Euphoria Fine Dine logo, with the tagline under it when given. Its size is set by the wrapper class in CSS. */
export function Brand({ name, tagline, className = '' }) {
  return (
    <div className={`brand-mark ${className}`}>
      <img className="brand-logo" src={logoWide} width={1200} height={266} alt={name || 'Euphoria Fine Dine'} decoding="async" />
      {tagline && <span className="brand-tag">{String(tagline).replace(/ · /g, '\xa0· ')}</span>}
    </div>
  );
}
