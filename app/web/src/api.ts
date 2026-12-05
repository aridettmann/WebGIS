// Calls to the local server. Errors arrive as { error: { code, message } } with a message fit to show.

import { stateHeaders } from './state/states';

export class ApiFailure extends Error {
  /** HTTP status (0 when the server could not be reached). */
  readonly status: number;
  readonly code: string | undefined;
  /** The whole error body, for answers that carry more than a message (409 `latest`). */
  readonly body: Record<string, unknown> | null;

  constructor(message: string, status = 0, code?: string, body: Record<string, unknown> | null = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init?.method ?? 'GET',
      ...(init?.body !== undefined
        ? { headers: { 'content-type': 'application/json', ...stateHeaders() }, body: JSON.stringify(init.body) }
        : { headers: stateHeaders() }),
    });
  } catch {
    throw new ApiFailure('The local server is not responding. Is it running?');
  }
  type ErrorBody = { error?: { message?: string; code?: string } } & Record<string, unknown>;
  const body = (await res.json().catch(() => null)) as ErrorBody | null;
  if (!res.ok) {
    throw new ApiFailure(body?.error?.message ?? 'Something went wrong. Please try again.', res.status, body?.error?.code, body);
  }
  return body as T;
}

export const errorText = (error: unknown): string =>
  error instanceof ApiFailure ? error.message : 'Something went wrong. Please try again.';
