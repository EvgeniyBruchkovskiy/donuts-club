import { createVerify } from "node:crypto";
import type { InvoiceRequest, PaymentEvent, PaymentProvider, PaymentState } from "./provider.js";

const API = "https://api.monobank.ua";

/**
 * monobank acquiring (api.monobank.ua/docs/acquiring): invoice/create gives a payment page with
 * Apple Pay / Google Pay; the result comes to webHookUrl signed with ECDSA (X-Sign, base64) over the
 * raw body, checked against the merchant public key from /api/merchant/pubkey.
 */
export class MonobankProvider implements PaymentProvider {
  readonly name = "monobank";
  private pubKeyPem: string | null = null;

  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async createInvoice(req: InvoiceRequest): Promise<{ invoiceId: string; pageUrl: string }> {
    const res = await this.fetchImpl(`${API}/api/merchant/invoice/create`, {
      method: "POST",
      headers: { "X-Token": this.token, "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: req.amount,
        ccy: 980,
        merchantPaymInfo: {
          reference: req.orderId,
          destination: "Замовлення DONUTS CLUB",
          basketOrder: req.lines.map((l) => ({ name: l.name, qty: l.qty, sum: l.sum, unit: "шт." })),
        },
        redirectUrl: req.redirectUrl,
        webHookUrl: req.webhookUrl,
        validity: 900,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`monobank invoice ${res.status}`);
    const json = (await res.json()) as { invoiceId?: string; pageUrl?: string };
    if (!json.invoiceId || !json.pageUrl) throw new Error("monobank invoice: bad response");
    return { invoiceId: json.invoiceId, pageUrl: json.pageUrl };
  }

  private async publicKey(refresh = false): Promise<string> {
    if (this.pubKeyPem && !refresh) return this.pubKeyPem;
    const res = await this.fetchImpl(`${API}/api/merchant/pubkey`, { headers: { "X-Token": this.token }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`monobank pubkey ${res.status}`);
    const { key } = (await res.json()) as { key: string };
    this.pubKeyPem = Buffer.from(key, "base64").toString("utf8");
    return this.pubKeyPem;
  }

  async parseWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): Promise<PaymentEvent | null> {
    const sign = headers["x-sign"];
    if (!sign) return null;
    const check = (pem: string) => createVerify("SHA256").update(rawBody).verify(pem, Buffer.from(sign, "base64"));
    // monobank may rotate the key: one refetch before refusing.
    if (!check(await this.publicKey()) && !check(await this.publicKey(true))) return null;
    const body = JSON.parse(rawBody.toString("utf8")) as { invoiceId: string; reference?: string; status: string; amount?: number; finalAmount?: number };
    return { invoiceId: body.invoiceId, reference: body.reference ?? "", state: monoState(body.status), amount: body.finalAmount ?? body.amount ?? 0 };
  }
}

export function monoState(status: string): PaymentState {
  if (status === "success") return "paid";
  if (status === "failure" || status === "expired" || status === "reversed") return "failed";
  return "pending";
}
