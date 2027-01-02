# Mileage Tracker Privacy Policy

**Effective date:** December 19, 2026
**Last updated:** December 29, 2026

Mileage Tracker is a personal, self-hosted tax mileage tracker made of an Android capture app, a web PWA, and a Cloudflare Worker + D1 backend that you deploy under your own Cloudflare account. The repository maintainer does not operate the backend that receives your trips and does not receive your trip data. This policy explains what the software handles, why, where it goes, and the choices you have.

## Notice at Collection

At the point a drive is detected and when you review or edit trips, Mileage Tracker collects the following categories of personal information:

- **Precise location (sensitive personal information):** precise GPS coordinates for the start and end of each detected drive, periodic location fixes while a drive is recorded, timestamps, and the computed distance.
- **Trip details:** start and end addresses (reverse-geocoded or entered by you), category (`business`, `commuting`, `personal`, or `unassigned`), purpose note, review status, and review timestamps.
- **Vehicle and device identifiers:** the vehicle label you assign and the Bluetooth MAC address of a paired car head unit. The MAC address stays on your phone and is not uploaded to the backend.
- **App diagnostics:** recent capture and sync status/error events (capped at the newest 200 rows), stored only on your phone.
- **Configuration:** the backend URL and scoped ingest token you enter, encrypted on your phone.
- **Time-tracking log (optional, backend owner only):** if the deployment owner connects Google Drive, the Worker reads the owner's Tempo app log (`Time track/tempo_records_automatic.csv`): each record's activity name, start and end time, comment, and categories.

This information comes directly from you and from your phone's location services, Bluetooth pairing, and app activity. We use it only to record and sync drives, resolve endpoint addresses, show and edit the review queue, export tax-year CSV files, and diagnose capture or sync problems. Precise location is used only to provide and troubleshoot these features; it is not used to infer characteristics about you or for advertising.

Mileage Tracker does not sell your personal information, does not share it for cross-context behavioral advertising, and includes no third-party advertising or analytics SDKs.

## Data We Collect

| Category | Examples | Where it lives |
| --- | --- | --- |
| Precise location | Start/end coordinates, periodic GPS fixes and the simplified route line made from them, timestamps, distance | Encrypted local app database; raw GPS fixes are deleted locally once the trip's route line is confirmed uploaded (or there are too few fixes to draw one) or when the trip is abandoned; the trip row and route line sync to your Cloudflare Worker/D1 |
| Addresses | Start/end street addresses from reverse geocoding or manual entry | Local database; your Worker/D1 |
| Trip details | Vehicle label, category, purpose note, review status, timestamps | Local database; your Worker/D1 |
| Paired device identifier | Bluetooth MAC address of a paired car head unit | Local database only; not uploaded |
| Diagnostics | Capture/sync events and error messages | Local database only (newest 200); not uploaded |
| Backend configuration | Worker URL and ingest token | Encrypted on-device DataStore; not uploaded except for authentication with your Worker |
| Tempo time log (optional) | Activity name, start/end time, comment, categories from the owner's Tempo CSV in Google Drive | Read from the owner's Google Drive by the Worker; stored in the owner's own D1 database. The optional MCP connector can read activity time totals and first/last times only, never comments or categories |
| Saved places (optional) | Place names you choose, their coordinates, radius, address and a suggested category | Stored in the owner's own D1 database alongside trips; used only to label drives in the PWA and never added to the CSV export |
| Place suggestions | Spots your own drives start or end at often, worked out by the Worker from trips already in D1; the spots you tell it never to suggest again ("Never here") are kept as coordinates | Computed on request from your Worker/D1; dismissed spots stored in the owner's own D1 database |
| Review reminder (Android, optional) | Your chosen reminder time and on/off choices | On your phone only; once a day at that time the app asks your Worker how many drives wait for review, using the ingest token |

The PWA runs in your browser behind Cloudflare Access. It does not store trip data in browser local storage or IndexedDB; its service worker caches only the app-shell assets, never `/api` responses. Cloudflare Access handles sign-in for the PWA and the optional MCP connector, and the Worker verifies the Access token's email.

## How We Use Data

