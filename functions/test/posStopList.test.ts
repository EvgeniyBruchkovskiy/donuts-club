import { describe, expect, it } from "vitest";
import type { PublicMenu } from "../src/api/contract.js";
import { posSignature, verifyPosRequest } from "../src/poster/posRequest.js";
import { harness, OPEN_AT, SECRET, seededMenu } from "./qrHarness.js";

const ORIGIN = "https://donutsclub.kr.ua";
const NOW = new Date(OPEN_AT);
const time = String(Math.floor(OPEN_AT / 1000));

/** Headers Poster's proxy adds to a `Poster.makeRequest` call. */
function signed(path: string, body = "", over: Record<string, string> = {}) {
  return {
    "x-poster-time": time,
    "x-poster-signature": posSignature(ORIGIN + path, body, time, SECRET),
    "x-poster-url": "donutsclub",
    "x-poster-spot-id": "1",
    "x-poster-tablet-id": "2",
    ...over,
  };
}

describe("signed terminal requests", () => {
  const base = { url: `${ORIGIN}/api/pos/stoplist`, body: undefined, secret: SECRET, now: NOW };

  it("accepts Poster's signature and reads the caller", () => {
    expect(verifyPosRequest({ ...base, headers: signed("/api/pos/stoplist") })).toEqual({ account: "donutsclub", spotId: 1, tabletId: 2 });
  });

  it("accepts the body spellings Poster may have signed", () => {
    expect(verifyPosRequest({ ...base, body: {}, headers: signed("/api/pos/stoplist", "{}") })).not.toBeNull();
    const body = { a: 1 };
    expect(verifyPosRequest({ ...base, body, headers: signed("/api/pos/stoplist", JSON.stringify(body)) })).not.toBeNull();
    expect(verifyPosRequest({ ...base, body: {}, rawBody: Buffer.from("a=1"), headers: signed("/api/pos/stoplist", "a=1") })).not.toBeNull();
  });

  it("refuses a wrong secret, another URL, a stale time or another account", () => {
    expect(verifyPosRequest({ ...base, secret: "x".repeat(32), headers: signed("/api/pos/stoplist") })).toBeNull();
    expect(verifyPosRequest({ ...base, headers: signed("/api/pos/stoplist/101/on") })).toBeNull();
    expect(verifyPosRequest({ ...base, now: new Date(OPEN_AT + 3_600_000), headers: signed("/api/pos/stoplist") })).toBeNull();
    expect(verifyPosRequest({ ...base, account: "other", headers: signed("/api/pos/stoplist") })).toBeNull();
    expect(verifyPosRequest({ ...base, secret: "", headers: signed("/api/pos/stoplist") })).toBeNull();
    expect(verifyPosRequest({ ...base, headers: {} })).toBeNull();
  });
});

describe("stop list from the terminal", () => {
  it("lists the menu's sections and items, and «sold out» reaches guests at once", async () => {
    const h = harness();
    await seededMenu(h);
    const list = await h.call("GET", "/api/pos/stoplist", { headers: signed("/api/pos/stoplist") });
    expect(list.status).toBe(200);
    expect(list.body).toEqual({
      sections: [
        { id: "coffee", title: "Кава", icon: "☕", items: [{ id: 101, name: "Капучино", soldOut: false }] },
        { id: "donuts", title: "Донати", icon: "🍩", items: [{ id: 201, name: "Шоко бум", soldOut: false }] },
      ],
    });

    await h.call("GET", "/api/menu");
    const on = await h.call("POST", "/api/pos/stoplist/201/on", { headers: signed("/api/pos/stoplist/201/on") });
    expect(on.body).toEqual({ id: 201, name: "Шоко бум", soldOut: true });
    const menu = (await h.call("GET", "/api/menu")).body as PublicMenu;
    expect(menu.sections[1].items.find((i) => i.id === 201)?.soldOut).toBe(true);

    await h.call("POST", "/api/pos/stoplist/201/off", { headers: signed("/api/pos/stoplist/201/off") });
    expect((await h.deps.store.getItem(201))?.soldOut).toBe(false);
  });

  it("refuses unsigned or replayed-to-another-item requests and unknown items", async () => {
    const h = harness();
    await seededMenu(h);
    expect((await h.call("GET", "/api/pos/stoplist")).status).toBe(403);
    expect((await h.call("POST", "/api/pos/stoplist/201/on", { headers: signed("/api/pos/stoplist/101/on") })).status).toBe(403);
    expect((await h.deps.store.getItem(201))?.soldOut).toBe(false);
    expect((await h.call("POST", "/api/pos/stoplist/999/on", { headers: signed("/api/pos/stoplist/999/on") })).status).toBe(404);
  });

  it("only takes requests from the configured Poster account", async () => {
    const h = harness({ posterAccount: "donutsclub" });
    await seededMenu(h);
    expect((await h.call("GET", "/api/pos/stoplist", { headers: signed("/api/pos/stoplist", "", { "x-poster-url": "someone-else" }) })).status).toBe(403);
    expect((await h.call("GET", "/api/pos/stoplist", { headers: signed("/api/pos/stoplist") })).status).toBe(200);
  });
});
