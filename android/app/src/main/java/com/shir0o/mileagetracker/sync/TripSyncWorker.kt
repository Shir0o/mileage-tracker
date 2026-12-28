package com.shir0o.mileagetracker.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.shir0o.mileagetracker.MileageTrackerApp
import com.shir0o.mileagetracker.capture.TripGeocoder
import com.shir0o.mileagetracker.capture.TripRoute
import com.shir0o.mileagetracker.data.BackendConfig
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.data.LocalTripEntity
import com.shir0o.mileagetracker.mileageApp
import com.shir0o.mileagetracker.notify.CaptureNotifications
import java.io.IOException
import java.time.Instant
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

/**
 * Uploads locally buffered trips with an idempotent
 * `PUT /api/ingest/trips/:id`. The backend inserts or ignores, so retries can
 * never overwrite human-reviewed tax data. Afterwards it sends the recorded
 * route of any trip that was uploaded before the app sent routes.
 */
class TripSyncWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val app = applicationContext.mileageApp()
        val dao = app.database.tripDao()
        val config = app.tokenStore.config()
        if (config == null) {
            app.diagnostics(
                TAG,
                "Sync skipped: backend URL or ingest token is not configured",
                DiagnosticEventEntity.LEVEL_WARN,
            )
            return@withContext Result.success()
        }

        val requestedTripId = inputData.getString(KEY_TRIP_ID)
        val trips = if (requestedTripId != null) {
            listOfNotNull(dao.getById(requestedTripId)?.takeIf { it.syncStatus != LocalTripEntity.SYNC_SYNCED })
        } else {
            dao.pendingTrips(BULK_LIMIT)
        }

        var shouldRetry = false
        for (pending in trips) {
            // The backend never overwrites an uploaded trip, so this is the
            // last chance to attach addresses. Trips finalized from a
            // checkpoint, or whose first lookup failed offline, get one here.
            val located = try {
                TripGeocoder.fillMissing(app, pending)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                pending
            }
            val trip = try {
                TripRoute.fillMissing(app, located)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                located
            }
            when (val outcome = upload(config, trip)) {
                is UploadOutcome.Success -> {
                    dao.markSynced(trip.id, System.currentTimeMillis())
                    discardRawFixes(app, trip)
                    app.diagnostics(
                        TAG,
                        "Uploaded trip ${trip.id} (${trip.distanceMiles} mi)",
                    )
                }

                is UploadOutcome.Retry -> {
                    dao.markRetry(trip.id, outcome.message)
                    shouldRetry = true
                    app.diagnostics(
                        TAG,
                        "Upload of ${trip.id} will retry: ${outcome.message}",
                        DiagnosticEventEntity.LEVEL_WARN,
                    )
                }

                is UploadOutcome.NeedsAttention -> {
                    dao.markRetry(trip.id, outcome.message)
                    app.diagnostics(
                        TAG,
                        "Upload of ${trip.id} needs attention: ${outcome.message}",
                        DiagnosticEventEntity.LEVEL_ERROR,
                    )
                    CaptureNotifications.postAlert(
                        applicationContext,
                        "Trip upload rejected",
                        outcome.message,
                    )
                }

                is UploadOutcome.Rejected -> {
                    dao.markFailed(trip.id, outcome.message)
                    app.diagnostics(
                        TAG,
                        "Upload of ${trip.id} failed permanently: ${outcome.message}",
                        DiagnosticEventEntity.LEVEL_ERROR,
                    )
                    CaptureNotifications.postAlert(
                        applicationContext,
                        "Trip upload rejected",
                        outcome.message,
                    )
                }
            }
        }

        try {
            sendMissingRoutes(app, config)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            app.diagnostics(
                TAG,
                "Saved routes not sent yet: ${error.message ?: error.javaClass.simpleName}",
                DiagnosticEventEntity.LEVEL_WARN,
            )
        }

        if (shouldRetry) Result.retry() else Result.success()
    }

    /**
     * Adds routes to drives uploaded before the app sent them. A route is
     * marked sent (by storing it on the local row) only once the backend
     * answers 200, so an older backend or a dropped connection just means
     * another try at the next sync. It never fails the sync itself.
     */
    private suspend fun sendMissingRoutes(app: MileageTrackerApp, config: BackendConfig) {
        val dao = app.database.tripDao()
        var sent = 0
        for (trip in dao.syncedTripsWithoutRoute(BULK_LIMIT)) {
            val route = TripRoute.encodedFor(app, trip.id) ?: continue
            val body = JSONObject().put("encoded_polyline", route).toString().toRequestBody(JSON_MEDIA_TYPE)
            val request = ingestRequest(config, "${trip.id}/route").put(body).build()
            val code = HTTP_CLIENT.newCall(request).execute().use { it.code }
            if (code != 200) {
                app.diagnostics(
                    TAG,
                    "Route of ${trip.id} not sent: HTTP $code",
                    DiagnosticEventEntity.LEVEL_WARN,
                )
                break
            }
            dao.updateRoute(trip.id, route)
            // The route line now stands in for the raw fixes the server received.
            app.database.activePointDao().deleteForTrip(trip.id)
            sent += 1
        }
        if (sent > 0) app.diagnostics(TAG, "Sent the saved route of $sent earlier trip(s)")
    }

    /**
     * Drops raw GPS fixes once the uploaded trip has its route line, or once
     * there are too few fixes for a route ever to be drawn. When encoding
     * failed with enough fixes, they stay for [sendMissingRoutes] to retry.
     */
    private suspend fun discardRawFixes(app: MileageTrackerApp, trip: LocalTripEntity) {
        val pointDao = app.database.activePointDao()
        if (!TripRoute.rawFixesSettled(trip, pointDao.countForTrip(trip.id))) return
        pointDao.deleteForTrip(trip.id)
    }

    private fun ingestRequest(config: BackendConfig, path: String): Request.Builder =
        Request.Builder()
            .url("${config.backendUrl}/api/ingest/trips/$path")
            .header("Authorization", "Bearer ${config.ingestToken}")
            .header("Accept", "application/json")
            .header("User-Agent", "MileageTracker-Android/1.0")

    private fun upload(config: BackendConfig, trip: LocalTripEntity): UploadOutcome {
        val body = buildPayload(trip).toString().toRequestBody(JSON_MEDIA_TYPE)
        val request = ingestRequest(config, trip.id).put(body).build()

        return try {
            HTTP_CLIENT.newCall(request).execute().use { response ->
                val responseText = response.body?.string()?.take(300).orEmpty()
                when {
                    response.isSuccessful -> UploadOutcome.Success
                    response.code == 408 || response.code == 425 || response.code == 429 ||
                        response.code >= 500 -> UploadOutcome.Retry(
                        "HTTP ${response.code}: ${responseText.ifBlank { "server error" }}",
                    )
                    response.code == 401 || response.code == 403 -> UploadOutcome.NeedsAttention(
                        "HTTP ${response.code}: check the ingest token in Diagnostics.",
                    )
                    else -> UploadOutcome.Rejected(
                        "HTTP ${response.code}: ${responseText.ifBlank { "request rejected" }}",
                    )
                }
            }
        } catch (io: IOException) {
            UploadOutcome.Retry("Network error: ${io.message ?: "offline"}")
        } catch (error: Exception) {
            UploadOutcome.Retry("Upload error: ${error.message ?: error.javaClass.simpleName}")
        }
    }

    private fun buildPayload(trip: LocalTripEntity): JSONObject = JSONObject().apply {
        put("vehicle_name", trip.vehicleName)
        put("started_at", isoInstant(trip.startedAtMs))
        put("ended_at", isoInstant(trip.endedAtMs))
        put("start_lat", trip.startLat)
        put("start_lng", trip.startLng)
        put("end_lat", trip.endLat)
        put("end_lng", trip.endLng)
        put("start_address", trip.startAddress ?: JSONObject.NULL)
        put("end_address", trip.endAddress ?: JSONObject.NULL)
        put("distance_miles", trip.distanceMiles)
        put("encoded_polyline", trip.encodedPolyline ?: JSONObject.NULL)
        put("distance_source", trip.distanceSource)
        put("trigger_source", trip.triggerSource)
        put("captured_at", isoInstant(trip.capturedAtMs))
    }

    private fun isoInstant(epochMillis: Long): String = Instant.ofEpochMilli(epochMillis).toString()

    sealed interface UploadOutcome {
        data object Success : UploadOutcome
        data class Retry(val message: String) : UploadOutcome
        data class NeedsAttention(val message: String) : UploadOutcome
        data class Rejected(val message: String) : UploadOutcome
    }

    companion object {
        private const val TAG = "TripSync"
        private const val KEY_TRIP_ID = "trip_id"
        private const val BULK_LIMIT = 50
        private const val BACKOFF_SECONDS = 30L

        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

        private val HTTP_CLIENT: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(30, TimeUnit.SECONDS)
                .writeTimeout(30, TimeUnit.SECONDS)
                .callTimeout(60, TimeUnit.SECONDS)
                .build()
        }

        fun enqueue(context: Context, tripId: String) {
            val request = OneTimeWorkRequestBuilder<TripSyncWorker>()
                .setInputData(workDataOf(KEY_TRIP_ID to tripId))
                .setConstraints(
                    Constraints.Builder()
                        .setRequiredNetworkType(NetworkType.CONNECTED)
                        .build(),
                )
                .setBackoffCriteria(
                    BackoffPolicy.EXPONENTIAL,
                    BACKOFF_SECONDS,
                    TimeUnit.SECONDS,
                )
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                "trip_sync_$tripId",
                ExistingWorkPolicy.REPLACE,
                request,
            )
        }

        fun enqueueAll(context: Context) {
            WorkScheduler.syncAll(context)
        }
    }
}
