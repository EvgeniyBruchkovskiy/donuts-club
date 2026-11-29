import type { AdminRole, AdminUser, MenuItem, MenuSection, MenuSettings, Order, OrderStatus, PosterCategory, PosterProduct, Table } from "../menu/model.js";
import type { MenuSyncStore } from "../menu/sync.js";

export interface AdminSession {
  login: string;
  role: AdminRole;
  expiresAt: Date;
}

export interface PublicMenuDoc {
  /** JSON of PublicMenu (menu/publicMenu.ts). */
  json: string;
  builtAt: Date;
}

export interface OrderQuery {
  from: Date;
  to: Date;
  status?: OrderStatus;
  limit: number;
}

/** Everything the QR menu keeps: Firestore in prod, memory in tests and the local e2e server. */
export interface QrStore extends MenuSyncStore {
  listProducts(): Promise<PosterProduct[]>;
  listCategories(): Promise<PosterCategory[]>;

  listItems(): Promise<MenuItem[]>;
  getItem(productId: number): Promise<MenuItem | null>;
  saveItem(item: MenuItem): Promise<void>;
  /** Sets `order` (and `sectionId`) of many items at once. */
  saveItemOrder(updates: { productId: number; sectionId: string | null; order: number }[]): Promise<void>;

  listSections(): Promise<MenuSection[]>;
  saveSection(s: MenuSection): Promise<void>;
  deleteSection(id: string): Promise<void>;

  getSettings(): Promise<MenuSettings>;
  saveSettings(s: MenuSettings): Promise<void>;

  getPublicMenu(): Promise<(PublicMenuDoc & { dirtyAt: Date | null }) | null>;
  savePublicMenu(doc: PublicMenuDoc): Promise<void>;
  /** Anything the guest menu shows changed; the next read rebuilds it. */
  markMenuDirty(now: Date): Promise<void>;

  listTables(): Promise<Table[]>;
  getTable(id: string): Promise<Table | null>;
  getTableByToken(token: string): Promise<Table | null>;
  saveTable(t: Table): Promise<void>;
  deleteTable(id: string): Promise<void>;

  /** Creates the order unless one with its idempotency key exists; returns the stored one either way. */
  createOrderOnce(order: Order): Promise<{ order: Order; created: boolean }>;
  getOrder(id: string): Promise<Order | null>;
  saveOrder(order: Order): Promise<void>;
  listOrders(q: OrderQuery): Promise<Order[]>;
  /** Orders still moving (pending/sent/accepted/ready/failed) created after `since`. */
  listActiveOrders(since: Date): Promise<Order[]>;
  findOrderByPosterTransaction(transactionId: number): Promise<Order | null>;
  findOrderByPosterOrder(posterOrderId: number): Promise<Order | null>;

  getAdminUser(login: string): Promise<AdminUser | null>;
  saveAdminUser(u: AdminUser): Promise<void>;
  createSession(tokenHash: string, s: AdminSession): Promise<void>;
  getSession(tokenHash: string): Promise<AdminSession | null>;
  deleteSession(tokenHash: string): Promise<void>;

  /** Fixed-window counter; false once `limit` hits within `windowMs`. */
  hit(key: string, limit: number, windowMs: number, now: Date): Promise<boolean>;
}

export interface PhotoStore {
  put(name: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(name: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
}
