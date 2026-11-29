import type { QrDeps } from "../api/deps.js";
import type { PublicMenu } from "../api/contract.js";
import { buildMenu, menuForSpot, type BuiltMenu } from "./publicMenu.js";

/** Per instance and per store: the built menu is read at most every few seconds. */
const memo = new WeakMap<object, { built: BuiltMenu; at: number }>();
const MEMO_MS = 10_000;

export function forgetBuiltMenu(deps: Pick<QrDeps, "store">): void {
  memo.delete(deps.store);
}

export async function rebuildMenu(deps: Pick<QrDeps, "store" | "now">): Promise<BuiltMenu> {
  // Stamped before reading: an edit that lands while we read stays newer than the result.
  const started = deps.now();
  const [sections, items, products, settings, index, tables] = await Promise.all([
    deps.store.listSections(),
    deps.store.listItems(),
    deps.store.listProducts(),
    deps.store.getSettings(),
    deps.store.getSyncIndex(),
    deps.store.listTables(),
  ]);
  const built = buildMenu({ sections, items, products, settings, spots: index.spots, tableSpots: tables.filter((t) => t.active).map((t) => t.spotId), now: started });
  await deps.store.savePublicMenu({ json: JSON.stringify(built), builtAt: new Date(built.builtAt) });
  memo.set(deps.store, { built, at: started.getTime() });
  return built;
}

/** The stored built menu, rebuilt when an edit or a sync marked it stale. */
export async function loadBuiltMenu(deps: Pick<QrDeps, "store" | "now">): Promise<BuiltMenu> {
  const now = deps.now().getTime();
  const m = memo.get(deps.store);
  if (m && now - m.at < MEMO_MS) return m.built;
  const doc = await deps.store.getPublicMenu();
  if (doc && (!doc.dirtyAt || doc.dirtyAt < doc.builtAt)) {
    const built = JSON.parse(doc.json) as BuiltMenu;
    memo.set(deps.store, { built, at: now });
    return built;
  }
  return rebuildMenu(deps);
}

export async function publicMenu(deps: Pick<QrDeps, "store" | "now">, tableToken?: string): Promise<PublicMenu | null> {
  const built = await loadBuiltMenu(deps);
  if (!tableToken) return menuForSpot(built, null);
  const table = await deps.store.getTableByToken(tableToken);
  if (!table || !table.active) return null;
  return menuForSpot(built, table.spotId, { name: table.name });
}
