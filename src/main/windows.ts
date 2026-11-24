import { BrowserWindow, app, shell, screen, type WebContents } from 'electron';
import { join } from 'node:path';

export interface WindowOptions {
  booth: boolean; // fullscreen booth mode
  devTools: boolean;
  /**
   * False only for a deliberately windowed run (`--windowed` / CTH_WINDOWED), where a window must
   * never take over the screen. True elsewhere, so the fullscreen and kiosk settings actually work
   * during development instead of silently doing nothing.
   */
  allowTakeover?: boolean;
  /** Open the operator dashboard next to the game at start-up (development convenience). */
  openAdminOnStart?: boolean;
}

export type RendererPage = 'player' | 'admin' | 'leaderboard';

const rendererUrl = (page: RendererPage) =>
  process.env['ELECTRON_RENDERER_URL'] ? `${process.env['ELECTRON_RENDERER_URL']}/${page}.html` : null;

function rendererFile(page: RendererPage) {
  return join(__dirname, `../renderer/${page}.html`);
}

/** Blocks navigation away from the app, new windows, webviews and permission requests. */
export function lockDown(contents: WebContents, page: RendererPage): void {
  const allowed = rendererUrl(page) ?? `file://${rendererFile(page).replace(/\\/g, '/')}`;
  contents.on('will-navigate', (e, url) => {
    if (!url.startsWith(allowed.split('?')[0]!)) e.preventDefault();
  });
  contents.on('will-redirect', (e) => e.preventDefault());
  contents.on('will-attach-webview', (e) => e.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function load(win: BrowserWindow, page: RendererPage): void {
  const url = rendererUrl(page);
  if (url) void win.loadURL(url);
  else void win.loadFile(rendererFile(page));
}

function baseWebPreferences(_page: string, devTools: boolean): Electron.WebPreferences {
  return {
    preload: join(__dirname, '../preload/index.js'),
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    spellcheck: false,
    devTools,
    backgroundThrottling: false,
    autoplayPolicy: 'user-gesture-required',
  };
}

export function createPlayerWindow(opts: WindowOptions, displayId: number | null = null): BrowserWindow {
  const display = resolveDisplay(displayId);
  const { width, height } = display.workAreaSize;
  const win = new BrowserWindow({
    x: display.bounds.x + (opts.booth ? 0 : Math.max(0, Math.round((width - Math.min(1600, width)) / 2))),
    y: display.bounds.y + (opts.booth ? 0 : Math.max(0, Math.round((height - Math.min(900, height)) / 2))),
    width: opts.booth ? width : Math.min(1600, width),
    height: opts.booth ? height : Math.min(900, height),
    minWidth: 1024,
    minHeight: 600,
    fullscreen: opts.booth,
    autoHideMenuBar: true,
    backgroundColor: '#0B0614',
    show: false,
    title: 'Complete the Hit',
    webPreferences: baseWebPreferences('player', opts.devTools),
  });
  win.setMenu(null);
  lockDown(win.webContents, 'player');
  win.once('ready-to-show', () => win.show());
  if (opts.booth) {
    win.on('leave-full-screen', () => setTimeout(() => !win.isDestroyed() && win.setFullScreen(true), 200));
  }
  load(win, 'player');
  return win;
}

export function createAdminWindow(opts: WindowOptions, parent: BrowserWindow | null): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    fullscreen: opts.booth,
    autoHideMenuBar: true,
    backgroundColor: '#12101A',
    show: false,
    title: 'Complete the Hit — Operator',
    ...(parent && opts.booth ? { parent } : {}),
    webPreferences: baseWebPreferences('admin', opts.devTools),
  });
  win.setMenu(null);
  lockDown(win.webContents, 'admin');
  win.once('ready-to-show', () => {
    win.show();
    win.focus();
  });
  load(win, 'admin');
  return win;
}

export interface DisplayInfo {
  id: number;
  label: string;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
  primary: boolean;
  /** True while a window of the app is on this display. */
  internal: boolean;
}

/** Every display Electron can see, in a stable left-to-right order. */
export function listDisplays(): DisplayInfo[] {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen
    .getAllDisplays()
    .slice()
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)
    .map((d, i) => ({
      id: d.id,
      label: `${d.id === primaryId ? 'Primary' : `Display ${i + 1}`} — ${d.size.width}×${d.size.height}${d.scaleFactor !== 1 ? ` @${d.scaleFactor}x` : ''}`,
      bounds: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height },
      scaleFactor: d.scaleFactor,
      primary: d.id === primaryId,
      internal: d.internal,
    }));
}

/**
 * Resolves a stored display id. Ids are not stable across reboots or re-plugging, so an unknown id
 * falls back to the primary display rather than putting a window somewhere invisible.
 */
export function resolveDisplay(displayId: number | null): Electron.Display {
  if (displayId !== null) {
    const found = screen.getAllDisplays().find((d) => d.id === displayId);
    if (found) return found;
  }
  return screen.getPrimaryDisplay();
}

/**
 * Moves a window onto a display and optionally makes it fullscreen there. Fullscreen has to be
 * released before the move or Windows keeps the window on its old monitor.
 */
export function placeOnDisplay(win: BrowserWindow, displayId: number | null, fullscreen: boolean, kiosk = false): void {
  if (win.isDestroyed()) return;

  const apply = (): void => {
    if (win.isDestroyed()) return;
    const display = resolveDisplay(displayId);
    const { x, y, width, height } = display.bounds;
    if (kiosk) {
      win.setBounds({ x, y, width, height });
      win.setKiosk(true);
      return;
    }
    if (win.isFullScreen()) win.setFullScreen(false);
    if (fullscreen) {
      win.setBounds({ x, y, width, height });
      win.setFullScreen(true);
      return;
    }
    const w = Math.min(win.getBounds().width || 1600, width);
    const h = Math.min(win.getBounds().height || 900, height);
    win.setBounds({ x: x + Math.round((width - w) / 2), y: y + Math.round((height - h) / 2), width: w, height: h });
  };

  if (win.isKiosk() && !kiosk) {
    /*
     * Leaving kiosk mode has to settle before Windows will accept a new fullscreen state or new
     * bounds. Setting both in the same tick leaves the window stuck in kiosk, so the rest of the
     * placement waits a beat.
     */
    win.setKiosk(false);
    setTimeout(apply, 60);
    return;
  }
  apply();
}

/** The dedicated fullscreen leaderboard window for a public-facing screen. */
export function createLeaderboardWindow(opts: WindowOptions, displayId: number | null): BrowserWindow {
  const display = resolveDisplay(displayId);
  const win = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    fullscreen: true,
    autoHideMenuBar: true,
    backgroundColor: '#0B0614',
    show: false,
    title: 'Complete the Hit — Leaderboard',
    webPreferences: baseWebPreferences('leaderboard', opts.devTools),
  });
  win.setMenu(null);
  lockDown(win.webContents, 'leaderboard');
  win.once('ready-to-show', () => {
    win.show();
    // It is a display, not a control surface: it must never steal focus from the booth.
    win.setFullScreen(true);
    win.blur();
  });
  load(win, 'leaderboard');
  return win;
}

/** Opens a folder for the operator (logs). Only ever called with app-controlled paths. */
export function openManagedFolder(path: string): void {
  void shell.openPath(path);
}

export function isDev(): boolean {
  return !app.isPackaged;
}
