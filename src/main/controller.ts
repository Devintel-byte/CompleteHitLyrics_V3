import { app, dialog, powerMonitor, screen, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { basename, join } from 'node:path';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { AdminChannels, AdminSchemas, LeaderboardChannels, LeaderboardEvents, PlayerChannels, PlayerEvents, PlayerSchemas, type BootInfo, type OverviewDto, type PublicBranding } from '@shared/ipc';
import { maximumScore } from '@shared/scoring';
import { SRT_MAX_BYTES, SRT_MAX_CUES, parseSrt } from '@shared/srt';
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings';
import { handle } from './ipc/wrap';
import { AppError, audit } from './services/core';
import { MediaService } from './services/media-service';
import type { Services } from './services';
import { createAdminWindow, createLeaderboardWindow, createPlayerWindow, listDisplays, openManagedFolder, placeOnDisplay, resolveDisplay, type WindowOptions } from './windows';

const IDLE_PLAYER_STATES = new Set(['ATTRACT', 'BOOTING', 'OPERATOR_REQUIRED', 'LEADERBOARD', 'RESULTS', 'NAME_ENTRY']);

export class AppController {
  player: BrowserWindow | null = null;
  admin: BrowserWindow | null = null;
  board: BrowserWindow | null = null;
  private playerState = { state: 'BOOTING', inSession: false };
  private allowQuit = false;

  constructor(private readonly s: Services, private readonly opts: WindowOptions, private readonly appVersion: string) {}

  // ------------------------------------------------------------------ windows
  start(): void {
    const screens = this.s.settings.get().screens;
    this.player = createPlayerWindow(this.opts, screens.gameDisplayId);
    const p = this.player;
    p.on('close', (e) => {
      if (!this.allowQuit && this.opts.booth) {
        e.preventDefault();
        this.s.ctx.log.warn('quit.blocked', { reason: 'protected exit; use operator dashboard' });
      }
    });
    const sendVisibility = () => {
      if (p.isDestroyed()) return;
      p.webContents.send(PlayerEvents.visibility, !p.isMinimized() && p.isVisible());
    };
    p.on('minimize', sendVisibility);
    p.on('restore', sendVisibility);
    p.on('show', sendVisibility);
    p.on('hide', sendVisibility);
    p.webContents.on('did-finish-load', sendVisibility);

    p.on('closed', () => {
      this.player = null;
      if (this.admin && !this.admin.isDestroyed()) this.admin.close();
    });
    p.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const key = input.key.toLowerCase();
      if (input.control && input.shift && key === 'a') {
        event.preventDefault();
        this.requestAdmin();
      }
      // Block reload / devtools shortcuts in booth mode.
      if (this.opts.booth && ((input.control && (key === 'r' || key === 'w')) || key === 'f5' || key === 'f11' || key === 'f12' || (input.control && input.shift && key === 'i'))) {
        event.preventDefault();
      }
    });
    p.webContents.on('render-process-gone', (_e, details) => {
      this.s.ctx.log.error('player.render_process_gone', { reason: details.reason });
      if (details.reason !== 'clean-exit' && this.player && !this.player.isDestroyed()) {
        this.s.sessions.recoverOnStartup(); // flags the in-flight session for the operator
        setTimeout(() => this.player?.reload(), 1000);
      }
    });
    p.on('unresponsive', () => this.s.ctx.log.error('player.unresponsive'));
    powerMonitor.on('suspend', () => this.notifyPlayerInterrupted('the machine went to sleep'));
    powerMonitor.on('lock-screen', () => this.notifyPlayerInterrupted('the screen was locked'));
    // A monitor being plugged in or unplugged can leave a window on a display that no longer exists.
    screen.on('display-removed', () => this.applyScreens());
    screen.on('display-added', () => this.applyScreens());
    p.once('ready-to-show', () => this.applyScreens(true));

    // Development: bring up the dashboard beside the game so both are ready without a shortcut.
    // The game window keeps focus, so `npm run dev` lands on the attract screen as before.
    if (this.opts.openAdminOnStart) {
      p.once('ready-to-show', () => {
        this.openAdmin();
        setTimeout(() => { if (this.player && !this.player.isDestroyed()) this.player.focus(); }, 300);
      });
    }
  }

  stop(): void {
    /* nothing to tear down */
  }

  quitAllowed(): boolean { return this.allowQuit; }

  /**
   * A session was genuinely interrupted: the machine slept or the screen locked, so the player
   * cannot have been playing. Losing window focus is deliberately NOT one of these — minimising the
   * booth or clicking the dashboard on another monitor must never disturb a round.
   */
  private notifyPlayerInterrupted(reason: string): void {
    if (this.player && !this.player.isDestroyed() && this.playerState.inSession) {
      this.s.ctx.log.warn('player.interrupted', { reason, state: this.playerState.state });
      this.player.webContents.send(PlayerEvents.interrupted, reason);
    }
  }

  private notifyContentChanged(): void {
    if (this.player && !this.player.isDestroyed()) this.player.webContents.send(PlayerEvents.contentChanged);
    this.notifyBoardChanged();
  }

  /** Tells the leaderboard display to re-read the board (session finished, settings changed). */
  notifyBoardChanged(): void {
    if (this.board && !this.board.isDestroyed()) this.board.webContents.send(LeaderboardEvents.changed);
  }

  /** Opens, closes or moves the dedicated leaderboard window to match the saved settings. */
  syncBoardWindow(): void {
    const cfg = this.s.settings.get().screens.leaderboard;
    const open = this.board && !this.board.isDestroyed();
    if (!cfg.enabled) {
      if (open) this.board!.destroy();
      this.board = null;
      return;
    }
    if (open) {
      placeOnDisplay(this.board!, cfg.displayId, true);
      this.notifyBoardChanged();
      return;
    }
    this.board = createLeaderboardWindow(this.opts, cfg.displayId);
    this.board.on('closed', () => { this.board = null; });
  }

  /**
   * Re-applies the whole screen assignment: the game window, then the leaderboard window.
   *
   * `atStartup` keeps a development run usable. An installed booth comes up fullscreen or in kiosk
   * mode immediately, but when the dashboard opens beside the game at start-up, taking over the
   * screen would bury it. There the settings apply the moment the operator saves them or presses
   * "Put windows back", so the controls still demonstrably work.
   */
  applyScreens(atStartup = false): { gameDisplay: string; leaderboardDisplay: string | null } {
    const cfg = this.s.settings.get().screens;
    const mayTakeOver = this.opts.allowTakeover !== false && (!atStartup || this.opts.booth);
    const fullscreen = cfg.gameFullscreen && mayTakeOver;
    const kiosk = cfg.kiosk && mayTakeOver;
    this.takenOver = fullscreen || kiosk;
    if (this.player && !this.player.isDestroyed()) {
      placeOnDisplay(this.player, cfg.gameDisplayId, fullscreen, kiosk);
    }
    this.syncBoardWindow();
    // The game may have just taken the screen (or given it back), so re-check the dashboard.
    this.liftAdmin();
    if (this.admin && !this.admin.isDestroyed() && this.gameOwnsScreen()) this.admin.focus();
    const name = (id: number | null) => listDisplays().find((d) => d.id === resolveDisplay(id).id)?.label ?? 'Primary';
    return { gameDisplay: name(cfg.gameDisplayId), leaderboardDisplay: cfg.leaderboard.enabled ? name(cfg.leaderboard.displayId) : null };
  }

  /** Hidden entry points (shortcut / gesture). Never opens admin over an active session. */
  requestAdmin(): void {
    const active = this.s.sessions.hasActive();
    if (active || this.playerState.inSession) {
      this.player?.webContents.send(PlayerEvents.adminRequested);
      return;
    }
    this.openAdmin();
  }

  /**
   * Whether the game window was actually put into fullscreen or kiosk mode. Recorded when it is
   * applied rather than read back from the window: `setKiosk` does not take effect synchronously on
   * Windows, so asking the window straight afterwards gives the wrong answer.
   */
  private takenOver = false;

  private gameOwnsScreen(): boolean {
    return this.takenOver && !!this.player && !this.player.isDestroyed();
  }

  /** Keeps the dashboard on top for exactly as long as the game is covering the screen. */
  private liftAdmin(): void {
    if (!this.admin || this.admin.isDestroyed()) return;
    // The 'screen-saver' level is the only one Windows will place above a fullscreen or kiosk
    // window; at the default level the dashboard stays stuck behind the game.
    if (this.gameOwnsScreen()) this.admin.setAlwaysOnTop(true, 'screen-saver');
    else this.admin.setAlwaysOnTop(false);
  }

  openAdmin(): void {
    if (this.admin && !this.admin.isDestroyed()) {
      // The existing window is the common case for Ctrl+Shift+A, and it is the one that has to come
      // out from behind a kiosk game.
      this.liftAdmin();
      this.admin.show();
      this.admin.focus();
      return;
    }
    this.admin = createAdminWindow(this.opts, this.player);
    this.liftAdmin();
    this.admin.on('closed', () => {
      this.admin = null;
      this.player?.focus();
      this.notifyContentChanged();
    });
  }

  // ------------------------------------------------------------------ guards
  private playerGuard = (e: IpcMainInvokeEvent) => {
    if (!this.player || e.sender.id !== this.player.webContents.id) throw new AppError('FORBIDDEN', 'Not allowed.');
  };
  private boardGuard = (e: IpcMainInvokeEvent) => {
    if (!this.board || this.board.isDestroyed() || e.sender.id !== this.board.webContents.id) throw new AppError('FORBIDDEN', 'Not allowed.');
  };
  private adminSender = (e: IpcMainInvokeEvent) => {
    if (!this.admin || this.admin.isDestroyed() || e.sender.id !== this.admin.webContents.id) throw new AppError('FORBIDDEN', 'Not allowed.');
  };
  /**
   * The dashboard is not password protected, so this is the same check as adminSender: the call must
   * come from the live admin window. That window identity check is the actual IPC boundary.
   */
  private adminGuard = (e: IpcMainInvokeEvent) => this.adminSender(e);
  private assertIdleForRestore(): void {
    if (this.s.sessions.hasActive() || this.playerState.inSession || !IDLE_PLAYER_STATES.has(this.playerState.state)) {
      throw new AppError('NOT_IDLE', 'Finish or end the current player session first.');
    }
  }

  // ------------------------------------------------------------------ helpers
  private branding(settings: Settings): PublicBranding {
    const url = (id: string | null) => (id && this.s.media.facts(id)?.exists ? MediaService.url(id) : null);
    return { logoUrl: url(settings.branding.logoAssetId), backgroundUrl: url(settings.branding.backgroundAssetId) };
  }

  private bootInfo(): BootInfo {
    const settings = this.s.settings.get();
    const ready = this.s.content.readiness();
    return {
      appVersion: this.appVersion, settings, branding: this.branding(settings), ready: ready.ready, notReadyReasons: ready.reasons,
      pendingRecovery: this.s.sessions.pendingRecovery(), roundCount: settings.gameplay.songsPerSession,
      maxScore: maximumScore(settings.gameplay.songsPerSession, { correctAnswerPoints: settings.gameplay.correctPoints, maximumSpeedBonus: settings.gameplay.maxSpeedBonus }),
    };
  }

  private overview(): OverviewDto {
    const ready = this.s.content.readiness();
    const pack = ready.activePackVersionId ? this.s.content.packName(ready.activePackVersionId) : null;
    const comp = this.s.competitions.active();
    return {
      appVersion: this.appVersion,
      activePack: pack && ready.activePackVersionId ? { packName: pack.name, packVersionId: ready.activePackVersionId, version: pack.version } : null,
      ready: ready.ready, notReadyReasons: ready.reasons,
      missingMedia: this.s.media.missing().map((m) => ({ assetId: m.id, originalName: m.original_name })),
      invalidContent: this.s.content.invalidPublishedContent(),
      completedSessions: this.s.sessions.completedCount(), lastBackupAt: this.s.settings.lastBackupAt(),
      activeCompetition: comp ? { id: comp.id, name: comp.name } : null, dataPath: this.s.ctx.paths.root, logsPath: this.s.ctx.paths.logsDir,
    };
  }

  /** Re-anchors the active competition after a material change, so the next session is ranked separately. */
  private syncCompetition(): boolean {
    const ready = this.s.content.readiness();
    if (!ready.ready || !ready.activePackVersionId) return false;
    const settings = this.s.settings.get();
    return this.s.competitions.ensureForCurrent(settings, ready.activePackVersionId, settings.gameplay.songsPerSession).rolled;
  }

  private async saveDialog(title: string, defaultName: string, ext: { name: string; extensions: string[] }): Promise<string | null> {
    const res = await dialog.showSaveDialog(this.admin!, { title, defaultPath: join(app.getPath('documents'), defaultName), filters: [ext] });
    return res.canceled || !res.filePath ? null : res.filePath;
  }
  private async openDialog(title: string, ext: { name: string; extensions: string[] }): Promise<string | null> {
    const res = await dialog.showOpenDialog(this.admin!, { title, properties: ['openFile'], filters: [ext] });
    return res.canceled || !res.filePaths[0] ? null : res.filePaths[0];
  }

  // ------------------------------------------------------------------ IPC
  registerIpc(): void {
    const { s } = this;
    const log = s.ctx.log;
    const P = PlayerSchemas, A = AdminSchemas;
    const pg = this.playerGuard, ag = this.adminGuard;

    // ---- player
    handle(PlayerChannels.boot, null, pg, () => this.bootInfo(), log);
    handle(PlayerChannels.createSession, P.createSession, pg, (p) => s.sessions.create(p.nickname), log);
    handle(PlayerChannels.submitAnswer, P.submitAnswer, pg, (p) => s.sessions.submitAnswer(p), log);
    handle(PlayerChannels.confirmRound, P.confirmRound, pg, (p) => s.sessions.confirmRound(p.sessionId, p.roundIndex), log);
    handle(PlayerChannels.interruptRound, P.interruptRound, pg, (p) => s.sessions.interruptRound(p.sessionId, p.roundIndex, p.reason), log);
    handle(PlayerChannels.completeSession, P.completeSession, pg, (p) => {
      const summary = s.sessions.complete(p.sessionId);
      this.notifyBoardChanged(); // a new score just landed on the public board
      return summary;
    }, log);
    handle(PlayerChannels.abandonSession, P.abandonSession, pg, (p) => (s.sessions.abandon(p.sessionId, p.reason), { done: true as const }), log);
    handle(PlayerChannels.leaderboard, null, pg, () => {
      const settings = s.settings.get();
      if (!settings.display.leaderboardVisible) return { competitionName: null, entries: [] };
      return s.competitions.leaderboard(s.competitions.active()?.id ?? null, settings.display.leaderboardSize);
    }, log);
    handle(PlayerChannels.reportState, P.reportState, pg, (p) => ((this.playerState = p), null), log);
    handle(PlayerChannels.requestAdmin, null, pg, () => (this.requestAdmin(), null), log);
    handle(PlayerChannels.operatorResolve, P.operatorResolve, pg, (p) => {
      const a = p.action;
      if (a.kind === 'recovery') s.sessions.resolveRecovery(a.sessionId, a.decision);
      else if (a.kind === 'interruption') s.sessions.resolveInterruption(a.sessionId, a.decision);
      else {
        if (a.sessionId) s.sessions.resolveInterruption(a.sessionId, 'end_session');
        this.playerState = { state: 'ATTRACT', inSession: false };
        this.openAdmin();
      }
      audit(s.ctx, 'operator.decision', { type: 'session', id: 'sessionId' in a ? (a.sessionId ?? undefined) : undefined }, { kind: a.kind, decision: 'decision' in a ? a.decision : 'open_admin' });
      return null;
    }, log);
    handle(PlayerChannels.log, P.log, pg, (p) => (log[p.level](`renderer: ${p.message}`), null), log);

    // ---- leaderboard display (read-only)
    const bg = this.boardGuard;
    handle(LeaderboardChannels.boot, null, bg, () => {
      const settings = s.settings.get();
      return { settings, branding: this.branding(settings), competitionName: s.competitions.active()?.name ?? null };
    }, log);
    handle(LeaderboardChannels.board, null, bg, () => {
      const settings = s.settings.get();
      return s.competitions.leaderboard(s.competitions.active()?.id ?? null, settings.screens.leaderboard.size);
    }, log);

    // ---- admin: overview & media
    handle(AdminChannels.overview, null, ag, () => this.overview(), log);
    handle(AdminChannels.mediaImportAudio, null, ag, async () => {
      const file = await this.openDialog('Import audio', { name: 'Audio', extensions: ['wav', 'mp3', 'ogg', 'oga', 'opus', 'flac'] });
      return file ? s.media.toDto(await s.media.importFile(file, 'audio')) : null;
    }, log);
    handle(AdminChannels.captionsImport, null, ag, async () => {
      const file = await this.openDialog('Import captions', { name: 'SubRip captions', extensions: ['srt'] });
      if (!file) return null;
      const size = statSync(file).size;
      if (size > SRT_MAX_BYTES) throw new AppError('CAPTIONS_TOO_LARGE', `That file is ${(size / 1024).toFixed(0)} KB. The limit is ${SRT_MAX_BYTES / 1024} KB.`);
      // Read as UTF-8 and strip a BOM; the parser tolerates CRLF and the usual tool quirks.
      const srt = readFileSync(file, 'utf8');
      const { cues, warnings } = parseSrt(srt);
      if (cues.length === 0) throw new AppError('CAPTIONS_EMPTY', 'No caption cues could be read from that file.', warnings);
      if (cues.length > SRT_MAX_CUES) throw new AppError('CAPTIONS_TOO_MANY', `That file has ${cues.length} cues. The limit is ${SRT_MAX_CUES}.`);
      audit(s.ctx, 'captions.import', { type: 'captions' }, { name: basename(file), cues: cues.length });
      return { name: basename(file), srt, cueCount: cues.length, warnings };
    }, log);
    handle(AdminChannels.mediaImportImage, A.importImage, ag, async () => {
      const file = await this.openDialog('Import image', { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] });
      return file ? s.media.toDto(await s.media.importFile(file, 'image')) : null;
    }, log);
    handle(AdminChannels.mediaList, null, ag, () => s.media.list(), log);
    handle(AdminChannels.mediaCleanup, A.cleanup, ag, (p) => {
      const r = s.media.cleanupUnreferenced(p.dryRun);
      const total = r.assets.length + r.strayFiles.length;
      return { ok: true, message: p.dryRun ? `${total} item(s) can be removed.` : `Removed ${total} unreferenced item(s).`, details: [...r.assets, ...r.strayFiles] };
    }, log);

    // ---- admin: songs
    handle(AdminChannels.songsList, A.songList, ag, (p) => s.content.listSongs(p), log);
    handle(AdminChannels.songsGet, A.id, ag, (p) => s.content.getSong(p.id), log);
    handle(AdminChannels.songsCreate, A.createSong, ag, (p) => s.content.createSong(p.draft), log);
    handle(AdminChannels.songsSaveDraft, A.saveDraft, ag, (p) => s.content.saveDraft(p.versionId, p.draft), log);
    handle(AdminChannels.songsNewDraft, A.id, ag, (p) => s.content.newDraftFrom(p.id), log);
    handle(AdminChannels.songsDuplicate, A.id, ag, (p) => s.content.duplicateSong(p.id), log);
    handle(AdminChannels.songsPublish, A.id, ag, (p) => s.content.publish(p.id), log);
    handle(AdminChannels.songsArchive, A.id, ag, (p) => (s.content.archiveSong(p.id), this.notifyContentChanged(), null), log);
    handle(AdminChannels.songsUnarchive, A.id, ag, (p) => (s.content.unarchiveSong(p.id), this.notifyContentChanged(), null), log);
    handle(AdminChannels.songsDelete, A.id, ag, (p) => (s.content.deleteSong(p.id), this.notifyContentChanged(), null), log);
    handle(AdminChannels.songsDeleteDraft, A.id, ag, (p) => (s.content.deleteDraft(p.id), null), log);

    // ---- admin: packs
    handle(AdminChannels.packsList, null, ag, () => s.content.listPacks(), log);
    handle(AdminChannels.packsGet, A.id, ag, (p) => s.content.getPack(p.id), log);
    handle(AdminChannels.packsCreate, A.createPack, ag, (p) => s.content.createPack(p.name), log);
    handle(AdminChannels.packsSaveDraft, A.savePackDraft, ag, (p) => s.content.savePackDraft(p.packVersionId, p.rounds), log);
    handle(AdminChannels.packsNewDraft, A.id, ag, (p) => s.content.newPackDraft(p.id), log);
    handle(AdminChannels.packsPublish, A.id, ag, (p) => s.content.publishPack(p.id), log);
    handle(AdminChannels.packsActivate, A.id, ag, (p) => {
      s.content.activatePack(p.id);
      this.syncCompetition();
      this.notifyContentChanged();
      return null;
    }, log);
    handle(AdminChannels.packsArchive, A.id, ag, (p) => (s.content.archivePack(p.id), null), log);
    handle(AdminChannels.publishedQuestions, null, ag, () => s.content.publishedQuestions(), log);

    // ---- admin: settings
    handle(AdminChannels.settingsGet, null, ag, () => s.settings.get(), log);
    handle(AdminChannels.settingsUpdate, A.settings, ag, (p) => {
      for (const id of [p.settings.branding.logoAssetId, p.settings.branding.backgroundAssetId]) {
        if (id && s.media.get(id)?.kind !== 'image') throw new AppError('MEDIA_INVALID', 'Branding image not found.');
      }
      // Only re-place windows when the screen layout itself changed. Saving a theme or a timer must
      // never make the game jump to another monitor or go fullscreen underneath the dashboard.
      const before = JSON.stringify(s.settings.get().screens);
      const settings = s.settings.save(p.settings);
      const competitionRolled = this.syncCompetition();
      if (JSON.stringify(settings.screens) !== before) this.applyScreens();
      this.notifyContentChanged();
      return { settings, competitionRolled };
    }, log);
    handle(AdminChannels.settingsReset, A.confirm, ag, () => {
      const before = JSON.stringify(s.settings.get().screens);
      const settings = s.settings.save(structuredClone(DEFAULT_SETTINGS));
      this.syncCompetition();
      if (JSON.stringify(settings.screens) !== before) this.applyScreens();
      this.notifyContentChanged();
      return settings;
    }, log);

    // ---- admin: sessions & competitions
    handle(AdminChannels.sessionsList, A.sessionFilter, ag, (p) => s.sessions.list(p), log);
    handle(AdminChannels.sessionsGet, A.id, ag, (p) => s.sessions.detail(p.id), log);
    handle(AdminChannels.sessionsExportCsv, A.sessionFilter, ag, async (p) => {
      const csv = s.sessions.exportCsv(p);
      const file = await this.saveDialog('Export sessions', `sessions-${new Date().toISOString().slice(0, 10)}.csv`, { name: 'CSV', extensions: ['csv'] });
      if (!file) return { ok: false, message: 'Export cancelled.' };
      writeFileSync(file, '﻿' + csv, 'utf8');
      audit(s.ctx, 'sessions.export_csv', { type: 'sessions' }, { file });
      return { ok: true, message: 'Sessions exported.', path: file };
    }, log);
    handle(AdminChannels.sessionsSetExcluded, A.exclude, ag, (p) => (s.sessions.setExcluded(p.sessionId, p.excluded, p.reason), null), log);
    handle(AdminChannels.competitionsList, null, ag, () => s.competitions.list(), log);
    handle(AdminChannels.competitionsStart, A.startCompetition, ag, (p) => s.competitions.startNew(p.name, s.settings.get()), log);
    handle(AdminChannels.competitionsLeaderboard, A.id, ag, (p) => s.competitions.leaderboard(p.id), log);

    // ---- admin: backup / import / export
    handle(AdminChannels.backupCreate, null, ag, async () => {
      const file = await this.saveDialog('Save full backup', `complete-the-hit-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.cthbackup`, { name: 'Complete the Hit backup', extensions: ['cthbackup'] });
      if (!file) return { ok: false, message: 'Backup cancelled.' };
      await s.backup.createBackup(file);
      return { ok: true, message: 'Backup saved and verified.', path: file };
    }, log);
    handle(AdminChannels.backupRestore, A.confirm, ag, async () => {
      this.assertIdleForRestore();
      const file = await this.openDialog('Restore backup', { name: 'Complete the Hit backup', extensions: ['cthbackup'] });
      if (!file) return { ok: false, message: 'Restore cancelled.' };
      this.assertIdleForRestore();
      const r = await s.backup.restoreBackup(file, { close: () => s.closeDb(), reopen: () => (s.openDb(), s.ctx.db) });
      this.player?.reload();
      return { ok: true, message: 'Backup restored. A safety backup of the previous data was saved.', path: r.safetyBackup };
    }, log);
    handle(AdminChannels.contentExport, A.exportPack, ag, async (p) => {
      const file = await this.saveDialog('Export content package', 'content.cthpack', { name: 'Content package', extensions: ['cthpack'] });
      if (!file) return { ok: false, message: 'Export cancelled.' };
      await s.backup.exportContent(p.packVersionId, file);
      return { ok: true, message: 'Content package exported.', path: file };
    }, log);
    handle(AdminChannels.contentImport, A.importPack, ag, async (p) => {
      const file = await this.openDialog('Import pack', { name: 'Content package', extensions: ['cthpack'] });
      if (!file) return { ok: false, message: 'Import cancelled.' };
      const r = await s.backup.importContent(file, { mergeIntoPackId: p.mergeIntoPackId });
      const details: string[] = [];
      if (r.reusedSongs) details.push(`${r.reusedSongs} song(s) were already in your library and were reused.`);
      if (r.reusedMedia) details.push(`${r.reusedMedia} audio file(s) already existed and were reused.`);
      this.notifyContentChanged();
      const message = r.mergedInto
        ? `Merged into "${r.mergedInto}" as a new draft with ${r.roundCount} rounds. Review and publish it to go live.`
        : `Imported ${r.songs} song(s)${r.packName ? ` and pack draft "${r.packName}". Review and publish it to go live.` : '.'}`;
      if (r.mergedInto) details.push('The published version of that pack is unchanged until you publish the new draft.');
      return { ok: true, message, details };
    }, log);

    // ---- admin: system
    handle(AdminChannels.displaysList, null, ag, () => listDisplays(), log);
    handle(AdminChannels.screensApply, null, ag, () => this.applyScreens(), log);
    handle(AdminChannels.launchGame, null, ag, () => {
      this.admin?.close();
      this.player?.focus();
      return null;
    }, log);
    handle(AdminChannels.quitApp, A.confirm, ag, () => {
      audit(s.ctx, 'app.quit', {});
      this.allowQuit = true;
      setTimeout(() => app.quit(), 100);
      return null;
    }, log);
    handle(AdminChannels.openLogs, null, ag, () => (openManagedFolder(s.ctx.paths.logsDir), null), log);
  }
}
