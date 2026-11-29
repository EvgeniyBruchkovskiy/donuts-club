/**
 * The JSON the browser pages exchange with qrApi. Type-only: the web workspace imports it with
 * `import type`, so nothing here ships to the browser.
 */
import type { AdminRole, Badge, LocalizedText, MenuItem, MenuPhoto, MenuSection, MenuSettings, ModifierGroup, Order, OrderStatus, OrderType, PosterCategory, PosterProduct, PosterSpot, Table } from "../menu/model.js";

export type { AdminRole, Badge, LocalizedText, MenuItem, MenuPhoto, MenuSection, MenuSettings, ModifierGroup, OrderStatus, OrderType, PosterCategory, PosterProduct, PosterSpot, Table };

export interface PublicVariant {
  id: number;
  name: string;
  price: number;
}

export interface PublicItem {
  id: number;
  name: LocalizedText;
  description?: Partial<LocalizedText>;
  photo?: MenuPhoto;
  badges: Badge[];
  portion?: string;
  /** Kopecks; with variants, the cheapest variant. */
  price: number;
  soldOut: boolean;
  variants: PublicVariant[];
  groups: ModifierGroup[];
  upsell: number[];
}

export interface PublicSection {
  id: string;
  title: LocalizedText;
  icon?: string;
  schedule?: MenuSection["schedule"];
  items: PublicItem[];
}

export type PublicSettings = Pick<MenuSettings, "name" | "logoUrl" | "accent" | "hours" | "ordersEnabled" | "texts">;

export interface PublicMenu {
  builtAt: string;
  settings: PublicSettings;
  spotId: number | null;
  sections: PublicSection[];
  table?: { name: string };
  /** Online payment is switched on (PAYMENTS_ENABLED and a provider). */
  payOnline?: boolean;
}

export interface CartLineInput {
  productId: number;
  variantId?: number;
  modifierIds: number[];
  count: number;
}

export interface CreateOrderInput {
  idempotencyKey: string;
  tableToken?: string;
  type: OrderType;
  phone: string;
  name?: string;
  comment?: string;
  lines: CartLineInput[];
  /** Pay now (only when online payment is on). */
  payOnline?: boolean;
  appCheckToken?: string;
}

export interface PublicOrderLine {
  name: string;
  count: number;
  unitPrice: number;
}

export interface PublicOrder {
  id: string;
  code: string;
  status: OrderStatus;
  type: OrderType;
  tableName?: string;
  lines: PublicOrderLine[];
  total: number;
  createdAt: string;
  payment: { method: "till" | "online"; paid: boolean; pageUrl?: string };
  /** A failed send that the server is still retrying. */
  retrying: boolean;
}

export interface AdminMe {
  login: string;
  role: AdminRole;
}

export interface AdminMenuData {
  sections: MenuSection[];
  items: MenuItem[];
  products: PosterProduct[];
  categories: PosterCategory[];
  spots: PosterSpot[];
  settings: MenuSettings;
  sync: { lastSyncAt: string | null; lastError?: string; lastErrorAt?: string };
}

export type AdminOrder = Omit<Order, "createdAt" | "updatedAt" | "idempotencyKey"> & { code: string; createdAt: string; updatedAt: string };

export type AdminTable = Omit<Table, "createdAt"> & { createdAt: string; url: string };
