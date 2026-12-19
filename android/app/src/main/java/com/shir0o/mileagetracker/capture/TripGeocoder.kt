package com.shir0o.mileagetracker.capture

import android.content.Context
import android.location.Address
import android.location.Geocoder
import com.shir0o.mileagetracker.MileageTrackerApp
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.data.LocalTripEntity
import java.util.Locale
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Reverse geocoding for trip endpoints.
 *
 * Uses Android's platform [Geocoder]. On devices with Google Play services,
 * `Geocoder.getFromLocation` sends the coordinates to Google's network
 * geocoding service to resolve an address, so this lookup is not strictly
 * on-device. See PRIVACY.md and the Diagnostics notice at collection.
 *
 * Shared by the capture service (right after a drive ends) and the upload
 * worker (a second chance once the network is up), so a trip finalized from a
 * checkpoint, or one whose first lookup timed out, still uploads with
 * addresses.
 */
object TripGeocoder {

    private const val TAG = "Geocoder"
    private const val GEOCODE_TIMEOUT_MS = 10_000L

    /** True when the trip has both endpoints but is missing an address. */
    fun needsAddresses(trip: LocalTripEntity): Boolean =
        trip.startLat != null &&
            trip.startLng != null &&
            trip.endLat != null &&
            trip.endLng != null &&
            (trip.startAddress.isNullOrBlank() || trip.endAddress.isNullOrBlank())

    /**
     * Fills any missing address on [trip] in the local database and returns the
     * updated row. Returns [trip] unchanged when nothing could be resolved.
     */
    suspend fun fillMissing(app: MileageTrackerApp, trip: LocalTripEntity): LocalTripEntity {
        if (!needsAddresses(trip)) return trip
        val resolved = resolve(
            app,
            trip.startLat!!,
            trip.startLng!!,
            trip.endLat!!,
            trip.endLng!!,
        )
        val start = trip.startAddress?.takeIf { it.isNotBlank() } ?: resolved?.first
        val end = trip.endAddress?.takeIf { it.isNotBlank() } ?: resolved?.second
        if (start == trip.startAddress && end == trip.endAddress) {
            app.diagnostics(
                TAG,
                "No address found for trip ${trip.id}",
                DiagnosticEventEntity.LEVEL_WARN,
            )
            return trip
        }
        app.database.tripDao().updateAddresses(trip.id, start, end)
        return trip.copy(startAddress = start, endAddress = end)
    }

    /** Resolves start and end addresses, or null when no geocoder is present. */
    suspend fun resolve(
        context: Context,
        startLat: Double,
        startLng: Double,
        endLat: Double,
        endLng: Double,
    ): Pair<String?, String?>? {
        if (!Geocoder.isPresent()) return null
        return coroutineScope {
            val start = async { reverseGeocode(context, startLat, startLng) }
            val end = async { reverseGeocode(context, endLat, endLng) }
            start.await() to end.await()
        }
    }

    private suspend fun reverseGeocode(context: Context, latitude: Double, longitude: Double): String? =
        withTimeoutOrNull(GEOCODE_TIMEOUT_MS) {
            withContext(Dispatchers.IO) {
                suspendCancellableCoroutine { continuation ->
                    val geocoder = Geocoder(context, Locale.getDefault())
                    geocoder.getFromLocation(
                        latitude,
                        longitude,
                        1,
                        object : Geocoder.GeocodeListener {
                            override fun onGeocode(addresses: MutableList<Address>) {
                                if (continuation.isActive) {
                                    continuation.resume(formatAddress(addresses.firstOrNull()))
                                }
                            }

                            override fun onError(errorMessage: String?) {
                                if (continuation.isActive) {
                                    continuation.resume(null)
                                }
                            }
                        },
                    )
                }
            }
        }

    private fun formatAddress(address: Address?): String? {
        if (address == null) return null
        val lines = (0..address.maxAddressLineIndex)
            .mapNotNull { index -> address.getAddressLine(index)?.takeIf { it.isNotBlank() } }
        return lines.joinToString(", ").takeIf { it.isNotBlank() }
    }
}
