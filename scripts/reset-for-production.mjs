/**
 * Prepares a booth's data folder for production.
 *
 * The app itself ships with no content, but a machine that has been used for rehearsal, testing or
 * demonstration still carries that history in its data folder. This removes it without touching the
 * operator PIN, the settings or any content you want to keep.
 *
 *   node scripts/reset-for-production.mjs --history --demo
 *   node scripts/reset-for-production.mjs --all --dry-run
 *
 * Targets (choose at least one):
 *   --history   Every session and recorded round (and any competition rows left by older versions).
 *   --demo      Songs tagged "demo" and any pack that uses them.
 *   --content   ALL songs and packs, whether tagged or not.
 *   --all       Shorthand for --history --content.
 *
 * Options:
 *   --dry-run   Report what would be removed and change nothing.
 *   --data-dir <path>   Override the data folder (default: %APPDATA%/Complete the Hit).
 *   --yes       Skip the confirmation prompt.
 *
 * A timestamped copy of the database is written to the backups folder before anything is deleted.
 * Recorded rounds and published content are protected by database triggers; those triggers are
 * dropped and recreated verbatim around the deletions, so the schema is unchanged afterwards.
 */
import Database from 'better-sqlite3';
import { createInterface } from 'node:readline/promises';
import { copyFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const valueOf = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };

const dryRun = has('--dry-run');
const wantHistory = has('--history') || has('--all');
const wantContent = has('--content') || has('--all');
const wantDemo = has('--demo');

if (!wantHistory && !wantContent && !wantDemo) {
  console.error('Nothing to do. Pass at least one of --history, --demo, --content, --all (see the header of this file).');
  process.exit(2);
}

const dataRoot = valueOf('--data-dir') ?? join(process.env.APPDATA ?? join(process.env.HOME ?? '.', '.config'), 'Complete the Hit');
const dbFile = join(dataRoot, 'data', 'complete-the-hit.sqlite');
if (!existsSync(dbFile)) {
  console.error(`No database at ${dbFile}\nPass --data-dir <path> if the booth stores its data elsewhere.`);
  process.exit(1);
}

const db = new Database(dbFile);
db.pragma('foreign_keys = ON');
const all = (sql, ...p) => db.prepare(sql).all(...p);
const one = (sql, ...p) => db.prepare(sql).get(...p);
const count = (t) => one(`SELECT COUNT(*) AS n FROM ${t}`).n;

// ---------------------------------------------------------------- what will go
const demoSongIds = wantDemo
  ? all(`SELECT DISTINCT song_id AS id FROM question_versions
         WHERE EXISTS (SELECT 1 FROM json_each(question_versions.tags_json) WHERE lower(json_each.value) = 'demo')`).map((r) => r.id)
  : [];
const songIds = wantContent ? all('SELECT id FROM songs').map((r) => r.id) : demoSongIds;

let packIds = [];
if (wantContent) packIds = all('SELECT id FROM packs').map((r) => r.id);
else if (songIds.length) {
  const ph = songIds.map(() => '?').join(',');
  packIds = all(
    `SELECT DISTINCT pv.pack_id AS id FROM pack_rounds pr
     JOIN pack_versions pv ON pv.id = pr.pack_version_id
     JOIN question_versions qv ON qv.id = pr.question_version_id
     WHERE qv.song_id IN (${ph})`, ...songIds).map((r) => r.id);
}

const plan = [];
if (wantHistory) plan.push(['sessions', count('sessions')], ['recorded rounds', count('session_rounds')], ['competitions', count('competitions')]);
if (songIds.length) plan.push(['songs', songIds.length]);
if (packIds.length) plan.push(['packs', packIds.length]);

console.log(`Data folder: ${dataRoot}`);
console.log('About to remove:');
for (const [label, n] of plan) console.log(`  ${String(n).padStart(6)}  ${label}`);
if (songIds.length) {
  console.log('\nSongs:');
  const ph = songIds.map(() => '?').join(',');
  for (const r of all(`SELECT internal_title AS t FROM songs WHERE id IN (${ph}) ORDER BY t`, ...songIds)) console.log(`   - ${r.t}`);
}
if (packIds.length) {
  console.log('\nPacks:');
  const ph = packIds.map(() => '?').join(',');
  for (const r of all(`SELECT name FROM packs WHERE id IN (${ph}) ORDER BY name`, ...packIds)) console.log(`   - ${r.name}`);
}

const kept = all('SELECT id, internal_title AS t FROM songs').filter((r) => !songIds.includes(r.id));
console.log(kept.length ? `\nKept: ${kept.map((r) => `"${r.t}"`).join(', ')}` : '\nKept: no songs remain.');
console.log('The operator PIN and all settings are kept either way.');

if (dryRun) { console.log('\n--dry-run: nothing was changed.'); db.close(); process.exit(0); }

