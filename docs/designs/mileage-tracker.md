# Zero-Cost Android Tax Mileage Tracker

*   **Author:** twang
*   **Status:** Approved
*   **Date:** 2026-11-30

--------------------------------------------------------------------------------

## Overview

This document specifies a zero-cost (\$0/month) personal and business tax mileage tracker for an Android phone (Pixel 10 Pro) to replace TripLog (an existing third-party Android mileage-tracking app). The system separates background GPS trip capture from trip review and reporting: a thin, sideloaded Android capture app records drives triggered by configured car Bluetooth devices, and a Cloudflare Workers + Cloudflare D1 backend powers an authenticated mobile web review queue (PWA), tax exports, and a Phase 3 read-only remote Model Context Protocol (MCP) endpoint for Claude.

## The Problem

TripLog fails on four practical workflows required for reliable tax mileage logging:

1.  **Missed auto-starts:** On Pixel 10 Pro, TripLog frequently fails to start recording even after the phone connects to the car's Bluetooth. Toggling Bluetooth off and back on causes tracking to resume, indicating reliance on a single one-shot broadcast event that fails silently when missed or dropped by Android background restrictions.
2.  **No structured review queue:** TripLog does not separate unreviewed trips from reviewed trips, making it hard to track which drives still need personal vs. business classification, destination labels, and tax-purpose notes.
3.  **Unflagged distance gaps:** TripLog allows inserting a previous trip when a gap is noticed, but does not proactively flag location jumps between the end of one trip and the start of the next. Missed trips go unnoticed until tax time.
4.  **No recurring-trip assistance and buggy UI:** Repeated drives (same destinations, days, and purposes) must be manually re-entered in an unstable mobile interface, and there is no way to query mileage history from Claude without manual exports.

## Goals

*   **Reliable automatic capture on Pixel 10 Pro:** Automatically start and stop trip recording when connected to configured car Bluetooth devices, recover when an initial Bluetooth broadcast is missed, and buffer trips locally during dead zones without losing data.
*   **Immediate failure visibility:** Surface permission revocations, app hibernation warnings, upload stalls, and capture state directly on the phone so tracking gaps do not accumulate unnoticed.
*   **Fast human review queue:** Present unreviewed trips in a single mobile-friendly queue with one-tap triage, manual editing of category and tax-purpose notes, and explicit confirmation before a trip is marked reviewed.
*   **Proactive gap detection and road-distance fill:** Flag location jumps (> 400 m between Trip N end and Trip N+1 start) directly in the review queue, allowing either one-click routed-distance trip insertion or explicit dismissal.
*   **History-based recurring-trip suggestions:** Pre-fill suggested category, destination label, and notes from the most recent matching reviewed trip so repeated routes confirm in one tap without auto-finalizing tax entries.
*   **Tax-ready records and backups at \$0/month:** Stay strictly within Cloudflare's free tier and free map/routing tiers, preserve contemporaneous audit fields (`captured_at`, `reviewed_at`, `distance_source`, `purpose_note`), support tax-year CSV export, and run weekly Google Drive backups beyond D1's 7-day recovery window.
*   **Read-only Claude MCP access (Phase 3):** Allow Claude to answer mileage and tax summary questions over a read-only remote Model Context Protocol (MCP) endpoint while keeping all edits strictly under manual human review.

## Non-Goals

*   **Two-way Google Drive sync:** Google Drive will not be used as a primary database or bidirectional sync store.
*   **Automatic tax finalization:** The system will never mark a trip as reviewed or insert a missing trip into tax records without explicit human confirmation.
*   **Paid services or hardware:** No paid cloud plans, paid map/geocoding APIs, or cellular OBD-II/GPS trackers.
*   **Google Play Store distribution:** The Android capture app is built for personal sideloading on the Pixel 10 Pro and does not target multi-user Play Store release.
*   **Write actions via Claude MCP:** Claude will not create, edit, classify, or delete trips through MCP.

## Critical User Journeys (CUJs)

### CUJ 1: Automatic Trip Capture and Missed-Broadcast Recovery

*   **Given:** The capture app is installed on the Pixel 10 Pro with required background permissions granted and the car's Bluetooth paired and labeled in-app.
*   **When:** The user starts the car and drives away—even if Android dropped the initial Bluetooth-connected event or the phone has no cell signal during the drive.
*   **Then:** Recording starts automatically with a persistent notification, tolerates brief stops (< 4 minutes) without splitting the trip, saves the finished drive locally while offline, and uploads one non-destructive trip record to the review queue once connectivity returns.

### CUJ 2: Reviewing Trips with Recurring Suggestions

*   **Given:** One or more completed trips have synced to the backend and sit in the `unreviewed` state.
*   **When:** The user opens the authenticated mobile web PWA and views the review queue.
*   **Then:** Trips matching a prior reviewed trip's start and end locations appear with pre-filled category, destination labels, and notes; the user confirms in one tap or edits fields manually, recording `reviewed_at` and marking the trip reviewed.

### CUJ 3: Detecting and Resolving a Distance-Jump Gap

*   **Given:** Trip N ends at Location A and Trip N+1 starts at Location B more than 400 m away.
*   **When:** The user inspects the review queue in the PWA.
*   **Then:** A gap alert banner appears before Trip N+1 offering two actions: (1) **"Insert missing trip"**, which queries road-route distance from A to B and creates an unreviewed `gap_routed` trip for confirmation, or (2) **"Dismiss gap"** with a reason (e.g., GPS drift or another driver).

### CUJ 4: Tax Export and Read-Only Claude Mileage Queries

