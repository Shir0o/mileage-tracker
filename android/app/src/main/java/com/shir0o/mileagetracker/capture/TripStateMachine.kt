package com.shir0o.mileagetracker.capture

import java.util.UUID
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin
import kotlin.math.sqrt

/** Length of the reconnect grace window after the car Bluetooth disconnects. */
const val GRACE_WINDOW_MINUTES: Int = 4

/** Fixes with a horizontal accuracy worse than this are discarded. */
const val MAX_ACCURACY_METERS: Double = 35.0

/** Fixes implying a speed above 120 mph are discarded as GPS glitches. */
const val MAX_SPEED_MPH: Double = 120.0

/** A fix counts as moving when its reported speed is at least 1.5 mph. */
const val MIN_MOVING_SPEED_MPH: Double = 1.5

/** Minimum movement used by the stationary jitter floor, in meters. */
const val STATIONARY_MIN_DISTANCE_METERS: Double = 10.0

const val METERS_PER_MILE: Double = 1609.344

/** Upper bound accepted by the filter, expressed in meters per second. */
val MAX_SPEED_METERS_PER_SECOND: Double = mphToMetersPerSecond(MAX_SPEED_MPH)

/** Lower bound that counts as moving, expressed in meters per second. */
val MIN_MOVING_SPEED_METERS_PER_SECOND: Double = mphToMetersPerSecond(MIN_MOVING_SPEED_MPH)

enum class TripState {
    IDLE,
    RECORDING,
    GRACE_PAUSE,
    FINALIZED,
}

enum class EndReason {
    /** The grace window expired while paused after a car disconnect. */
    GRACE_EXPIRED,

    /** A different paired car connected while the previous trip was paused. */
    VEHICLE_SWITCH,

    /** Finalized on demand (notification action, diagnostics, shutdown). */
    FORCED,

    /** Recovered from persisted checkpoints after a process death or reboot. */
    RECOVERY,
}

enum class TriggerSource(val wireValue: String) {
    CDM_BT("cdm_bt"),
    IN_VEHICLE_BT_CHECK("in_vehicle_bt_check"),
    MANUAL("manual"),
}

enum class FixRejection {
    NOT_RECORDING,
    INVALID_FIX,
    ACCURACY,
    SPEED,
    STATIONARY,
}

data class GpsFix(
    val latitude: Double,
    val longitude: Double,
    val accuracyMeters: Double,
    val speedMetersPerSecond: Double,
    val timestampMs: Long,
)

data class AcceptedFix(
    val latitude: Double,
    val longitude: Double,
    val accuracyMeters: Double,
    val speedMetersPerSecond: Double,
    val timestampMs: Long,
)

data class FinalizedTrip(
    val tripId: String,
    val vehicleMac: String,
    val vehicleName: String,
    val startedAtMs: Long,
    val endedAtMs: Long,
    val startLatitude: Double?,
    val startLongitude: Double?,
    val endLatitude: Double?,
    val endLongitude: Double?,
    val distanceMeters: Double,
    val acceptedFixCount: Int,
    val triggerSource: TriggerSource,
    val endReason: EndReason,
) {
    val distanceMiles: Double
        get() = metersToMiles(distanceMeters)

    val hasCoordinates: Boolean
        get() = startLatitude != null &&
            startLongitude != null &&
            endLatitude != null &&
            endLongitude != null
}

data class StateChange(
    val from: TripState,
    val to: TripState,
    val finalizedTrip: FinalizedTrip? = null,
    val startedTripId: String? = null,
    val resumedTripId: String? = null,
) {
    val changed: Boolean
        get() = from != to || finalizedTrip != null || startedTripId != null || resumedTripId != null
}

data class FixDecision(
    val accepted: Boolean,
    val rejection: FixRejection? = null,
    val distanceDeltaMeters: Double = 0.0,
    val fix: AcceptedFix? = null,
)

