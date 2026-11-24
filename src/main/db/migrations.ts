/**
 * Versioned, forward-only migrations. Each runs in its own transaction.
 * A pre-migration backup is taken by the caller whenever pending migrations exist on a non-empty database.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

const CONTENT_COLUMNS_QV = [
  'song_id', 'version', 'internal_title', 'song_title', 'artist', 'genre', 'tags_json', 'difficulty',
  'audio_asset_id', 'listening_start_ms', 'cut_ms', 'reveal_end_ms', 'correct_option_id', 'approval_notes', 'rights_notes', 'created_at',
];
const unchanged = (cols: string[]) => cols.map((c) => `NEW.${c} IS OLD.${c}`).join(' AND ');

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    sql: `
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE admin_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  params_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE auth_throttle (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until_ms INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE media_assets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('audio', 'image')),
  sha256 TEXT NOT NULL,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  duration_ms INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE (kind, sha256)
);

CREATE TABLE songs (
  id TEXT PRIMARY KEY,
  internal_title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE question_versions (
  id TEXT PRIMARY KEY,
  song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version >= 1),
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  internal_title TEXT NOT NULL,
  song_title TEXT NOT NULL DEFAULT '',
  artist TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard', 'hardest')),
  audio_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  listening_start_ms INTEGER,
  cut_ms INTEGER,
  reveal_end_ms INTEGER,
  correct_option_id TEXT,
  approval_notes TEXT NOT NULL DEFAULT '',
  rights_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  UNIQUE (song_id, version),
  CHECK (status = 'draft' OR (audio_asset_id IS NOT NULL AND correct_option_id IS NOT NULL
         AND listening_start_ms >= 0 AND listening_start_ms < cut_ms AND cut_ms < reveal_end_ms))
);
CREATE INDEX idx_qv_song ON question_versions(song_id, status);
CREATE INDEX idx_qv_audio ON question_versions(audio_asset_id);

CREATE TABLE answer_options (
  id TEXT PRIMARY KEY,
  question_version_id TEXT NOT NULL REFERENCES question_versions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 2),
  text TEXT NOT NULL,
  UNIQUE (question_version_id, position)
);

CREATE TABLE packs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE pack_versions (
  id TEXT PRIMARY KEY,
  pack_id TEXT NOT NULL REFERENCES packs(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version >= 1),
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  UNIQUE (pack_id, version)
);

CREATE TABLE pack_rounds (
  id TEXT PRIMARY KEY,
  pack_version_id TEXT NOT NULL REFERENCES pack_versions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  question_version_id TEXT REFERENCES question_versions(id) ON DELETE RESTRICT,
  warmup_text TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard', 'hardest')),
  reveal_metadata TEXT NOT NULL DEFAULT 'show' CHECK (reveal_metadata IN ('hide', 'show')),
  UNIQUE (pack_version_id, position)
);
CREATE INDEX idx_pack_rounds_q ON pack_rounds(question_version_id);

CREATE TABLE competitions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pack_version_id TEXT NOT NULL REFERENCES pack_versions(id) ON DELETE RESTRICT,
  config_hash TEXT NOT NULL,
  config_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'closed')),
  started_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE UNIQUE INDEX idx_one_active_competition ON competitions(status) WHERE status = 'active';

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'completed', 'abandoned', 'interrupted')),
  competition_id TEXT REFERENCES competitions(id) ON DELETE RESTRICT,
  pack_version_id TEXT NOT NULL REFERENCES pack_versions(id) ON DELETE RESTRICT,
  settings_json TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  round_count INTEGER NOT NULL CHECK (round_count >= 1),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  final_score INTEGER,
  correct_count INTEGER,
  total_answer_ms REAL,
  excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1)),
  exclusion_reason TEXT,
  interruption_json TEXT,
  recovery_pending INTEGER NOT NULL DEFAULT 0 CHECK (recovery_pending IN (0, 1))
);
CREATE INDEX idx_sessions_started ON sessions(started_at);
CREATE INDEX idx_sessions_status ON sessions(status);
CREATE INDEX idx_sessions_competition ON sessions(competition_id, status, excluded);

CREATE TABLE session_rounds (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  round_index INTEGER NOT NULL CHECK (round_index >= 0),
  question_version_id TEXT NOT NULL REFERENCES question_versions(id) ON DELETE RESTRICT,
  option_order_json TEXT NOT NULL,
  selected_option_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('correct', 'incorrect', 'timeout', 'interrupted')),
  response_ms REAL,
  base_points INTEGER NOT NULL DEFAULT 0 CHECK (base_points >= 0),
  speed_bonus INTEGER NOT NULL DEFAULT 0 CHECK (speed_bonus >= 0),
  round_score INTEGER NOT NULL DEFAULT 0 CHECK (round_score >= 0),
  recorded_at TEXT NOT NULL,
  UNIQUE (session_id, round_index)
);

CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_audit_at ON audit_events(at);

-- Published content is immutable. Only status transitions published -> archived are permitted.
CREATE TRIGGER trg_qv_immutable BEFORE UPDATE ON question_versions
WHEN OLD.status <> 'draft' AND NOT (NEW.status IN ('published', 'archived') AND ${unchanged(CONTENT_COLUMNS_QV)} AND NEW.published_at IS OLD.published_at)
BEGIN SELECT RAISE(ABORT, 'published question versions are immutable'); END;

CREATE TRIGGER trg_qv_no_delete BEFORE DELETE ON question_versions WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'published question versions cannot be deleted'); END;

CREATE TRIGGER trg_ao_immutable_ins BEFORE INSERT ON answer_options
WHEN (SELECT status FROM question_versions WHERE id = NEW.question_version_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'answers of published questions are immutable'); END;
CREATE TRIGGER trg_ao_immutable_upd BEFORE UPDATE ON answer_options
WHEN (SELECT status FROM question_versions WHERE id = OLD.question_version_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'answers of published questions are immutable'); END;
CREATE TRIGGER trg_ao_immutable_del BEFORE DELETE ON answer_options
WHEN (SELECT status FROM question_versions WHERE id = OLD.question_version_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'answers of published questions are immutable'); END;

CREATE TRIGGER trg_pv_immutable BEFORE UPDATE ON pack_versions
WHEN OLD.status <> 'draft' AND NOT (NEW.status IN ('published', 'archived') AND NEW.pack_id IS OLD.pack_id AND NEW.version IS OLD.version AND NEW.published_at IS OLD.published_at)
BEGIN SELECT RAISE(ABORT, 'published pack versions are immutable'); END;
CREATE TRIGGER trg_pv_no_delete BEFORE DELETE ON pack_versions WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'published pack versions cannot be deleted'); END;
CREATE TRIGGER trg_pr_immutable_ins BEFORE INSERT ON pack_rounds
WHEN (SELECT status FROM pack_versions WHERE id = NEW.pack_version_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'rounds of published packs are immutable'); END;
CREATE TRIGGER trg_pr_immutable_upd BEFORE UPDATE ON pack_rounds
WHEN (SELECT status FROM pack_versions WHERE id = OLD.pack_version_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'rounds of published packs are immutable'); END;
CREATE TRIGGER trg_pr_immutable_del BEFORE DELETE ON pack_rounds
WHEN (SELECT status FROM pack_versions WHERE id = OLD.pack_version_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'rounds of published packs are immutable'); END;

-- Recorded rounds are final.
CREATE TRIGGER trg_sr_immutable BEFORE UPDATE ON session_rounds
BEGIN SELECT RAISE(ABORT, 'recorded rounds are immutable'); END;
CREATE TRIGGER trg_sr_no_delete BEFORE DELETE ON session_rounds
BEGIN SELECT RAISE(ABORT, 'recorded rounds cannot be deleted'); END;
`,
  },
  {
    version: 2,
    name: 'allow_delete_unreferenced_question_versions',
    sql: `
-- Songs that were never used may be deleted outright from the admin. History stays protected:
-- a version referenced by any pack round or any played session round can still never be deleted.
DROP TRIGGER trg_qv_no_delete;
CREATE TRIGGER trg_qv_no_delete BEFORE DELETE ON question_versions
WHEN OLD.status <> 'draft' AND (
  EXISTS (SELECT 1 FROM pack_rounds WHERE question_version_id = OLD.id)
  OR EXISTS (SELECT 1 FROM session_rounds WHERE question_version_id = OLD.id)
)
BEGIN SELECT RAISE(ABORT, 'question versions used by a pack or a played session cannot be deleted'); END;
`,
  },
  {
    version: 3,
    name: 'remove_operator_pin',
    sql: `
-- The operator PIN was removed from the product, so the credential and throttle tables go with it.
-- Nothing else referenced them.
DROP TABLE IF EXISTS admin_credentials;
DROP TABLE IF EXISTS auth_throttle;
`,
  },
  {
    version: 4,
    name: 'song_captions',
    sql: `
-- Optional SubRip captions per question version. Stored as text: files are small, and keeping them in
-- the row means a published version's captions are covered by the same immutability guarantee as its
-- answers, so a past session can always be shown exactly what the player saw.
ALTER TABLE question_versions ADD COLUMN captions_srt TEXT;
ALTER TABLE question_versions ADD COLUMN captions_offset_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE question_versions ADD COLUMN captions_name TEXT;

-- The immutability trigger lists the columns that may not change once published, so it has to be
-- recreated now that there are three more of them.
DROP TRIGGER trg_qv_immutable;
CREATE TRIGGER trg_qv_immutable BEFORE UPDATE ON question_versions
WHEN OLD.status <> 'draft' AND NOT (NEW.status IN ('published', 'archived') AND ${unchanged([...CONTENT_COLUMNS_QV, 'captions_srt', 'captions_offset_ms', 'captions_name'])} AND NEW.published_at IS OLD.published_at)
BEGIN SELECT RAISE(ABORT, 'published question versions are immutable'); END;
`,
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;
