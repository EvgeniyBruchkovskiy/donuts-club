import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { processPosterEvent } from "../src/poster/events.js";
import { parseWebhook, verifyWebhook, webhookKey, webhookSignature } from "../src/poster/webhook.js";
import { MemoryEventStore } from "./menuFakes.js";
import { harness } from "./qrHarness.js";

const SECRET = "fe2bc8e865d8fc2236968ee53c3b2bd5";
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

function signed(body: Record<string, unknown>) {
  const parts = [body.account, body.object, body.object_id, body.action, ...(body.data !== undefined ? [body.data] : []), body.time, SECRET];
  return { ...body, verify: md5(parts.join(";")) };
}

const base = { account: "donutsclub", account_number: "813932", object: "product", object_id: 101, action: "changed", time: "1764493200" };

describe("Poster webhook signature", () => {
  it("is md5 of account;object;object_id;action;time;secret", () => {
    const { hook } = parseWebhook(signed(base))!;
    expect(webhookSignature(hook, SECRET)).toBe(md5("donutsclub;product;101;changed;1764493200;" + SECRET));
  });

  it("puts data before time when present", () => {
    const body = signed({ ...base, object: "client_ewallet", data: '{"value_relative":100}' });
    const { hook, verify } = parseWebhook(body)!;
    expect(webhookSignature(hook, SECRET)).toBe(md5('donutsclub;client_ewallet;101;changed;{"value_relative":100};1764493200;' + SECRET));
    expect(verifyWebhook(hook, verify, SECRET)).toBe(true);
  });

  it("rejects a wrong signature, a tampered field and a missing secret", () => {
    const body = signed(base);
    const { hook, verify } = parseWebhook(body)!;
    expect(verifyWebhook(hook, verify, "other")).toBe(false);
    expect(verifyWebhook({ ...hook, action: "removed" }, verify, SECRET)).toBe(false);
    expect(verifyWebhook(hook, verify, "")).toBe(false);
    expect(verifyWebhook(hook, "short", SECRET)).toBe(false);
  });

  it("refuses bodies without required fields", () => {
    expect(parseWebhook(null)).toBeNull();
    expect(parseWebhook({ ...base })).toBeNull();
    expect(parseWebhook({ ...signed(base), object: "" })).toBeNull();
  });

  it("maps a retried delivery to the same key", () => {
    const a = parseWebhook(signed(base))!.hook;
    const b = parseWebhook(signed({ ...base }))!.hook;
    expect(webhookKey(a)).toBe(webhookKey(b));
    expect(webhookKey({ ...a, time: "1764493201" })).not.toBe(webhookKey(a));
  });
});

describe("POST /api/poster/webhook", () => {
  const post = (h: ReturnType<typeof harness>, body: unknown, method = "POST") => h.call(method, "/api/poster/webhook", { body });

  it("journals a valid hook once and acknowledges retries", async () => {
    const h = harness();
    const first = await post(h, signed(base));
    const retry = await post(h, signed(base));
    expect(first).toMatchObject({ status: 200, body: { status: "accept" } });
    expect(retry.status).toBe(200);
    expect(h.deps.events.events.size).toBe(1);
  });

  it("answers 403 to a forged hook and 400 to garbage", async () => {
    const h = harness();
    expect((await post(h, { ...signed(base), verify: "0".repeat(32) })).status).toBe(403);
    expect((await post(h, "nope")).status).toBe(400);
    expect((await post(h, signed(base), "GET")).status).toBe(405);
    expect(h.deps.events.events.size).toBe(0);
  });

  it("refuses everything until the app secret is set", async () => {
    const h = harness();
    h.deps.posterAppSecret = "";
    expect((await post(h, signed(base))).status).toBe(403);
  });

  it("is never cached", async () => {
    const r = await post(harness(), signed(base));
    expect(r.headers?.["Cache-Control"]).toBe("no-store");
  });
});

describe("processPosterEvent", () => {
  const hook = (object: string) => parseWebhook(signed({ ...base, object }))!.hook;

  it("resyncs the menu for product, dish and category hooks", async () => {
    const events = new MemoryEventStore();
    let syncs = 0;
    for (const o of ["product", "dish", "category"]) {
      await events.recordEvent(o, hook(o));
      const s = await processPosterEvent(o, hook(o), { events, syncMenu: async () => void syncs++, now: () => new Date(), log: () => {} });
      expect(s).toBe("done");
    }
    expect(syncs).toBe(3);
  });

  it("journals order hooks as ignored until the orders module handles them", async () => {
    const events = new MemoryEventStore();
    await events.recordEvent("k", hook("incoming_order"));
    const s = await processPosterEvent("k", hook("incoming_order"), { events, syncMenu: async () => {}, now: () => new Date(), log: () => {} });
    expect(s).toBe("ignored");
    expect(events.events.get("k")?.status).toBe("ignored");
  });

  it("marks the event failed when the sync throws", async () => {
    const events = new MemoryEventStore();
    await events.recordEvent("k", hook("dish"));
    const s = await processPosterEvent("k", hook("dish"), {
      events,
      syncMenu: async () => {
        throw new Error("boom");
      },
      now: () => new Date(),
      log: () => {},
    });
    expect(s).toBe("failed");
    expect(events.events.get("k")).toMatchObject({ status: "failed", error: "Error" });
  });
});