/**
 * Pure Kotlin trip lifecycle state machine.
 *
 * `IDLE -> RECORDING -> GRACE_PAUSE -> FINALIZED -> IDLE`, with an immediate
 * finalize/resume path when a car reconnects during the grace window.
 *
 * The machine owns no Android types so it can be exercised on the JVM.
 */
class TripStateMachine(
    private val graceWindowMs: Long = GRACE_WINDOW_MINUTES * 60_000L,
    private val tripIdFactory: () -> String = { UUID.randomUUID().toString() },
) {
    var state: TripState = TripState.IDLE
        private set

    var tripId: String? = null
        private set

    var vehicleMac: String? = null
        private set

    var vehicleName: String? = null
        private set

    var triggerSource: TriggerSource = TriggerSource.CDM_BT
        private set

    var startedAtMs: Long? = null
        private set

    var disconnectAtMs: Long? = null
        private set

    var lastAcceptedFix: AcceptedFix? = null
        private set

    var firstAcceptedFix: AcceptedFix? = null
        private set

    var distanceMeters: Double = 0.0
        private set

    var acceptedFixCount: Int = 0
        private set

    var pendingFinalizedTrip: FinalizedTrip? = null
        private set

    val graceWindowMillis: Long
        get() = graceWindowMs

    val distanceMiles: Double
        get() = metersToMiles(distanceMeters)

    fun graceRemainingMs(nowMs: Long): Long {
        if (state != TripState.GRACE_PAUSE) return 0L
        val disconnectedAt = disconnectAtMs ?: return 0L
        return max(0L, graceWindowMs - (nowMs - disconnectedAt))
    }

    /**
     * Handles a connected car Bluetooth device. Returns the finalized trip (if
     * one ended) and the newly started trip (if one started).
     */
    fun onCarConnected(
        mac: String,
        name: String,
        nowMs: Long,
        trigger: TriggerSource = TriggerSource.CDM_BT,
    ): StateChange {
        val from = state
        if (state == TripState.FINALIZED) {
            pendingFinalizedTrip = null
            clearActiveTrip()
            state = TripState.IDLE
        }

        return when (state) {
            TripState.IDLE -> startTrip(mac, name, nowMs, trigger, from)

            TripState.RECORDING -> {
                if (mac == vehicleMac) {
                    StateChange(from = from, to = state)
                } else {
                    val ended = finalizeLocked(nowMs, EndReason.VEHICLE_SWITCH)
                    val change = startTrip(mac, name, nowMs, trigger, from)
                    change.copy(finalizedTrip = ended)
                }
            }

            TripState.GRACE_PAUSE -> {
                val disconnectedAt = disconnectAtMs ?: nowMs
                val withinGrace = nowMs - disconnectedAt < graceWindowMs
                if (mac == vehicleMac && withinGrace) {
                    state = TripState.RECORDING
                    disconnectAtMs = null
                    StateChange(
                        from = from,
                        to = TripState.RECORDING,
                        resumedTripId = tripId,
                    )
                } else {
                    val reason = if (mac == vehicleMac) EndReason.GRACE_EXPIRED else EndReason.VEHICLE_SWITCH
                    val ended = finalizeLocked(disconnectedAt, reason)
                    val change = startTrip(mac, name, nowMs, trigger, from)
                    change.copy(finalizedTrip = ended)
                }
            }

            TripState.FINALIZED -> StateChange(from = from, to = state)
        }
    }

    /** Handles a disconnected car Bluetooth device and opens the grace window. */
    fun onCarDisconnected(mac: String, nowMs: Long): StateChange {
        val from = state
        if (state != TripState.RECORDING || mac != vehicleMac) {
            return StateChange(from = from, to = from)
        }
        disconnectAtMs = nowMs
        state = TripState.GRACE_PAUSE
        return StateChange(from = from, to = TripState.GRACE_PAUSE)
    }

    /** Advances the grace timer. Call periodically while paused. */
    fun onTick(nowMs: Long): StateChange {
        val from = state
        if (state != TripState.GRACE_PAUSE) return StateChange(from = from, to = from)
        val disconnectedAt = disconnectAtMs ?: return StateChange(from = from, to = from)
        if (nowMs - disconnectedAt < graceWindowMs) return StateChange(from = from, to = from)
        val ended = finalizeLocked(disconnectedAt, EndReason.GRACE_EXPIRED)
        return StateChange(from = from, to = TripState.FINALIZED, finalizedTrip = ended)
    }

    /**
     * Applies the GPS filters and accumulates distance for accepted fixes.
     * Only accepted fixes are returned with [FixDecision.accepted] set.
     */
    fun onLocationFix(fix: GpsFix): FixDecision {
        if (state != TripState.RECORDING) {
            return FixDecision(accepted = false, rejection = FixRejection.NOT_RECORDING)
        }
        if (!fix.latitude.isFinite() || !fix.longitude.isFinite() ||
            fix.latitude !in -90.0..90.0 || fix.longitude !in -180.0..180.0
        ) {
            return FixDecision(accepted = false, rejection = FixRejection.INVALID_FIX)
        }
        if (!fix.accuracyMeters.isFinite() || fix.accuracyMeters < 0.0 ||
            fix.accuracyMeters > MAX_ACCURACY_METERS
        ) {
            return FixDecision(accepted = false, rejection = FixRejection.ACCURACY)
        }
        val speedMps = if (fix.speedMetersPerSecond.isFinite() && fix.speedMetersPerSecond > 0.0) {
            fix.speedMetersPerSecond
        } else {
            0.0
        }
        if (speedMps > MAX_SPEED_METERS_PER_SECOND) {
            return FixDecision(accepted = false, rejection = FixRejection.SPEED)
        }

        val previous = lastAcceptedFix
        if (previous == null) {
            val accepted = fix.toAccepted(speedMps)
            firstAcceptedFix = accepted
            lastAcceptedFix = accepted
            acceptedFixCount = 1
            return FixDecision(accepted = true, distanceDeltaMeters = 0.0, fix = accepted)
        }

        val delta = haversineMeters(
            previous.latitude,
            previous.longitude,
            fix.latitude,
            fix.longitude,
        )
        val jitterFloor = max(STATIONARY_MIN_DISTANCE_METERS, fix.accuracyMeters)
        val moving = speedMps >= MIN_MOVING_SPEED_METERS_PER_SECOND
        if (delta < jitterFloor && !moving) {
            return FixDecision(accepted = false, rejection = FixRejection.STATIONARY)
        }

        val accepted = fix.toAccepted(speedMps)
        lastAcceptedFix = accepted
        acceptedFixCount += 1
        distanceMeters += delta
        return FixDecision(
            accepted = true,
            distanceDeltaMeters = delta,
            fix = accepted,
        )
    }

    /** Finalizes the active trip at [nowMs], or at the disconnect time when paused. */
    fun forceFinalize(nowMs: Long, reason: EndReason = EndReason.FORCED): StateChange {
        val from = state
        return when (state) {
            TripState.RECORDING -> {
                val ended = finalizeLocked(nowMs, reason)
                StateChange(from = from, to = TripState.FINALIZED, finalizedTrip = ended)
            }

            TripState.GRACE_PAUSE -> {
                val ended = finalizeLocked(disconnectAtMs ?: nowMs, reason)
                StateChange(from = from, to = TripState.FINALIZED, finalizedTrip = ended)
            }

            TripState.IDLE, TripState.FINALIZED -> StateChange(from = from, to = state)
        }
    }

    /** Returns a finalized machine to `IDLE` once the trip has been persisted. */
    fun acknowledgeFinalized(): StateChange {
        val from = state
        if (state != TripState.FINALIZED) return StateChange(from = from, to = from)
        pendingFinalizedTrip = null
        clearActiveTrip()
        state = TripState.IDLE
        return StateChange(from = from, to = TripState.IDLE)
    }

    /**
     * Rehydrates an in-progress trip from Room after a process restart. The
     * trip resumes in `RECORDING`; a re-delivered Bluetooth event is not needed.
     */
    fun restoreActiveTrip(
        tripId: String,
        vehicleMac: String,
        vehicleName: String,
        startedAtMs: Long,
        distanceMeters: Double,
        acceptedFixCount: Int,
        firstFix: AcceptedFix?,
        lastFix: AcceptedFix?,
        trigger: TriggerSource,
    ) {
        require(state == TripState.IDLE) { "Can only restore while IDLE, was $state" }
        this.tripId = tripId
        this.vehicleMac = vehicleMac
        this.vehicleName = vehicleName
        this.startedAtMs = startedAtMs
        this.distanceMeters = max(0.0, distanceMeters)
        this.acceptedFixCount = max(0, acceptedFixCount)
        this.lastAcceptedFix = lastFix
        this.firstAcceptedFix = firstFix ?: lastFix
        this.disconnectAtMs = null
        this.triggerSource = trigger
        this.state = TripState.RECORDING
    }

    private fun startTrip(
        mac: String,
        name: String,
        nowMs: Long,
        trigger: TriggerSource,
        from: TripState,
    ): StateChange {
        val id = tripIdFactory()
        state = TripState.RECORDING
        tripId = id
        vehicleMac = mac
        vehicleName = name
        startedAtMs = nowMs
        disconnectAtMs = null
        lastAcceptedFix = null
        firstAcceptedFix = null
        distanceMeters = 0.0
        acceptedFixCount = 0
        triggerSource = trigger
        pendingFinalizedTrip = null
        return StateChange(from = from, to = TripState.RECORDING, startedTripId = id)
    }

    private fun finalizeLocked(endedAtMs: Long, reason: EndReason): FinalizedTrip {
        val id = requireNotNull(tripId) { "Cannot finalize without an active trip" }
        val mac = vehicleMac ?: ""
        val name = vehicleName ?: ""
        val started = startedAtMs ?: endedAtMs
        val ended = max(started, endedAtMs)
        val trip = FinalizedTrip(
            tripId = id,
            vehicleMac = mac,
            vehicleName = name,
            startedAtMs = started,
            endedAtMs = ended,
            startLatitude = firstAcceptedFix?.latitude,
            startLongitude = firstAcceptedFix?.longitude,
            endLatitude = lastAcceptedFix?.latitude,
            endLongitude = lastAcceptedFix?.longitude,
            distanceMeters = distanceMeters,
            acceptedFixCount = acceptedFixCount,
            triggerSource = triggerSource,
            endReason = reason,
        )
        pendingFinalizedTrip = trip
        clearActiveTrip()
        state = TripState.FINALIZED
        return trip
    }

    private fun clearActiveTrip() {
        tripId = null
        vehicleMac = null
        vehicleName = null
        startedAtMs = null
        disconnectAtMs = null
        lastAcceptedFix = null
        firstAcceptedFix = null
        distanceMeters = 0.0
        acceptedFixCount = 0
    }

    private fun GpsFix.toAccepted(speedMps: Double): AcceptedFix = AcceptedFix(
        latitude = latitude,
        longitude = longitude,
        accuracyMeters = accuracyMeters,
        speedMetersPerSecond = speedMps,
        timestampMs = timestampMs,
    )
}

/** Great-circle distance between two WGS-84 coordinates, in meters. */
fun haversineMeters(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
    val earthRadiusMeters = 6_371_008.8
    val dLat = Math.toRadians(lat2 - lat1)
    val dLon = Math.toRadians(lon2 - lon1)
    val originLat = Math.toRadians(lat1)
    val destinationLat = Math.toRadians(lat2)
    val a = sin(dLat / 2) * sin(dLat / 2) +
        cos(originLat) * cos(destinationLat) * sin(dLon / 2) * sin(dLon / 2)
    val c = 2 * asin(sqrt(a.coerceIn(0.0, 1.0)))
    return earthRadiusMeters * c
}

fun metersToMiles(meters: Double): Double = meters / METERS_PER_MILE

fun milesToMeters(miles: Double): Double = miles * METERS_PER_MILE

fun mphToMetersPerSecond(mph: Double): Double = milesToMeters(mph) / 3600.0
