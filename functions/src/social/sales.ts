import { kyiv } from "./approval.js";

export interface SalesSource {
  request<T>(method: string, query?: Record<string, string | number>): Promise<T>;
}

interface ProductSale {
  product_id?: string;
  product_name?: string;
  category_id?: string;
  count?: string;
  num?: string;
  payed_sum?: string;
  product_sum?: string;
}

interface Category {
  category_id?: string;
  category_name?: string;
}

interface Tx {
  transaction_id?: string;
  date_close?: string;
  payed_sum?: string;
  payed_bonus?: string;
  payed_third_party?: string;
  service_mode?: string;
  print_fiscal?: string;
}

export interface ProductRow {
  name: string;
  category: string;
  yesterday: number;
  week: number;
  weeklyAvg4: number;
  trend: number | null;
  revenueWeek: number;
  isNew: boolean;
}

export interface SalesSummary {
  generatedAt: string;
  periods: { yesterday: string; week: string; fourWeeks: string };
  products: ProductRow[];
  rising: string[];
  falling: string[];
  newItems: string[];
  categories: { name: string; week: number; weeklyAvg4: number }[];
  hours: { hour: number; checksPerDay: number }[];
  weekdays: { weekday: string; checksPerDay: number }[];
  peakHours: number[];
  quietHours: number[];
  averageCheck: { week: number; fourWeeks: number };
  checks: { week: number; fourWeeks: number };
  glovo: { week: number; fourWeeks: number; note: string };
}

const DAY = 24 * 3600_000;
const WEEKDAYS = ["нд", "пн", "вт", "ср", "чт", "пт", "сб"];
const ymd = (t: Date) => {
  const k = kyiv(t);
  return `${k.y}${String(k.mo).padStart(2, "0")}${String(k.d).padStart(2, "0")}`;
};
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

async function productSales(src: SalesSource, from: Date, to: Date): Promise<Map<string, { name: string; category: string; count: number; revenue: number }>> {
  const rows = (await src.request<ProductSale[]>("dash.getProductsSales", { dateFrom: ymd(from), dateTo: ymd(to) })) ?? [];
  const out = new Map<string, { name: string; category: string; count: number; revenue: number }>();
  for (const r of rows) {
    const name = String(r.product_name ?? "").trim();
    if (!name) continue;
    const key = String(r.product_id ?? name);
    const prev = out.get(key) ?? { name, category: String(r.category_id ?? ""), count: 0, revenue: 0 };
    prev.count += num(r.count ?? r.num);
    prev.revenue += num(r.payed_sum ?? r.product_sum) / 100;
    out.set(key, prev);
  }
  return out;
}

async function transactions(src: SalesSource, from: Date, to: Date): Promise<Tx[]> {
  const out: Tx[] = [];
  const seen = new Set<string>();
  let cursor = from;
  while (cursor.getTime() <= to.getTime()) {
    const end = new Date(Math.min(cursor.getTime() + 6 * DAY, to.getTime()));
    const rows = (await src.request<Tx[]>("dash.getTransactions", { dateFrom: ymd(cursor), dateTo: ymd(end), status: 2, timezone: "client" })) ?? [];
    for (const r of rows) {
      const id = String(r.transaction_id ?? "");
      if (id && seen.has(id)) continue;
      seen.add(id);
      out.push(r);
    }
    cursor = new Date(end.getTime() + DAY);
  }
  return out.filter((t) => t.print_fiscal !== "2");
}

const isGlovo = (t: Tx) => num(t.payed_third_party) > 0 || t.service_mode === "3";
const paid = (t: Tx) => (num(t.payed_sum) + num(t.payed_bonus)) / 100;

