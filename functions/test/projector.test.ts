import { describe, expect, it } from "vitest";
import { staffAction } from "../src/feedback.js";
import { readProjector } from "../src/firestoreStore.js";
import { parseMode, projectorView } from "../src/projector.js";
import { makeDeps } from "./fakes.js";

const NOW = new Date("2026-12-01T18:00:00Z");
const IP = "ip-hash";
const PIN = "246810";
const ago = (s: number) => new Date(NOW.getTime() - s * 1000);

describe("parseMode", () => {
  it("accepts the three modes", () => {
    for (const m of ["idle", "ps", "kino"]) expect(parseMode(m)).toBe(m);
  });

  it.each([undefined, null, "", "PS", "tv", 1])("rejects %j", (v) => {
    expect(() => parseMode(v)).toThrow(expect.objectContaining({ code: "invalid-argument", message: "Невідомий режим проектора." }));
  });
});

describe("projectorView", () => {
  it("is offline with nothing reported", () => {
    expect(projectorView({ status: null, command: null, access: "all", pult: {} }, NOW)).toEqual({ online: false, access: "all", pult: 0, status: null, command: null });
  });

  it("is online while the status is fresher than 90 s", () => {
    const view = projectorView({ status: { mode: "ps", ps4: "awake", idleIn: 600, at: ago(89) }, command: { mode: "ps", seq: 3, at: ago(120) }, access: "all", pult: {} }, NOW);
    expect(view).toEqual({ online: true, access: "all", pult: 0, status: { mode: "ps", ps4: "awake", idleIn: 600, ageSec: 89 }, command: { mode: "ps", seq: 3, ageSec: 120 } });
    expect(projectorView({ status: { mode: "idle", ps4: "offline", idleIn: -1, at: ago(90) }, command: null, access: "all", pult: {} }, NOW).online).toBe(false);
  });
});

describe("readProjector", () => {
  it("drops malformed device data", () => {
    expect(readProjector(null)).toEqual({ status: null, command: null, access: "all", pult: {} });
    expect(readProjector({ status: { mode: "disco", at: NOW }, command: { mode: "kino", seq: 0, at: NOW }, access: "films" })).toEqual({ status: null, command: null, access: "all", pult: {} });
    expect(readProjector({ status: { mode: "kino", at: "yesterday" } }).status).toBeNull();
    expect(readProjector({ pult: { a: 5, b: "x", c: null } }).pult).toEqual({ a: 5 });
  });

  it("normalises unknown PS4 states and idle timers", () => {
    expect(readProjector({ status: { mode: "kino", ps4: "rebooting", idleIn: "x", at: NOW, extra: 1 } }).status).toEqual({ mode: "kino", ps4: "unknown", idleIn: -1, at: NOW });
    expect(readProjector({ status: { mode: "ps", ps4: "standby", idleIn: 1e9, at: NOW } }).status).toEqual({ mode: "ps", ps4: "standby", idleIn: 86_400, at: NOW });
  });
});

describe("staffAction: projector", () => {
  it("reads the projector state behind the PIN", async () => {
    const { deps, store } = makeDeps(NOW);
    await expect(staffAction({ pin: "1", action: "projector" }, IP, PIN, deps)).rejects.toMatchObject({ code: "failed-precondition" });
    store.projector.status = { mode: "idle", ps4: "standby", idleIn: -1, at: ago(5) };
    expect(await staffAction({ pin: PIN, action: "projector" }, IP, PIN, deps)).toEqual({
      online: true,
      access: "all",
      pult: 0,
      status: { mode: "idle", ps4: "standby", idleIn: -1, ageSec: 5 },
      command: null,
    });
  });

  it("sends commands with a growing sequence number", async () => {
    const { deps, store } = makeDeps(NOW);
    expect(await staffAction({ pin: PIN, action: "projectorSet", mode: "kino" }, IP, PIN, deps)).toEqual({
      online: false,
      access: "all",
      pult: 0,
      status: null,
      command: { mode: "kino", seq: 1, ageSec: 0 },
    });
    await staffAction({ pin: PIN, action: "projectorSet", mode: "idle" }, IP, PIN, deps);
    expect(store.projector.command).toEqual({ mode: "idle", seq: 2, at: NOW });
  });

  it("queues a command for an offline projector", async () => {
    const { deps, store } = makeDeps(NOW);
    store.projector.status = { mode: "idle", ps4: "unknown", idleIn: -1, at: ago(3600) };
    const r = await staffAction({ pin: PIN, action: "projectorSet", mode: "ps" }, IP, PIN, deps);
    expect(r).toMatchObject({ online: false, status: { mode: "idle", ageSec: 3600 }, command: { mode: "ps", seq: 1 } });
  });

  it("rejects an unknown mode without sending anything", async () => {
    const { deps, store } = makeDeps(NOW);
    await expect(staffAction({ pin: PIN, action: "projectorSet", mode: "disco" }, IP, PIN, deps)).rejects.toMatchObject({ code: "invalid-argument", message: "Невідомий режим проектора." });
    await expect(staffAction({ pin: PIN, action: "projectorSet" }, IP, PIN, deps)).rejects.toMatchObject({ code: "invalid-argument" });
    expect(store.projector.command).toBeNull();
  });
});

describe("projector access and problems", () => {
  it("reads the access switch and known problems only", () => {
    const state = readProjector({ access: "tv", status: { mode: "kino", ps4: "offline", idleIn: 900, at: NOW, problem: "megogo_loading" } });
    expect(state.access).toBe("tv");
    expect(state.status?.problem).toBe("megogo_loading");
    expect(readProjector({ status: { mode: "kino", at: NOW, problem: "hacked" } }).status).not.toHaveProperty("problem");
  });

  it("shows a problem only while the projector is online", () => {
    const status = { mode: "kino" as const, ps4: "offline" as const, idleIn: 900, at: ago(10), problem: "megogo_signed_out" as const };
    expect(projectorView({ status, command: null, access: "tv", pult: {} }, NOW).status?.problem).toBe("megogo_signed_out");
    expect(projectorView({ status: { ...status, at: ago(200) }, command: null, access: "tv", pult: {} }, NOW).status).not.toHaveProperty("problem");
  });

  it("lets staff switch between everything and TV only", async () => {
    const { deps, store } = makeDeps(NOW);
    const view = await staffAction({ pin: PIN, action: "projectorAccess", access: "tv" }, IP, PIN, deps);
    expect(view).toMatchObject({ access: "tv" });
    expect(store.projector.access).toBe("tv");
    expect(await staffAction({ pin: PIN, action: "projectorAccess", access: "tvall" }, IP, PIN, deps)).toMatchObject({ access: "tvall" });
    expect(readProjector({ access: "tvall" }).access).toBe("tvall");
    store.projector.pult = { a: NOW.getTime() - 1000, b: NOW.getTime() - 400_000 };
    expect(await staffAction({ pin: PIN, action: "projector" }, IP, PIN, deps)).toMatchObject({ pult: 1 });
    expect(await staffAction({ pin: PIN, action: "pultReset" }, IP, PIN, deps)).toMatchObject({ pult: 0 });
    await expect(staffAction({ pin: PIN, action: "projectorAccess", access: "films" }, IP, PIN, deps)).rejects.toMatchObject({
      code: "invalid-argument",
      message: "Невідомий режим доступу.",
    });
  });
});

