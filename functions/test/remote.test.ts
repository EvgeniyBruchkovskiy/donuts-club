import { describe, expect, it } from "vitest";
import { parseClient, parseRemote, remoteAction } from "../src/remote.js";
import { appendRemote, PULT_HOLD_MS, pultStep } from "../src/store.js";
import { makeDeps } from "./fakes.js";

const NOW = new Date("2026-12-01T19:00:00Z");
const IP = "ip-hash";
const ago = (s: number) => new Date(NOW.getTime() - s * 1000);

function kino() {
  const made = makeDeps(NOW);
  made.store.projector.status = { mode: "kino", ps4: "unknown", idleIn: 900, at: ago(10) };
  return made;
}

describe("parseRemote", () => {
  it("accepts known keys and tidy text", () => {
    expect(parseRemote({ key: "ok" })).toEqual({ key: "ok" });
    expect(parseRemote({ text: "  Шрек\n 2​ " })).toEqual({ text: "Шрек 2" });
    expect(parseRemote({})).toBeNull();
  });

  it.each([{ key: "home" }, { key: 1 }, { text: "" }, { text: "   " }, { text: "x".repeat(101) }, { text: 5 }])("rejects %j", (raw) => {
    expect(() => parseRemote(raw)).toThrow(expect.objectContaining({ code: "invalid-argument" }));
  });
});

describe("appendRemote", () => {
  it("numbers events and keeps the last 20", () => {
    let state: ReturnType<typeof appendRemote> | null = null;
    for (let i = 0; i < 25; i++) state = appendRemote(state, { key: "down" });
    expect(state!.seq).toBe(25);
    expect(state!.events).toHaveLength(20);
    expect(state!.events[0].seq).toBe(6);
    expect(state!.events.at(-1)).toEqual({ key: "down", seq: 25 });
  });
});

describe("remoteAction", () => {
  it("queues keys and text while the projector shows the cinema", async () => {
    const { deps, store } = kino();
    expect(await remoteAction({ key: "right" }, IP, deps)).toEqual({ ready: true, access: "all", problem: null, busy: false });
    expect(await remoteAction({ text: "Шрек" }, IP, deps)).toEqual({ ready: true, access: "all", problem: null, busy: false });
    expect(store.remote).toEqual({ seq: 2, at: NOW, events: [{ key: "right", seq: 1 }, { text: "Шрек", seq: 2 }] });
  });

  it("answers a readiness check without queueing anything", async () => {
    const { deps, store } = kino();
    expect(await remoteAction({}, IP, deps)).toEqual({ ready: true, access: "all", problem: null, busy: false });
    expect(store.remote).toBeNull();
  });

  it("refuses when the projector is not on the cinema or is offline", async () => {
    const { deps, store } = kino();
    store.projector.status = { mode: "ps", ps4: "awake", idleIn: 900, at: ago(5) };
    await expect(remoteAction({ key: "ok" }, IP, deps)).rejects.toMatchObject({ code: "failed-precondition" });
    store.projector.status = { mode: "kino", ps4: "unknown", idleIn: 900, at: ago(120) };
    await expect(remoteAction({ key: "ok" }, IP, deps)).rejects.toMatchObject({ code: "unavailable" });
    store.projector.status = null;
    await expect(remoteAction({}, IP, deps)).rejects.toMatchObject({ code: "unavailable" });
    expect(store.remote).toBeNull();
  });

  it("limits presses per IP", async () => {
    const { deps } = kino();
    for (let i = 0; i < 240; i++) await remoteAction({ key: "down" }, IP, deps);
    await expect(remoteAction({ key: "down" }, IP, deps)).rejects.toMatchObject({ code: "resource-exhausted" });
    expect(await remoteAction({ key: "down" }, "other", deps)).toMatchObject({ ready: true });
  });
});

