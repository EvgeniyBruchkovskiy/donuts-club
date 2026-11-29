/** Online payment behind a feature flag (PAYMENTS_ENABLED); paying at the till is the default. */
export interface InvoiceRequest {
  orderId: string;
  /** Kopecks. */
  amount: number;
  lines: { name: string; qty: number; sum: number }[];
  redirectUrl: string;
  webhookUrl: string;
}

export type PaymentState = "paid" | "failed" | "pending";

export interface PaymentEvent {
  invoiceId: string;
  reference: string;
  state: PaymentState;
  amount: number;
}

export interface PaymentProvider {
  readonly name: string;
  createInvoice(req: InvoiceRequest): Promise<{ invoiceId: string; pageUrl: string }>;
  /** Null when the signature does not check out. */
  parseWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): Promise<PaymentEvent | null>;
}
