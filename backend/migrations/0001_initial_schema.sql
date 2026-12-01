-- Phase 1 schema: one row per trip, with audit fields preserved for tax records.

CREATE TABLE trips (
  id TEXT PRIMARY KEY,
  vehicle_name TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  start_lat REAL NOT NULL,
  start_lng REAL NOT NULL,
  end_lat REAL NOT NULL,
  end_lng REAL NOT NULL,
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

-- Review queue: unreviewed first, newest trips first.
CREATE INDEX idx_trips_review_status_started_at
  ON trips (review_status, started_at DESC);

-- Per-vehicle gap detection and history (Phase 2) scan by vehicle, newest first.
CREATE INDEX idx_trips_vehicle_started_at
  ON trips (vehicle_name, started_at DESC);
