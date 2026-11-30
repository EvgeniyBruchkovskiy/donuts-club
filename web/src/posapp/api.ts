import type { StopListItem, StopListSection } from "../../../functions/src/pos/stopList";

export type { StopListItem, StopListSection };

/** Our server; Poster proxies the call and signs it with the app secret. */
export const API = "https://donutsclub.kr.ua/api/pos/stoplist";

export class RequestError extends Error {
  constructor(readonly code: number) {
    super(`request failed: ${code}`);
  }
}

function request<T>(method: "get" | "post", url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    Poster.makeRequest(
      url,
      // POST carries an empty body: the action is in the URL, which the signature always covers.
      { method, headers: ["Content-Type: application/json"], ...(method === "post" ? { data: {} } : {}), timeout: 15_000 },
      (answer) => {
        const code = Number(answer?.code ?? answer?.status ?? 0);
        let result = answer?.result;
        if (typeof result === "string") {
          try {
            result = JSON.parse(result);
          } catch {
            result = false;
          }
        }
        if (code >= 200 && code < 300 && result && typeof result === "object") resolve(result as T);
        else reject(new RequestError(code));
      },
    );
  });
}

export const loadStopList = () => request<{ sections: StopListSection[] }>("get", API);
export const setSoldOut = (id: number, soldOut: boolean) => request<StopListItem>("post", `${API}/${id}/${soldOut ? "on" : "off"}`);