*   **Given:** Reviewed trips exist across a date range or tax year.
*   **When:** The user clicks Export CSV in the PWA or asks Claude a mileage question (e.g., "How many business miles did I drive in Q3?") via the Phase 3 read-only remote MCP server.
*   **Then:** The user receives an accurate, tax-ready CSV or mileage breakdown without altering any stored trip records.

## Technical Plan (Architecture)

The system consists of three components: a thin sideloaded Android capture app (Kotlin), a Cloudflare Workers + Cloudflare D1 backend, and a mobile web PWA hosted on the same Cloudflare Worker.

```mermaid
flowchart LR
  subgraph Phone["Pixel 10 Pro (Kotlin Capture App)"]
    CDM["CompanionDeviceService\n(Presence Events)"]
    AR["ActivityRecognition\n(IN_VEHICLE -> Classic BT Check)"]
    SM["Trip State Machine\n(IDLE/RECORDING/GRACE_PAUSE/FINALIZED)"]
    GPS["FusedLocation + Drift Filter\n+ Async Geocoder (network)"]
    ROOM[("Local Room DB\n(Incremental Checkpoints + Diagnostics)")]
    SYNC["WorkManager Sync\n(Non-Destructive PUT)"]
    CDM --> SM
    AR --> SM
    SM --> GPS --> ROOM --> SYNC
  end

  subgraph CF["Cloudflare Free Tier"]
    ACCESS["Cloudflare Access\n(PWA + /authorize)"]
    WORKER["Cloudflare Worker\n(API + Static PWA + Cron + Phase 3 OAuth MCP)"]
    D1[("Cloudflare D1\n(1 Row/Trip)")]
    KV[("Cloudflare KV\n(Phase 3 OAuth)")]
    ACCESS --> WORKER
    WORKER <--> D1
    WORKER <--> KV
  end

  subgraph External["External Free Services"]
    ORS["OpenRouteService\n(Phase 2 Gap Routing)"]
    OFM["OpenFreeMap Tiles\n(Phase 2 MapLibre)"]
    GDRIVE["Google Drive\n(Phase 2 Weekly OAuth Backup)"]
    CLAUDE["Claude.ai / Desktop\n(Phase 3 Read-Only MCP)"]
  end

  SYNC -- "Scoped Bearer Token\nPUT /api/ingest/trips/:id" --> WORKER
  PWA["Mobile Web PWA"] -- "Cloudflare Access JWT" --> ACCESS
  PWA -. "Client-side Map Tiles" .-> OFM
  WORKER -- "On-Demand Gap Fill" --> ORS
  WORKER -- "Weekly Cron Personal OAuth" --> GDRIVE
  CLAUDE -- "OAuth 2.0 MCP (Phase 3)" --> WORKER
```

### 1. Android Capture App (Kotlin, Sideloaded APK)

The Android app handles capture, local buffering, upload, and diagnostics—all trip review and reporting stay in the web PWA.

*   **Trigger & Missed-Broadcast Recovery:**
    *   *Primary trigger:* Companion Device Manager (CDM) associates one or more car Bluetooth devices directly on the phone with a user-assigned `vehicle_name` label. `CompanionDeviceService` reacts to Bluetooth connect/disconnect presence events.
    *   *Fallback trigger (Classic BT-state check only):* `ActivityRecognitionClient` registers for `IN_VEHICLE` transitions (re-registered on device boot). When `IN_VEHICLE` fires while `IDLE`, the receiver checks active Classic Bluetooth (`A2DP`/`HEADSET`) connections for paired car MACs; recording starts only if a paired car is connected, preventing passenger/rideshare noise.
*   **Trip Lifecycle, Grace Window & Crash Recovery:**
    *   States: `IDLE -> RECORDING -> GRACE_PAUSE -> FINALIZED -> IDLE`.
    *   On car Bluetooth disconnect, the location Foreground Service (FGS) pauses GPS sampling for a 4-minute grace window. If the same car reconnects before expiry, recording resumes under the same trip ID; if a *different* paired car connects, the paused trip finalizes immediately and a new trip begins; otherwise, the trip finalizes at the disconnect timestamp and last valid coordinate.
    *   Active trip coordinates are checkpointed incrementally to Room so OS kills or reboots mid-drive finalize cleanly rather than losing data.
*   **GPS Filtering, Network-Backed Geocoding & Sync:**
    *   While `RECORDING`, high-accuracy fixes are filtered by horizontal accuracy (`<= 35 m`), speed ceiling (`<= 120 mph`), and a stationary jitter floor (`distance >= max(10 m, accuracy)` or `speed >= 1.5 mph`).
    *   On finalization, Android's `Geocoder` resolves start/end addresses asynchronously at \$0 API cost. On devices with Google Play services, `Geocoder.getFromLocation` sends the endpoint coordinates to Google's network geocoding service; this lookup is **not strictly on-device**, and this transfer is disclosed in the app's Diagnostics notice and `PRIVACY.md`.
    *   Trips are buffered in Room with client-generated UUIDv4 IDs and uploaded via `WorkManager` with a scoped Bearer token.
