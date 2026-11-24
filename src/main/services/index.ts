import { openDatabase } from '../db/database';
import { buildPaths, systemClock, type Clock, type Ctx } from './core';
import { RotatingLogger, type Logger } from './logger';
import { SettingsService } from './settings-service';
import { MediaService } from './media-service';
import { ContentService } from './content-service';
import { CompetitionService } from './competition-service';
import { SessionService } from './session-service';
import { BackupService } from './backup-service';

export interface Services {
  ctx: Ctx;
  settings: SettingsService;
  media: MediaService;
  content: ContentService;
  competitions: CompetitionService;
  sessions: SessionService;
  backup: BackupService;
  openDb(): void;
  closeDb(): void;
}

export interface CreateOptions {
  dataRoot: string;
  appVersion: string;
  logger?: Logger;
  clock?: Clock;
}

export function createServices(opts: CreateOptions): Services {
  const paths = buildPaths(opts.dataRoot);
  const log = opts.logger ?? new RotatingLogger(paths.logsDir);
  const open = () =>
    openDatabase(paths.dbFile, {
      beforeMigrate: (db, from, to) => {
        const copy = BackupService.preMigrationCopy(db, paths.backupsDir, from, to);
        log.info('db.pre_migration_backup', { from, to, copy });
      },
    });
  const ctx: Ctx = { db: open(), paths, log, clock: opts.clock ?? systemClock };
  const settings = new SettingsService(ctx);
  const media = new MediaService(ctx);
  const content = new ContentService(ctx, media, settings);
  const competitions = new CompetitionService(ctx, content);
  const sessions = new SessionService(ctx, settings, content, competitions);
  const backup = new BackupService(ctx, media, content, opts.appVersion);
  return {
    ctx, settings, media, content, competitions, sessions, backup,
    openDb: () => { ctx.db = open(); },
    closeDb: () => { try { ctx.db.close(); } catch { /* already closed */ } },
  };
}