export async function salesSummary(src: SalesSource, now: Date): Promise<SalesSummary> {
  const yesterday = new Date(now.getTime() - DAY);
  const weekFrom = new Date(now.getTime() - 7 * DAY);
  const fourFrom = new Date(now.getTime() - 28 * DAY);
  const prevFrom = new Date(now.getTime() - 56 * DAY);
  const prevTo = new Date(now.getTime() - 29 * DAY);

  const [y, w, f, prev, cats, txs] = await Promise.all([
    productSales(src, yesterday, yesterday),
    productSales(src, weekFrom, yesterday),
    productSales(src, fourFrom, yesterday),
    productSales(src, prevFrom, prevTo),
    src.request<Category[]>("menu.getCategories").catch(() => [] as Category[]),
    transactions(src, fourFrom, yesterday),
  ]);
  const catName = new Map((cats ?? []).map((c) => [String(c.category_id), String(c.category_name ?? "")]));

  const products: ProductRow[] = [...f.entries()]
    .map(([key, x]) => {
      const week = w.get(key)?.count ?? 0;
      const weeklyAvg4 = x.count / 4;
      return {
        name: x.name,
        category: catName.get(x.category) ?? "",
        yesterday: y.get(key)?.count ?? 0,
        week,
        weeklyAvg4: round(weeklyAvg4),
        trend: weeklyAvg4 >= 3 ? round(week / weeklyAvg4 - 1, 2) : null,
        revenueWeek: Math.round(w.get(key)?.revenue ?? 0),
        isNew: !prev.has(key),
      };
    })
    .sort((a, b) => b.week - a.week);

  const withTrend = products.filter((p) => p.trend !== null && !p.isNew);
  const rising = withTrend.filter((p) => p.trend! >= 0.2).sort((a, b) => b.trend! - a.trend!).slice(0, 8).map((p) => p.name);
  const falling = withTrend.filter((p) => p.trend! <= -0.2).sort((a, b) => a.trend! - b.trend!).slice(0, 8).map((p) => p.name);
  const newItems = products.filter((p) => p.isNew && p.week > 0).map((p) => p.name);

  const catAgg = new Map<string, { week: number; four: number }>();
  for (const p of products) {
    const c = catAgg.get(p.category || "—") ?? { week: 0, four: 0 };
    c.week += p.week;
    c.four += p.weeklyAvg4;
    catAgg.set(p.category || "—", c);
  }
  const categories = [...catAgg.entries()].map(([name, c]) => ({ name, week: c.week, weeklyAvg4: round(c.four) })).sort((a, b) => b.week - a.week);

  const hourCount = new Array(24).fill(0);
  const dayCount = new Array(7).fill(0);
  const weekTx: Tx[] = [];
  for (const t of txs) {
    const at = new Date(num(t.date_close));
    if (!at.getTime()) continue;
    const k = kyiv(at);
    hourCount[k.h]++;
    dayCount[new Date(Date.UTC(k.y, k.mo - 1, k.d)).getUTCDay()]++;
    if (at.getTime() >= weekFrom.getTime()) weekTx.push(t);
  }
  const hours = hourCount.map((c, hour) => ({ hour, checksPerDay: round(c / 28, 2) })).filter((h) => h.checksPerDay > 0);
  const ranked = [...hours].sort((a, b) => b.checksPerDay - a.checksPerDay);
  const avg = (list: Tx[]) => (list.length ? Math.round(list.reduce((s, t) => s + paid(t), 0) / list.length) : 0);

  return {
    generatedAt: now.toISOString(),
    periods: { yesterday: ymd(yesterday), week: `${ymd(weekFrom)}-${ymd(yesterday)}`, fourWeeks: `${ymd(fourFrom)}-${ymd(yesterday)}` },
    products: products.slice(0, 60),
    rising,
    falling,
    newItems,
    categories,
    hours,
    weekdays: dayCount.map((c, i) => ({ weekday: WEEKDAYS[i], checksPerDay: round(c / 4) })),
    peakHours: ranked.slice(0, 3).map((h) => h.hour).sort((a, b) => a - b),
    quietHours: ranked.filter((h) => h.checksPerDay >= 0.5).slice(-3).map((h) => h.hour).sort((a, b) => a - b),
    averageCheck: { week: avg(weekTx), fourWeeks: avg(txs) },
    checks: { week: weekTx.length, fourWeeks: txs.length },
    glovo: { week: weekTx.filter(isGlovo).length, fourWeeks: txs.filter(isGlovo).length, note: "чеки з оплатою третьою стороною або доставкою" },
  };
}
