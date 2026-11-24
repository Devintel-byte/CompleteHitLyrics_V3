import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { ZodError, type ZodType } from 'zod';
import type { IpcResult } from '@shared/ipc';
import { AppError } from '../services/core';
import type { Logger } from '../services/logger';

const registered = new Set<string>();

export function toErrorResult(e: unknown, log: Logger, channel: string): IpcResult<never> {
  if (e instanceof AppError) {
    const message = e.details?.length ? `${e.message}\n• ${e.details.join('\n• ')}` : e.message;
    return { ok: false, error: { code: e.code, message } };
  }
  if (e instanceof ZodError) {
    return { ok: false, error: { code: 'VALIDATION', message: e.issues.slice(0, 6).map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('\n') } };
  }
  const code = (e as { code?: string })?.code;
  log.error('ipc.unhandled', { channel, error: e });
  if (code === 'SQLITE_FULL' || code === 'ENOSPC') return { ok: false, error: { code: 'DISK_FULL', message: 'The disk is full. Free space, then try again.' } };
  if (typeof code === 'string' && (code.startsWith('SQLITE_IOERR') || code === 'EACCES' || code === 'EPERM' || code === 'EROFS')) {
    return { ok: false, error: { code: 'WRITE_FAILED', message: 'Could not write to the data folder. Check disk and permissions.' } };
  }
  if (code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED') return { ok: false, error: { code: 'BUSY', message: 'The database is busy. Try again.' } };
  return { ok: false, error: { code: 'INTERNAL', message: 'Something went wrong. Details were written to the log.' } };
}

/**
 * Registers a single allow-listed channel. The guard verifies the sender; the schema validates the payload.
 * Nothing else is ever registered on ipcMain.
 */
export function handle<S extends ZodType | null, R>(
  channel: string,
  schema: S,
  guard: (event: IpcMainInvokeEvent) => void,
  fn: (payload: S extends ZodType ? ReturnType<S['parse']> : undefined, event: IpcMainInvokeEvent) => R | Promise<R>,
  log: Logger,
): void {
  if (registered.has(channel)) throw new Error(`IPC channel registered twice: ${channel}`);
  registered.add(channel);
  ipcMain.handle(channel, async (event, raw: unknown): Promise<IpcResult<R>> => {
    try {
      guard(event);
      const payload = (schema ? schema.parse(raw) : undefined) as S extends ZodType ? ReturnType<S['parse']> : undefined;
      return { ok: true, data: await fn(payload, event) };
    } catch (e) {
      return toErrorResult(e, log, channel);
    }
  });
}

export function registeredChannels(): string[] {
  return [...registered];
}