*   **Permissions, Hibernation & Diagnostics:**
    *   Onboarding requests all Android 15/16 background location, Bluetooth, activity recognition, companion device, and battery-optimization exemptions (protecting fallback FGS starts and preventing Pixel's 90-day app hibernation).
    *   A daily `WorkManager` health watchdog alerts on revoked permissions, re-enabled battery restrictions, or unsynced trips > 24 hours. An in-app Diagnostics screen shows paired vehicles, live state, pending uploads, and recent lifecycle events.

### 2. Cloudflare Workers + D1 Backend

A single TypeScript Cloudflare Worker serves the REST API, static PWA assets, Phase 2 weekly Google Drive backup Cron Trigger, and Phase 3 read-only Remote MCP server.

*   **Data Storage (1 Row per Trip):** Cloudflare D1 stores one row per trip (with `vehicle_name` sent by the phone and, in Phase 2, a simplified encoded polyline), keeping ~1,500 trips/year under 15 MB vs. the 500 MB Free-tier cap.
*   **Non-Destructive Ingest & Auth Boundaries:**
    *   *Android Ingest (`/api/ingest/*`):* Bypasses Cloudflare Access interactive login and validates a scoped Bearer secret. Uploads are strictly non-destructive (`INSERT OR IGNORE` returning `200 OK`) so cellular timeout retries can never overwrite human-reviewed tax edits.
    *   *PWA & OAuth Consent (`/api/*`, `/authorize`):* Protected by **Cloudflare Access (Zero Trust Free Tier)**; the Worker verifies `Cf-Access-Jwt-Assertion` (`aud`/`iss` + cached JWKS) on every request.
    *   *Read-Only Remote MCP (`/mcp`, Phase 3):* Uses `@cloudflare/workers-oauth-provider` backed by Cloudflare KV (Free Tier) with Cloudflare Access Bypass on `/mcp`, `/token`, `/register`, and `/.well-known/*` (while `/authorize` stays Access-gated). Exposes two strictly `SELECT`-only tools (`list_trips` and `summarize_mileage`).
*   **Gap Detection & History-Based Pre-Fills (Phase 2):**
    *   *Gap detection:* Evaluates each trip against its true predecessor per `vehicle_name` via SQL `LAG()` over *all* trips before applying queue filters or pagination. Any jump > 400 m (unless dismissed for that exact predecessor trip ID) emits a gap alert banner before Trip N+1.
    *   *Recurring pre-fills:* Queries the most recent `reviewed` trip whose start and end coordinates are both within 200 m and returns its category, address labels, and purpose note as editable UI suggestions (never auto-confirmed).
*   **Weekly Google Drive Backup (Phase 2 Cron Trigger):**
    *   Authenticates via a personal Google OAuth 2.0 refresh token (`drive.file` scope, consent screen published to production so refresh tokens do not expire after 7 days—avoiding Service Account 0 GB personal Gmail quota limits and RSA signing CPU overhead). Exports current-tax-year `trips` as CSV plus a compact JSON restore snapshot, logging status in `backup_runs` and surfacing failures in the PWA.

### 3. Mobile Web Review Queue (PWA)

Hosted via Cloudflare Workers Static Assets on the same origin (built with Vite + React + TypeScript).

*   **Trips View (Review Queue + History):** Single list with an `Unreviewed` / `All` filter toggle, one-tap category chips (`Business`, `Commuting`, `Personal`), editable destination/purpose note fields, "Confirm Reviewed" action, and (Phase 2) history-based pre-fills, inline gap alert banners ("Insert missing trip" / "Dismiss gap"), and MapLibre GL JS + OpenFreeMap map detail modal.
*   **Settings & Tax View:** Tax-year CSV export (Phase 1) and weekly Google Drive backup status (Phase 2).

### 4. Phased Delivery Sequence

*   **Phase 1 (Capture Validation):** Sideloaded Kotlin capture app (CDM + `IN_VEHICLE` Classic BT-state check + Boot receiver + 4-min grace window + incremental Room buffer + Diagnostics + Watchdog), D1 `trips` table, Cloudflare Access + Bearer auth, non-destructive ingest, Vite + React PWA (`Unreviewed`/`All` queue + tax-year CSV export). Validate over 1–2 weeks of real Pixel 10 Pro driving alongside TripLog before starting Phase 2.
*   **Phase 2 (Maps, Gaps, History Pre-Fills & Backup):** Polyline encoding + MapLibre/OpenFreeMap viewer, SQL `LAG()` gap detection + OpenRouteService road-distance insert, history-based recurring pre-fills, and weekly Google Drive personal OAuth Cron backup.
*   **Phase 3 (Read-Only Remote MCP):** Cloudflare Workers OAuth 2.0 + KV + two read-only `/mcp` tools (`list_trips`, `summarize_mileage`) for Claude.ai and Claude Desktop.

## Alternatives Considered

### Alternative A: Tasker / MacroDroid, OwnTracks, or Hardware OBD-II Tracker for Capture

*   **Pros:** Avoids writing a custom Kotlin Android app (or, for cellular OBD-II hardware, bypasses Android OS background limits).
*   **Cons:** Tasker/MacroDroid break across Android 15/16 FGS permission rules and lack structured Room buffering and diagnostics. OwnTracks/GPSLogger stream continuously (higher battery drain, no car-BT trip state machine). Cellular OBD-II trackers add hardware and monthly SIM fees.
*   **Reason for Rejection:** Violates either the \$0/month hard constraint or Pixel 10 Pro capture reliability and debuggability.

### Alternative B: Google Drive Two-Way Sync or Supabase Free Tier as Primary Database

*   **Pros:** Google Drive exposes raw files directly; Supabase offers managed PostgreSQL.
*   **Cons:** Google Drive is a file store, causing OAuth latency and two-way sync conflicts. Supabase Free Tier pauses databases after 7 days of inactivity, breaking background sync.
*   **Reason for Rejection:** Cloudflare D1 stays always-on at \$0/month and reserves Google Drive for one-way weekly backups.

### Alternative C: Storing Raw GPS Breadcrumb Rows in Cloudflare D1

*   **Pros:** Enables SQL spatial queries on individual GPS points.
*   **Cons:** 1 fix every 3–5 seconds generates ~1,000 rows/hour, quickly exhausting D1 Free tier daily write/read hard-block limits and the 500 MB database cap.
*   **Reason for Rejection:** Storing 1 row per trip with a simplified encoded polyline keeps ~1,500 trips/year under 15 MB.

### Alternative D: Google Maps API, Public OSRM Demo, or ORS Pelias for All Geocoding

*   **Pros:** Google Maps bundles maps, routing, and US addresses; public Open Source Routing Machine (OSRM) requires no API key; OpenRouteService Pelias avoids using Android's `Geocoder`.
*   **Cons:** Google Maps requires a billing account and risks charges. Public OSRM demo forbids production/app use with no SLA. ORS Pelias has weaker US residential/POI accuracy than Android Play Services `Geocoder`.
*   **Reason for Rejection:** Combining Android Play Services `Geocoder` (network-backed for address resolution on Play Services devices, disclosed in `PRIVACY.md`), MapLibre + OpenFreeMap tiles, and OpenRouteService strictly for on-demand gap routing keeps cost at \$0/month with accurate US addresses.

### Alternative E: Recording Unverified `IN_VEHICLE` Fallback Trips Without Car Bluetooth

*   **Pros:** Captures drives even if car Bluetooth completely fails to pair.
*   **Cons:** Every Uber, rideshare, or passenger ride pollutes the review queue, and Android Doze delays `IN_VEHICLE` by 1–5 minutes.
*   **Reason for Rejection:** Checking Classic Bluetooth state on `IN_VEHICLE` recovers dropped connect broadcasts with zero passenger noise; total pairing failures are caught later by distance-jump gap alerts.

### Alternative F: Ending Trips Immediately on Disconnect with Manual PWA Merge

*   **Pros:** Eliminates pause-timer logic on Android and keeps mixed personal/business legs separate.
*   **Cons:** Every brief gas station or drive-thru stop fragments one drive into two entries requiring manual merging.
*   **Reason for Rejection:** A 4-minute on-device reconnect grace window eliminates routine short-stop fragmentation while pausing GPS sampling during the stop.

### Alternative G: Static Bearer Token for MCP or Single Shared Secret Across All Clients

*   **Pros:** Avoids Cloudflare Access and Workers OAuth 2.0 setup.
*   **Cons:** Static Bearer MCP does not work with Claude.ai web/mobile custom connectors requiring OAuth 2.0. A single shared secret widens blast radius if leaked.
*   **Reason for Rejection:** Cloudflare Access (PWA + `/authorize`), a scoped ingest Bearer token (Android), and OAuth 2.0 (Phase 3 MCP) isolate credentials per client and support Claude.ai connectors.

### Alternative H: Cloudflare R2-Only, Service Account Drive, or Manual-Only Backups

*   **Pros:** R2-only needs no Google setup; manual downloads need no cron code.
*   **Cons:** R2 sits inside the same Cloudflare account (no off-platform copy); Google Service Accounts have 0 GB storage quota on personal Gmail (`403 storageQuotaExceeded`); manual exports risk data loss beyond D1's 7-day Time Travel window.
*   **Reason for Rejection:** A weekly Cron job using a personal Google OAuth 2.0 refresh token provides an off-platform tax copy in Google Drive within free limits.

### Alternative I: Manual Saved Places + Route Rules Engine (`saved_places` / `route_rules`)

*   **Pros:** Allows explicit geofence naming and day/time tiebreaking rules.
*   **Cons:** Requires two extra tables, CRUD APIs, a Settings editor, timezone/DST handling, and manual rule maintenance before providing value.
*   **Reason for Rejection:** Matching against the most recent reviewed trip within 200 m delivers automatic recurring pre-fills after the first review with zero extra tables or timezone math.

### Alternative J: Big-Bang Single-Phase Build

*   **Pros:** Delivers all subsystems together.
*   **Cons:** Risks spending weeks on maps, backups, and MCP before verifying Pixel 10 Pro capture eliminates missed starts.
*   **Reason for Rejection:** A 3-phase rollout validates Pixel 10 Pro capture in Phase 1 before investing in Phase 2 and Phase 3.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:** Published policy and Notice at Collection live in `PRIVACY.md` (Google Play Data Safety answers in `docs/play-data-safety.md`). Location history is never publicly readable. Cloudflare Access protects the PWA and `/authorize`; the Android ingest token is scoped strictly to non-destructive `PUT /api/ingest/trips/:id`; Google OAuth credentials and `INGEST_TOKEN` live exclusively in encrypted Cloudflare Worker Secrets; Phase 3 MCP enforces OAuth 2.0 and `SELECT`-only queries.
*   **Free-Tier Quota & Performance Budgets:**
    *   *Cloudflare D1 Free:* 1 row per trip (~1,500 trips/year = ~5–15 MB vs. 500 MB cap; <100 writes/day vs. 100k/day hard limit).
    *   *Cloudflare Workers Free:* Stay under the 10 ms CPU cap by caching Access JWKS, indexing SQL filters, scoping weekly CSV exports to the current tax year with compact JSON, and rendering maps client-side.
    *   *External APIs:* Android Play Services `Geocoder` handles reverse geocoding at \$0 (on Play Services devices it sends the start/end coordinates to Google's network geocoding service; disclosed in `PRIVACY.md`); OpenRouteService free tier (`2,000 directions req/day`) is called only on explicit "Insert missing trip" clicks.
*   **Rollout & Rollback:** Run the Phase 1 capture app in parallel with TripLog for 1–2 weeks to verify zero missed starts before uninstalling TripLog. Weekly Google Drive JSON + CSV snapshots allow full restoration beyond D1's 7-day Time Travel window.

## Open Questions

*   **Question 1 (TripLog Mid-Year Migration):** If migrating mid-tax-year from TripLog, a disposable local script (using a sample TripLog CSV export) will import prior trips via `PUT /api/ingest/trips/:id` and then be deleted, avoiding permanent migration endpoints in production.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

All components live in a single repository (`mileage-tracker/`) organized into `backend/`, `pwa/`, and `android/`. Files are labeled with their delivery phase (`P1`, `P2`, `P3`).

### Target Files to Create/Modify

#### Root Repository Files

#### 1. `README.md` (Create — P1)
*   **Type / Scope**: Repository documentation.
*   **Proposed Changes**: Document local development commands, Cloudflare D1/Access Protect vs. Bypass policies (Protect PWA + `/authorize`; Bypass `/api/ingest/*`, `/mcp`, `/token`, `/register`, `/.well-known/*`), Worker `vars` vs. Secrets provisioning, Phase 2 Google OAuth `drive.file` refresh token setup, and `adb install` sideloading for Pixel 10 Pro.

#### 2. `.gitignore` (Create — P1)
*   **Type / Scope**: Git configuration.
*   **Proposed Changes**: Exclude `node_modules/`, `backend/.wrangler/`, `backend/.dev.vars`, `pwa/dist/`, `android/.gradle/`, `android/local.properties`, and `android/app/build/`.

#### Backend (`backend/` — Cloudflare Workers + D1 + TypeScript)

#### 3. `backend/package.json` & `backend/tsconfig.json` (Create — P1)
*   **Type / Scope**: Node/TypeScript build, lint, and test configuration.
*   **Proposed Changes**: Configure `wrangler`, `@cloudflare/workers-types`, `zod`, `eslint`, `vitest`, and `@cloudflare/vitest-pool-workers` in P1; add `@cloudflare/workers-oauth-provider` and `@modelcontextprotocol/sdk` in P3. Enable strict TypeScript checking.

#### 4. `backend/wrangler.jsonc` (Create — P1, updated P2/P3)
*   **Type / Scope**: Cloudflare Worker deployment configuration.
*   **Proposed Changes**: Bind D1 database (`DB`), Static Assets (`../pwa/dist` as `ASSETS` with `run_worker_first: ["/api/*", "/mcp", "/.well-known/*", "/authorize", "/token", "/register"]` and `not_found_handling: "single-page-application"`), Phase 2 weekly Cron Trigger (`0 6 * * 0`), and Phase 3 KV namespace (`OAUTH_KV`). Put non-secret config in `vars` (`CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `GDRIVE_FOLDER_ID`, `GAP_THRESHOLD_METERS: "400"`). Keep private credentials strictly in Worker Secrets (`INGEST_TOKEN`, `ORS_API_KEY`, `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET`, `GDRIVE_REFRESH_TOKEN`).

#### 5. `backend/migrations/0001_initial_schema.sql` (Create — P1) & `0002_backups.sql` (Create — P2)
*   **Type / Scope**: D1 SQLite database migrations.
*   **Proposed Changes**:
    *   `0001_initial_schema.sql` (P1): Create `trips (id TEXT PK, vehicle_name TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT NOT NULL, start_lat REAL NOT NULL, start_lng REAL NOT NULL, end_lat REAL NOT NULL, end_lng REAL NOT NULL, start_address TEXT, end_address TEXT, distance_miles REAL NOT NULL, encoded_polyline TEXT, category TEXT NOT NULL DEFAULT 'unassigned', purpose_note TEXT, review_status TEXT NOT NULL DEFAULT 'unassigned', distance_source TEXT NOT NULL, trigger_source TEXT NOT NULL, captured_at TEXT NOT NULL, reviewed_at TEXT, gap_dismissed_reason TEXT, gap_dismissed_prev_trip_id TEXT)` with `CHECK` constraints for `category` (`unassigned | business | commuting | personal`), `review_status` (`unreviewed | reviewed`, default `'unreviewed'`), `distance_source` (`gps_measured | gap_routed | manual | imported`), and `trigger_source` (`cdm_bt | in_vehicle_bt_check | gap_fill | manual | imported`). Add composite indexes `(review_status, started_at DESC)` and `(vehicle_name, started_at DESC)`.
    *   `0002_backups.sql` (P2): Create `backup_runs (id TEXT PK, ran_at TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('ok', 'error')), drive_file_id TEXT, error_message TEXT)`.

#### 6. `backend/src/index.ts` (Create — P1, updated P2/P3)
*   **Type / Scope**: Cloudflare Worker entrypoint.
*   **Proposed Changes**: Route `/api/ingest/*` to ingest handlers, `/api/*` to authenticated PWA handlers, `/mcp` + OAuth endpoints (P3) to the OAuth-wrapped read-only MCP server, and fallback GET requests to `ASSETS`. Wire `scheduled()` to the weekly Google Drive backup job (P2).

#### 7. `backend/src/auth.ts` (Create — P1)
*   **Type / Scope**: Authentication middleware.
*   **Proposed Changes**: Implement constant-time Bearer token check for `/api/ingest/*` (`INGEST_TOKEN`) and Cloudflare Access JWT verification (`Cf-Access-Jwt-Assertion` validating signature, `aud`, and `iss` against cached JWKS from `CF_ACCESS_TEAM_DOMAIN`) for `/api/*` and Phase 3 `/authorize`.

#### 8. `backend/src/routes/ingest.ts` (Create — P1)
*   **Type / Scope**: Android upload API handler.
*   **Proposed Changes**: Implement `PUT /api/ingest/trips/:id` with Zod payload validation and `INSERT OR IGNORE` returning `200 OK` (strictly non-destructive to already-stored or human-reviewed trips).

#### 9. `backend/src/routes/trips.ts` (Create — P1, extended P2)
*   **Type / Scope**: Trip review and gap-resolution API handlers.
*   **Proposed Changes**: Implement `GET /api/trips` (cursor-paginated on `started_at, id`; filtered by `review_status`, `vehicle_name`, `category`, date range; P2 computes SQL `LAG(end_lat), LAG(end_lng), LAG(ended_at), LAG(id) OVER (PARTITION BY vehicle_name ORDER BY started_at)` *before* filtering/pagination for gap alerts and attaches history-based recurring suggestions), `PATCH /api/trips/:id` (manual review update setting `category`, `purpose_note`, editable addresses, `review_status = 'reviewed'`, and `reviewed_at`), `POST /api/trips/gap-fill` (P2: queries OpenRouteService `driving-car` with `[lng, lat]` coordinates, inserts `unreviewed` `gap_routed` trip with `started_at = prev.ended_at` and `ended_at = min(curr.started_at, prev.ended_at + ors_duration_sec)`), and `POST /api/trips/:id/dismiss-gap` (P2: sets `gap_dismissed_reason` and `gap_dismissed_prev_trip_id` on Trip N+1).

#### 10. `backend/src/routes/exportImport.ts` (Create — P1, extended P2)
*   **Type / Scope**: Tax export and backup health API handlers.
*   **Proposed Changes**: Implement `GET /api/export.csv` (P1: requires `year` or `from`/`to` query params; streams tax-ready CSV with date, vehicle, start/end addresses, miles, category, purpose, distance source, and review timestamp) and `GET /api/health/backups` (P2: returns latest `backup_runs` row).

#### 11. `backend/src/lib/geo.ts` (Create — P2)
*   **Type / Scope**: Geographic, gap, and history-matching library.
*   **Proposed Changes**: Implement Haversine distance calculation, gap threshold check (`> GAP_THRESHOLD_METERS`), reviewed-trip history matcher (finds most recent `reviewed` trip whose start and end coordinates are both within 200 m), and OpenRouteService Directions API client (`driving-car`, `[lng, lat]` GeoJSON order).

#### 12. `backend/src/cron/gdriveBackup.ts` (Create — P2)
*   **Type / Scope**: Scheduled Google Drive backup job.
*   **Proposed Changes**: Exchange personal Google OAuth 2.0 refresh token (`GDRIVE_REFRESH_TOKEN`) for an access token, serialize current-tax-year `trips` as CSV and compact JSON (no indentation), upload both files to `GDRIVE_FOLDER_ID` via Drive multipart API, and insert a status row into `backup_runs`.

#### 13. `backend/src/mcp/server.ts` (Create — P3)
*   **Type / Scope**: Read-only Remote MCP server.
*   **Proposed Changes**: Wrap two strictly `SELECT`-only MCP tools (`list_trips` with `review_status`/`has_gap`/`vehicle_name`/`category`/date filters, and `summarize_mileage` grouped by category/month/year) in `@cloudflare/workers-oauth-provider` backed by `OAUTH_KV`, with `/authorize` gated by Cloudflare Access JWT verification before rendering an Approve/Deny consent page.

#### 14. `backend/test/*.test.ts` (Create — P1/P2/P3)
*   **Type / Scope**: Vitest + Miniflare D1 test suite (`ingest.test.ts`, `trips.test.ts`, `geo.test.ts`, `gdriveBackup.test.ts`, `mcp.test.ts`).
*   **Proposed Changes**: Verify auth rejection, `INSERT OR IGNORE` non-destructive retries, manual review updates, SQL `LAG()` gap detection across filtered pages, gap-fill timestamps/ORS `[lng, lat]`, history-based pre-fill matching, mocked Drive OAuth upload + <10 ms CPU benchmark on ~2,000 synthetic trips, and read-only MCP outputs.

#### Mobile Web PWA (`pwa/` — Vite + React + TypeScript)

#### 15. `pwa/package.json`, `pwa/tsconfig.json`, `pwa/vite.config.ts`, `pwa/index.html`, `pwa/public/manifest.webmanifest` (Create — P1)
*   **Type / Scope**: Frontend build, lint, test, and installable PWA configuration.
*   **Proposed Changes**: Configure Vite + React + TypeScript strict mode targeting `pwa/dist`, `eslint`, `vitest`, `@testing-library/react`, `maplibre-gl` (P2), and web app manifest for Pixel 10 Pro home-screen installation.

#### 16. `pwa/src/api.ts` (Create — P1)
*   **Type / Scope**: Typed API client.
*   **Proposed Changes**: Wrap `/api/*` endpoints with typed request/response models and session-expiry handling for Cloudflare Access.

#### 17. `pwa/src/components/ReviewQueue.tsx` (Create — P1, extended P2)
*   **Type / Scope**: Primary Trips list (Review Queue + History).
*   **Proposed Changes**: Render trips with an `Unreviewed` / `All` filter toggle, one-tap category chips (`Business`, `Commuting`, `Personal`), editable destination/purpose note fields, "Confirm Reviewed" button, and (P2) history-based pre-filled suggestions, inline gap banners ("Insert missing trip" / "Dismiss gap"), and map modal trigger.

#### 18. `pwa/src/components/TripMapModal.tsx` (Create — P2)
*   **Type / Scope**: Client-side trip map viewer.
*   **Proposed Changes**: Decode `encoded_polyline` (`1e5` precision) in the browser and render the route line and start/end markers using MapLibre GL JS over OpenFreeMap tiles.

#### 19. `pwa/src/components/SettingsView.tsx` (Create — P1, extended P2)
*   **Type / Scope**: Tax export and backup status UI.
*   **Proposed Changes**: Provide tax-year CSV export (`GET /api/export.csv?year=...`, P1) and latest Google Drive backup status (P2).

#### 20. `pwa/src/App.tsx` & `pwa/src/styles.css` (Create — P1, extended P2)
*   **Type / Scope**: PWA shell and mobile-first styling.
*   **Proposed Changes**: Implement two-tab bottom navigation (`Trips` and `Settings`) in P1; add a persistent top warning banner in P2 if the latest weekly Google Drive backup failed or is older than 10 days.

#### 21. `pwa/test/ReviewQueue.test.tsx` (Create — P1/P2)
*   **Type / Scope**: Frontend component tests.
*   **Proposed Changes**: Verify `Unreviewed`/`All` toggle, one-tap confirmation, and (P2) pre-filled suggestion and gap-insert/dismiss interactions against mocked API responses.

#### Android Capture App (`android/` — Kotlin + Room + WorkManager)

#### 22. `android/settings.gradle.kts`, `android/build.gradle.kts`, `android/app/build.gradle.kts` (Create — P1)
*   **Type / Scope**: Gradle build configuration.
*   **Proposed Changes**: Configure `minSdk = 34`, `compileSdk = 36`, `targetSdk = 36` (Pixel 10 Pro) with Kotlin, Room, WorkManager, Play Services Location, OkHttp, Jetpack DataStore (`androidx.datastore:datastore-preferences`), Jetpack Compose (minimal diagnostics UI), and JUnit 5 test dependencies.

#### 23. `android/app/src/main/AndroidManifest.xml` (Create — P1)
*   **Type / Scope**: Android manifest and permissions.
*   **Proposed Changes**: Declare `<uses-feature android:name="android.software.companion_device_setup" />` and permissions `ACCESS_FINE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `BLUETOOTH_CONNECT`, `ACTIVITY_RECOGNITION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `REQUEST_COMPANION_START_FOREGROUND_SERVICES_FROM_BACKGROUND`, `REQUEST_COMPANION_RUN_IN_BACKGROUND`, `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, `POST_NOTIFICATIONS`, and `RECEIVE_BOOT_COMPLETED`. Register `CarCompanionService` (with `android:permission="android.permission.BIND_COMPANION_DEVICE_SERVICE"` and `android.companion.CompanionDeviceService` intent filter), `TripForegroundService` (`foregroundServiceType="location"`), `ActivityTransitionReceiver`, and `BootCompletedReceiver` (`ACTION_BOOT_COMPLETED`, `ACTION_MY_PACKAGE_REPLACED`).

#### 24. `android/app/src/main/java/com/shir0o/mileagetracker/data/LocalDb.kt` & `TokenStore.kt` (Create — P1)
*   **Type / Scope**: On-device Room SQLite persistence and secure token storage.
*   **Proposed Changes**: Define `LocalTripEntity` (UUIDv4 `id`, `vehicle_name`, incremental checkpoint state, sync status, retry count, addresses, distance, optional `encoded_polyline`), `ActivePointEntity` (incremental mid-drive GPS checkpoints), `DiagnosticEventEntity` (capped ring buffer of 200 events), `PairedVehicleEntity` (local MAC + `vehicle_name` label), and DAOs. Implement `TokenStore.kt` using Jetpack DataStore + Android Keystore (`AES/GCM/NoPadding`) to store backend URL and `INGEST_TOKEN`.

#### 25. `android/app/src/main/java/com/shir0o/mileagetracker/capture/TripStateMachine.kt` (Create — P1)
*   **Type / Scope**: Pure Kotlin trip lifecycle state machine.
*   **Proposed Changes**: Implement `IDLE -> RECORDING -> GRACE_PAUSE -> FINALIZED -> IDLE` transitions, 4-minute disconnect grace window (`GRACE_WINDOW_MINUTES = 4`), immediate finalization on different-vehicle connect during `GRACE_PAUSE`, GPS fix accuracy filter (`<= 35 m`), speed ceiling (`<= 120 mph`), and stationary jitter floor (`distance >= max(10 m, accuracy)` or `speed >= 1.5 mph`).

#### 26. `android/app/src/main/java/com/shir0o/mileagetracker/capture/PolylineEncoder.kt` (Create — P2)
*   **Type / Scope**: Pure Kotlin geometry utility.
*   **Proposed Changes**: Implement Douglas-Peucker simplification (epsilon `5 m`) and Google Encoded Polyline encoding (`1e5` precision). (Phase 1 computes Haversine segment distance directly in `TripStateMachine.kt`.)

#### 27. `android/app/src/main/java/com/shir0o/mileagetracker/capture/CarCompanionService.kt` (Create — P1)
*   **Type / Scope**: Primary Bluetooth trigger service.
*   **Proposed Changes**: Subclass `CompanionDeviceService`; override `onDevicePresenceEvent(DevicePresenceEvent)` handling `EVENT_BT_CONNECTED` / `EVENT_BT_DISCONNECTED` registered via `ObservingDevicePresenceRequest.Builder().setAssociationId(...)`, logging diagnostic events and forwarding transitions to `TripForegroundService`.

#### 28. `android/app/src/main/java/com/shir0o/mileagetracker/capture/ActivityTransitionReceiver.kt` (Create — P1)
*   **Type / Scope**: Fallback `IN_VEHICLE` receiver.
*   **Proposed Changes**: On `IN_VEHICLE` enter while `IDLE`, use `BroadcastReceiver.goAsync()` with `BluetoothAdapter.getProfileProxy()` (`BluetoothProfile.HEADSET` and `BluetoothProfile.A2DP`, bounded timeout, `closeProfileProxy()`, `PendingResult.finish()`) to check if a paired car MAC is connected. Start `TripForegroundService` only if connected; catch and log `ForegroundServiceStartNotAllowedException` with a high-priority local alert.

#### 29. `android/app/src/main/java/com/shir0o/mileagetracker/capture/BootCompletedReceiver.kt` (Create — P1)
*   **Type / Scope**: Reboot and package-update persistence receiver.
*   **Proposed Changes**: Handle `ACTION_BOOT_COMPLETED` and `ACTION_MY_PACKAGE_REPLACED` to re-register `ActivityRecognitionClient` `IN_VEHICLE` transition updates, re-enable `CompanionDeviceManager` presence observation, and finalize any orphaned in-progress trip checkpointed in Room.

#### 30. `android/app/src/main/java/com/shir0o/mileagetracker/capture/TripForegroundService.kt` (Create — P1)
*   **Type / Scope**: Location foreground service.
*   **Proposed Changes**: Manage `FusedLocationProviderClient` updates (3–5 s interval), persistent recording notification, incremental Room checkpointing (every 30 s or 10 accepted fixes), pausing GPS updates during `GRACE_PAUSE`, Android 13+ async `Geocoder.getFromLocation(lat, lng, 1, GeocodeListener)` start/end address lookup on finalization (network-backed on devices with Google Play services, disclosed in `PRIVACY.md`), and triggering `TripSyncWorker`.

#### 31. `android/app/src/main/java/com/shir0o/mileagetracker/sync/TripSyncWorker.kt` (Create — P1)
*   **Type / Scope**: Offline-capable upload worker.
*   **Proposed Changes**: Read pending `LocalTripEntity` rows from Room and execute non-destructive `PUT /api/ingest/trips/:id` using `INGEST_TOKEN` from `TokenStore`, retrying with exponential backoff when offline.

#### 32. `android/app/src/main/java/com/shir0o/mileagetracker/sync/HealthWatchdogWorker.kt` (Create — P1)
*   **Type / Scope**: Daily reliability watchdog.
*   **Proposed Changes**: Run every 24 hours via `WorkManager` to verify runtime permissions, `PowerManager.isIgnoringBatteryOptimizations()`, `PackageManagerCompat.getUnusedAppRestrictionsStatus(context)`, orphaned active trips, and unsynced trips > 24 hours; post a high-priority local alert on any failure.

#### 33. `android/app/src/main/java/com/shir0o/mileagetracker/ui/DiagnosticsActivity.kt` (Create — P1)
*   **Type / Scope**: Minimal onboarding and diagnostics UI.
*   **Proposed Changes**: Guide Android 15/16 permission and hibernation setup, pair and label car Bluetooth devices via `CompanionDeviceManager`, configure backend URL/token, show live capture state, allow manual sync trigger, and display the last 200 ring-buffered diagnostic events.

#### 34. `android/app/src/test/java/com/shir0o/mileagetracker/TripStateMachineTest.kt` (Create — P1) & `PolylineEncoderTest.kt` (Create — P2)
*   **Type / Scope**: JVM unit tests.
*   **Proposed Changes**: Test `GRACE_PAUSE` resume/finalize/vehicle-switch transitions, disconnect timestamp preservation, accuracy/speed/stationary-drift filtering, and (P2) Douglas-Peucker simplification and polyline encoding.

### Verification Plan

*   **Compilation/Build:**
    *   Backend: `cd backend && npm run typecheck && npx wrangler deploy --dry-run`
    *   PWA: `cd pwa && npm run build`
    *   Android: `cd android && ./gradlew assembleDebug`
*   **Unit & Integration Tests:**
    *   Backend: `cd backend && npm test` (Vitest + Cloudflare Workers D1 pool covering auth, `INSERT OR IGNORE` ingest, review updates, SQL `LAG()` gap detection, history pre-fill, mocked Drive OAuth backup + <10 ms CPU benchmark, and read-only MCP).
    *   PWA: `cd pwa && npm test` (Vitest component tests for Trips queue and settings).
    *   Android: `cd android && ./gradlew testDebugUnitTest` (state machine, grace window, vehicle switch, drift filter).
*   **Static Analysis & Linting:**
    *   Backend & PWA: `tsc --noEmit` and `eslint`.
    *   Android: `./gradlew lintDebug`.
*   **Phase 1 Field Validation Gate (Manual E2E on Pixel 10 Pro):**
    *   Sideload debug APK via `adb install` and run in parallel with TripLog for 1–2 weeks.
    *   Verify: (1) zero missed starts across normal drives, (2) recovery via `IN_VEHICLE` Classic BT-state check, (3) zero false trips as a passenger, (4) brief gas stop (< 4 min) merges into one trip, (5) offline dead-zone trip uploads without duplicating or clobbering reviewed edits.

--------------------------------------------------------------------------------

*Drafted with EGM*
