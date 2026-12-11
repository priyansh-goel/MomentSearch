CREATE TABLE IF NOT EXISTS workspace_sources (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), source_key TEXT NOT NULL,
  video_id TEXT REFERENCES videos(id) ON DELETE CASCADE, title TEXT NOT NULL, publisher TEXT NOT NULL,
  url TEXT NOT NULL, edition TEXT NOT NULL, published TEXT NOT NULL DEFAULT '', reference TEXT NOT NULL DEFAULT '',
  duration_s REAL NOT NULL DEFAULT 0, context TEXT NOT NULL DEFAULT '', exportable INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL,
  UNIQUE(account_id, source_key)
);
CREATE INDEX IF NOT EXISTS workspace_source_video ON workspace_sources(video_id);
CREATE TABLE IF NOT EXISTS workspace_evidence (
  id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES workspace_sources(id) ON DELETE CASCADE,
  entity TEXT NOT NULL, observation TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '', basis TEXT NOT NULL,
  sequence_name TEXT NOT NULL DEFAULT '',
  start_s REAL, end_s REAL, page INTEGER, image_path TEXT, visual_vector BLOB,
  CHECK ((page IS NOT NULL AND page >= 1 AND start_s IS NULL AND end_s IS NULL)
      OR (page IS NULL AND start_s >= 0 AND end_s > start_s))
);
CREATE INDEX IF NOT EXISTS workspace_evidence_source ON workspace_evidence(source_id);
CREATE TABLE IF NOT EXISTS workspace_pitch_facts (
  evidence_id TEXT PRIMARY KEY REFERENCES workspace_evidence(id) ON DELETE CASCADE,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_analysis_cache (
  account_id TEXT NOT NULL REFERENCES accounts(id), question TEXT NOT NULL, revision TEXT NOT NULL,
  result TEXT NOT NULL, PRIMARY KEY(account_id, question)
);
CREATE TABLE IF NOT EXISTS workspace_outputs (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), evidence_id TEXT NOT NULL REFERENCES workspace_evidence(id) ON DELETE CASCADE,
  title TEXT NOT NULL, decision TEXT NOT NULL, rationale TEXT NOT NULL, thesis TEXT NOT NULL,
  start_s REAL, end_s REAL, created_at REAL NOT NULL,
  UNIQUE(account_id,evidence_id,decision,thesis)
);
CREATE TABLE IF NOT EXISTS workspace_theses (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), thesis TEXT NOT NULL,
  updated_at REAL NOT NULL, UNIQUE(account_id,thesis)
);
CREATE TABLE IF NOT EXISTS pitch_recordings (
  account_id TEXT NOT NULL REFERENCES accounts(id), video_id TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
  startup TEXT NOT NULL, indexed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS workspace_briefs (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), question TEXT NOT NULL,
  report TEXT NOT NULL, created_at REAL NOT NULL, saved_at REAL
);
CREATE INDEX IF NOT EXISTS workspace_briefs_owner ON workspace_briefs(account_id,saved_at);
CREATE TABLE IF NOT EXISTS workspace_page_text (
  evidence_id TEXT PRIMARY KEY REFERENCES workspace_evidence(id) ON DELETE CASCADE, text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_event_records (
  evidence_id TEXT PRIMARY KEY REFERENCES workspace_evidence(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES workspace_sources(id) ON DELETE CASCADE,
  record_key TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  data TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_event_current
  ON workspace_event_records(source_id,record_key) WHERE active=1;
CREATE TABLE IF NOT EXISTS workspace_pitch_extractions (
  evidence_id TEXT PRIMARY KEY REFERENCES workspace_evidence(id) ON DELETE CASCADE, revision TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_deck_revisions (
  source_id TEXT PRIMARY KEY REFERENCES workspace_sources(id) ON DELETE CASCADE,
  family TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS current_workspace_deck ON workspace_deck_revisions(family) WHERE active=1;
-- Saved searches were replaced by Ask history (answers.analysis_json).
DROP TABLE IF EXISTS workspace_run_analysis;
DROP TABLE IF EXISTS workspace_runs;
