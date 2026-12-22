// Icons come from Lucide (lucide.dev, ISC licence): a hand-drawn, open-source icon set.
import {
  ReceiptText, Timer, IndianRupee, Armchair, Users, ClipboardList, Bell, CircleCheck, CircleUserRound, FileText, Utensils, UtensilsCrossed,
  ChefHat, Flame, Search, ShoppingBag, HandPlatter, Plus, Minus, Monitor, ChartColumn, Soup, Salad, Drumstick, CookingPot, Croissant, CupSoda,
  IceCreamCone, Coffee, Cake, Leaf, X, LogOut, QrCode, ConciergeBell, Sparkles, ArrowRight, Check, Clock, Trash2, ImagePlus, Star, BellRing,
  Receipt, Hourglass, Pencil, LayoutDashboard, Wheat, Globe, Tag, Printer, Package,
} from 'lucide-react';

const MAP = {
  globe: Globe, tag: Tag, printer: Printer, stock: Package,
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

// The colourful cube logo from the admin mockup.
export function Logo({ size = 40 }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id="lg-a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#5eead4" /><stop offset="1" stopColor="#3b82f6" /></linearGradient>
        <linearGradient id="lg-b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f472b6" /><stop offset="1" stopColor="#a855f7" /></linearGradient>
        <linearGradient id="lg-c" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fdba74" /><stop offset="1" stopColor="#f43f5e" /></linearGradient>
      </defs>
      <path d="M24 4 41 13.5 24 23 7 13.5Z" fill="url(#lg-c)" />
      <path d="M7 13.5 24 23v21L7 34.5Z" fill="url(#lg-a)" />
      <path d="M41 13.5 24 23v21l17-9.5Z" fill="url(#lg-b)" />
      <path d="M24 23v21" stroke="rgba(255,255,255,.35)" strokeWidth="1" />
    </svg>
  );
}
