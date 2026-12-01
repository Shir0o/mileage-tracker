# Mileage Tracker (`Shir0o/mileage-tracker`)

Zero-cost (\$0/month) personal and business tax mileage tracker built for Pixel 10 Pro.

## Architecture & Stack

- **`backend/`** — Cloudflare Workers + Cloudflare D1 TypeScript API and static assets host.
- **`pwa/`** — Mobile-first Vite + React + TypeScript review queue and CSV tax export PWA.
- **`android/`** — Thin sideloaded Kotlin capture app (Companion Device Manager, ActivityRecognition `IN_VEHICLE` fallback, Room offline buffer, WorkManager sync).
- **Design Doc:** [docs/designs/mileage-tracker.md](docs/designs/mileage-tracker.md)

## Local Verification Commands

- **PWA:** `cd pwa && npm run lint && npm run typecheck && npm test && npm run build`
- **Backend:** `cd backend && npm run lint && npm run typecheck && npm test`
- **Android:** `cd android && ./gradlew testDebugUnitTest lintDebug`
