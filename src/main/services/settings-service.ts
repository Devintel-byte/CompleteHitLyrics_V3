import { DEFAULT_SETTINGS, SettingsSchema, adoptLegacyBrandColors, mergeSettings, type Settings } from '@shared/settings';
import { audit, type Ctx } from './core';

const KEY = 'settings';
const ACTIVE_PACK_KEY = 'active_pack_version_id';
const LAST_BACKUP_KEY = 'last_backup_at';

export class SettingsService {
  constructor(private readonly ctx: Ctx) {}

  get(): Settings {
    const row = this.ctx.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(KEY) as { value_json: string } | undefined;
    if (!row) return structuredClone(DEFAULT_SETTINGS);
    try {
      const stored: unknown = JSON.parse(row.value_json);
      const merged = mergeSettings(DEFAULT_SETTINGS, stored);
      const parsed = SettingsSchema.safeParse(merged);
      if (parsed.success) return adoptLegacyBrandColors(stored, parsed.data);
      this.ctx.log.warn('Stored settings invalid; using defaults', { issues: parsed.error.issues.slice(0, 5) });
    } catch (e) {
      this.ctx.log.error('Stored settings unreadable; using defaults', { error: e });
    }
    return structuredClone(DEFAULT_SETTINGS);
  }

  /** Validated in the main process regardless of what the admin UI already checked. */
  save(next: unknown, actor = 'operator'): Settings {
    const parsed = SettingsSchema.parse(next);
    const before = this.get();
    this.ctx.db
      .prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at')
      .run(KEY, JSON.stringify(parsed), this.ctx.clock.nowIso());
    audit(this.ctx, 'settings.update', { type: 'settings' }, { changed: diffKeys(before, parsed) }, actor);
    return parsed;
  }

  getValue(key: string): string | null {
    const row = this.ctx.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as { value_json: string } | undefined;
    return row ? (JSON.parse(row.value_json) as string | null) : null;
  }
  setValue(key: string, value: string | null): void {
    this.ctx.db
      .prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at')
      .run(key, JSON.stringify(value), this.ctx.clock.nowIso());
  }
  /**
   * The pack versions that are live. Any number can be live at once; each session draws its songs
   * from all of them. The value used to be a single id (one live pack), which still reads correctly.
   */
  livePackVersionIds(): string[] {
    const row = this.ctx.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(ACTIVE_PACK_KEY) as { value_json: string } | undefined;
    if (!row) return [];
    try {
      const v: unknown = JSON.parse(row.value_json);
      if (typeof v === 'string') return [v];
      if (Array.isArray(v)) return [...new Set(v.filter((x): x is string => typeof x === 'string'))];
    } catch { /* unreadable: treat as none live */ }
    return [];
  }
  setLivePackVersionIds(ids: readonly string[]): void {
    this.ctx.db
      .prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at')
      .run(ACTIVE_PACK_KEY, JSON.stringify([...new Set(ids)]), this.ctx.clock.nowIso());
  }
  lastBackupAt(): string | null { return this.getValue(LAST_BACKUP_KEY); }
  setLastBackupAt(iso: string): void { this.setValue(LAST_BACKUP_KEY, iso); }
}

function diffKeys(a: unknown, b: unknown, prefix = ''): string[] {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) || Array.isArray(b)) {
    return JSON.stringify(a) === JSON.stringify(b) ? [] : [prefix || '(root)'];
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].flatMap((k) => diffKeys((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], prefix ? `${prefix}.${k}` : k));
}
