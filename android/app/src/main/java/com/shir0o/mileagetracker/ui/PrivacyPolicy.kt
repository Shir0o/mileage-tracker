package com.shir0o.mileagetracker.ui

/**
 * Published privacy disclosures shared by the Diagnostics screen.
 *
 * Keep [URL] pointed at the canonical policy and keep [NOTICE_AT_COLLECTION]
 * consistent with PRIVACY.md and docs/play-data-safety.md.
 */
object PrivacyPolicy {
    const val URL = "https://github.com/Shir0o/mileage-tracker/blob/main/PRIVACY.md"

    const val NOTICE_AT_COLLECTION =
        "During detected drives, precise GPS coordinates, timestamps, distance, and the " +
            "vehicle label you assign are stored encrypted on this phone, together with " +
            "each trip's category, purpose note, and addresses. Trips upload over HTTPS to " +
            "the backend you configure; a paired car's Bluetooth MAC address stays on the " +
            "phone. Android's Geocoder resolves start/end addresses and, on devices with " +
            "Google Play services, sends those coordinates to Google's network geocoding " +
            "service. No analytics or advertising SDKs are included."
}
