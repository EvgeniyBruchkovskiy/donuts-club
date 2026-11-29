import type { CartLineInput, PublicItem, PublicSection } from "../../../functions/src/api/contract";
import { findItem, priceLine, type PricedLine } from "../../../functions/src/orders/pricing";
import { storage } from "./format";

export interface CartLine extends CartLineInput {
  key: string;
}

export interface PricedCartLine extends CartLine, PricedLine {
  item: PublicItem;
}

const KEY = "dc-menu-cart";

export function lineKey(l: Pick<CartLineInput, "productId" | "variantId" | "modifierIds">): string {
  return [l.productId, l.variantId ?? "", [...l.modifierIds].sort((a, b) => a - b).join(".")].join("|");
}

/** The guest's cart, kept in localStorage so a reload loses nothing. */
export class Cart {
  lines: CartLine[] = [];
  comment = "";
  private listeners = new Set<() => void>();

  constructor() {
    const saved = storage.get<{ lines?: CartLine[]; comment?: string; at?: number }>(KEY, {});
    // A cart forgotten overnight is more confusing than helpful.
    if (saved.at && Date.now() - saved.at < 12 * 3600_000) {
      this.lines = Array.isArray(saved.lines) ? saved.lines.filter((l) => l && typeof l.productId === "number" && l.count > 0) : [];
      this.comment = typeof saved.comment === "string" ? saved.comment : "";
    }
  }

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  private changed(): void {
    storage.set(KEY, this.lines.length || this.comment ? { lines: this.lines, comment: this.comment, at: Date.now() } : null);
    this.listeners.forEach((f) => f());
  }

  add(line: CartLineInput): void {
    const key = lineKey(line);
    const same = this.lines.find((l) => l.key === key);
    if (same) same.count = Math.min(20, same.count + line.count);
    else this.lines.push({ ...line, key });
    this.changed();
  }

  setCount(key: string, count: number): void {
    if (count <= 0) this.lines = this.lines.filter((l) => l.key !== key);
    else this.lines = this.lines.map((l) => (l.key === key ? { ...l, count: Math.min(20, count) } : l));
    this.changed();
  }

  remove(productId: number): void {
    this.lines = this.lines.filter((l) => l.productId !== productId);
    this.changed();
  }

  setComment(c: string): void {
    this.comment = c;
    this.changed();
  }

  clear(): void {
    this.lines = [];
    this.comment = "";
    this.changed();
  }

  /** Lines still on the menu with today's prices; the rest silently drop out. */
  priced(sections: PublicSection[]): PricedCartLine[] {
    const out: PricedCartLine[] = [];
    for (const l of this.lines) {
      const found = findItem(sections, l.productId);
      if (!found || found.item.soldOut) continue;
      const p = priceLine(found.item, l);
      if (typeof p === "string") continue;
      out.push({ ...l, ...p, item: found.item });
    }
    return out;
  }

  totals(sections: PublicSection[]): { count: number; total: number } {
    return this.priced(sections).reduce((s, l) => ({ count: s.count + l.count, total: s.total + l.unitPrice * l.count }), { count: 0, total: 0 });
  }
}
