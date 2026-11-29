import { createSign, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { PublicOrder } from "../src/api/contract.js";
import { MonobankProvider, monoState } from "../src/payments/monobank.js";
import { harness, seededMenu } from "./qrHarness.js";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pubB64 = Buffer.from(publicKey.export({ type: "spki", format: "pem" })).toString("base64");
const sign = (body: string) => createSign("SHA256").update(body).sign(privateKey).toString("base64");

function fakeMono() {
  const calls: { url: string; body?: unknown }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith("/pubkey")) return new Response(JSON.stringify({ key: pubB64 }));
    return new Response(JSON.stringify({ invoiceId: "inv-1", pageUrl: "https://pay.mbnk.biz/inv-1" }));
  }) as unknown as typeof fetch;
  return { provider: new MonobankProvider("test-token", fetchImpl), calls };
}

describe("monobank", () => {
  it("creates an invoice in kopecks with the order as reference", async () => {
    const { provider, calls } = fakeMono();
    const r = await provider.createInvoice({ orderId: "o1", amount: 16500, lines: [{ name: "Капучино", qty: 1, sum: 16500 }], redirectUrl: "https://x/order/o1", webhookUrl: "https://x/api/payments/webhook" });
    expect(r).toEqual({ invoiceId: "inv-1", pageUrl: "https://pay.mbnk.biz/inv-1" });
    expect(calls[0].body).toMatchObject({ amount: 16500, ccy: 980, merchantPaymInfo: { reference: "o1" }, webHookUrl: "https://x/api/payments/webhook" });
  });

  it("accepts only correctly signed webhooks", async () => {
    const { provider } = fakeMono();
    const body = JSON.stringify({ invoiceId: "inv-1", reference: "o1", status: "success", amount: 16500 });
    await expect(provider.parseWebhook(Buffer.from(body), { "x-sign": sign(body) })).resolves.toEqual({ invoiceId: "inv-1", reference: "o1", state: "paid", amount: 16500 });
    await expect(provider.parseWebhook(Buffer.from(body.replace("16500", "1")), { "x-sign": sign(body) })).resolves.toBeNull();
    await expect(provider.parseWebhook(Buffer.from(body), {})).resolves.toBeNull();
  });

  it("maps statuses", () => {
    expect(monoState("success")).toBe("paid");
    expect(monoState("expired")).toBe("failed");
    expect(monoState("processing")).toBe("pending");
  });
});

describe("online payment flow (behind PAYMENTS_ENABLED)", () => {
  it("is ignored while the flag is off", async () => {
    const h = harness();
    await seededMenu(h);
    h.deps.payments = fakeMono().provider;
    const r = await h.call("POST", "/api/orders", { body: { idempotencyKey: "p".repeat(20), type: "takeaway", phone: "0991234567", payOnline: true, lines: [{ productId: 201, modifierIds: [], count: 1 }] } });
    expect((r.body as { payUrl?: string }).payUrl).toBeUndefined();
    expect(h.deps.poster.orders).toHaveLength(1);
  });

  it("sends the order to Poster as prepaid only after a valid payment webhook", async () => {
    const h = harness({ paymentsEnabled: true });
    await seededMenu(h);
    h.deps.payments = fakeMono().provider;
    const r = await h.call("POST", "/api/orders", { body: { idempotencyKey: "p".repeat(20), type: "takeaway", phone: "0991234567", payOnline: true, lines: [{ productId: 201, modifierIds: [], count: 1 }] } });
    const { order, payUrl } = r.body as { order: PublicOrder; payUrl: string };
    expect(payUrl).toBe("https://pay.mbnk.biz/inv-1");
    expect(order.status).toBe("pending");
    expect(h.deps.poster.orders).toHaveLength(0);

    const body = JSON.stringify({ invoiceId: "inv-1", reference: order.id, status: "success", amount: 8000 });
    const hook = await h.deps.payments.parseWebhook(Buffer.from(body), { "x-sign": sign(body) });
    expect(hook?.state).toBe("paid");
    const res = await (await import("../src/api/router.js")).handleApi(
      { method: "POST", path: "/api/payments/webhook", query: {}, headers: { "x-sign": sign(body) }, body: JSON.parse(body), rawBody: Buffer.from(body), ipKey: "x", secure: true },
      h.deps,
    );
    expect(res.status).toBe(200);
    expect(h.deps.poster.orders[0].payment).toEqual({ type: 1, sum: 8000, currency: "UAH" });
    expect(h.deps.poster.orders[0].comment).toContain("Оплачено онлайн");
  });
});