- Detect and record drives from your paired car Bluetooth connection and location/activity signals.
- Compute mileage and resolve start/end addresses.
- Sync trip rows over HTTPS to the Worker and D1 database you configure.
- Display the review queue, save your review edits, and produce CSV exports for tax records.
- Show diagnostics and health warnings when capture, permissions, or sync need attention.
- Suggest places to save from the spots your own drives start or end at often, and, if you leave the daily reminder on, remind you on your phone when drives wait for review.
- Operate the optional MCP endpoint if you connect an AI client and approve access.
- If the owner connects Google Drive, read the owner's Tempo log every six hours (or on demand) so a drive's purpose note can be suggested from what the owner logged for the same time (for example, a "Commute" entry) and just before and after it, and, if the owner connects an MCP client, to return time totals per activity for local days or weeks (activity names, times and totals only; comments and categories are never returned).

## Storage and Security

- **Android app:** trip data, paired vehicles, and diagnostics are stored in a Room/SQLCipher database encrypted with a key held in the Android Keystore. The backend URL and ingest token are stored in Jetpack DataStore encrypted with an AES-GCM Keystore key. Android backup is disabled for the app.
- **Network:** the Android app requires an `https://` backend URL, and uploads use TLS to your Worker with a scoped ingest bearer token. The PWA is protected by Cloudflare Access.
- **Backend:** Cloudflare Workers, D1, and Access store and protect your trip rows. The Worker verifies the Access JWT and selects your tenant; it does not store your raw email address in D1. For non-owner Cloudflare Access sign-ins, the Worker stores an HMAC-SHA-256 hash of the verified email, keyed with a Worker secret (`TENANT_HASH_KEY`), as the tenant identifier (`user:<HMAC-SHA-256(email)>`) in D1 for tenant isolation, and retains it until those rows are deleted. Legacy tenant identifiers created before the key was introduced are replaced with the keyed identifier the first time that account signs in. Secrets such as the ingest token, tenant hash key, and Access configuration are stored as encrypted Worker secrets.
- **PWA caching:** the service worker caches only the same-origin app shell; API and Access responses are never cached.
- **Google Drive (optional):** the Worker holds the owner's Google OAuth client and refresh token as encrypted Worker secrets. That token grants read-only access to the owner's Google Drive (`drive.readonly`), but the Worker only ever looks up the `Time track` folder at the Drive root and downloads `tempo_records_automatic.csv` inside it; it does not list, open, or change any other file. The Tempo records it stores (including comments) stay in the owner's own D1 database; the PWA shows them to the owner's Cloudflare Access sign-in only, and the owner's MCP connector can read activity time totals and first/last times, never comments or categories. Other signed-in users never see them.

No method of transmission or storage is perfectly secure, but the software is designed to keep location records in accounts and devices you control.

## Retention

