-- Multi-user support: each Cloudflare Access email gets its own tenant.
-- Existing rows stay with the legacy owner tenant.
ALTER TABLE trips ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'owner';

CREATE INDEX idx_trips_owner_started_at
  ON trips (owner_id, started_at DESC);

CREATE INDEX idx_trips_owner_review_status_started_at
  ON trips (owner_id, review_status, started_at DESC);
