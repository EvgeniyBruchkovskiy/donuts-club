import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { handleApi, type ApiDeps } from "../src/api/router.js";
import { processPosterEvent } from "../src/poster/events.js";
import { parseWebhook, verifyWebhook, webhookKey, webhookSignature } from "../src/poster/webhook.js";
import { MemoryEventStore } from "./menuFakes.js";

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
  function deps(): ApiDeps & { events: MemoryEventStore } {
    return { events: new MemoryEventStore(), posterAppSecret: SECRET, now: () => new Date("2026-11-30T09:00:00Z"), log: () => {} };
  }
  const req = (body: unknown, method = "POST") => ({ method, path: "/api/poster/webhook", query: {}, headers: {}, body });

  it("journals a valid hook once and acknowledges retries", async () => {
    const d = deps();
    const first = await handleApi(req(signed(base)), d);
    const retry = await handleApi(req(signed(base)), d);
    expect(first).toMatchObject({ status: 200, body: { status: "accept" } });
    expect(retry.status).toBe(200);
    expect(d.events.events.size).toBe(1);
  });

  it("answers 403 to a forged hook and 400 to garbage", async () => {
    const d = deps();
    expect((await handleApi(req({ ...signed(base), verify: "0".repeat(32) }), d)).status).toBe(403);
    expect((await handleApi(req("nope"), d)).status).toBe(400);
    expect((await handleApi(req(signed(base), "GET"), d)).status).toBe(405);
    expect(d.events.events.size).toBe(0);
  });

  it("refuses everything until the app secret is set", async () => {
    const d = { ...deps(), posterAppSecret: "" };
    expect((await handleApi(req(signed(base)), d)).status).toBe(403);
  });

  it("is never cached", async () => {
    const r = await handleApi(req(signed(base)), deps());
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
