# Zero-Cost Android Tax Mileage Tracker

A \$0/month personal and business tax mileage tracker built for Pixel 10 Pro, consisting of:

- **`backend/`** — Cloudflare Workers + Cloudflare D1 TypeScript API, Static Assets host, and (Phase 2/3) weekly Google Drive backup Cron + read-only Remote MCP server.
- **`pwa/`** — Mobile-first Vite + React + TypeScript review queue and tax export PWA hosted on the same Cloudflare Worker origin.
- **`android/`** — Thin sideloaded Kotlin capture app using Companion Device Manager (`CompanionDeviceService`), `ActivityRecognition` `IN_VEHICLE` Classic Bluetooth fallback, 4-minute disconnect grace window, Room offline buffer, WorkManager sync, and daily health watchdog.

See [docs/designs/mileage-tracker.md](docs/designs/mileage-tracker.md) for the full architecture and phased delivery plan.

---

## Local Development

### Prerequisites

- Node.js 22.12+ and npm
- Cloudflare account (`npx wrangler login` for remote deployment)
- Android Studio / JDK 17+ and Android SDK 36 (for building and sideloading `android/`)

### Backend (`backend/`)

```bash
cd backend
npm install

# Build the PWA once first: the Worker's ASSETS binding points at ../pwa/dist,
# and `wrangler dev` requires that directory to exist.
(cd ../pwa && npm install && npm run build)

# Apply D1 migrations to the local SQLite database (backend/.wrangler/, gitignored)
npm run db:migrate:local

# Create local-only secrets for wrangler dev (never commit .dev.vars)
cat <<'EOF' > .dev.vars
INGEST_TOKEN=local-dev-ingest-token
ALLOW_DEV_AUTH_BYPASS=true
EOF

# Start local Worker + D1 on http://localhost:8787
npm run dev

# Verification
npm run typecheck
npm run lint
npm test
```

> `ALLOW_DEV_AUTH_BYPASS=true` in `.dev.vars` skips Cloudflare Access JWT checks for
> local requests only. It must stay `"false"` in `wrangler.jsonc` for deployments.

### PWA (`pwa/`)

```bash
cd pwa
npm install
npm run dev     # Local dev server (proxies /api/* to the Worker)
npm run build   # Builds into pwa/dist/ for Cloudflare Workers Static Assets
npm test
```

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
  - `CF_ACCESS_TEAM_DOMAIN` — Your Zero Trust team domain (e.g., `your-team.cloudflareaccess.com`)
  - `CF_ACCESS_AUD` — Application Audience (AUD) tag from Cloudflare Access
  - `GAP_THRESHOLD_METERS` — Distance-jump gap threshold in meters (`"400"`)
  - `ALLOW_DEV_AUTH_BYPASS` — Must remain `"false"` in production
  - `GDRIVE_FOLDER_ID` *(Phase 2)* — Target Google Drive folder ID for weekly backups
- **Encrypted Worker Secrets (never commit; provision via `wrangler secret put`):**

```bash
cd backend
npx wrangler secret put INGEST_TOKEN          # Scoped Bearer token for Android PUT /api/ingest/trips/:id

# Phase 2 secrets:
# npx wrangler secret put ORS_API_KEY
# npx wrangler secret put GDRIVE_CLIENT_ID
# npx wrangler secret put GDRIVE_CLIENT_SECRET
# npx wrangler secret put GDRIVE_REFRESH_TOKEN
```

### 3. Build PWA & Deploy Worker

```bash
cd pwa && npm run build
cd ../backend && npm run deploy
```

---

## Cloudflare Access Policies (Protect vs. Bypass)

Configure Cloudflare Zero Trust Access (Free Tier) on your Worker custom domain with two distinct policy boundaries:

