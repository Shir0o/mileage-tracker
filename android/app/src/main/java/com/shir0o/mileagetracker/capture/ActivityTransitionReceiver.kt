package com.shir0o.mileagetracker.capture

import android.Manifest
import android.app.ForegroundServiceStartNotAllowedException
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import com.google.android.gms.location.ActivityTransition
import com.google.android.gms.location.ActivityTransitionResult
import com.google.android.gms.location.DetectedActivity
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.mileageApp
import com.shir0o.mileagetracker.notify.CaptureNotifications
import kotlin.coroutines.resume
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Fallback trigger for a missed Bluetooth broadcast. When Android reports
 * IN_VEHICLE, this checks active Classic Bluetooth HEADSET/A2DP connections and
 * only starts capture if an already-paired car is connected.
 */
class ActivityTransitionReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val result = ActivityTransitionResult.extractResult(intent) ?: return
        val enteringVehicle = result.transitionEvents.any { event ->
            event.transitionType == ActivityTransition.ACTIVITY_TRANSITION_ENTER &&
                event.activityType == DetectedActivity.IN_VEHICLE
        }
        if (!enteringVehicle) return

        val pendingResult = goAsync()
        val app = context.mileageApp()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        scope.launch {
            try {
                handleInVehicle(context.applicationContext, app)
            } catch (error: Exception) {
                app.diagnostics(
                    TAG,
                    "IN_VEHICLE fallback failed: ${error.message}",
                    DiagnosticEventEntity.LEVEL_ERROR,
                )
            } finally {
                pendingResult.finish()
                scope.cancel()
            }
        }
    }

    private suspend fun handleInVehicle(
        context: Context,
        app: com.shir0o.mileagetracker.MileageTrackerApp,
    ) {
        if (TripForegroundService.isRunning) {
            app.diagnostics(TAG, "IN_VEHICLE ignored; capture already running")
            return
        }

        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.BLUETOOTH_CONNECT,
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            app.diagnostics(
                TAG,
                "IN_VEHICLE fallback skipped: Bluetooth permission missing",
                DiagnosticEventEntity.LEVEL_WARN,
            )
            return
        }

        val manager = context.getSystemService(BluetoothManager::class.java)
        val adapter = manager?.adapter
        if (adapter == null || !adapter.isEnabled) {
            app.diagnostics(TAG, "IN_VEHICLE fallback skipped: Bluetooth is off")
            return
        }

        val paired = app.database.pairedVehicleDao().allOnce()
        if (paired.isEmpty()) {
            app.diagnostics(TAG, "IN_VEHICLE fallback skipped: no paired vehicles")
            return
        }

        val connectedAddresses = buildSet {
            addAll(connectedDeviceAddresses(context, adapter, BluetoothProfile.HEADSET))
            addAll(connectedDeviceAddresses(context, adapter, BluetoothProfile.A2DP))
        }
        val match = paired.firstOrNull { vehicle ->
            connectedAddresses.any { it.equals(vehicle.macAddress, ignoreCase = true) }
        }
        if (match == null) {
            app.diagnostics(
                TAG,
                "IN_VEHICLE seen but no paired car head unit is connected; ignored",
            )
            return
        }

        val startIntent = TripForegroundService.startIntent(
            context,
            match.macAddress,
            match.vehicleName,
            TriggerSource.IN_VEHICLE_BT_CHECK,
        )
        try {
            ContextCompat.startForegroundService(context, startIntent)
            app.diagnostics(
                TAG,
                "IN_VEHICLE fallback started capture for ${match.vehicleName}",
            )
        } catch (blocked: ForegroundServiceStartNotAllowedException) {
            app.diagnostics(
                TAG,
                "IN_VEHICLE foreground start blocked: ${blocked.message}",
                DiagnosticEventEntity.LEVEL_ERROR,
            )
            CaptureNotifications.postAlert(
                context,
                "Fallback trip start blocked",
                "Android refused a background location start. Open Mileage Tracker and re-check background location and battery exemptions.",
            )
        }
    }

    /**
     * Resolves connected devices for one Bluetooth profile with a bounded wait,
     * always closing the profile proxy before returning.
     */
    private suspend fun connectedDeviceAddresses(
        context: Context,
        adapter: BluetoothAdapter,
        profile: Int,
    ): Set<String> = withTimeoutOrNull(PROFILE_TIMEOUT_MS) {
        withContext(Dispatchers.Default) {
            suspendCancellableCoroutine { continuation ->
                val listener = object : BluetoothProfile.ServiceListener {
                    override fun onServiceConnected(profileId: Int, proxy: BluetoothProfile) {
                        val addresses = try {
                            proxy.connectedDevices
                                .mapNotNull { device -> device.address }
                                .toSet()
                        } catch (security: SecurityException) {
                            emptySet()
                        } finally {
                            runCatching { adapter.closeProfileProxy(profileId, proxy) }
                        }
                        if (continuation.isActive) continuation.resume(addresses)
                    }

                    override fun onServiceDisconnected(profileId: Int) {
                        if (continuation.isActive) continuation.resume(emptySet())
                    }
                }

                val requested = try {
                    adapter.getProfileProxy(context, listener, profile)
                } catch (security: SecurityException) {
                    false
                }
                if (!requested && continuation.isActive) {
                    continuation.resume(emptySet())
                }
            }
        }
    } ?: emptySet()

    private companion object {
        const val TAG = "InVehicle"
        const val PROFILE_TIMEOUT_MS = 3_000L
    }
}
