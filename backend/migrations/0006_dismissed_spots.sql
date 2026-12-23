-- Spots the owner said never to suggest as a saved place ("Never here").
-- A suggestion whose centre falls within 100 m of one is left out.
CREATE TABLE dismissed_spots (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'owner',
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_dismissed_spots_owner ON dismissed_spots (owner_id);
