import type { CreateOrderInput, PublicMenu, PublicOrder } from "../../../functions/src/api/contract";

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly data: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  } catch {
    throw new ApiFailure(0, "network");
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiFailure(res.status, typeof body.error === "string" ? body.error : "generic", body);
  return body as T;
}

export const api = {
  menu: (tableToken?: string) => request<PublicMenu>(`/api/menu${tableToken ? `?t=${encodeURIComponent(tableToken)}` : ""}`),
  order: (id: string) => request<PublicOrder>(`/api/orders/${encodeURIComponent(id)}`, { cache: "no-store" }),
  createOrder: (input: CreateOrderInput) => request<{ order: PublicOrder; payUrl?: string }>("/api/orders", { method: "POST", body: JSON.stringify(input) }),
};