if (!has('--yes')) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('\nType RESET to proceed: ');
  rl.close();
  if (answer.trim() !== 'RESET') { console.log('Cancelled. Nothing was changed.'); db.close(); process.exit(1); }
}

// ---------------------------------------------------------------- backup first
const backupsDir = join(dataRoot, 'backups');
mkdirSync(backupsDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupFile = join(backupsDir, `pre-reset-${stamp}.sqlite`);
db.pragma('wal_checkpoint(TRUNCATE)');
copyFileSync(dbFile, backupFile);
console.log(`\nBackup written: ${backupFile}`);

// ---------------------------------------------------------------- delete
// Immutability triggers are the point of this schema, so they are restored exactly as they were.
const triggers = all("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL");

db.transaction(() => {
  for (const t of triggers) db.exec(`DROP TRIGGER IF EXISTS ${t.name}`);

  if (wantHistory) {
    db.exec('DELETE FROM session_rounds');
    db.exec('DELETE FROM sessions');
    db.exec('DELETE FROM competitions');
  }
  if (packIds.length) {
    const ph = packIds.map(() => '?').join(',');
    db.prepare(`DELETE FROM pack_rounds WHERE pack_version_id IN (SELECT id FROM pack_versions WHERE pack_id IN (${ph}))`).run(...packIds);
    db.prepare(`DELETE FROM pack_versions WHERE pack_id IN (${ph})`).run(...packIds);
    db.prepare(`DELETE FROM packs WHERE id IN (${ph})`).run(...packIds);
  }
  if (songIds.length) {
    const ph = songIds.map(() => '?').join(',');
    db.prepare(`DELETE FROM question_versions WHERE song_id IN (${ph})`).run(...songIds);
    db.prepare(`DELETE FROM songs WHERE id IN (${ph})`).run(...songIds);
  }

  // Pack versions that no longer exist cannot stay live. The value is a list of ids (older
  // versions stored a single id).
  const active = one("SELECT value_json AS v FROM app_settings WHERE key = 'active_pack_version_id'");
  if (active) {
    let ids = [];
    try { const v = JSON.parse(active.v); ids = Array.isArray(v) ? v : [v]; } catch { ids = []; }
    const kept = ids.filter((id) => typeof id === 'string' && one('SELECT 1 AS x FROM pack_versions WHERE id = ?', id));
    if (kept.length !== ids.length) {
      db.prepare("UPDATE app_settings SET value_json = ? WHERE key = 'active_pack_version_id'").run(JSON.stringify(kept));
      console.log(`Took ${ids.length - kept.length} removed pack(s) off live.`);
    }
  }
  db.exec("DELETE FROM app_settings WHERE key = 'sample_seeded'");

  db.prepare('INSERT INTO audit_events (at, actor, action, entity_type, entity_id, details_json) VALUES (?, ?, ?, NULL, NULL, ?)')
    .run(new Date().toISOString(), 'maintenance', 'data.reset_for_production', JSON.stringify({ history: wantHistory, songs: songIds.length, packs: packIds.length }));

  for (const t of triggers) db.exec(t.sql);
})();

// ---------------------------------------------------------------- orphaned media
// Same rule the admin's "Media cleanup" uses: unreferenced by any song version and by the settings blob.
const mediaDir = join(dataRoot, 'media');
let removedMedia = 0;
for (const row of all('SELECT id, kind, stored_name FROM media_assets')) {
  const refs = one(
    `SELECT (SELECT COUNT(*) FROM question_versions WHERE audio_asset_id = ?)
          + (SELECT COUNT(*) FROM app_settings WHERE key = 'settings' AND value_json LIKE '%' || ? || '%') AS n`,
    row.id, row.id).n;
  if (refs > 0) continue;
  db.prepare('DELETE FROM media_assets WHERE id = ?').run(row.id);
  try { unlinkSync(join(mediaDir, row.kind, row.stored_name)); } catch { /* already gone */ }
  removedMedia++;
}
// Files with no row at all (interrupted imports).
for (const kind of ['audio', 'image']) {
  const dir = join(mediaDir, kind);
  if (!existsSync(dir)) continue;
  const known = new Set(all('SELECT stored_name AS s FROM media_assets').map((r) => r.s));
  for (const f of readdirSync(dir)) {
    if (known.has(f) || f.endsWith('.importing')) continue;
    try { unlinkSync(join(dir, f)); removedMedia++; } catch { /* ignore */ }
  }
}

db.exec('VACUUM');
const remaining = { songs: count('songs'), packs: count('packs'), sessions: count('sessions'), competitions: count('competitions'), media: count('media_assets') };
db.close();

console.log(`Removed ${removedMedia} unreferenced media file(s).`);
console.log('Remaining:', Object.entries(remaining).map(([k, v]) => `${k}=${v}`).join('  '));
console.log('\nDone. Open the admin dashboard and check Overview reports READY before the booth goes live.');
