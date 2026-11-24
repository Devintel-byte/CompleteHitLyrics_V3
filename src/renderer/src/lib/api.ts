import type { IpcResult } from '@shared/ipc';

export class ApiError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Unwraps an IPC envelope, throwing a typed error. */
export async function unwrap<T>(p: Promise<IpcResult<T>>): Promise<T> {
  const r = await p;
  if (r.ok) return r.data;
  throw new ApiError(r.error.code, r.error.message);
}

export function errorCode(e: unknown): string {
  return e instanceof ApiError ? e.code : (e as { name?: string })?.name ?? 'UNKNOWN';
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
