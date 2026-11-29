import type { PublicItem, PublicMenu, PublicSection } from "../../../functions/src/api/contract";
import { sectionShown } from "../../../functions/src/menu/time";
import { Cart } from "./cart";

export const state = {
  menu: null as PublicMenu | null,
  tableToken: undefined as string | undefined,
  cart: new Cart(),
  query: "",
};

/** Sections the guest sees right now (scheduled ones only in their window). */
export function visibleSections(): PublicSection[] {
  const now = new Date();
  return (state.menu?.sections ?? []).filter((s) => sectionShown(s.schedule, now));
}

export function itemById(id: number): PublicItem | null {
  for (const s of state.menu?.sections ?? []) {
    const i = s.items.find((x) => x.id === id);
    if (i) return i;
  }
  return null;
}

/** Whether "+" can add the item straight away (nothing to choose). */
export function quickAdd(item: PublicItem): boolean {
  return item.variants.length === 0 && item.groups.every((g) => g.min === 0);
}

export const GUEST_KEY = "dc-menu-guest";
export const LAST_KEY = "dc-menu-last";
export const PENDING_KEY = "dc-menu-pending-key";

export interface Guest {
  phone: string;
  name: string;
  type: "here" | "takeaway";
}

export interface LastOrder {
  id: string;
  at: number;
  lines: { productId: number; variantId?: number; modifierIds: number[]; count: number }[];
}
