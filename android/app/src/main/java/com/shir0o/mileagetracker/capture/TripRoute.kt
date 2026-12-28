package com.shir0o.mileagetracker.capture

import com.shir0o.mileagetracker.MileageTrackerApp
import com.shir0o.mileagetracker.data.LocalTripEntity

/** The recorded route of a finished trip, built from its GPS fixes in Room. */
object TripRoute {

    /** Encodes the fixes saved for [tripId], or null when there is no line to draw. */
    suspend fun encodedFor(app: MileageTrackerApp, tripId: String): String? =
        RouteEncoder.encodeRoute(
            app.database.activePointDao().pointsForTrip(tripId)
                .map { RouteEncoder.RoutePoint(it.latitude, it.longitude) },
        )

    /**
     * True when the raw GPS fixes behind [trip] are no longer needed: the
     * simplified route line is already stored, or fewer than two fixes exist
     * so no route can ever be drawn from them.
     */
    fun rawFixesSettled(trip: LocalTripEntity, pointCount: Int): Boolean =
        trip.encodedPolyline != null || pointCount < 2

    /** Stores the route on [trip] before its first upload and returns the updated row. */
    suspend fun fillMissing(app: MileageTrackerApp, trip: LocalTripEntity): LocalTripEntity {
        if (trip.encodedPolyline != null) return trip
        val route = encodedFor(app, trip.id) ?: return trip
        app.database.tripDao().updateRoute(trip.id, route)
        return trip.copy(encodedPolyline = route)
    }
}
