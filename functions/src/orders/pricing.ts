import type { CartLineInput, PublicItem, PublicSection } from "../api/contract.js";

/** Pure and shared with the browser cart, so both always agree on what a line costs. */
export type LineProblem = "unknown_item" | "sold_out" | "variant_required" | "unknown_variant" | "unknown_modifier" | "group_min" | "group_max" | "bad_count";

export const MAX_COUNT = 20;
export const MAX_LINES = 30;

export function findItem(sections: PublicSection[], productId: number): { item: PublicItem; section: PublicSection } | null {
  for (const section of sections) {
    const item = section.items.find((i) => i.id === productId);
    if (item) return { item, section };
  }
  return null;
}

export interface PricedLine {
  unitPrice: number;
  /** "Капучино · 400 мл · Вівсяне молоко". */
  label: string;
  variantName?: string;
  modifierNames: string[];
}

export function priceLine(item: PublicItem, line: Pick<CartLineInput, "variantId" | "modifierIds">): PricedLine | LineProblem {
  let unit = item.price;
  let variantName: string | undefined;
  if (item.variants.length) {
    if (line.variantId === undefined) return "variant_required";
    const v = item.variants.find((x) => x.id === line.variantId);
    if (!v) return "unknown_variant";
    unit = v.price;
    variantName = v.name;
  } else if (line.variantId !== undefined) return "unknown_variant";

  const chosen = new Set(line.modifierIds);
  if (chosen.size !== line.modifierIds.length) return "unknown_modifier";
  const names: string[] = [];
  let matched = 0;
  for (const g of item.groups) {
    const picked = g.options.filter((o) => chosen.has(o.id));
    if (picked.length < g.min) return "group_min";
    if (picked.length > g.max) return "group_max";
    matched += picked.length;
    for (const o of picked) {
      unit += o.price;
      names.push(o.name);
    }
  }
  if (matched !== chosen.size) return "unknown_modifier";
  return { unitPrice: unit, label: [item.name.uk, variantName, ...names].filter(Boolean).join(" · "), ...(variantName ? { variantName } : {}), modifierNames: names };
}

/** Default choice for a fresh sheet: cheapest variant, and the first options of required groups. */
export function defaultChoice(item: PublicItem): { variantId?: number; modifierIds: number[] } {
  const v = item.variants.length ? [...item.variants].sort((a, b) => a.price - b.price)[0].id : undefined;
  const mods = item.groups.flatMap((g) => g.options.slice(0, g.min).map((o) => o.id));
  return { ...(v !== undefined ? { variantId: v } : {}), modifierIds: mods };
}