- **On your phone:** finalized trip rows (including each trip's simplified route line) remain in the encrypted local database after sync until you clear the app's storage or uninstall the app. Raw periodic GPS fixes are deleted once the trip's route line is confirmed uploaded, when there are too few fixes to draw one, or when an unfinished trip is abandoned. Diagnostic events are pruned to the newest 200 rows. Paired vehicles remain until you remove them in Diagnostics. Backend configuration remains until you clear it in Diagnostics.
- **In your backend:** trip rows stay in your Cloudflare D1 database until you delete a trip in the PWA (or issue a `DELETE /api/trips/:id` request) or delete/clear the database. Cloudflare may retain database backups or Time Travel snapshots according to Cloudflare's terms and configuration.
- **In your browser:** the PWA caches only app-shell files; clear site data in your browser to remove them.
- **Tempo records:** each sync replaces the stored copy with the current contents of the Tempo CSV, so a record you delete in Tempo disappears at the next sync. Stored records stay in D1 after you turn the sync off until you remove them with **Remove Tempo data** on the Tempo log card (or a `DELETE /api/tempo/records` request), which clears `tempo_records` and resets `tempo_sync`.

## Third-Party Processors and Disclosures

- **Cloudflare:** hosts the Worker, D1 database, static PWA assets, and Cloudflare Access authentication. Cloudflare processes data on your behalf under your Cloudflare account and its own terms and privacy policy.
- **Google (Android Play services):** the Android app uses Android's `Geocoder` (`android.location.Geocoder`) to resolve start/end coordinates into street addresses. On devices with Google Play services, `Geocoder` is **not strictly on-device**: it sends the coordinates to Google's network geocoding service to return an address. Location fixes also come from Android's location providers, which may use Google Play services. Google processes that data under Google's privacy policy. The app includes no Google Analytics, advertising, crash-reporting, or Google Drive backup code.
- **Google Drive (optional, backend owner only):** if the owner adds the `GDRIVE_*` secrets, the Worker calls Google's OAuth token endpoint and the Google Drive API from the owner's Cloudflare account to read the Tempo CSV described above. Google processes those requests under Google's privacy policy. To turn this off, delete the `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET`, and `GDRIVE_REFRESH_TOKEN` Worker secrets and revoke the app's access at https://myaccount.google.com/permissions.
- **Google Maps (only when you open it):** the web app's "Open in Maps" link opens a drive in Google Maps, passing its start and end coordinates (or addresses) in the link. Nothing is sent until you choose to open that link; Google then processes it under Google's privacy policy.
- **OpenFreeMap (only if you turn on route maps):** the web app can show a map of a drive's route. It is off by default; when you choose "Show route map", your browser requests map tiles for the drive's area from tiles.openfreemap.org, which therefore learns roughly where the drive was (and your IP address). Choose "Hide maps" to turn it off. Nothing is sent to OpenFreeMap otherwise.
- **Optional AI/MCP client:** if you connect a remote MCP client (for example, an AI assistant), that client can read and edit trips and saved places (names, addresses, coordinates, radii, and categories) through the Worker's OAuth-protected `/mcp` endpoint, and can read time totals per Tempo activity (activity names, times and totals only, never comments or categories). The client's own terms and privacy policy govern its processing of data you send it.
- **Legal and safety:** information may be disclosed if required by law or to protect rights, safety, and security, or in connection with a transfer of the self-hosted deployment you control.

The repository maintainer does not operate a shared backend and does not receive, sell, rent, or share your trip data. Cloudflare and Google operate infrastructure in multiple regions, so data may be processed outside your state or country.

Mileage Tracker does not sell personal information and does not share it for cross-context behavioral advertising. It does not use or disclose sensitive personal information beyond providing the app's services. It does not respond to browser "Do Not Track" headers because it does not track browsing activity, and it honors Global Privacy Control signals by not selling or sharing personal information.

## Your Privacy Rights

Depending on where you live (including California under the CCPA/CPRA and CalOPPA, and similar laws elsewhere), you may have the right to:

- Know/access the categories and specific pieces of personal information collected and how they are used and disclosed.
- Delete personal information.
- Correct inaccurate personal information.
- Opt out of the sale or sharing of personal information, or limit the use and disclosure of sensitive personal information. Mileage Tracker does not sell or share personal information or use sensitive personal information beyond providing the service.
- Be free from discrimination for exercising these rights.
- Use an authorized agent where the law allows.

**How to exercise these rights:**

- Delete individual trips in the PWA, or clear the Android app's storage/uninstall the app to remove local data.
- Delete your D1 database or its rows if you operate the backend.
- Stop the optional Tempo sync by deleting the `GDRIVE_*` Worker secrets or revoking the token in your Google Account. To remove the stored records, use **Remove Tempo data** on the Tempo log card (or a `DELETE /api/tempo/records` request) before deleting the secrets.
- Email **yilongwang05@gmail.com** or open an issue at **https://github.com/Shir0o/mileage-tracker/issues** to request access, deletion, correction, or a copy of personal information. Because the maintainer does not operate your backend, the maintainer may be able to help with the app and repository but not with data held in your own Cloudflare/Google accounts; you can act directly in those accounts.
- We will acknowledge and respond to verifiable requests within the time required by applicable law (generally 45 days, with an extension where permitted). We may verify your identity through the email associated with your Cloudflare Access account or the details of your request.

California residents may also request information about disclosures for direct marketing under California's "Shine the Light" law; Mileage Tracker does not disclose personal information to third parties for direct marketing.

## Children's Privacy

Mileage Tracker is not directed to children under 13 (or under 16 where applicable), and we do not knowingly collect personal information from children. Do not install or use the app on a device used by a child.

## Changes to This Policy

We may update this policy as the software changes. Changes will be posted at the canonical URL with a new "Last updated" date. Material changes will also be noted in the repository or app.

## Contact

**Email:** yilongwang05@gmail.com
**Repository:** https://github.com/Shir0o/mileage-tracker
**Issues:** https://github.com/Shir0o/mileage-tracker/issues

Canonical public URL for this policy: **https://github.com/Shir0o/mileage-tracker/blob/main/PRIVACY.md**
