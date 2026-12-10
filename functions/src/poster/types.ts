// Field names verified against dev.joinposter.com docs and real responses (2026-09-29).
// Poster returns numbers as strings. Money is in kopecks unless noted.

export interface PosterClientRecord {
  client_id: string;
  firstname: string;
  lastname: string;
  patronymic: string;
  discount_per: string;
  /** Kopecks. */
  bonus: string;
  /** Kopecks. */
  total_payed_sum: string;
  phone: string;
  /** Digits only, e.g. 380991234567. */
  phone_number: string;
  /** What the till's barcode/QR scanner matches when picking a client ("" when none). */
  card_number?: string;
  birthday: string;
  client_groups_id: string;
  client_groups_name: string;
  client_groups_discount: string;
  /** Group's birthday bonus in kopecks ("0" when the group has none). */
  birthday_bonus?: string;
  /** "1" bonus program, "2" discount program. */
  loyalty_type: string;
  delete?: string;
}

export interface PosterTransaction {
  transaction_id: string;
  /** Milliseconds since epoch, as a string. */
  date_close: string;
  status: string;
  client_id: string;
  sum: string;
  payed_sum: string;
  payed_bonus: string;
  payed_cert?: string;
  payed_ewallet?: string;
  payed_third_party?: string;
  /** "1" fiscalised, "2" a fiscal return was printed for it (verified 2026-09-30, check 20742). */
  print_fiscal?: string;
}

/** A line of a closed check (dash.getTransactionProducts; verified 2026-09-30). */
export interface PosterTransactionProduct {
  product_name: string;
  /** Chosen dish modifiers joined by ", " — e.g. "Молоко, Паперовий стакан 250 мл, Арабіка". */
  modificator_name?: string;
  /** Decimal string, e.g. "2.0000000"; kilograms when weight_flag is "1". */
  num: string;
  weight_flag?: string;
}

export interface CreateClientInput {
  client_name: string;
  client_groups_id_client: number;
  phone: string;
  card_number?: string;
  birthday?: string;
}

/** The subset of the Poster API the functions use — lets tests swap in a fake. */
export interface PosterApi {
  findClientsByPhone(phone: string): Promise<PosterClientRecord[]>;
  getClient(clientId: number): Promise<PosterClientRecord | null>;
  /** Clients whose birthday is `mmdd` (e.g. "0618"; verified: zero-padded, exact match). */
  findClientsByBirthday(mmdd: string): Promise<PosterClientRecord[]>;
  /** Every client of a group (clients.getClients?group_id, no paging). */
  findClientsByGroup(groupId: number): Promise<PosterClientRecord[]>;
  /** clients.updateClient with client_groups_id_client only — other fields stay as they are. */
  setClientGroup(clientId: number, groupId: number): Promise<void>;
  createClient(input: CreateClientInput): Promise<number>;
  setClientCardNumber(clientId: number, cardNumber: string): Promise<void>;
  /** `amountUah` in hryvnias (verified: +1 adds 100 kopecks). Returns the new balance in hryvnias. */
  changeClientBonus(clientId: number, amountUah: number): Promise<number>;
  getClientTransactions(clientId: number, dateFrom: string, dateTo: string): Promise<PosterTransaction[]>;
  /** Closed checks of every client for the Ymd range (Kyiv dates, inclusive). */
  getTransactions(dateFrom: string, dateTo: string): Promise<PosterTransaction[]>;
  getTransactionProducts(transactionId: string): Promise<PosterTransactionProduct[]>;
}

// ---------- Menu, spots, online orders (dev.joinposter.com docs, ru/web/menu, spots, incomingOrders) ----------
// Checked against the live account 2026-11-30 (scripts/poster-menu-shape.mjs): one spot (id 1), 277
// products of types 2/3, no product modificators, 107 tech cards with modification groups whose
// prices are whole hryvnias, num_max often 999, photos served from https://joinposter.com/upload/….

