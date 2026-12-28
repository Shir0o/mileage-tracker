package com.shir0o.mileagetracker

import com.shir0o.mileagetracker.capture.TripRoute
import com.shir0o.mileagetracker.data.LocalTripEntity
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class TripRouteTest {

    private fun trip(encodedPolyline: String? = null) = LocalTripEntity(
        id = "trip-1",
        vehicleName = "Car",
        vehicleMac = "AA:BB:CC:DD:EE:01",
        startedAtMs = 0L,
        endedAtMs = 60_000L,
        encodedPolyline = encodedPolyline,
        triggerSource = "cdm_bt",
        capturedAtMs = 0L,
        completed = true,
    )

    @Test
    fun `a trip with a stored route can discard its raw fixes`() {
        assertTrue(TripRoute.rawFixesSettled(trip(encodedPolyline = "abc"), pointCount = 120))
    }

    @Test
    fun `a trip without a route keeps its raw fixes when a route can still be drawn`() {
        assertFalse(TripRoute.rawFixesSettled(trip(), pointCount = 2))
    }

    @Test
    fun `a trip with fewer than two fixes can discard them because no route is possible`() {
        assertTrue(TripRoute.rawFixesSettled(trip(), pointCount = 1))
        assertTrue(TripRoute.rawFixesSettled(trip(), pointCount = 0))
    }
}
