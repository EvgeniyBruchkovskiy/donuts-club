import type { ModifierGroup, PosterCategory, PosterProduct, PosterSpot, ProductVariant, SpotPrice } from "../menu/model.js";
import type { PosterCategoryRecord, PosterDishModificationGroup, PosterProductModificator, PosterProductRecord, PosterProductSpot, PosterSpotRecord } from "./types.js";

/** Poster sends most numbers as strings; anything unparsable becomes `fallback`. */
function num(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

const flag = (v: unknown) => num(v) === 1;

/** Tech-card modification prices come in hryvnias (e.g. 99.99), unlike every other price. */
export function hryvniasToKopecks(v: unknown): number {
  return Math.round(num(v) * 100);
}

function mapSpots(spots: PosterProductSpot[] | undefined): Record<string, SpotPrice> {
  const out: Record<string, SpotPrice> = {};
  for (const s of spots ?? []) {
    const id = num(s.spot_id, -1);
    if (id < 0) continue;
    out[String(id)] = { price: Math.round(num(s.price)), visible: flag(s.visible) };
  }
  return out;
}

function mapVariants(mods: PosterProductModificator[] | undefined): ProductVariant[] {
  return (mods ?? [])
    .map((m) => ({ id: num(m.modificator_id, -1), name: String(m.modificator_name ?? "").trim(), spots: mapSpots(m.spots) }))
    .filter((m) => m.id > 0 && m.name);
}

function mapGroups(groups: PosterDishModificationGroup[] | undefined): ModifierGroup[] {
  return (groups ?? [])
    .filter((g) => !flag(g.is_deleted))
    .map((g) => {
      const options = [...(g.modifications ?? [])]
        .sort((a, b) => num(a.sort_order) - num(b.sort_order))
        .map((m) => ({ id: num(m.dish_modification_id, -1), name: String(m.name ?? "").trim(), price: hryvniasToKopecks(m.price) }))
        .filter((m) => m.id > 0 && m.name);
      const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
      const min = clamp(Math.floor(num(g.num_min)), 0, options.length);
      const max = clamp(Math.floor(num(g.num_max)) || options.length, Math.max(min, 1), Math.max(options.length, 1));
      return { id: num(g.dish_modification_group_id, -1), name: String(g.name ?? "").trim(), min, max, options };
    })
    .filter((g) => g.id > 0 && g.options.length > 0);
}

/** Poster gives photo paths like "/upload/…/product_1.jpg" (or "" when none). */
export function photoUrl(path: string | null | undefined, host: string): string | null {
  if (!path) return null;
  if (/^https?:\/\//.test(path)) return path;
  return host.replace(/\/$/, "") + (path.startsWith("/") ? path : `/${path}`);
}

/** Semi-finished goods (type 1) can't be sold, so they never reach the menu cache. */
export function mapProduct(r: PosterProductRecord, photoHost: string): PosterProduct | null {
  const id = num(r.product_id, -1);
  const type = num(r.type);
  if (id <= 0 || (type !== 2 && type !== 3)) return null;
  return {
    id,
    name: String(r.product_name ?? "").trim(),
    categoryId: num(r.menu_category_id),
    kind: type === 2 ? "dish" : "product",
    hidden: flag(r.hidden),
    deleted: false,
    spots: mapSpots(r.spots),
    photo: photoUrl(r.photo_origin || r.photo, photoHost),
    photoSmall: photoUrl(r.photo || r.photo_origin, photoHost),
    sortOrder: num(r.sort_order),
    weighted: flag(r.weight_flag),
    variants: mapVariants(r.modifications),
    modifierGroups: mapGroups(r.group_modifications),
  };
}

export function mapCategory(r: PosterCategoryRecord): PosterCategory | null {
  const id = num(r.category_id, -1);
  if (id < 0) return null;
  return {
    id,
    name: String(r.category_name ?? "").trim(),
    parentId: num(r.parent_category),
    hidden: flag(r.category_hidden),
    deleted: false,
    sortOrder: num(r.sort_order),
  };
}

export function mapSpot(r: PosterSpotRecord): PosterSpot | null {
  const id = num(r.spot_id, -1);
  if (id <= 0) return null;
  return { id, name: String(r.name ?? "").trim(), address: String(r.address ?? "").trim() };
}

/** Whether a guest can order the product in this spot (ignoring our own visibility settings). */
export function availableInSpot(p: PosterProduct, spotId: number): boolean {
  if (p.deleted || p.hidden) return false;
  const s = p.spots[String(spotId)];
  if (p.variants.length) return p.variants.some((v) => v.spots[String(spotId)]?.visible);
  return Boolean(s?.visible);
}

/** Kopecks for one unit before modifiers; null when the product or variant isn't sold in the spot. */
export function basePrice(p: PosterProduct, spotId: number, variantId?: number): number | null {
  if (p.variants.length) {
    const v = p.variants.find((x) => x.id === variantId);
    const s = v?.spots[String(spotId)];
    return s?.visible ? s.price : null;
  }
  if (variantId !== undefined) return null;
  const s = p.spots[String(spotId)];
  return s?.visible ? s.price : null;
}