describe("remoteAction with TV only", () => {
  it("keeps the keys, refuses search text and reports a problem", async () => {
    const { deps, store } = kino();
    store.projector.access = "tv";
    store.projector.status = { mode: "kino", ps4: "unknown", idleIn: 900, at: ago(5), problem: "megogo_loading" };
    expect(await remoteAction({ key: "down" }, IP, deps)).toEqual({ ready: true, access: "tv", problem: "megogo_loading", busy: false });
    await expect(remoteAction({ text: "Шрек" }, IP, deps)).rejects.toMatchObject({ code: "failed-precondition" });
    expect(store.remote?.events).toEqual([{ key: "down", seq: 1 }]);
    store.projector.access = "tvall";
    await expect(remoteAction({ text: "Шрек" }, IP, deps)).rejects.toMatchObject({ code: "failed-precondition" });
  });
});


describe("pultStep", () => {
  const T = 1_000_000;
  it("lets two phones hold the remote and turns the third away", () => {
    const a = pultStep({}, "a", T, true);
    expect(a).toEqual({ allowed: true, users: 1, next: { a: T } });
    const b = pultStep(a.next, "b", T + 1, true);
    expect(b).toEqual({ allowed: true, users: 2, next: { a: T, b: T + 1 } });
    expect(pultStep(b.next, "c", T + 2, true)).toEqual({ allowed: false, users: 2, next: null });
    expect(pultStep(b.next, "c", T + 2, false).allowed).toBe(false);
    expect(pultStep(b.next, "a", T + 2, true)).toEqual({ allowed: true, users: 2, next: null });
  });

  it("refreshes a holder now and then and frees silent ones", () => {
    expect(pultStep({ a: T }, "a", T + 25_000, true).next).toEqual({ a: T + 25_000 });
    expect(pultStep({ a: T, b: T }, "c", T + PULT_HOLD_MS, true)).toEqual({ allowed: true, users: 1, next: { c: T + PULT_HOLD_MS } });
    expect(pultStep({ a: "x", b: T + 600_000 }, "c", T, false)).toEqual({ allowed: true, users: 0, next: null });
  });
});

describe("parseClient", () => {
  it("takes a sane id or falls back to the IP", () => {
    expect(parseClient({ client: "abcDEF123_-xyz" }, IP)).toBe("abcDEF123_-xyz");
    expect(parseClient({ client: "short" }, IP)).toBe("ip_ip-hash");
    expect(parseClient({ client: "a.b/c$d.e.f.g" }, IP)).toBe("ip_ip-hash");
    expect(parseClient(null, IP)).toBe("ip_ip-hash");
  });
});

describe("remoteAction with several phones", () => {
  const phone = (n: number) => `phone-${n}-xxxxxx`;
  it("serves two phones, tells the third it is busy and lets it in after a reset", async () => {
    const { deps, store } = kino();
    await remoteAction({ key: "down", client: phone(1) }, IP, deps);
    await remoteAction({ key: "up", client: phone(2) }, IP, deps);
    expect(await remoteAction({ client: phone(3) }, IP, deps)).toMatchObject({ ready: true, busy: true });
    expect(await remoteAction({ client: phone(1) }, IP, deps)).toMatchObject({ busy: false });
    await expect(remoteAction({ key: "ok", client: phone(3) }, IP, deps)).rejects.toMatchObject({ code: "failed-precondition", message: expect.stringContaining("двоє гостей") });
    expect(store.remote?.events).toHaveLength(2);
    await store.resetPult();
    expect(await remoteAction({ key: "ok", client: phone(3) }, IP, deps)).toMatchObject({ busy: false });
  });

  it("frees the remote when the barista switches modes", async () => {
    const { deps, store } = kino();
    await remoteAction({ key: "down", client: phone(1) }, IP, deps);
    await remoteAction({ key: "down", client: phone(2) }, IP, deps);
    await store.sendProjectorCommand("kino", NOW);
    expect(await remoteAction({ key: "ok", client: phone(3) }, IP, deps)).toMatchObject({ busy: false });
  });
});
