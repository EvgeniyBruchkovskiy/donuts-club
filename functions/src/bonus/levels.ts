import type { PosterApi, PosterClientRecord } from "../poster/types.js";

/**
 * Mirrors Poster → Маркетинг → Програми лояльності («від 2000 ₴ → Бонус 3%»). Poster keeps that rule
 * but never applies it (checked 2026-12-10: clients with 3 825 ₴ and 2 995 ₴ still in the 1% group
 * after new checks), so the move is made here. Only the web 1% group levels up: the discount group
 * «Нові клієнти» (Glovo lives there) and the test subscription group stay as they are.
 */
export const LEVEL_FROM_GROUP = 2; // «Нові клієнти бонуси», 1%
export const LEVEL_TO_GROUP = 3; // «Бонус 3%»
/** Poster's total_payed_sum, kopecks: money only, bonus payments excluded. */
export const LEVEL_UP_KOP = 200_000;

export interface LevelDeps {
  poster: Pick<PosterApi, "findClientsByGroup" | "setClientGroup">;
  log: (level: "info" | "warn" | "error", message: string, data: Record<string, unknown>) => void;
}

export function shouldLevelUp(c: PosterClientRecord): boolean {
  return c.delete !== "1" && Number(c.client_groups_id) === LEVEL_FROM_GROUP && (Number(c.total_payed_sum) || 0) >= LEVEL_UP_KOP;
}

/** Moves a qualifying client to the 3% group; returns the record as it is now. Never throws. */
export async function levelUp(c: PosterClientRecord, deps: LevelDeps): Promise<PosterClientRecord> {
  if (!shouldLevelUp(c)) return c;
  try {
    await deps.poster.setClientGroup(Number(c.client_id), LEVEL_TO_GROUP);
    deps.log("info", "client levelled up", { clientId: c.client_id, totalPaidKop: c.total_payed_sum, group: LEVEL_TO_GROUP });
    // Poster's group name and percent come back on the next read; until then show the level we know.
    return { ...c, client_groups_id: String(LEVEL_TO_GROUP), client_groups_name: "Бонус 3%", client_groups_discount: "3" };
  } catch (err) {
    deps.log("error", "level up failed", { clientId: c.client_id, error: err instanceof Error ? err.name : "unknown" });
    return c;
  }
}

export interface LevelReport {
  checked: number;
  moved: number;
  failed: number;
}

/** Scheduled sweep over the 1% group: everyone past the threshold moves to 3%. */
export async function runLevelUps(deps: LevelDeps): Promise<LevelReport> {
  const report: LevelReport = { checked: 0, moved: 0, failed: 0 };
  for (const c of await deps.poster.findClientsByGroup(LEVEL_FROM_GROUP)) {
    report.checked++;
    if (!shouldLevelUp(c)) continue;
    const after = await levelUp(c, deps);
    if (after === c) report.failed++;
    else report.moved++;
  }
  if (report.moved || report.failed) deps.log("info", "level ups run", { ...report });
  return report;
}
