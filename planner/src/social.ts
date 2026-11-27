import { readFile } from "node:fs/promises";

export interface RecentPost {
  id: string;
  kind: string;
  platforms: string[];
  caption: string;
  scheduledAt: string;
  status: string;
  source?: string;
  sourceRef?: string;
}

export interface ProposePost {
  kind: "video" | "story";
  platforms: ("instagram" | "threads")[];
  caption: string;
  media: { path: string; kind: "video" }[];
  thumb: string;
  scheduledAt: string;
}

export class SocialApi {
  constructor(
    private readonly url: string,
    private readonly pin: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async call<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
    const res = await this.fetchFn(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: { ...params, action, pin: this.pin, v: 2 } }),
      signal: AbortSignal.timeout(150_000),
    });
    const json = (await res.json().catch(() => ({}))) as { result?: T; error?: { message?: string; status?: string } };
    if (json.error) throw new Error(`${action}: ${json.error.message ?? json.error.status}`);
    if (!res.ok) throw new Error(`${action}: HTTP ${res.status}`);
    return json.result as T;
  }

  login() {
    return this.call<{ me?: { name: string; role: string } }>("login");
  }

  recent() {
    return this.call<{ items: RecentPost[] }>("recent").then((r) => r.items);
  }

  sales() {
    return this.call<unknown>("sales");
  }

  upload() {
    return this.call<{ draftId: string; files: { path: string; contentType: string; url: string }[] }>("upload", { files: ["video"] });
  }

  propose(draftId: string, post: ProposePost, reason: string, sourceRef: string) {
    return this.call<{ id: string }>("propose", { draftId, post, reason, sourceRef });
  }

  async put(url: string, file: string, contentType: string): Promise<void> {
    const body = await readFile(file);
    const res = await this.fetchFn(url, { method: "PUT", headers: { "content-type": contentType }, body, signal: AbortSignal.timeout(600_000) });
    if (!res.ok) throw new Error(`завантаження: HTTP ${res.status}`);
  }
}
