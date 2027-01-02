# Zero-Cost Android Tax Mileage Tracker

A \$0/month personal and business tax mileage tracker built for Pixel 10 Pro, consisting of:

- **`backend/`** — Cloudflare Workers + Cloudflare D1 TypeScript API, Static Assets host, Remote MCP server for Claude, a 6-hourly Cron that reads your Tempo time log from Google Drive, and (Phase 2) a weekly Google Drive backup Cron.
- **`pwa/`** — Mobile-first Vite + React + TypeScript review queue and tax export PWA hosted on the same Cloudflare Worker origin.
- **`android/`** — Thin Kotlin capture app, installed from Google Play, using Companion Device Manager (`CompanionDeviceService`), `ActivityRecognition` `IN_VEHICLE` Classic Bluetooth fallback, 4-minute disconnect grace window, Room offline buffer, WorkManager sync, and daily health watchdog.

See [docs/designs/mileage-tracker.md](docs/designs/mileage-tracker.md) for the full architecture and phased delivery plan.

## Privacy & Data

The published Privacy Policy and Notice at Collection are in [PRIVACY.md](PRIVACY.md). They cover the precise location and trip data the Android app records, local encryption, HTTPS sync to your Worker, retention/deletion, and the Google Play services geocoding transfer. The matching Google Play Data Safety worksheet is in [docs/play-data-safety.md](docs/play-data-safety.md). The PWA links to the policy from its footer, and the Android Diagnostics screen shows the notice at collection and a Privacy Policy link.

---

## Local Development

### Prerequisites

- Node.js 22.12+ and npm
- Cloudflare account (`npx wrangler login` for remote deployment)
- Android Studio / JDK 17+ and Android SDK 36 (only needed to build `android/` yourself)

### Backend (`backend/`)

```bash
cd backend
npm install

# Build the PWA once first: the Worker's ASSETS binding points at ../pwa/dist,
# and `wrangler dev` requires that directory to exist.
(cd ../pwa && npm install && npm run build)

# Apply D1 migrations to the local SQLite database (backend/.wrangler/, gitignored)
npm run db:migrate:local

# Create local-only secrets for wrangler dev (never commit .dev.vars).
# .dev.vars.example lists every value with a placeholder.
cp .dev.vars.example .dev.vars

# Start local Worker + D1 on http://localhost:8787
npm run dev

# Verification
npm run typecheck
npm run lint
npm test
```

> `ALLOW_DEV_AUTH_BYPASS=true` in `.dev.vars` skips Cloudflare Access JWT checks (and the
> owner check) for local requests only. It must stay `"false"` in `wrangler.jsonc` for
> deployments.

### PWA (`pwa/`)

```bash
cd pwa
npm install
npm run dev     # Local dev server (proxies /api/* to the Worker)
npm run build   # Builds into pwa/dist/ for Cloudflare Workers Static Assets
npm test
```

The production build registers `pwa/public/sw.js`, which caches only the app shell (never `/api`, `/cdn-cgi/*`, `/authorize`, cross-origin or redirected responses). To clear it: DevTools > Application > Storage > Clear site data, or bump `CACHE_VERSION` in `pwa/public/sw-core.js`.

### Android (`android/`)

```bash
cd android
./gradlew testDebugUnitTest
./gradlew assembleDebug
```

---

## Cloudflare D1 & Worker Deployment

### 1. Create the D1 Database & Run Migrations

```bash
cd backend
npx wrangler d1 create mileage-tracker
```

Copy the returned `database_id` into `backend/wrangler.jsonc` under `d1_databases[0].database_id`. Migrations live in `backend/migrations/` (wired up via `migrations_dir`) and are applied in filename order:

```bash
npm run db:migrate:local    # local SQLite used by `wrangler dev` and Vitest
npm run db:migrate:remote   # production D1 (requires a real database_id + wrangler login)
```

To add a migration:

```bash
npx wrangler d1 migrations create DB add_backup_runs   # creates migrations/000N_add_backup_runs.sql
npm run db:migrate:local
```

### 2. Non-Secret `vars` vs. Encrypted Secrets

