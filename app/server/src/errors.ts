// One error type for the API: a status, a short code and a plain-English message the panel shows as-is.

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Sent beside `error` in the body, e.g. `{ latest }` with a 409. */
  readonly extra: Record<string, unknown> | undefined;
  /** Sent inside `error`, e.g. `{ ids }` with unknown-property. */
  readonly fields: Record<string, unknown> | undefined;

  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>, fields?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
    this.fields = fields;
  }
}

export const notFound = (message: string): ApiError => new ApiError(404, 'not-found', message);
export const badRequest = (message: string): ApiError => new ApiError(400, 'bad-request', message);

/** Ids in paths and files: lowercase letters, digits and dashes only (no traversal possible). */
export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,99}$/;

export function checkId(value: string, what: string): string {
  if (!ID_PATTERN.test(value)) throw notFound(`No ${what} with that id.`);
  return value;
}
