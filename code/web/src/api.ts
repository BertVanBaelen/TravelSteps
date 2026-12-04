import { CSRF_HEADER, CSRF_VALUE, DEFAULT_LANGUAGE, type ApiErrorBody } from '@travelsteps/shared';
import { getLanguage, messages } from './i18n/store';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    /** The message came from the server (always Dutch). */
    public readonly fromServer = false,
  ) {
    super(message);
  }
}

type Listener = (err: ApiError) => void;
const unauthorizedListeners = new Set<Listener>();

/** Called whenever the server reports the session is gone (401). */
export function onUnauthorized(listener: Listener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = { [CSRF_HEADER]: CSRF_VALUE };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  return send<T>(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });
}

/** POST a file as the raw request body (photo upload); `headers` carry its details. */
export function apiUpload<T>(
  path: string,
  file: Blob,
  headers: Record<string, string> = {},
): Promise<T> {
  return send<T>(path, {
    method: 'POST',
    headers: { [CSRF_HEADER]: CSRF_VALUE, 'Content-Type': file.type, ...headers },
    body: file,
  });
}

async function send<T>(
  path: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: BodyInit;
    signal?: AbortSignal;
  },
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'NETWORK', messages().errors.network);
  }

  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as (T & Partial<ApiErrorBody>) | null;
  if (!res.ok) {
    const err = new ApiError(
      res.status,
      data?.error ?? 'UNKNOWN',
      data?.message ?? messages().errors.generic,
      typeof data?.message === 'string',
    );
    if (res.status === 401 && path !== '/auth/login') {
      unauthorizedListeners.forEach((l) => l(err));
    }
    throw err;
  }
  return data as T;
}

/** Text for an error in the current language: by error code, the server message as fallback. */
export function errorMessage(err: unknown): string {
  const m = messages().errors;
  if (!(err instanceof ApiError)) return m.generic;
  if (err.status === 0) return m.network;
  // A refused photo: the message was written (and translated) on this device.
  if (err.code === 'PHOTO_UPLOAD') return err.message;
  // Server texts are Dutch and sometimes more specific (validation details, waiting time).
  if (err.fromServer && getLanguage() === DEFAULT_LANGUAGE) return err.message;
  const codes: Record<string, string | undefined> = m.codes;
  return (
    (err.status === 429 ? (codes[err.code] ?? m.codes.TOO_MANY_REQUESTS) : codes[err.code]) ??
    m.generic
  );
}
