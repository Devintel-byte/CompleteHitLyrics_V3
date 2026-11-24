import { app, dialog, protocol, session } from 'electron';
import { createReadStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServices, type Services } from './services';
import { AppController } from './controller';
import { isDev } from './windows';

const MEDIA_SCHEME = 'cth-media';

// Must run before 'ready'.
protocol.registerSchemesAsPrivileged([
  { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: false } },
]);

// No telemetry, no background networking, no remote content.
app.commandLine.appendSwitch('disable-features', 'Translate,MediaRouter,OptimizationHints,AutofillServerCommunication');
app.commandLine.appendSwitch('autoplay-policy', 'user-gesture-required');

const argv = process.argv.slice(1);
const windowed = argv.includes('--windowed') || process.env['CTH_WINDOWED'] === '1';
const dataRootOverride = process.env['CTH_DATA_DIR'];
if (dataRootOverride) app.setPath('userData', dataRootOverride);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let services: Services | null = null;
  let controller: AppController | null = null;

  app.on('second-instance', () => {
    const w = controller?.player;
    if (w) {
      if (w.isMinimized()) w.restore();
      w.focus();
    }
  });

  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-attach-webview', (ev) => ev.preventDefault());
  });

  app.whenReady().then(async () => {
    const appVersion = app.getVersion();
    try {
      services = createServices({ dataRoot: app.getPath('userData'), appVersion });
    } catch (e) {
      dialog.showErrorBox('Complete the Hit cannot start', `The local database could not be opened.\n\n${(e as Error).message}\n\nSee the Troubleshooting guide: "Database cannot be opened".`);
      app.exit(1);
      return;
    }
    const s = services;
    s.ctx.log.info('app.start', { version: appVersion, electron: process.versions.electron, packaged: app.isPackaged, dataRoot: s.ctx.paths.root });
    process.on('uncaughtException', (err) => s.ctx.log.error('main.uncaught', { error: err }));
    process.on('unhandledRejection', (err) => s.ctx.log.error('main.unhandled_rejection', { error: err }));

    s.sessions.recoverOnStartup();

    // Managed media: only asset ids are accepted, resolved to files inside managed storage.
    protocol.handle(MEDIA_SCHEME, async (request) => {
      try {
        if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
        const url = new URL(request.url);
        const id = url.hostname === 'asset' ? url.pathname.replace(/^\//, '') : '';
        const resolved = s.media.resolveForServing(id);
        if (!resolved) return new Response('Not found', { status: 404 });
        // Streamed straight from managed storage (never via a file: URL, which the request filter blocks).
        const size = statSync(resolved.path).size;
        const body = Readable.toWeb(createReadStream(resolved.path)) as unknown as ReadableStream;
        return new Response(body, { status: 200, headers: { 'Content-Type': resolved.mime, 'Content-Length': String(size), 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
      } catch (e) {
        s.ctx.log.error('media.protocol_error', { error: e });
        return new Response('Error', { status: 500 });
      }
    });

    const dev = isDev();
    const csp = [
      "default-src 'self'",
      `script-src 'self'${dev ? " 'unsafe-inline'" : ''}`,
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: ${MEDIA_SCHEME}:`,
      `media-src 'self' ${MEDIA_SCHEME}:`,
      `connect-src 'self' ${MEDIA_SCHEME}:${dev ? ' ws://localhost:* http://localhost:*' : ''}`,
      "font-src 'self' data:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; ');
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } });
    });
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    // Block every request that is not app-local. file: is limited to the bundled renderer folder.
    const rendererDir = join(__dirname, '..', 'renderer').toLowerCase();
    const isRendererFile = (u: string) => {
      try { return fileURLToPath(u).toLowerCase().startsWith(rendererDir); } catch { return false; }
    };
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const u = details.url;
      const local = (u.startsWith('file:') && isRendererFile(u)) || u.startsWith(`${MEDIA_SCHEME}:`) || u.startsWith('data:') || u.startsWith('devtools:') || u.startsWith('blob:') ||
        (dev && /^(https?|wss?):\/\/localhost(:\d+)?\//.test(u));
      callback({ cancel: !local });
    });

    controller = new AppController(s, {
      booth: !windowed && !dev,
      devTools: dev || process.env['CTH_DEVTOOLS'] === '1',
      // A deliberately windowed run must never be taken over by fullscreen or kiosk mode.
      allowTakeover: !windowed,
      // `npm run dev` brings up the dashboard and the game together. CTH_OPEN_ADMIN=0 opts out.
      openAdminOnStart: dev && process.env['CTH_OPEN_ADMIN'] !== '0',
    }, appVersion);
    controller.registerIpc();
    controller.start();
  });

  app.on('before-quit', (e) => {
    if (controller && !controller.quitAllowed() && !isDev() && !windowed) {
      // Only the operator dashboard may quit a booth build.
      e.preventDefault();
      return;
    }
    controller?.stop();
    services?.ctx.log.info('app.quit');
    services?.closeDb();
  });

  app.on('window-all-closed', () => app.quit());
}
