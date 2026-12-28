package com.shir0o.mileagetracker.capture

import com.shir0o.mileagetracker.MileageTrackerApp
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.data.LocalTripEntity
import com.shir0o.mileagetracker.sync.TripSyncWorker
import java.util.Locale

/**
 * Finalizes trips that were checkpointed to Room but never completed because
 * the process, the device, or the foreground service went away mid-drive.
 */
object TripRecovery {

    private const val TAG = "TripRecovery"

    suspend fun finalizeAllOrphaned(
        app: MileageTrackerApp,
        force: Boolean = false,
        orphanAfterMs: Long = 30 * 60_000L,
        ignoreLiveService: Boolean = false,
    ): Int {
        if (!ignoreLiveService && TripForegroundService.isRunning) {
            // The live service owns any active trip and checkpoints it itself.
            return 0
        }
        val now = System.currentTimeMillis()
        var recovered = 0
        for (trip in app.database.tripDao().incompleteTrips()) {
            val lastPoint = app.database.activePointDao().lastPoint(trip.id)
            val lastActivity = lastPoint?.recordedAtMs ?: trip.startedAtMs
            if (!force && now - lastActivity < orphanAfterMs) continue
            if (finalizeTrip(app, trip, EndReason.RECOVERY)) recovered += 1
        }
        if (recovered > 0) {
            app.diagnostics(TAG, "Recovered and finalized $recovered orphaned trip(s)")
        }
        return recovered
    }

    suspend fun finalizeTrip(
        app: MileageTrackerApp,
        trip: LocalTripEntity,
        reason: EndReason,
    ): Boolean {
        val pointDao = app.database.activePointDao()
        val tripDao = app.database.tripDao()
        val points = pointDao.pointsForTrip(trip.id)
        if (points.isEmpty()) {
            pointDao.deleteForTrip(trip.id)
            tripDao.markAbandoned(trip.id, "No GPS checkpoint survived; trip discarded")
            app.diagnostics(
                TAG,
                "Trip ${trip.id} abandoned: no GPS checkpoints",
                DiagnosticEventEntity.LEVEL_WARN,
            )
            return false
        }

        var distanceMeters = 0.0
        for (index in 1 until points.size) {
            val previous = points[index - 1]
            val current = points[index]
            distanceMeters += haversineMeters(
                previous.latitude,
                previous.longitude,
                current.latitude,
                current.longitude,
            )
        }
        val first = points.first()
        val last = points.last()
        val endedAt = maxOf(trip.startedAtMs, last.recordedAtMs)

        tripDao.markFinalized(
            id = trip.id,
            endedAtMs = endedAt,
            startLat = first.latitude,
            startLng = first.longitude,
            endLat = last.latitude,
            endLng = last.longitude,
            distanceMiles = metersToMiles(distanceMeters),
            startAddress = trip.startAddress,
            endAddress = trip.endAddress,
        )
        TripSyncWorker.enqueue(app, trip.id)
        app.diagnostics(
            TAG,
            String.format(
                Locale.US,
                "Trip %s finalized from checkpoint (%s), %.2f mi",
                trip.id,
                reason.name.lowercase(Locale.US),
                metersToMiles(distanceMeters),
            ),
        )
        return true
    }
}
