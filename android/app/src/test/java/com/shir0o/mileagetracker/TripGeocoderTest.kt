package com.shir0o.mileagetracker

import com.shir0o.mileagetracker.capture.TripGeocoder
import com.shir0o.mileagetracker.data.LocalTripEntity
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class TripGeocoderTest {

    private fun trip(
        startAddress: String? = null,
        endAddress: String? = null,
        withCoordinates: Boolean = true,
    ) = LocalTripEntity(
        id = "trip-1",
        vehicleName = "Car",
        vehicleMac = "AA:BB:CC:DD:EE:01",
        startedAtMs = 0L,
        endedAtMs = 60_000L,
        startLat = if (withCoordinates) 33.75 else null,
        startLng = if (withCoordinates) -117.87 else null,
        endLat = if (withCoordinates) 33.70 else null,
        endLng = if (withCoordinates) -117.80 else null,
        startAddress = startAddress,
        endAddress = endAddress,
        triggerSource = "cdm_bt",
        capturedAtMs = 0L,
        completed = true,
    )

    @Test
    fun `a finalized trip without addresses needs a lookup`() {
        assertTrue(TripGeocoder.needsAddresses(trip()))
    }

    @Test
    fun `a trip missing only one address still needs a lookup`() {
        assertTrue(TripGeocoder.needsAddresses(trip(startAddress = "1 Main St")))
        assertTrue(TripGeocoder.needsAddresses(trip(endAddress = " ")))
    }

    @Test
    fun `a trip with both addresses needs no lookup`() {
        assertFalse(TripGeocoder.needsAddresses(trip(startAddress = "1 Main St", endAddress = "2 Oak Ave")))
    }

    @Test
    fun `a trip without coordinates cannot be looked up`() {
        assertFalse(TripGeocoder.needsAddresses(trip(withCoordinates = false)))
    }
}
