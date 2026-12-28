# Google Play Data Safety worksheet

Use these answers in Play Console → **App content → Data safety** and keep them in sync with [`PRIVACY.md`](../PRIVACY.md). Play Console's categories and wording can change, so map these facts to the current form.

**Privacy Policy URL:** https://github.com/Shir0o/mileage-tracker/blob/main/PRIVACY.md

**App:** `com.shir0o.mileagetracker` (Mileage Tracker)

## Data collected and shared

| Play category | Collected | Shared | Purposes | Required? | Notes |
| --- | --- | --- | --- | --- | --- |
| Location → Precise location | Yes | Yes — Google Play services (geocoding) | App functionality | Yes | Start/end GPS coordinates and the simplified route line built from periodic fixes are stored in the user's own Worker/D1 backend; raw periodic fixes are deleted from the phone once the route is uploaded or the trip is abandoned. Android's `Geocoder` sends start/end coordinates to Google's network geocoding service on devices with Google Play services. Encrypted in transit. |
| Location → Approximate location | No | No | — | — | The app requests fine location; fixes coarser than the 35 m accuracy filter are discarded before storage or upload. |
| Personal info → Address | Yes | No | App functionality | Yes | Reverse-geocoded or manually entered start/end addresses, stored in the user's Worker/D1 backend. |
| Personal info → Other info | Yes | No | App functionality | Yes | Vehicle labels, trip categories, and purpose notes, stored in the user's Worker/D1 backend. |
| Device or other IDs | No | No | — | — | Paired Bluetooth MAC addresses stay in the local encrypted database and are never uploaded. Cloudflare Access sign-in is handled in the browser by Cloudflare. |
| App info and performance → Diagnostics | No | No | — | — | Diagnostic events are stored only on the phone (newest 200) and are not uploaded or shared. |
| Financial info, Health, Messages, Photos/videos, Audio, Files, Calendar, Contacts, Web browsing | No | No | — | — | No such data is collected. |

## Data practices

- **Encrypted in transit:** Yes. Backend URLs must use `https://`, uploads use TLS, and Google Play services geocoding uses Google's encrypted transport.
- **Encrypted at rest:** Local data uses SQLCipher/Room with an Android Keystore key; configuration uses Keystore-backed AES-GCM. D1 encryption at rest is provided by Cloudflare.
- **Data deletion:** In-app deletion is available in the PWA (`DELETE /api/trips/:id`); users can also clear Android app storage/uninstall the app and delete the D1 database. Deletion requests can be sent to yilongwang05@gmail.com or via GitHub issues.
- **Data sharing with third parties:** Only Google Play services for endpoint reverse geocoding. No sale of data, no sharing for advertising or analytics, and no ads or analytics SDKs.
- **Optional MCP client:** If the owner connects an AI/MCP client to `/mcp`, that client processes trip data under its own terms; it is optional and not part of the default install.
- **Data safety form notes:** Declare the Google Play services geocoding transfer as sharing with a third party for app functionality, and confirm the privacy policy URL above is visible in the store listing/app content.

## Related disclosures

- `PRIVACY.md` — Notice at Collection, data categories, purposes, retention, storage/security, processors, rights, and contact.
- `android/app/src/main/java/com/shir0o/mileagetracker/capture/TripGeocoder.kt` — comments disclose that `Geocoder` may send coordinates to Google's network geocoding service.
- `docs/designs/mileage-tracker.md` — architecture notes use the same geocoding disclosure.
