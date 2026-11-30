import type { QrDeps } from "../api/deps.js";
import { ApiError } from "../api/errors.js";
import { defaultSpot } from "../menu/publicMenu.js";
import { forgetBuiltMenu } from "../menu/service.js";
import { availableInSpot } from "../poster/menuMapping.js";
import type { PosCaller } from "../poster/posRequest.js";

export interface StopListItem {
  id: number;
  name: string;
  soldOut: boolean;
}

export interface StopListSection {
  id: string;
  title: string;
  icon?: string;
  items: StopListItem[];
}

/** What the barista sees on the terminal: the QR menu's sections and placed items, in menu order. */
export async function stopList(deps: Pick<QrDeps, "store">): Promise<{ sections: StopListSection[] }> {
  const [sections, items, products, settings, index] = await Promise.all([
    deps.store.listSections(),
    deps.store.listItems(),
    deps.store.listProducts(),
    deps.store.getSettings(),
    deps.store.getSyncIndex(),
  ]);
  const spotId = defaultSpot(settings, index.spots);
  // Only what guests can see: products the spot sells.
  const names = new Map(products.filter((p) => (spotId === null ? !p.deleted && !p.hidden : availableInSpot(p, spotId))).map((p) => [p.id, p.name]));
  return {
    sections: sections
      .filter((s) => s.visible)
      .sort((a, b) => a.order - b.order)
      .map((s) => ({
        id: s.id,
        title: s.title.uk,
        ...(s.icon ? { icon: s.icon } : {}),
        items: items
          .filter((i) => i.sectionId === s.id && i.visible && !i.dismissed && names.has(i.productId))
          .sort((a, b) => a.order - b.order || a.productId - b.productId)
          .map((i) => ({ id: i.productId, name: i.title?.uk?.trim() || names.get(i.productId)!, soldOut: i.soldOut })),
      }))
      .filter((s) => s.items.length > 0),
  };
}

/** «Немає в наявності» from the terminal: guests see it at once and can't order the item. */
export async function setSoldOut(productId: number, soldOut: boolean, caller: PosCaller, deps: QrDeps): Promise<StopListItem> {
  const item = await deps.store.getItem(productId);
  if (!item) throw new ApiError(404, "not_found");
  if (item.soldOut !== soldOut) {
    await deps.store.saveItem({ ...item, soldOut });
    await deps.store.markMenuDirty(deps.now());
    forgetBuiltMenu(deps);
    deps.log("info", "pos stop list", { productId, soldOut, spotId: caller.spotId, tabletId: caller.tabletId });
  }
  const p = (await deps.store.listProducts()).find((x) => x.id === productId);
  return { id: productId, name: item.title?.uk?.trim() || p?.name || `#${productId}`, soldOut };
}
