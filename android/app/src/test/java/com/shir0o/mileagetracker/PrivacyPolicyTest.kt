package com.shir0o.mileagetracker

import com.shir0o.mileagetracker.ui.PrivacyPolicy
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class PrivacyPolicyTest {

    @Test
    fun `the in-app policy link points to the published markdown policy`() {
        assertEquals(
            "https://github.com/Shir0o/mileage-tracker/blob/main/PRIVACY.md",
            PrivacyPolicy.URL,
        )
    }

    @Test
    fun `notice at collection discloses precise location, HTTPS sync, and Google geocoding`() {
        assertTrue(PrivacyPolicy.NOTICE_AT_COLLECTION.contains("precise GPS"))
        assertTrue(PrivacyPolicy.NOTICE_AT_COLLECTION.contains("HTTPS"))
        assertTrue(PrivacyPolicy.NOTICE_AT_COLLECTION.contains("Bluetooth MAC"))
        assertTrue(PrivacyPolicy.NOTICE_AT_COLLECTION.contains("purpose note"))
        assertTrue(PrivacyPolicy.NOTICE_AT_COLLECTION.contains("Google Play services"))
        assertTrue(PrivacyPolicy.NOTICE_AT_COLLECTION.contains("network geocoding"))
    }
}
