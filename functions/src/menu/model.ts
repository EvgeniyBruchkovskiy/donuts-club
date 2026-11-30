/**
 * QR menu data model. Two layers:
 *   - a cache of Poster (posterProducts, posterCategories) that only the sync writes;
 *   - our own presentation (menuSections, menuItems, tables, settings) that only the admin writes.
 * Money is always integer kopecks.
 */

export type Lang = "uk" | "en" | "ru";
/** Ukrainian is required wherever text is shown; other languages fall back to it. */
export type LocalizedText = { uk: string } & Partial<Record<Exclude<Lang, "uk">, string>>;

export interface SpotPrice {
  /** Kopecks. */
  price: number;
  visible: boolean;
}

export interface ModifierOption {
  /** dish_modification_id */
  id: number;
  name: string;
  /** Kopecks added to the price. */
  price: number;
}

/** A tech-card modification group (num_min/num_max from Poster). */
export interface ModifierGroup {
  id: number;
  name: string;
  min: number;
  max: number;
  options: ModifierOption[];
}

/** A Poster product modificator: a variant with its own full price per spot (ordered as `modificator_id`). */
export interface ProductVariant {
  id: number;
  name: string;
  spots: Record<string, SpotPrice>;
}

export interface PosterProduct {
  id: number;
  name: string;
  categoryId: number;
  kind: "product" | "dish";
  /** Hidden in every spot. */
  hidden: boolean;
  /** Gone from Poster's product list; kept so past orders and the admin can still show it. */
  deleted: boolean;
  /** Keyed by spot_id. */
  spots: Record<string, SpotPrice>;
  /** Original upload (up to ~1000 px, often a heavy PNG). */
  photo: string | null;
  /** Poster's own small copy (~300 px) for list thumbnails; missing in caches synced before it existed. */
  photoSmall?: string | null;
  sortOrder: number;
  weighted: boolean;
  variants: ProductVariant[];
  modifierGroups: ModifierGroup[];
}

export interface PosterCategory {
  id: number;
  name: string;
  parentId: number;
  hidden: boolean;
  deleted: boolean;
  sortOrder: number;
}

export interface PosterSpot {
  id: number;
  name: string;
  address: string;
}

export interface SectionSchedule {
  /** "HH:MM", Kyiv time; `to` is exclusive. */
  from: string;
  to: string;
  /** ISO weekdays 1 (Mon) … 7 (Sun); all days when absent. */
  days?: number[];
}

export interface MenuSection {
  id: string;
  title: LocalizedText;
  icon?: string;
  order: number;
  visible: boolean;
  schedule?: SectionSchedule;
  /** Created from this Poster category by «Розділи з категорій Poster»; a repeat import fills it again. */
  posterCategoryId?: number;
}

export const BADGES = ["new", "hit", "spicy", "vegan", "seasonal"] as const;
export type Badge = (typeof BADGES)[number];

export interface MenuPhoto {
  url: string;
  /** Smaller copy for list rows; absent when `url` is already small (our WebP uploads). */
  thumb?: string;
  /** Tiny base64 WebP shown blurred while the photo loads. */
  blur?: string;
}

/**
 * Our settings for a Poster product (doc id = Poster product id). Created by the sync as an
 * unplaced draft (`sectionId: null`), so nothing appears on the menu until the owner places it.
 */
export interface MenuItem {
  productId: number;
  sectionId: string | null;
  order: number;
  visible: boolean;
  soldOut: boolean;
  /** The owner chose not to place it; it leaves the «Нові з Poster» list. */
  dismissed: boolean;
  title?: Partial<LocalizedText>;
  description?: Partial<LocalizedText>;
  /** Our uploaded photo; without it the menu shows Poster's photo. */
  photo?: MenuPhoto;
  /** The owner hid Poster's photo and has no photo of their own. */
  noPosterPhoto?: boolean;
  badges: Badge[];
  /** "250 мл", "90 г". */
  portion?: string;
  upsell: number[];
  createdAt: Date;
}

export interface Table {
  id: string;
  name: string;
  spotId: number;
  /** Random, in the QR (`/t/{token}`); reissued if a sticker leaks. */
  token: string;
  active: boolean;
  createdAt: Date;
}

export type OrderStatus = "pending" | "sent" | "accepted" | "ready" | "done" | "rejected" | "failed";
export type OrderType = "here" | "takeaway";

export interface OrderLine {
  productId: number;
  variantId?: number;
  modifierIds: number[];
  count: number;
  /** Snapshot at order time: name with variant/modifiers, unit price in kopecks. */
  name: string;
  unitPrice: number;
}

export interface Order {
  id: string;
  idempotencyKey: string;
  spotId: number;
  tableId?: string;
  tableName?: string;
  type: OrderType;
  /** Digits, 380XXXXXXXXX. */
  phone: string;
  name?: string;
  comment?: string;
  lines: OrderLine[];
  /** Kopecks, computed on the server. */
  total: number;
  status: OrderStatus;
  posterOrderId?: number;
  posterTransactionId?: number;
  payment: { method: "till" } | { method: "online"; provider: string; invoiceId: string; pageUrl: string; paid: boolean; paidAt?: Date };
  /** Sends to Poster so far (the first one included). */
  attempts: number;
  /** A failed send is retried at this time; absent once we gave up. */
  nextAttemptAt?: Date;
  /** The last send timed out: Poster may have the order, so look for it before sending again. */
  uncertain?: boolean;
  lastError?: string;
  /** Last time Poster was asked for this order's status. */
  lastCheckedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface OpeningHours {
  /** ISO weekday 1…7 → "HH:MM"–"HH:MM"; a missing day means closed. */
  [day: string]: { open: string; close: string };
}

export interface MenuSettings {
  name: string;
  logoUrl?: string;
  accent: string;
  hours: OpeningHours;
  ordersEnabled: boolean;
  /** Spot that receives orders without a table and whose prices the menu shows. */
  spotId: number | null;
  texts: { greeting?: Partial<LocalizedText>; checkoutHint?: Partial<LocalizedText> };
}

export const DEFAULT_SETTINGS: MenuSettings = {
  name: "DONUTS CLUB",
  accent: "#FF4E93",
  hours: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), { open: d <= 5 ? "07:15" : "09:00", close: "21:00" }])),
  ordersEnabled: false,
  spotId: null,
  texts: {},
};

export type AdminRole = "owner" | "barista";

export interface AdminUser {
  login: string;
  /** scrypt$N$r$p$salt$hash. */
  passwordHash: string;
  role: AdminRole;
  createdAt: Date;
}
