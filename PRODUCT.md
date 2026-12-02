# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One owner-driver: the person who owns the Pixel 10 Pro, the Cloudflare account, and the tax
return. No other roles, tenants, or invited users exist. The PWA is used on that phone in
spare moments — waiting somewhere, at the end of a drive day, or during a tax-season
catch-up — to triage drives the Android app captured automatically. The Android capture app
is touched rarely: first-run Diagnostics setup, then only when detection misbehaves.

## Product Purpose

Turn automatically detected drives into defensible, tax-ready mileage records at zero
recurring cost. Success means the owner never logs a drive by hand, can classify an
unreviewed drive in seconds on a phone, and can hand an accountant or tax software a clean
CSV for a tax year without reconstruction from memory.

## Positioning

An entirely owner-operated stack: a $0/month Cloudflare Worker + D1 backend, automatic
capture from the owner's own car Bluetooth on their own phone, and records that stay in the
owner's own D1 database and Drive folder. No telematics dongle, no subscription mileage
service, no third-party app holding the driving history.

## Operating Context

- A thin sideloaded Kotlin app on the Pixel 10 Pro does capture: Companion Device Manager
  Bluetooth pairing for the car, `ActivityRecognition` `IN_VEHICLE` fallback, a 4-minute
  disconnect grace window, a Room offline buffer, and WorkManager sync to the Worker.
- The PWA is served from the same Cloudflare Worker origin as the API and sits behind
  Cloudflare Access authenticated to the owner's personal identity.
- `/api/ingest/*` is bypassed from Access and gated by a scoped `INGEST_TOKEN` bearer token
  held by the phone.
- Review happens on the phone; export happens at tax time. A weekly Google Drive backup cron
  (Phase 2) and a read-only Remote MCP server (Phase 3) are planned, not shipped.
- The full architecture and phased plan live in `docs/designs/mileage-tracker.md`.

## Capabilities and Constraints

- Ingest: `PUT /api/ingest/trips/:id` inserts once (`INSERT OR IGNORE`), never overwriting
  reviewed trips or retries.
- Review: cursor-paginated trip list with filters for review status, vehicle, category, and
  date range; manual updates to category, purpose note, and start/end address; marking
  reviewed stamps `reviewed_at`, returning to unreviewed clears it.
- Categories are exactly `business`, `commuting`, `personal`.
- Export: `GET /api/export.csv` for a year or date range, reviewed trips only, oldest first,
  RFC 4180 escaped.
- Hard constraints: $0/month, Cloudflare free tier, single user, D1 as the system of record,
  Android capture limited to Android sideloading (no Play Store distribution assumed).
- Undecided: the mileage deduction rate handling (whether rates are applied in-product or
  left to tax software) is not confirmed.

## Brand Commitments

The product is named **Mileage Tracker**. It is a personal tool, not a marketed brand: no
public logo programme, no marketing claims, no customer proof exists or should be invented.

## Evidence on Hand

- Real, implemented API surface and schemas in `backend/`, documented in `README.md`.
- Real review and export UI in `pwa/src/`.
- Architecture and delivery plan in `docs/designs/mileage-tracker.md`.
- No testimonials, benchmarks, user counts, pricing, or press exist. Future work must not
  fabricate any.

## Product Principles

1. **Zero recurring cost is a feature, not a compromise.** Every design and engineering
   choice must survive on the free tier.
2. **Capture is automatic; the human only classifies.** If a drive needs manual entry, the
   product has failed.
3. **Phone-first, one-handed, seconds per drive.** Review is a queue to clear, not a form to
   fill.
4. **Tax-defensible over clever.** Reviewed records, stable categories, and a clean CSV beat
   richer reporting.
5. **The owner holds the data.** Records stay in the owner's own Cloudflare and Google
   accounts.

## Accessibility & Inclusion

No formal standard has been adopted. Practical needs are real: the queue is used one-handed
on a phone, often outdoors, so legibility in daylight and reachable primary actions matter.
