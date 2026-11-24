/**
 * Makes sure the Electron binary is actually present after `npm install`.
 *
 * Electron is published as a small npm package plus a ~150 MB prebuilt binary that its own
 * postinstall downloads separately. That download goes to GitHub releases, which are reachable
 * over IPv4 only. On an IPv6-only connection it fails, npm reports success anyway, and the first
 * `npm run dev` stops with the unhelpful "Error: Electron uninstall".
 *
 * This runs after every install and:
 *   - does nothing when the binary is already there (the normal case, no network used);
 *   - otherwise downloads it, falling back to an IPv6-reachable mirror that serves the identical
 *     archives when the default host cannot be reached.
 *
 * Set ELECTRON_MIRROR yourself to use a different mirror, or ELECTRON_SKIP_BINARY_DOWNLOAD=1 to
 * skip this entirely (CI images that supply their own Electron).
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const electronDir = join(root, 'node_modules', 'electron');
const installer = join(electronDir, 'install.js');

if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD === '1') {
  console.log('ensure-electron: ELECTRON_SKIP_BINARY_DOWNLOAD=1, skipping.');
  process.exit(0);
}
if (!existsSync(installer)) {
  // Electron itself is not installed (e.g. `npm install --omit=dev`): nothing to do.
  process.exit(0);
}

/** The binary is present only when BOTH the marker file and the executable it names exist. */
function installed() {
  const marker = join(electronDir, 'path.txt');
  if (!existsSync(marker)) return false;
  try {
    return existsSync(join(electronDir, 'dist', readFileSync(marker, 'utf8').trim()));
  } catch {
    return false;
  }
}

if (installed()) process.exit(0);

const MIRRORS = [
  process.env.ELECTRON_MIRROR,
  undefined, // Electron's default (GitHub releases)
  'https://cdn.npmmirror.com/binaries/electron/',
].filter((m, i, a) => a.indexOf(m) === i);

let lastError;
let lastOutput = '';
for (const mirror of MIRRORS) {
  console.log(`ensure-electron: downloading the Electron binary${mirror ? ` from ${mirror}` : ''}…`);
  // A child process, so the installer's async download is fully finished before we check.
  const env = { ...process.env };
  if (mirror) env.ELECTRON_MIRROR = mirror;
  else delete env.ELECTRON_MIRROR;
  // Output is captured rather than inherited: a failing source prints a long stack trace, which is
  // only noise when the next source then succeeds. It is shown if every source fails.
  const r = spawnSync(process.execPath, [installer], { cwd: electronDir, env, encoding: 'utf8' });
  if (r.status === 0 && installed()) {
    console.log('ensure-electron: Electron binary installed.');
    process.exit(0);
  }
  lastError = r.error ?? new Error(`the installer exited with code ${r.status} and no binary appeared`);
  lastOutput = [r.stdout, r.stderr].filter(Boolean).join('').trim();
  console.log(`ensure-electron: that source did not work${mirror ? '' : ' (this is expected without a route to github.com)'}.`);
}

console.error(
  `\nensure-electron: could not download the Electron binary.\n` +
  `Reason: ${lastError?.message ?? lastError}\n` +
  (lastOutput ? `\n${lastOutput}\n` : '') + `\n` +
  `"npm run dev" will fail with "Error: Electron uninstall" until this succeeds.\n` +
  `Electron's binaries live on GitHub releases, which are reachable over IPv4 only, so this\n` +
  `usually means no route to github.com. Options:\n` +
  `  - set a reachable mirror:  ELECTRON_MIRROR=https://cdn.npmmirror.com/binaries/electron/ npm install electron --force\n` +
  `  - or copy node_modules/electron/dist from a machine that has it, and write "electron.exe" into node_modules/electron/path.txt\n`,
);
process.exit(1);
