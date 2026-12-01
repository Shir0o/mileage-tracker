package com.shir0o.mileagetracker.capture

import android.Manifest
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Address
import android.location.Geocoder
import android.location.Location
import android.os.IBinder
import android.os.Looper
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.shir0o.mileagetracker.data.ActivePointEntity
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.data.LocalTripEntity
import com.shir0o.mileagetracker.mileageApp
import com.shir0o.mileagetracker.notify.CaptureNotifications
import com.shir0o.mileagetracker.sync.TripSyncWorker
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

data class CaptureUiState(
    val state: TripState = TripState.IDLE,
    val tripId: String? = null,
    val vehicleName: String? = null,
    val startedAtMs: Long? = null,
    val distanceMiles: Double = 0.0,
    val acceptedFixes: Int = 0,
    val lastFixAtMs: Long? = null,
    val graceRemainingMs: Long = 0L,
)

/**
 * Records a trip with high-accuracy fused location updates while the paired car
 * is connected, checkpoints accepted fixes to Room, and finalizes the trip with
 * on-device reverse geocoding before enqueuing an upload.
 */
class TripForegroundService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val machine = TripStateMachine()
    private lateinit var app: com.shir0o.mileagetracker.MileageTrackerApp
    private lateinit var fusedLocationClient: FusedLocationProviderClient

    private var locationUpdatesActive = false
    private var fixesSinceCheckpoint = 0
    private var lastCheckpointAtMs = 0L
    private var lastNotificationAtMs = 0L
    private var graceJob: Job? = null
    private var shuttingDown = false

    override fun onCreate() {
        super.onCreate()
        app = mileageApp()
        fusedLocationClient = LocationServices.getFusedLocationProviderClient(this)
        CaptureNotifications.ensureChannels(this)
        isRunning = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // A service started with startForegroundService must post its
        // notification promptly, even if the command turns out to be a no-op.
        postForegroundNotification(snapshotUi())

        when (intent?.action) {
            ACTION_CAR_CONNECTED -> {
                val mac = intent.getStringExtra(EXTRA_MAC)
                val hint = intent.getStringExtra(EXTRA_NAME)
                val trigger = intent.getStringExtra(EXTRA_TRIGGER)
                    ?.let { wire -> TriggerSource.entries.firstOrNull { it.wireValue == wire } }
                    ?: TriggerSource.CDM_BT
                if (mac.isNullOrBlank()) {
                    app.diagnostics(TAG, "Car connected without a MAC address", DiagnosticEventEntity.LEVEL_WARN)
                    stopSelfSafely()
                } else {
                    serviceScope.launch { handleCarConnected(mac, hint, trigger) }
                }
            }

            ACTION_CAR_DISCONNECTED -> {
                val mac = intent.getStringExtra(EXTRA_MAC)
                if (mac.isNullOrBlank()) {
                    stopSelfSafely()
                } else {
                    serviceScope.launch { handleCarDisconnected(mac) }
                }
            }

            ACTION_FINALIZE -> serviceScope.launch { finalizeNow() }

            else -> serviceScope.launch { recoverOrphanedTripsAndStop() }
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        isRunning = false
        stopLocationUpdates()
        graceJob?.cancel()
        serviceScope.cancel()
        super.onDestroy()
    }

    // ---------------------------------------------------------------------
    // Car events
    // ---------------------------------------------------------------------

    private suspend fun handleCarConnected(
        mac: String,
        hintName: String?,
        trigger: TriggerSource,
    ) {
        if (!hasLocationPermission()) {
            reportBlockedStart("Location permission is missing; connect was ignored.")
            stopSelfSafely()
            return
        }

        val label = app.database.pairedVehicleDao().getByMac(mac)?.vehicleName
            ?: hintName?.takeIf { it.isNotBlank() }
            ?: "Car"

        if (machine.state == TripState.IDLE) {
            val orphan = app.database.tripDao().incompleteTrips().firstOrNull()
            if (orphan != null) {
                if (orphan.vehicleMac == mac) {
                    restoreMachine(orphan)
                    app.diagnostics(TAG, "Resumed checkpointed trip ${orphan.id} for $label")
                    startLocationUpdates()
                    publish()
                    return
                }
                TripRecovery.finalizeTrip(app, orphan, EndReason.RECOVERY)
            }
        }

        val now = System.currentTimeMillis()
        val change = machine.onCarConnected(mac, label, now, trigger)
        change.finalizedTrip?.let { persistFinalized(it) }
        change.startedTripId?.let { newTripId ->
            createTripRow(newTripId, mac, label)
            app.diagnostics(TAG, "Trip $newTripId started for $label ($mac)")
        }
        if (change.resumedTripId != null) {
            app.diagnostics(TAG, "Trip ${change.resumedTripId} resumed for $label")
        }

        if (machine.state == TripState.RECORDING) {
            graceJob?.cancel()
            startLocationUpdates()
        }
        publish()
    }

    private suspend fun handleCarDisconnected(mac: String) {
        val change = machine.onCarDisconnected(mac, System.currentTimeMillis())
        if (change.to != TripState.GRACE_PAUSE) {
            publish()
            if (machine.state == TripState.IDLE) stopSelfSafely()
            return
        }

        stopLocationUpdates()
        if (machine.tripId != null) {
            checkpoint(machine.tripId!!)
        }
        app.diagnostics(TAG, "Car $mac disconnected; grace window started")
        startGraceTicker()
        publish()
    }

    private fun startGraceTicker() {
        graceJob?.cancel()
        graceJob = serviceScope.launch {
            while (isActive && machine.state == TripState.GRACE_PAUSE) {
                delay(1_000L)
                val change = machine.onTick(System.currentTimeMillis())
                publish()
                val finalized = change.finalizedTrip
                if (finalized != null) {
                    app.diagnostics(
                        TAG,
                        "Grace window expired; trip ${finalized.tripId} finalized",
                    )
                    persistFinalized(finalized)
                    return@launch
                }
            }
        }
    }

    private suspend fun finalizeNow() {
        val change = machine.forceFinalize(System.currentTimeMillis(), EndReason.FORCED)
        val finalized = change.finalizedTrip
        if (finalized == null) {
            publish()
            stopSelfSafely()
            return
        }
        app.diagnostics(TAG, "Trip ${finalized.tripId} finalized manually")
        persistFinalized(finalized)
    }

    private suspend fun recoverOrphanedTripsAndStop() {
        app.diagnostics(TAG, "Service restarted without a command; recovering orphaned trips")
        TripRecovery.finalizeAllOrphaned(app, force = true, ignoreLiveService = true)
        stopSelfSafely()
    }

    // ---------------------------------------------------------------------
    // Room persistence
    // ---------------------------------------------------------------------

    private suspend fun createTripRow(tripId: String, mac: String, vehicleName: String) {
        val now = System.currentTimeMillis()
        app.database.tripDao().insert(
            LocalTripEntity(
                id = tripId,
                vehicleName = vehicleName,
                vehicleMac = mac,
                startedAtMs = machine.startedAtMs ?: now,
                endedAtMs = machine.startedAtMs ?: now,
                triggerSource = machine.triggerSource.wireValue,
                capturedAtMs = now,
                completed = false,
                syncStatus = LocalTripEntity.SYNC_PENDING,
            ),
        )
        lastCheckpointAtMs = now
        fixesSinceCheckpoint = 0
    }

    private suspend fun checkpoint(tripId: String) {
        val first = machine.firstAcceptedFix
        val last = machine.lastAcceptedFix
        app.database.tripDao().checkpoint(
            id = tripId,
            endedAtMs = last?.timestampMs ?: System.currentTimeMillis(),
            startLat = first?.latitude,
            startLng = first?.longitude,
            endLat = last?.latitude,
            endLng = last?.longitude,
            distanceMiles = machine.distanceMiles,
        )
        lastCheckpointAtMs = System.currentTimeMillis()
        fixesSinceCheckpoint = 0
    }

    /**
     * Persists a completed trip, resolves addresses asynchronously on device,
     * and queues the non-destructive upload.
     */
    private suspend fun persistFinalized(trip: FinalizedTrip) {
        stopLocationUpdates()
        graceJob?.cancel()

        val dao = app.database.tripDao()
        if (!trip.hasCoordinates) {
            dao.markAbandoned(trip.tripId, "No valid GPS fixes were captured")
            app.diagnostics(
                TAG,
                "Trip ${trip.tripId} abandoned: no valid GPS fixes",
                DiagnosticEventEntity.LEVEL_WARN,
            )
        } else {
            dao.markFinalized(
                id = trip.tripId,
                endedAtMs = trip.endedAtMs,
                startLat = trip.startLatitude!!,
                startLng = trip.startLongitude!!,
                endLat = trip.endLatitude!!,
                endLng = trip.endLongitude!!,
                distanceMiles = trip.distanceMiles,
                startAddress = null,
                endAddress = null,
            )

            val addresses = resolveAddresses(trip)
            if (addresses != null) {
                dao.updateAddresses(
                    id = trip.tripId,
                    startAddress = addresses.first,
                    endAddress = addresses.second,
                )
            }

            TripSyncWorker.enqueue(this, trip.tripId)
            app.diagnostics(
                TAG,
                "Trip ${trip.tripId} finalized at ${String.format(Locale.US, "%.2f", trip.distanceMiles)} mi",
            )
        }

        if (machine.state == TripState.FINALIZED) {
            machine.acknowledgeFinalized()
        }
        publish()
        if (machine.state != TripState.RECORDING) {
            stopSelfSafely()
        }
    }

    private suspend fun resolveAddresses(trip: FinalizedTrip): Pair<String?, String?>? {
        if (!Geocoder.isPresent()) return null
        val startLat = trip.startLatitude ?: return null
        val startLng = trip.startLongitude ?: return null
        val endLat = trip.endLatitude ?: return null
        val endLng = trip.endLongitude ?: return null

        return coroutineScope {
            val start = async { reverseGeocode(startLat, startLng) }
            val end = async { reverseGeocode(endLat, endLng) }
            start.await() to end.await()
        }
    }

    private suspend fun reverseGeocode(latitude: Double, longitude: Double): String? =
        withTimeoutOrNull(GEOCODE_TIMEOUT_MS) {
            withContext(Dispatchers.IO) {
                suspendCancellableCoroutine { continuation ->
                    val geocoder = Geocoder(this@TripForegroundService, Locale.getDefault())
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

    private suspend fun restoreMachine(trip: LocalTripEntity) {
        val pointDao = app.database.activePointDao()
        val first = pointDao.firstPoint(trip.id)?.toAcceptedFix()
        val last = pointDao.lastPoint(trip.id)?.toAcceptedFix()
        val trigger = TriggerSource.entries.firstOrNull { it.wireValue == trip.triggerSource }
            ?: TriggerSource.CDM_BT
        machine.restoreActiveTrip(
            tripId = trip.id,
            vehicleMac = trip.vehicleMac,
            vehicleName = trip.vehicleName,
            startedAtMs = trip.startedAtMs,
            distanceMeters = milesToMeters(trip.distanceMiles),
            acceptedFixCount = pointDao.countForTrip(trip.id),
            firstFix = first,
            lastFix = last,
            trigger = trigger,
        )
        lastCheckpointAtMs = System.currentTimeMillis()
        fixesSinceCheckpoint = 0
    }

    // ---------------------------------------------------------------------
    // Location updates
    // ---------------------------------------------------------------------

    private val locationCallback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            val location = result.lastLocation ?: return
            serviceScope.launch { handleLocation(location) }
        }
    }

    private suspend fun handleLocation(location: Location) {
        if (machine.state != TripState.RECORDING) return
        val tripId = machine.tripId ?: return

        val timestamp = location.time.takeIf { it > 0L } ?: System.currentTimeMillis()
        val decision = machine.onLocationFix(
            GpsFix(
                latitude = location.latitude,
                longitude = location.longitude,
                accuracyMeters = location.accuracy.toDouble(),
                speedMetersPerSecond = location.speed.toDouble(),
                timestampMs = timestamp,
            ),
        )
        if (!decision.accepted) return
        val accepted = decision.fix ?: return

        app.database.activePointDao().insert(
            ActivePointEntity(
                tripId = tripId,
                latitude = accepted.latitude,
                longitude = accepted.longitude,
                accuracyMeters = accepted.accuracyMeters,
                speedMetersPerSecond = accepted.speedMetersPerSecond,
                recordedAtMs = accepted.timestampMs,
            ),
        )
        fixesSinceCheckpoint += 1

        val now = System.currentTimeMillis()
        if (now - lastCheckpointAtMs >= CHECKPOINT_INTERVAL_MS ||
            fixesSinceCheckpoint >= CHECKPOINT_FIX_COUNT
        ) {
            checkpoint(tripId)
        }
        publish()
    }

    private fun startLocationUpdates() {
        if (locationUpdatesActive) return
        if (!hasLocationPermission()) {
            reportBlockedStart("Cannot record without location permission.")
            return
        }
        val request = LocationRequest.Builder(
            Priority.PRIORITY_HIGH_ACCURACY,
            UPDATE_INTERVAL_MS,
        )
            .setMinUpdateIntervalMillis(MIN_UPDATE_INTERVAL_MS)
            .setMinUpdateDistanceMeters(5f)
            .setWaitForAccurateLocation(false)
            .build()
        try {
            fusedLocationClient.requestLocationUpdates(
                request,
                locationCallback,
                Looper.getMainLooper(),
            )
            locationUpdatesActive = true
        } catch (security: SecurityException) {
            reportBlockedStart("Location permission revoked while starting updates.")
        }
    }

    private fun stopLocationUpdates() {
        if (!locationUpdatesActive) return
        runCatching { fusedLocationClient.removeLocationUpdates(locationCallback) }
        locationUpdatesActive = false
    }

    private fun hasLocationPermission(): Boolean {
        val fine = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    // ---------------------------------------------------------------------
    // Foreground notification and lifecycle
    // ---------------------------------------------------------------------

    private fun snapshotUi(): CaptureUiState {
        val pending = machine.pendingFinalizedTrip
        val finalized = machine.state == TripState.FINALIZED
        return CaptureUiState(
            state = machine.state,
            tripId = machine.tripId ?: pending?.tripId,
            vehicleName = machine.vehicleName ?: pending?.vehicleName,
            startedAtMs = machine.startedAtMs ?: pending?.startedAtMs,
            distanceMiles = if (finalized) pending?.distanceMiles ?: 0.0 else machine.distanceMiles,
            acceptedFixes = if (finalized) {
                pending?.acceptedFixCount ?: 0
            } else {
                machine.acceptedFixCount
            },
            lastFixAtMs = machine.lastAcceptedFix?.timestampMs,
            graceRemainingMs = machine.graceRemainingMs(System.currentTimeMillis()),
        )
    }

    private fun publish() {
        val ui = snapshotUi()
        _liveState.value = ui
        val now = System.currentTimeMillis()
        if (now - lastNotificationAtMs >= NOTIFICATION_THROTTLE_MS) {
            lastNotificationAtMs = now
            CaptureNotifications.notifyTrip(this, ui)
        }
    }

    private fun postForegroundNotification(ui: CaptureUiState) {
        runCatching {
            ServiceCompat.startForeground(
                this,
                CaptureNotifications.TRIP_NOTIFICATION_ID,
                CaptureNotifications.tripNotification(this, ui),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
            )
        }.onFailure { error ->
            app.diagnostics(
                TAG,
                "Unable to start location foreground service: ${error.message}",
                DiagnosticEventEntity.LEVEL_ERROR,
            )
            CaptureNotifications.postAlert(
                this,
                "Trip capture could not start",
                "Android rejected the location foreground service. Open Mileage Tracker and check permissions.",
            )
            stopSelf()
        }
    }

    private fun reportBlockedStart(message: String) {
        app.diagnostics(TAG, message, DiagnosticEventEntity.LEVEL_ERROR)
        CaptureNotifications.postAlert(this, "Trip capture blocked", message)
    }

    private fun stopSelfSafely() {
        if (shuttingDown) return
        shuttingDown = true
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun ActivePointEntity.toAcceptedFix(): AcceptedFix = AcceptedFix(
        latitude = latitude,
        longitude = longitude,
        accuracyMeters = accuracyMeters,
        speedMetersPerSecond = speedMetersPerSecond,
        timestampMs = recordedAtMs,
    )

    companion object {
        private const val TAG = "TripService"
        private const val EXTRA_MAC = "com.shir0o.mileagetracker.extra.MAC"
        private const val EXTRA_NAME = "com.shir0o.mileagetracker.extra.NAME"

        const val ACTION_CAR_CONNECTED = "com.shir0o.mileagetracker.action.CAR_CONNECTED"
        const val ACTION_CAR_DISCONNECTED = "com.shir0o.mileagetracker.action.CAR_DISCONNECTED"
        const val ACTION_FINALIZE = "com.shir0o.mileagetracker.action.FINALIZE"

        private const val EXTRA_TRIGGER = "com.shir0o.mileagetracker.extra.TRIGGER"

        private const val UPDATE_INTERVAL_MS = 4_000L
        private const val MIN_UPDATE_INTERVAL_MS = 3_000L
        private const val CHECKPOINT_INTERVAL_MS = 30_000L
        private const val CHECKPOINT_FIX_COUNT = 10
        private const val GEOCODE_TIMEOUT_MS = 6_000L
        private const val NOTIFICATION_THROTTLE_MS = 2_000L

        @Volatile
        var isRunning: Boolean = false
            private set

        private val _liveState = MutableStateFlow(CaptureUiState())
        val liveState: StateFlow<CaptureUiState> = _liveState.asStateFlow()

        fun startIntent(
            context: Context,
            mac: String,
            vehicleName: String,
            trigger: TriggerSource = TriggerSource.CDM_BT,
        ): Intent =
            Intent(context, TripForegroundService::class.java)
                .setAction(ACTION_CAR_CONNECTED)
                .putExtra(EXTRA_MAC, mac)
                .putExtra(EXTRA_NAME, vehicleName)
                .putExtra(EXTRA_TRIGGER, trigger.wireValue)

        fun commandIntent(context: Context, action: String, mac: String? = null): Intent =
            Intent(context, TripForegroundService::class.java)
                .setAction(action)
                .apply { if (mac != null) putExtra(EXTRA_MAC, mac) }
    }
}
