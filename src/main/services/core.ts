import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import type { Db } from '../db/database';
import type { Logger } from './logger';

export class AppError extends Error {
  constructor(public readonly code: string, message: string, public readonly details?: string[]) {
    super(message);
    this.name = 'AppError';
  }
}

export interface AppPaths {
  root: string;
  dbFile: string;
  mediaDir: string;
  audioDir: string;
  imageDir: string;
  backupsDir: string;
  stagingDir: string;
  logsDir: string;
}

export function buildPaths(root: string): AppPaths {
  const p: AppPaths = {
    root,
    dbFile: join(root, 'data', 'complete-the-hit.sqlite'),
    mediaDir: join(root, 'media'),
    audioDir: join(root, 'media', 'audio'),
    imageDir: join(root, 'media', 'images'),
    backupsDir: join(root, 'backups'),
    stagingDir: join(root, 'staging'),
    logsDir: join(root, 'logs'),
  };
  for (const dir of [join(root, 'data'), p.audioDir, p.imageDir, p.backupsDir, p.stagingDir, p.logsDir]) mkdirSync(dir, { recursive: true });
  return p;
}

export interface Clock {
  nowIso(): string;
  nowMs(): number;
}
export const systemClock: Clock = { nowIso: () => new Date().toISOString(), nowMs: () => Date.now() };

export interface Ctx {
  db: Db;
  paths: AppPaths;
  log: Logger;
  clock: Clock;
}

export const newId = (): string => randomUUID();

export function audit(ctx: Ctx, action: string, entity: { type?: string; id?: string } = {}, details: Record<string, unknown> = {}, actor = 'operator'): void {
  ctx.db
    .prepare('INSERT INTO audit_events (at, actor, action, entity_type, entity_id, details_json) VALUES (?, ?, ?, ?, ?, ?)')
    .run(ctx.clock.nowIso(), actor, action, entity.type ?? null, entity.id ?? null, JSON.stringify(details));
}

export function json<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
