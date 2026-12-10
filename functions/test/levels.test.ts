import { describe, expect, it } from "vitest";
import { LEVEL_TO_GROUP, runLevelUps, shouldLevelUp } from "../src/bonus/levels.js";
import { getMyLoyalty } from "../src/loyalty.js";
import { PosterError } from "../src/poster/client.js";
import { client, makeDeps } from "./fakes.js";

describe("shouldLevelUp", () => {
  it("moves the 1% group from 2000 ₴ on", () => {
    expect(shouldLevelUp(client({ total_payed_sum: "200000" }))).toBe(true);
    expect(shouldLevelUp(client({ total_payed_sum: "382500" }))).toBe(true);
    expect(shouldLevelUp(client({ total_payed_sum: "199999" }))).toBe(false);
  });
  it("leaves other groups and deleted clients alone", () => {
    expect(shouldLevelUp(client({ total_payed_sum: "900000", client_groups_id: "1" }))).toBe(false); // discount group (Glovo)
    expect(shouldLevelUp(client({ total_payed_sum: "900000", client_groups_id: "3" }))).toBe(false);
    expect(shouldLevelUp(client({ total_payed_sum: "900000", client_groups_id: "4" }))).toBe(false); // test subscription
    expect(shouldLevelUp(client({ total_payed_sum: "900000", delete: "1" }))).toBe(false);
  });
});

describe("runLevelUps", () => {
  it("moves only the clients past the threshold", async () => {
    const { deps, poster } = makeDeps();
    poster.clients = [
      client({ client_id: "8", total_payed_sum: "382500" }),
      client({ client_id: "9", total_payed_sum: "299550" }),
      client({ client_id: "10", total_payed_sum: "113100" }),
      client({ client_id: "11", total_payed_sum: "10671600", client_groups_id: "1" }),
    ];
    expect(await runLevelUps(deps)).toEqual({ checked: 3, moved: 2, failed: 0 });
    expect(poster.groupChanges).toEqual([
      { clientId: 8, groupId: LEVEL_TO_GROUP },
      { clientId: 9, groupId: LEVEL_TO_GROUP },
    ]);
    expect(await runLevelUps(deps)).toEqual({ checked: 1, moved: 0, failed: 0 });
  });
  it("counts a failed move and keeps going", async () => {
    const { deps, poster, logs } = makeDeps();
    poster.clients = [client({ total_payed_sum: "250000" })];
    poster.failGroupWith = new PosterError("x", 10, "clients.updateClient");
    expect(await runLevelUps(deps)).toEqual({ checked: 1, moved: 0, failed: 1 });
    expect(logs.some((l) => l.message === "level up failed")).toBe(true);
  });
});

describe("cabinet", () => {
  it("levels up on load and shows 3% right away", async () => {
    const { deps, poster } = makeDeps();
    poster.clients = [client({ total_payed_sum: "210000", card_number: "380991234567" })];
    const r = await getMyLoyalty("uid-1", "380991234567", deps);
    expect(poster.groupChanges).toEqual([{ clientId: 7, groupId: LEVEL_TO_GROUP }]);
    expect(r).toMatchObject({ exists: true, percent: 3, groupName: "Бонус 3%" });
  });
  it("still loads when the move fails", async () => {
    const { deps, poster } = makeDeps();
    poster.clients = [client({ total_payed_sum: "210000", card_number: "380991234567" })];
    poster.failGroupWith = new PosterError("x", 10, "clients.updateClient");
    expect(await getMyLoyalty("uid-1", "380991234567", deps)).toMatchObject({ exists: true, percent: 1 });
  });
  it("is a no-op below the threshold", async () => {
    const { deps, poster } = makeDeps();
    poster.clients = [client({ card_number: "380991234567" })];
    await getMyLoyalty("uid-1", "380991234567", deps);
    expect(poster.groupChanges).toEqual([]);
  });
});
