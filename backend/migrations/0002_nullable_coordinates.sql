-- Manual and imported trips often have addresses but no coordinates (a missed
-- drive typed in by hand, or a TripLog CSV row). Make the four coordinate
-- columns nullable. SQLite cannot drop NOT NULL in place, so rebuild the table
-- and copy every row across unchanged.

CREATE TABLE trips_new (
  id TEXT PRIMARY KEY,
  vehicle_name TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  start_lat REAL,
  start_lng REAL,
  end_lat REAL,
  end_lng REAL,
  start_address TEXT,
  end_address TEXT,
  distance_miles REAL NOT NULL,
  encoded_polyline TEXT,
  category TEXT NOT NULL DEFAULT 'unassigned'
    CHECK (category IN ('unassigned', 'business', 'commuting', 'personal')),
  purpose_note TEXT,
  review_status TEXT NOT NULL DEFAULT 'unreviewed'
    CHECK (review_status IN ('unreviewed', 'reviewed')),
  distance_source TEXT NOT NULL
    CHECK (distance_source IN ('gps_measured', 'gap_routed', 'manual', 'imported')),
  trigger_source TEXT NOT NULL
    CHECK (trigger_source IN ('cdm_bt', 'in_vehicle_bt_check', 'gap_fill', 'manual', 'imported')),
  captured_at TEXT NOT NULL,
  reviewed_at TEXT,
  gap_dismissed_reason TEXT,
  gap_dismissed_prev_trip_id TEXT
);

INSERT INTO trips_new SELECT
  id, vehicle_name, started_at, ended_at,
  start_lat, start_lng, end_lat, end_lng,
  start_address, end_address, distance_miles, encoded_polyline,
  category, purpose_note, review_status, distance_source, trigger_source,
  captured_at, reviewed_at, gap_dismissed_reason, gap_dismissed_prev_trip_id
FROM trips;

DROP TABLE trips;
ALTER TABLE trips_new RENAME TO trips;

CREATE INDEX idx_trips_review_status_started_at
  ON trips (review_status, started_at DESC);

CREATE INDEX idx_trips_vehicle_started_at
  ON trips (vehicle_name, started_at DESC);
