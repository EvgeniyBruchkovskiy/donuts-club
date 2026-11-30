import type { AdminMe, AdminMenuData, AdminOrder, AdminTable, MenuItem, MenuSection, MenuSettings } from "../../../functions/src/api/contract";

export class AdminFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

let onUnauthorized: () => void = () => {};
export function whenUnauthorized(fn: () => void): void {
  onUnauthorized = fn;
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Requested-With": "dc-admin" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new AdminFailure(0, "network");
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401 && path !== "/api/admin/login") onUnauthorized();
  if (!res.ok) throw new AdminFailure(res.status, typeof data.error === "string" ? data.error : `http_${res.status}`);
  return data as T;
}

export const adminApi = {
  login: (login: string, password: string) => req<AdminMe>("POST", "/api/admin/login", { login, password }),
  logout: () => req("POST", "/api/admin/logout"),
  me: () => req<AdminMe>("GET", "/api/admin/me"),
  menu: () => req<AdminMenuData>("GET", "/api/admin/menu"),
  sync: () => req<{ status: string; products?: number; changed?: number; added?: number }>("POST", "/api/admin/sync"),
  saveSection: (s: Partial<MenuSection> & { title: MenuSection["title"] }) => req<MenuSection>("POST", "/api/admin/sections", s),
  sectionsFromPoster: () => req<{ sections: number; items: number }>("POST", "/api/admin/sections/from-poster"),
  orderSections: (ids: string[]) => req("PUT", "/api/admin/sections/order", { ids }),
  deleteSection: (id: string) => req("DELETE", `/api/admin/sections/${id}`),
  patchItem: (id: number, patch: Record<string, unknown>) => req<MenuItem>("PATCH", `/api/admin/items/${id}`, patch),
  orderItems: (sectionId: string | null, productIds: number[]) => req("PUT", "/api/admin/items/order", { sectionId, productIds }),
  uploadPhoto: (data: string) => req<{ url: string }>("POST", "/api/admin/photos", { data }),
  saveSettings: (s: MenuSettings) => req<MenuSettings>("PUT", "/api/admin/settings", s),
  password: (current: string, next: string) => req("POST", "/api/admin/password", { current, next }),
  tables: () => req<AdminTable[]>("GET", "/api/admin/tables"),
  createTable: (name: string) => req<AdminTable>("POST", "/api/admin/tables", { name }),
  updateTable: (id: string, patch: { name?: string; active?: boolean }) => req<AdminTable>("PATCH", `/api/admin/tables/${id}`, patch),
  reissueTable: (id: string) => req<AdminTable>("POST", `/api/admin/tables/${id}/reissue`),
  deleteTable: (id: string) => req("DELETE", `/api/admin/tables/${id}`),
  orders: (day: string, status?: string) => req<AdminOrder[]>("GET", `/api/admin/orders?day=${day}${status ? `&status=${status}` : ""}`),
  ready: (id: string) => req<AdminOrder>("POST", `/api/admin/orders/${id}/ready`),
  resend: (id: string) => req<AdminOrder>("POST", `/api/admin/orders/${id}/resend`),
};
