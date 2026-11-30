/** The part of Poster's POS platform API (global `Poster` inside the terminal's app container) we use. */
interface PosterRequestAnswer {
  /** Parsed response body; `false` on timeout or unparsable JSON. */
  result: unknown;
  /** HTTP status; 0 — timeout or offline, 1 — invalid JSON. Older docs call it `status`. */
  code?: number | string;
  status?: number | string;
}

interface PosterApi {
  on(event: "applicationIconClicked", handler: (data: { place: string }) => void): void;
  on(event: string, handler: (data: unknown) => void): void;
  interface: {
    showApplicationIconAt(places: Partial<Record<"functions" | "order" | "receiptsArchive" | "payment", string>>): void;
    popup(opts: { width: number; height: number; title: string }): void;
    closePopup(): void;
  };
  makeRequest(
    url: string,
    options: { method?: "get" | "post" | "put" | "delete"; headers?: string[]; data?: unknown; timeout?: number },
    callback: (answer: PosterRequestAnswer | undefined) => void,
  ): void;
  settings?: { spotId?: number; accountUrl?: string };
}

declare const Poster: PosterApi;
