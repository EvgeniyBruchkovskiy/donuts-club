/** An expected failure the browser shows a message for; `code` keys the UI's i18n strings. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = "ApiError";
  }
}

export const bad = (code: string, extra?: Record<string, unknown>) => new ApiError(400, code, extra);