export interface PosterCategoryRecord {
  category_id: string;
  category_name: string;
  category_photo?: string | null;
  category_photo_origin?: string | null;
  parent_category: string;
  category_hidden: string;
  sort_order?: string;
  visible?: { spot_id: string | number; visible: string | number }[];
}

export interface PosterProductSpot {
  spot_id: string | number;
  /** Kopecks. */
  price: string | number;
  /** "0" hidden in this spot, "1" visible. */
  visible: string | number;
}

/** A tech-card modification: `price` is in hryvnias here, not kopecks. */
export interface PosterDishModification {
  dish_modification_id: string | number;
  name: string;
  price: string | number;
  sort_order?: string | number;
  photo_orig?: string | null;
  photo_large?: string | null;
  photo_small?: string | null;
}

export interface PosterDishModificationGroup {
  dish_modification_group_id: string | number;
  name: string;
  num_min: string | number;
  num_max: string | number;
  is_deleted?: string | number;
  modifications?: PosterDishModification[];
}

/** A product modificator (a sized/flavoured variant of a plain product), ordered by `modificator_id`. */
export interface PosterProductModificator {
  modificator_id: string | number;
  modificator_name: string;
  spots?: PosterProductSpot[];
}

export interface PosterProductRecord {
  product_id: string;
  product_name: string;
  menu_category_id: string;
  category_name?: string;
  /** "0" visible, "1" hidden everywhere. */
  hidden: string;
  /** "1" semi-finished, "2" tech card, "3" product. */
  type: string;
  photo?: string | null;
  photo_origin?: string | null;
  sort_order?: string;
  weight_flag?: string;
  unit?: string;
  spots?: PosterProductSpot[];
  group_modifications?: PosterDishModificationGroup[];
  modifications?: PosterProductModificator[];
}

/** spots.getSpots (not access.getSpots, whose fields are spot_name/spot_adress). */
export interface PosterSpotRecord {
  spot_id: string | number;
  name: string;
  address?: string;
}

export interface IncomingOrderProduct {
  product_id: number;
  count: number;
  modificator_id?: number;
  /** JSON string of `[{ m: dish_modification_id, a: amount }]`. */
  modification?: string;
}

export interface CreateIncomingOrderInput {
  spot_id: number;
  phone?: string;
  client_id?: number;
  first_name?: string;
  comment?: string;
  /** 1 in the café, 2 takeaway, 3 delivery. */
  service_mode?: 1 | 2 | 3;
  products: IncomingOrderProduct[];
  /** Only when paid online: type 1, sum in kopecks. */
  payment?: { type: 1; sum: number; currency: "UAH" };
}

export interface IncomingOrderRecord {
  incoming_order_id: string | number;
  spot_id: string | number;
  /** 0 new, 1 accepted, 7 rejected. */
  status: string | number;
  transaction_id: string | number | null;
  phone?: string | null;
  comment?: string | null;
  created_at?: string;
  updated_at?: string;
}

/** dash.getTransaction: "1" open, "2" closed, "3" deleted. */
export type TransactionState = "open" | "closed" | "deleted";

/** Menu, spots, online orders and their checks — what the QR menu needs from Poster. */
export interface PosterMenuApi {
  getCategories(): Promise<PosterCategoryRecord[]>;
  getProducts(): Promise<PosterProductRecord[]>;
  getSpots(): Promise<PosterSpotRecord[]>;
  createIncomingOrder(input: CreateIncomingOrderInput): Promise<IncomingOrderRecord>;
  getIncomingOrder(id: number): Promise<IncomingOrderRecord | null>;
  /** Online orders created in a "Y-m-d H:i:s" range (account time). */
  getIncomingOrders(dateFrom: string, dateTo: string): Promise<IncomingOrderRecord[]>;
  getTransactionState(transactionId: number): Promise<TransactionState | null>;
}
