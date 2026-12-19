-- Saved places: owner-named locations used to label trip start/end points in
-- the PWA. Labels only; trips and exports keep their street addresses.
CREATE TABLE places (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'owner',
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  radius_m INTEGER NOT NULL DEFAULT 150,
  address TEXT,
  suggested_category TEXT
    CHECK (suggested_category IS NULL OR suggested_category IN ('business', 'commuting', 'personal')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_places_owner ON places (owner_id);