| Path(s) | Access Action | Auth Mechanism |
| --- | --- | --- |
| `/` (PWA static assets), `/api/*` (except `/api/ingest/*`), `/authorize` (Phase 3) | **Protect** (Allow your personal email / identity provider) | Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`), verified by the Worker against cached JWKS + `aud`/`iss` |
| `/api/ingest/*` | **Bypass** | Scoped Bearer token (`INGEST_TOKEN`) verified with constant-time comparison in the Worker |
| `/mcp`, `/token`, `/register`, `/.well-known/*` *(Phase 3)* | **Bypass** | OAuth 2.0 via `@cloudflare/workers-oauth-provider` backed by `OAUTH_KV` |

> **Important:** `backend/wrangler.jsonc` configures `assets.run_worker_first` for `["/api/*", "/mcp", "/.well-known/*", "/authorize", "/token", "/register"]` so those routes always pass through Worker authentication before static asset fallback.

### Access setup steps

1. Deploy once so the Worker has a hostname (Workers → your Worker → Settings → Domains & Routes).
2. In **Zero Trust → Access → Applications**, add a **Self-hosted** application for that hostname.
3. Add an **Allow** policy for your own identity (email, Google, etc.). This gates the PWA and the Phase 3 `/authorize` consent page.
4. Add **Bypass** policies for `/api/ingest/*`, `/mcp`, `/token`, `/register`, and `/.well-known/*` (the Phase 3 paths can be added now). Put these path-specific policies ahead of the catch-all Allow policy.
5. Copy the application's **Application Audience (AUD) Tag** into `CF_ACCESS_AUD` and your team domain into `CF_ACCESS_TEAM_DOMAIN` in `backend/wrangler.jsonc`, then redeploy.

The Worker independently verifies `Cf-Access-Jwt-Assertion` (RS256 signature against cached JWKS from `https://<team-domain>/cdn-cgi/access/certs`, plus `aud`, `iss`, `exp`, and `nbf`). When a JWT is missing or invalid, `/api/*` returns `401` JSON instead of serving data.

---

## Backend API (Phase 1)

| Method | Path | Auth | Behavior |
| --- | --- | --- | --- |
| `PUT` | `/api/ingest/trips/:id` | `Authorization: Bearer <INGEST_TOKEN>` | Zod-validated insert using `INSERT OR IGNORE`. Always returns `200 { id, inserted }`; retries and reviewed trips are never overwritten. |
| `GET` | `/api/trips` | Cloudflare Access JWT | Newest-first, cursor-paginated list. Filters: `review_status`, `vehicle_name`, `category`, `from`, `to`, `limit` (1–200, default 50), `cursor`. Returns `{ trips, next_cursor }`. |
| `PATCH` | `/api/trips/:id` | Cloudflare Access JWT | Manual review update of `category`, `purpose_note`, `start_address`, `end_address`, `review_status`. Marking `reviewed` stamps `reviewed_at`; returning to `unreviewed` clears it. |
| `GET` | `/api/export.csv` | Cloudflare Access JWT | Tax CSV for `?year=YYYY` or `?from=YYYY-MM-DD&to=YYYY-MM-DD`. Exports reviewed trips only, ordered oldest-first, RFC 4180 escaped. |
| `GET` | `/api/export/summary` | Cloudflare Access JWT | Per-year ledger for the export screen: reviewed trips and miles by category, plus unreviewed trips and miles, newest year first. Years use the CSV's UTC boundaries. |

Errors are JSON: `{ "error": { "code": "...", "message": "...", "details"?: ... } }`.

---

## Phase 2: Google OAuth (`drive.file`) Refresh Token Setup

Weekly Google Drive backups run via a Cloudflare Worker Cron Trigger (`0 6 * * 0`) using a personal Google OAuth 2.0 refresh token (avoiding Google Service Account 0 GB personal Gmail quota limits):

1. In Google Cloud Console, enable the **Google Drive API** and configure the OAuth consent screen.
2. **Publish** the OAuth consent screen to production (an unpublished "Testing" app expires refresh tokens after 7 days). Restrict usage to your own account by requesting only the narrow `https://www.googleapis.com/auth/drive.file` scope.
3. Create a Desktop/Web OAuth client (`GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET`), complete one offline consent flow (`access_type=offline&prompt=consent`) to obtain `GDRIVE_REFRESH_TOKEN`, and store all three via `wrangler secret put`.
4. Set the destination folder ID in `GDRIVE_FOLDER_ID` inside `backend/wrangler.jsonc`.

---

## Sideloading on Pixel 10 Pro (`adb install`)

1. Enable **Developer Options** and **USB Debugging** on the Pixel 10 Pro, then connect via USB.
2. Build and install the debug APK:

```bash
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

3. Open **Mileage Tracker** on the phone and complete the in-app Diagnostics setup:
   - Grant fine + background location ("Allow all the time"), Bluetooth, Activity Recognition, and Notification permissions.
   - Disable battery optimization ("Unrestricted") and disable unused app hibernation.
   - Pair and label your car Bluetooth device(s) via Companion Device Manager.
   - Enter your Worker base URL and `INGEST_TOKEN`.
