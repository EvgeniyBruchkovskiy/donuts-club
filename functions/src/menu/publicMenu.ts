import type { PublicItem, PublicMenu, PublicSection, PublicSettings } from "../api/contract.js";
import { availableInSpot, basePrice } from "../poster/menuMapping.js";
import type { MenuItem, MenuPhoto, MenuSection, MenuSettings, PosterProduct, PosterSpot } from "./model.js";

/** Stored built menu: one section list per spot that a table or the default uses. */
export interface BuiltMenu {
  builtAt: string;
  settings: PublicSettings;
  defaultSpotId: number | null;
  bySpot: Record<string, PublicSection[]>;
}

export function publicSettings(s: MenuSettings): PublicSettings {
  return { name: s.name, ...(s.logoUrl ? { logoUrl: s.logoUrl } : {}), accent: s.accent, hours: s.hours, ordersEnabled: s.ordersEnabled, texts: s.texts };
}

/** The settings' spot, or the only spot Poster has. */
export function defaultSpot(settings: MenuSettings, spots: PosterSpot[]): number | null {
  if (settings.spotId) return settings.spotId;
  return spots.length === 1 ? spots[0].id : null;
}

/** Our photo first; otherwise Poster's, small copy for rows and the original for the product sheet. */
export function itemPhoto(item: MenuItem, p: PosterProduct): MenuPhoto | null {
  if (item.photo) return item.photo;
  if (item.noPosterPhoto || !p.photo) return null;
  return p.photoSmall && p.photoSmall !== p.photo ? { url: p.photo, thumb: p.photoSmall } : { url: p.photo };
}

function publicItem(item: MenuItem, p: PosterProduct, spotId: number): PublicItem | null {
  if (!availableInSpot(p, spotId)) return null;
  const variants = p.variants
    .map((v) => ({ id: v.id, name: v.name, price: basePrice(p, spotId, v.id) }))
    .filter((v): v is { id: number; name: string; price: number } => v.price !== null);
  const price = p.variants.length ? Math.min(...variants.map((v) => v.price)) : basePrice(p, spotId);
  if (price === null || !Number.isFinite(price)) return null;
  const photo = itemPhoto(item, p);
  return {
    id: p.id,
    name: { ...item.title, uk: item.title?.uk?.trim() || p.name },
    ...(item.description && Object.values(item.description).some(Boolean) ? { description: item.description } : {}),
    ...(photo ? { photo } : {}),
    badges: item.badges,
    ...(item.portion ? { portion: item.portion } : {}),
    price,
    soldOut: item.soldOut,
    variants,
    groups: p.modifierGroups,
    upsell: item.upsell,
  };
}

/** Only placed, visible items of visible sections that Poster sells in the spot; upsell trimmed to those. */
export function buildSections(sections: MenuSection[], items: MenuItem[], products: Map<number, PosterProduct>, spotId: number): PublicSection[] {
  const visible = sections.filter((s) => s.visible).sort((a, b) => a.order - b.order);
  const out: PublicSection[] = visible.map((s) => ({
    id: s.id,
    title: s.title,
    ...(s.icon ? { icon: s.icon } : {}),
    ...(s.schedule ? { schedule: s.schedule } : {}),
    items: items
      .filter((i) => i.sectionId === s.id && i.visible && !i.dismissed)
      .sort((a, b) => a.order - b.order || a.productId - b.productId)
      .map((i) => {
        const p = products.get(i.productId);
        return p ? publicItem(i, p, spotId) : null;
      })
      .filter((i): i is PublicItem => i !== null),
  }));
  const orderable = new Set(out.flatMap((s) => s.items.filter((i) => !i.soldOut).map((i) => i.id)));
  for (const s of out) for (const i of s.items) i.upsell = i.upsell.filter((id) => id !== i.id && orderable.has(id)).slice(0, 3);
  return out.filter((s) => s.items.length > 0);
}

export function buildMenu(input: {
  sections: MenuSection[];
  items: MenuItem[];
  products: PosterProduct[];
  settings: MenuSettings;
  spots: PosterSpot[];
  tableSpots: number[];
  now: Date;
}): BuiltMenu {
  const products = new Map(input.products.map((p) => [p.id, p]));
  const def = defaultSpot(input.settings, input.spots);
  const spotIds = [...new Set([...(def ? [def] : []), ...input.tableSpots])];
  return {
    builtAt: input.now.toISOString(),
    settings: publicSettings(input.settings),
    defaultSpotId: def,
    bySpot: Object.fromEntries(spotIds.map((id) => [String(id), buildSections(input.sections, input.items, products, id)])),
  };
}

export function menuForSpot(built: BuiltMenu, spotId: number | null, table?: { name: string }): PublicMenu {
  const spot = spotId ?? built.defaultSpotId;
  return {
    builtAt: built.builtAt,
    settings: built.settings,
    spotId: spot,
    sections: spot !== null ? (built.bySpot[String(spot)] ?? []) : [],
    ...(table ? { table } : {}),
  };
}
