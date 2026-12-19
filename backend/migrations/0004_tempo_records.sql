-- Tempo time-tracking records read from the owner's Google Drive
-- (`Time track/tempo_records_automatic.csv`). Scoped by tenant like trips;
-- only the owner tenant is ever written. A sync replaces the tenant's rows.
CREATE TABLE tempo_records (
  owner_id TEXT NOT NULL DEFAULT 'owner',
  activity TEXT NOT NULL,
  started_at TEXT NOT NULL,      -- UTC ISO 8601
  ended_at TEXT NOT NULL,        -- UTC ISO 8601
  comment TEXT,
  categories TEXT,
  PRIMARY KEY (owner_id, started_at, ended_at, activity)
);

CREATE INDEX idx_tempo_records_owner_started_at
  ON tempo_records (owner_id, started_at);

-- One row per tenant: outcome of the latest Tempo sync attempt.
CREATE TABLE tempo_sync (
  owner_id TEXT PRIMARY KEY,
  synced_at TEXT,                -- last successful sync (UTC ISO)
  record_count INTEGER NOT NULL DEFAULT 0,
  latest_ended_at TEXT,
  last_error TEXT,               -- NULL after a successful sync
  last_attempt_at TEXT
);