- **Non-secret `vars` (committed in `backend/wrangler.jsonc`):**
  - `CF_ACCESS_AUD` — Application Audience (AUD) tag from Cloudflare Access
  - `GAP_THRESHOLD_METERS` — Distance-jump gap threshold in meters (`"400"`)
  - `ALLOW_DEV_AUTH_BYPASS` — Must remain `"false"` in production
  - `TEMPO_TIME_ZONE` — IANA time zone of the wall-clock times in your Tempo CSV (`"America/Los_Angeles"`)
  - `GDRIVE_FOLDER_ID` *(Phase 2)* — Target Google Drive folder ID for weekly backups
- **Encrypted Worker Secrets (never commit; provision via `wrangler secret put`):**

```bash
cd backend
npx wrangler secret put INGEST_TOKEN          # Scoped Bearer token for Android PUT /api/ingest/trips/:id
npx wrangler secret put OWNER_EMAIL           # The one email allowed through Cloudflare Access
npx wrangler secret put TENANT_HASH_KEY      # HMAC key for non-owner tenant ids
npx wrangler secret put CF_ACCESS_TEAM_DOMAIN # Zero Trust team domain, e.g. your-team.cloudflareaccess.com

# Optional: Tempo sync from Google Drive (see "Google Drive OAuth" below)
# npx wrangler secret put GDRIVE_CLIENT_ID
# npx wrangler secret put GDRIVE_CLIENT_SECRET
# npx wrangler secret put GDRIVE_REFRESH_TOKEN

# Phase 2 secrets:
# npx wrangler secret put ORS_API_KEY
```

`OWNER_EMAIL`, `TENANT_HASH_KEY`, and `CF_ACCESS_TEAM_DOMAIN` protect account
boundaries, so they live in secrets rather than in the public `wrangler.jsonc`. Set
all three **before** deploying: without `OWNER_EMAIL` every Access-protected route
returns `403`, without `TENANT_HASH_KEY` non-owner sign-ins return `503` (the owner
still works), and without `CF_ACCESS_TEAM_DOMAIN` requests return `503`. The Worker
never logs these values.

### 3. Build PWA & Deploy Worker

```bash
cd pwa && npm run build
cd ../backend && npm run deploy
```

### 4. Deploy on merge (GitHub Actions)

`.github/workflows/deploy.yml` deploys automatically after CI passes on a push to `main`. It checks out the commit CI tested, builds the PWA, applies new D1 migrations (printing a Time Travel bookmark first so the database can be restored with `npx wrangler d1 time-travel restore mileage-tracker --bookmark=<bookmark>`), then runs `wrangler deploy`. Run it by hand from **Actions → Deploy → Run workflow**.

