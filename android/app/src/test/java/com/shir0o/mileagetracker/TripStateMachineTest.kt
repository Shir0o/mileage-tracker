package com.shir0o.mileagetracker

import com.shir0o.mileagetracker.capture.AcceptedFix
import com.shir0o.mileagetracker.capture.EndReason
import com.shir0o.mileagetracker.capture.FixRejection
import com.shir0o.mileagetracker.capture.GpsFix
import com.shir0o.mileagetracker.capture.GRACE_WINDOW_MINUTES
import com.shir0o.mileagetracker.capture.MAX_ACCURACY_METERS
import com.shir0o.mileagetracker.capture.MAX_SPEED_METERS_PER_SECOND
import com.shir0o.mileagetracker.capture.MAX_SPEED_MPH
import com.shir0o.mileagetracker.capture.METERS_PER_MILE
import com.shir0o.mileagetracker.capture.TripState
import com.shir0o.mileagetracker.capture.TripStateMachine
import com.shir0o.mileagetracker.capture.haversineMeters
import com.shir0o.mileagetracker.capture.metersToMiles
import com.shir0o.mileagetracker.capture.mphToMetersPerSecond
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class TripStateMachineTest {

    private val t0 = 1_760_000_000_000L
    private val carA = "AA:BB:CC:DD:EE:01"
    private val carB = "AA:BB:CC:DD:EE:02"

    private fun machine(): TripStateMachine {
        var counter = 0
        return TripStateMachine(tripIdFactory = { "trip-${++counter}" })
    }

    private fun fix(
        latitude: Double,
        longitude: Double,
        accuracy: Double = 10.0,
        speedMps: Double = 10.0,
        timestampMs: Long = t0 + 5_000L,
    ): GpsFix = GpsFix(
        latitude = latitude,
        longitude = longitude,
        accuracyMeters = accuracy,
        speedMetersPerSecond = speedMps,
        timestampMs = timestampMs,
    )

    private fun northMeters(meters: Double): Double = meters / 111_194.93

    @Test
    fun `car connect starts a recording trip`() {
        val machine = machine()

        val change = machine.onCarConnected(carA, "Rav4", t0)

        assertEquals(TripState.IDLE, change.from)
        assertEquals(TripState.RECORDING, change.to)
        assertEquals(TripState.RECORDING, machine.state)
        assertEquals("trip-1", machine.tripId)
        assertEquals("trip-1", change.startedTripId)
        assertEquals(carA, machine.vehicleMac)
        assertEquals("Rav4", machine.vehicleName)
        assertEquals(t0, machine.startedAtMs)
        assertNull(machine.disconnectAtMs)
    }

    @Test
    fun `accepted fixes accumulate haversine distance`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)

        val first = machine.onLocationFix(fix(37.0, -122.0, timestampMs = t0 + 1_000L))
        val second = machine.onLocationFix(fix(37.001, -122.0, timestampMs = t0 + 6_000L))

        assertTrue(first.accepted)
        assertTrue(second.accepted)
        val expected = haversineMeters(37.0, -122.0, 37.001, -122.0)
        assertEquals(expected, machine.distanceMeters, 0.01)
        assertEquals(expected, second.distanceDeltaMeters, 0.01)
        assertEquals(2, machine.acceptedFixCount)
        assertEquals(metersToMiles(expected), machine.distanceMiles, 0.000001)
    }

    @Test
    fun `fixes are ignored while idle`() {
        val machine = machine()

        val decision = machine.onLocationFix(fix(37.0, -122.0))

        assertFalse(decision.accepted)
        assertEquals(FixRejection.NOT_RECORDING, decision.rejection)
        assertEquals(0, machine.acceptedFixCount)
    }

    @Test
    fun `reconnect within grace resumes the same trip`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)
        machine.onLocationFix(fix(37.0, -122.0, timestampMs = t0 + 1_000L))
        machine.onLocationFix(fix(37.001, -122.0, timestampMs = t0 + 6_000L))
        val distanceBefore = machine.distanceMeters

        val disconnectedAt = t0 + 60_000L
        val pause = machine.onCarDisconnected(carA, disconnectedAt)
        assertEquals(TripState.GRACE_PAUSE, pause.to)
        assertEquals(disconnectedAt, machine.disconnectAtMs)

        val duringGrace = machine.onTick(disconnectedAt + 2 * 60_000L)
        assertEquals(TripState.GRACE_PAUSE, duringGrace.to)

        val resume = machine.onCarConnected(carA, "Rav4", disconnectedAt + 3 * 60_000L)

        assertEquals(TripState.RECORDING, resume.to)
        assertEquals("trip-1", resume.resumedTripId)
        assertEquals("trip-1", machine.tripId)
        assertNull(machine.disconnectAtMs)
        assertEquals(distanceBefore, machine.distanceMeters, 0.0001)
        assertEquals(2, machine.acceptedFixCount)
    }

    @Test
    fun `grace expiry finalizes at the disconnect timestamp and last valid coordinate`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)
        machine.onLocationFix(fix(37.0, -122.0, timestampMs = t0 + 1_000L))
        machine.onLocationFix(fix(37.001, -122.0, timestampMs = t0 + 6_000L))
        val lastFix = machine.lastAcceptedFix
        val disconnectedAt = t0 + 120_000L
        machine.onCarDisconnected(carA, disconnectedAt)

        // No further fixes are accepted while paused, so the final coordinate
        // remains the last valid one captured before the disconnect.
        val ignored = machine.onLocationFix(fix(37.5, -122.5, timestampMs = disconnectedAt + 1_000L))
        assertEquals(FixRejection.NOT_RECORDING, ignored.rejection)

        val change = machine.onTick(disconnectedAt + GRACE_WINDOW_MINUTES * 60_000L)

        assertEquals(TripState.FINALIZED, change.to)
        val finalized = requireNotNull(change.finalizedTrip)
        assertEquals(disconnectedAt, finalized!!.endedAtMs)
        assertEquals(EndReason.GRACE_EXPIRED, finalized.endReason)
        assertEquals(lastFix!!.latitude, finalized.endLatitude)
        assertEquals(lastFix.longitude, finalized.endLongitude)
        assertEquals("trip-1", finalized.tripId)
        assertTrue(finalized.hasCoordinates)

        val ack = machine.acknowledgeFinalized()
        assertEquals(TripState.IDLE, ack.to)
        assertNull(machine.tripId)
        assertNull(machine.pendingFinalizedTrip)
    }

    @Test
    fun `reconnect exactly at the grace boundary expires the trip`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)
        machine.onLocationFix(fix(37.0, -122.0, timestampMs = t0 + 1_000L))
        val disconnectedAt = t0 + 60_000L
        machine.onCarDisconnected(carA, disconnectedAt)

        val change = machine.onCarConnected(
            carA,
            "Rav4",
            disconnectedAt + GRACE_WINDOW_MINUTES * 60_000L,
        )

        assertEquals(TripState.RECORDING, change.to)
        assertEquals(EndReason.GRACE_EXPIRED, change.finalizedTrip?.endReason)
        assertEquals(disconnectedAt, change.finalizedTrip?.endedAtMs)
        assertEquals("trip-2", change.startedTripId)
    }

    @Test
    fun `different vehicle during grace finalizes immediately and starts a new trip`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)
        machine.onLocationFix(fix(37.0, -122.0, timestampMs = t0 + 1_000L))
        val disconnectedAt = t0 + 90_000L
        machine.onCarDisconnected(carA, disconnectedAt)

        val change = machine.onCarConnected(carB, "Truck", disconnectedAt + 30_000L)

        val finalized = requireNotNull(change.finalizedTrip)
        assertEquals("trip-1", finalized!!.tripId)
        assertEquals("Rav4", finalized.vehicleName)
        assertEquals(EndReason.VEHICLE_SWITCH, finalized.endReason)
        assertEquals(disconnectedAt, finalized.endedAtMs)

        assertEquals(TripState.RECORDING, machine.state)
        assertEquals("trip-2", machine.tripId)
        assertEquals(carB, machine.vehicleMac)
        assertEquals("Truck", machine.vehicleName)
        assertEquals(0.0, machine.distanceMeters, 0.0001)
        assertEquals(0, machine.acceptedFixCount)
    }

    @Test
    fun `different vehicle while recording keeps both trips`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)
        machine.onLocationFix(fix(37.0, -122.0, timestampMs = t0 + 1_000L))

        val switchAt = t0 + 5 * 60_000L
        val change = machine.onCarConnected(carB, "Truck", switchAt)

        assertEquals("trip-1", change.finalizedTrip?.tripId)
        assertEquals(EndReason.VEHICLE_SWITCH, change.finalizedTrip?.endReason)
        assertEquals(switchAt, change.finalizedTrip?.endedAtMs)
        assertEquals("trip-2", machine.tripId)
        assertEquals(TripState.RECORDING, machine.state)
    }

    @Test
    fun `force finalize while paused preserves the disconnect timestamp`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)
        machine.onLocationFix(fix(37.0, -122.0, timestampMs = t0 + 1_000L))
        val disconnectedAt = t0 + 45_000L
        machine.onCarDisconnected(carA, disconnectedAt)

        val change = machine.forceFinalize(disconnectedAt + 10_000L)

        assertEquals(disconnectedAt, change.finalizedTrip?.endedAtMs)
        assertEquals(EndReason.FORCED, change.finalizedTrip?.endReason)
    }

    @Test
    fun `rejects fixes with accuracy worse than 35 meters`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)

        val rejected = machine.onLocationFix(
            fix(37.0, -122.0, accuracy = MAX_ACCURACY_METERS + 0.1, timestampMs = t0 + 1_000L),
        )
        assertEquals(FixRejection.ACCURACY, rejected.rejection)
        assertFalse(rejected.accepted)

        val accepted = machine.onLocationFix(
            fix(37.0, -122.0, accuracy = MAX_ACCURACY_METERS, timestampMs = t0 + 2_000L),
        )
        assertTrue(accepted.accepted)
        assertEquals(1, machine.acceptedFixCount)
    }

    @Test
    fun `rejects fixes above 120 mph`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)

        val rejected = machine.onLocationFix(
            fix(
                37.0,
                -122.0,
                speedMps = mphToMetersPerSecond(MAX_SPEED_MPH + 1.0),
                timestampMs = t0 + 1_000L,
            ),
        )
        assertEquals(FixRejection.SPEED, rejected.rejection)

        val boundary = machine.onLocationFix(
            fix(
                37.0,
                -122.0,
                speedMps = MAX_SPEED_METERS_PER_SECOND,
                timestampMs = t0 + 2_000L,
            ),
        )
        assertTrue(boundary.accepted)
    }

    @Test
    fun `rejects stationary drift below the jitter floor`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)
        machine.onLocationFix(fix(37.0, -122.0, accuracy = 10.0, speedMps = 0.0, timestampMs = t0 + 1_000L))

        val drift = machine.onLocationFix(
            fix(
                37.0 + northMeters(5.0),
                -122.0,
                accuracy = 10.0,
                speedMps = 0.0,
                timestampMs = t0 + 5_000L,
            ),
        )

        assertFalse(drift.accepted)
        assertEquals(FixRejection.STATIONARY, drift.rejection)
        assertEquals(1, machine.acceptedFixCount)
        assertEquals(0.0, machine.distanceMeters, 0.0001)
    }

    @Test
    fun `rejects movement smaller than reported accuracy`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)
        machine.onLocationFix(fix(37.0, -122.0, accuracy = 10.0, speedMps = 0.0, timestampMs = t0 + 1_000L))

        val drift = machine.onLocationFix(
            fix(
                37.0 + northMeters(12.0),
                -122.0,
                accuracy = 20.0,
                speedMps = 0.0,
                timestampMs = t0 + 5_000L,
            ),
        )

        assertFalse(drift.accepted)
        assertEquals(FixRejection.STATIONARY, drift.rejection)
    }

    @Test
    fun `accepts movement past the 10 meter floor`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)
        machine.onLocationFix(fix(37.0, -122.0, accuracy = 10.0, speedMps = 0.0, timestampMs = t0 + 1_000L))

        val moved = machine.onLocationFix(
            fix(
                37.0 + northMeters(15.0),
                -122.0,
                accuracy = 10.0,
                speedMps = 0.0,
                timestampMs = t0 + 5_000L,
            ),
        )

        assertTrue(moved.accepted)
        assertEquals(2, machine.acceptedFixCount)
        assertEquals(haversineMeters(37.0, -122.0, 37.0 + northMeters(15.0), -122.0), machine.distanceMeters, 0.01)
    }

    @Test
    fun `accepts short movement when reported speed is above 1 point 5 mph`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)
        machine.onLocationFix(fix(37.0, -122.0, accuracy = 10.0, speedMps = 0.0, timestampMs = t0 + 1_000L))

        val moved = machine.onLocationFix(
            fix(
                37.0 + northMeters(5.0),
                -122.0,
                accuracy = 10.0,
                speedMps = mphToMetersPerSecond(2.0),
                timestampMs = t0 + 5_000L,
            ),
        )

        assertTrue(moved.accepted)
        assertEquals(2, machine.acceptedFixCount)
    }

    @Test
    fun `rejects invalid coordinates`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)

        val decision = machine.onLocationFix(fix(91.0, -122.0, timestampMs = t0 + 1_000L))

        assertFalse(decision.accepted)
        assertEquals(FixRejection.INVALID_FIX, decision.rejection)
    }

    @Test
    fun `finalizing without fixes yields no coordinates`() {
        val machine = machine()
        machine.onCarConnected(carA, "Rav4", t0)

        val change = machine.forceFinalize(t0 + 30_000L)

        val finalized = requireNotNull(change.finalizedTrip)
        assertFalse(finalized!!.hasCoordinates)
        assertNull(finalized.startLatitude)
        assertNull(finalized.endLatitude)
        assertEquals(0.0, finalized.distanceMeters, 0.0001)
        assertEquals(0, finalized.acceptedFixCount)
    }

    @Test
    fun `restored trip resumes with preserved distance and coordinates`() {
        val machine = machine()
        val first = AcceptedFix(37.0, -122.0, 10.0, 10.0, t0)
        val last = AcceptedFix(37.002, -122.0, 10.0, 10.0, t0 + 10_000L)

        machine.restoreActiveTrip(
            tripId = "restored-trip",
            vehicleMac = carA,
            vehicleName = "Rav4",
            startedAtMs = t0,
            distanceMeters = 250.0,
            acceptedFixCount = 3,
            firstFix = first,
            lastFix = last,
            trigger = com.shir0o.mileagetracker.capture.TriggerSource.CDM_BT,
        )

        assertEquals(TripState.RECORDING, machine.state)
        assertEquals("restored-trip", machine.tripId)
        assertEquals(250.0, machine.distanceMeters, 0.0001)

        val change = machine.forceFinalize(t0 + 60_000L)
        val finalized = requireNotNull(change.finalizedTrip)
        assertEquals(37.0, finalized!!.startLatitude)
        assertEquals(37.002, finalized.endLatitude)
        assertEquals(3, finalized.acceptedFixCount)
    }

    @Test
    fun `haversine matches known distances`() {
        assertEquals(111_194.93, haversineMeters(0.0, 0.0, 1.0, 0.0), 0.5)
        assertEquals(
            111_194.93,
            haversineMeters(37.0, -122.0, 38.0, -122.0),
            0.5,
        )
        val samePoint = haversineMeters(37.7749, -122.4194, 37.7749, -122.4194)
        assertEquals(0.0, samePoint, 0.000001)
    }

    @Test
    fun `meters convert to miles`() {
        assertEquals(1.0, metersToMiles(METERS_PER_MILE), 0.0000001)
        assertEquals(0.5, metersToMiles(METERS_PER_MILE / 2.0), 0.0000001)
    }
}
