-- More spots for one saved place, such as a second parking lot. The place's
-- own lat/lng/radius_m stay its first spot, so clients that only know those
-- columns keep working; a stop inside any spot counts as the place.
CREATE TABLE place_pins (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'owner',
  place_id TEXT NOT NULL REFERENCES places (id) ON DELETE CASCADE,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  radius_m INTEGER NOT NULL DEFAULT 150,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_place_pins_owner ON place_pins (owner_id);
CREATE INDEX idx_place_pins_place ON place_pins (place_id);