It needs two repository secrets under **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN`: a Cloudflare API token from the **Edit Cloudflare Workers** template, with **Account → D1 → Edit** added, scoped to your account.
- `CLOUDFLARE_ACCOUNT_ID`: your Cloudflare account id.

Without them the workflow skips with a notice instead of failing. Worker secrets set with `wrangler secret put` are kept across deploys.

---

## Cloudflare Access Policies (Protect vs. Bypass)

Configure Cloudflare Zero Trust Access (Free Tier) on your Worker custom domain with two distinct policy boundaries:

| Path(s) | Access Action | Auth Mechanism |
| --- | --- | --- |
| `/` (PWA static assets), `/api/*` (except `/api/ingest/*`), `/authorize` | **Protect** (Allow your personal email / identity provider) | Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`), verified by the Worker against cached JWKS + `aud`/`iss`. PWA `/api/*` routes isolate trips by verified email; `/authorize` and the MCP connector remain owner-only |
| `/api/ingest/*` | **Bypass** | Scoped Bearer token (`INGEST_TOKEN`) verified with constant-time comparison in the Worker |
| `/mcp`, `/token`, `/register`, `/.well-known/*` | **Bypass** | OAuth 2.0 via `@cloudflare/workers-oauth-provider` backed by `OAUTH_KV` |
| `/manifest.webmanifest`, `/sw.js`, `/sw-core.js`, `/icon*.{svg,png}`, `/apple-touch-icon.png` | **Bypass** | Static PWA install assets. Browsers fetch the manifest and icons without Access cookies; leaving these protected breaks installability and service-worker registration |

> **Important:** `backend/wrangler.jsonc` configures `assets.run_worker_first` for `["/api/*", "/mcp", "/.well-known/*", "/authorize", "/token", "/register"]` so those routes always pass through Worker authentication before static asset fallback.

### Access setup steps

1. Deploy once so the Worker has a hostname (Workers → your Worker → Settings → Domains & Routes).
2. In **Zero Trust → Access → Applications**, add a **Self-hosted** application for that hostname.
3. Add an **Allow** policy for your own identity (email, Google, etc.). This gates the PWA and the `/authorize` consent page. To let other people use the PWA, add Google as a login method under Zero Trust → Settings → Authentication, then allow those Google identities in the Access policy. Each verified email gets its own isolated trips; the configured `OWNER_EMAIL` keeps the existing data. The `/authorize` MCP consent page and Android ingest token remain owner-only.
4. Add **Bypass** policies for `/api/ingest/*`, `/mcp`, `/token`, `/register`, `/.well-known/*`, and the PWA install assets (`/manifest.webmanifest`, `/sw.js`, `/sw-core.js`, `/icon.svg`, `/icon-192.png`, `/icon-512.png`, `/icon-maskable.svg`, `/icon-maskable-512.png`, `/apple-touch-icon.png`). Put these path-specific policies ahead of the catch-all Allow policy. Keep `/` itself protected so the app shell and API still require Access.
5. Copy the application's **Application Audience (AUD) Tag** into `CF_ACCESS_AUD` in `backend/wrangler.jsonc`, store your team domain with `npx wrangler secret put CF_ACCESS_TEAM_DOMAIN` and the email your Allow policy admits with `npx wrangler secret put OWNER_EMAIL`, then redeploy.

The Worker independently verifies `Cf-Access-Jwt-Assertion` (RS256 signature against cached JWKS from `https://<team-domain>/cdn-cgi/access/certs`, plus `aud`, `iss`, `exp`, and `nbf`). When a JWT is missing or invalid, `/api/*` returns `401` JSON instead of serving data. The verified email selects the tenant: the configured `OWNER_EMAIL` maps to the existing `owner` tenant, and every other email maps to a keyed HMAC-SHA-256 tenant id derived with `TENANT_HASH_KEY` (existing unsalted SHA-256 tenant rows are migrated on first sign-in; the raw email is not stored in D1). A missing or unset `OWNER_EMAIL` or `TENANT_HASH_KEY` fails closed. The MCP consent page keeps the owner-only check.

---

## Backend API

| Method | Path | Auth | Behavior |
| --- | --- | --- | --- |
| `PUT` | `/api/ingest/trips/:id` | `Authorization: Bearer <INGEST_TOKEN>` | Zod-validated insert using `INSERT OR IGNORE`. Always returns `200 { id, inserted }`; retries and reviewed trips are never overwritten. Coordinates are required for `gps_measured` trips and optional otherwise; `purpose_note` is kept only for `imported` trips. A start or end inside a saved place that has an address is stored with the place's address instead of the phone's (not for `imported` trips). |
| `PUT` | `/api/ingest/trips/:id/route` | `Authorization: Bearer <INGEST_TOKEN>` | Adds `{ encoded_polyline }` to a trip that has no route yet, for drives uploaded before the phone sent routes. Changes no other field. Returns `200 { id, route }` with `added`, `exists`, or `no_trip` (a deleted trip is not recreated). |
| `GET` | `/api/trips` | Cloudflare Access JWT | Newest-first, cursor-paginated list. Filters: `review_status`, `vehicle_name`, `category`, `from`, `to`, `limit` (1–200, default 50), `cursor`. Returns `{ trips, next_cursor }`. |
| `POST` | `/api/trips` | Cloudflare Access JWT | Add a missed drive by hand (`vehicle_name`, `started_at`, `ended_at`, `distance_miles`, optional addresses, `category`, `purpose_note`). Stored as `manual`, unreviewed. Returns `201 { trip }`. |
| `PATCH` | `/api/trips/:id` | Cloudflare Access JWT | Manual review update of `category`, `purpose_note`, `start_address`, `end_address`, `distance_miles`, `review_status`. Marking `reviewed` stamps `reviewed_at`; returning to `unreviewed` clears it. Correcting `distance_miles` marks the distance `manual`. |
| `DELETE` | `/api/trips/:id` | Cloudflare Access JWT | Permanently removes a trip. Returns `{ id, deleted: true }` or `404`. |
| `GET` | `/api/export.csv` | Cloudflare Access JWT | Tax CSV for `?year=YYYY` or `?from=YYYY-MM-DD&to=YYYY-MM-DD`. Exports reviewed trips only, ordered oldest-first, RFC 4180 escaped. |
| `GET` | `/api/export/summary` | Cloudflare Access JWT | Per-year ledger for the export screen: reviewed trips and miles by category, plus unreviewed trips and miles, newest year first. Years use the CSV's UTC boundaries. |
| `GET` | `/api/tempo/status` | Cloudflare Access JWT | Tempo sync state: `{ configured, synced_at, record_count, latest_ended_at, last_error, last_attempt_at }`. `configured` is true only for the owner when the `GDRIVE_*` secrets are set. |
| `POST` | `/api/tempo/sync` | Cloudflare Access JWT (owner) | Reads the Tempo CSV from Google Drive now and brings the stored records in line with it, writing only new, edited and removed records; returns the status shape. `409 tempo_not_configured` without the secrets (or for other users), `502 tempo_drive_error` / `502 tempo_csv_invalid` when Google or the file fails (recorded as `last_error`). |
| `GET` | `/api/tempo/records` | Cloudflare Access JWT | `?from=&to=` (dates or timestamps, at most 62 days apart). Returns `{ records: [{ activity, started_at, ended_at, comment, categories }], truncated }`, oldest first, for records overlapping the range, at most 2000. |
| `DELETE` | `/api/tempo/records` | Cloudflare Access JWT (owner) | Removes the owner's stored Tempo records and resets `tempo_sync`; returns the status shape. `409 tempo_not_configured` for other users. Works even without the `GDRIVE_*` secrets, so an owner who removed them can still clear stored records. |

Errors are JSON: `{ "error": { "code": "...", "message": "...", "details"?: ... } }`.

---

## Claude MCP connector (read-write)

The Worker serves a read-write remote MCP server at `/mcp` with these tools:

- **`list_trips`** — drives newest first, filtered by `review_status`, `category`, `vehicle_name`, `from`, `to`, `limit`.
- **`list_places`** — the owner's saved places with pin, radius, address and category hint.
- **`create_place`** / **`update_place`** — save, rename, move, resize or re-address a place. The pin comes from `lat`/`lng` or from where a trip started or ended (`from_trip_id` + `from_stop`).
- **`summarize_mileage`** — trips and miles split by category (business, commuting, personal, unassigned), grouped by `total`, `year`, `month` or `vehicle`, for a `year` or `from`/`to` range; `reviewed_only` matches the tax export.
- **`summarize_activity_time`** — time logged per Tempo activity, grouped by local `day`, `week` (starting Monday) or `total`, for a `from`/`to` range in `YYYY-MM-DD` (at most 400 days) with optional case-insensitive `activities` names. Returns minutes, record counts and, for days, the earliest start and latest end in local time. Never returns comments or categories.
- **`create_trip`** — add a missed drive as a manual, unreviewed trip.
- **`update_trip`** — classify, annotate, change the distance/addresses, or mark a trip reviewed.
- **`delete_trip`** — remove a trip when the owner explicitly asks.

Write tools delegate to the same review handlers as the PWA, so validation, manual-distance sourcing and review timestamps match.

**Setup**

1. The OAuth KV namespace `mileage-tracker-OAUTH_KV` is already bound as `OAUTH_KV` in `backend/wrangler.jsonc`.
2. Make sure Cloudflare Access protects `/authorize` and bypasses `/mcp`, `/token`, `/register`, `/.well-known/*` (see the table above), then deploy.
3. In Claude: **Settings → Connectors → Add custom connector**, URL `https://<your-worker-host>/mcp`. Claude registers itself, sends you through Access to the consent page, and you choose **Allow read and write access**.

Then ask things like "How many business miles did I drive in Q3?" or "Which drives still need review?".

---

## Importing trips from TripLog

`backend/scripts/import-triplog.mjs` imports a TripLog CSV export through the ingest endpoint. Imported trips are marked `imported`, keep TripLog's category and purpose, and land in the review queue unreviewed. Row ids are derived from the row, so re-running the import never duplicates or overwrites anything.

```bash
cd backend
# 1. Dry run: shows the detected column mapping, totals, and any rows it can't read.
npm run import:triplog -- ~/Downloads/triplog.csv

# 2. Upload. Use --to with the day before the phone app started, to avoid double-counting.
MILEAGE_INGEST_TOKEN=... npm run import:triplog -- ~/Downloads/triplog.csv \
  --url https://<your-worker-host> --to 2026-11-30 --commit
```

If a column is detected wrongly, name it: `--map distance="Business Miles"`. Use `--km` for kilometres and `TZ=America/Los_Angeles` if the file's times are not in this computer's time zone. TripLog usually exports addresses but not coordinates; that's fine, coordinates are optional for imported trips.

---

## Google Drive OAuth: Tempo Sync (and the Phase 2 Backup)

If you track time with the Tempo app, the Worker can read its log so the review screen can show what you logged before, during and after a drive and offer it as the purpose note. Tempo keeps `tempo_records_automatic.csv` in a `Time track` folder at the root of your Google Drive and updates it in place. A Cron Trigger (`0 */6 * * *`, every 6 hours) and `POST /api/tempo/sync` download that one file, convert its local times to UTC using `TEMPO_TIME_ZONE`, and compare it with the owner's `tempo_records` rows in D1. Only records that are new, edited (comment or categories) or gone from the file are written, so an unchanged log costs no record writes and the sync stays far below D1's free limit of 100,000 rows written a day. Without the three `GDRIVE_*` secrets the Cron skips quietly and the API reports `configured: false`. The stored records also back the read-only `summarize_activity_time` MCP tool, which returns activity names, times and totals only — never comments or categories.

The Worker uses a personal Google OAuth 2.0 refresh token for your own account (no service account):

1. In Google Cloud Console, create a project, enable the **Google Drive API**, and configure the OAuth consent screen (External, with your own address as a test user while setting up).
2. Request the scope `https://www.googleapis.com/auth/drive.readonly`. Tempo created the CSV, so the narrower `drive.file` scope (files this app created) cannot read it. When the Phase 2 weekly backup lands, add `https://www.googleapis.com/auth/drive.file` to the same consent.
3. `drive.readonly` is a **restricted** scope: it can read every file in the Drive it was granted for. It is used here only for your own account, and the Worker only ever queries the `Time track` folder and `tempo_records_automatic.csv` inside it. For personal use you do not need Google's verification; you will see an "unverified app" warning during consent, which is expected.
4. **Publish** the consent screen to production; it can stay unverified for your own use. A "Testing" app's refresh tokens expire after 7 days.
5. Create an OAuth client (Desktop or Web) for `GDRIVE_CLIENT_ID` and `GDRIVE_CLIENT_SECRET`, complete one offline consent flow (`access_type=offline&prompt=consent`, scope as above) to obtain `GDRIVE_REFRESH_TOKEN`, and store all three with `npx wrangler secret put`.
6. Set `TEMPO_TIME_ZONE` in `backend/wrangler.jsonc` if your Tempo times are not in `America/Los_Angeles`, apply migration `0004_tempo_records.sql` (`npm run db:migrate:remote`), and deploy.

To turn it off, use **Remove Tempo data** on the Tempo log card (or a `DELETE /api/tempo/records` request), then delete the three secrets (`npx wrangler secret delete GDRIVE_REFRESH_TOKEN`, etc.) and revoke the app's access at <https://myaccount.google.com/permissions>. While the secrets remain, the Cron Trigger and **Sync now** download the log again, so remove the data before deleting the secrets.

For the Phase 2 weekly backup (not built yet), set the destination folder ID in `GDRIVE_FOLDER_ID` inside `backend/wrangler.jsonc`.

---

## Installing the Android app

Install **Mileage Tracker** from Google Play, then follow the in-app setup, which shows one missing step at a time (the steps are listed in step 3 below).

### Developer note: sideloading a debug build (`adb install`)

Only needed when working on `android/` itself.

1. Enable **Developer Options** and **USB Debugging** on the Pixel 10 Pro, then connect via USB.
2. Build and install the debug APK:

```bash
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

3. Open **Mileage Tracker** on the phone and follow the in-app setup, one step at a time:
   - Grant fine + background location ("Allow all the time"), Bluetooth, Activity Recognition, and Notification permissions.
   - Disable battery optimization ("Unrestricted") and disable unused app hibernation.
   - Pair and label your car Bluetooth device(s) via Companion Device Manager.
   - Enter your Worker base URL and `INGEST_TOKEN`. The URL is the Worker's origin only, e.g. `https://mileage-tracker.<your-subdomain>.workers.dev` (or your custom domain), with no `/api` and no trailing slash.
