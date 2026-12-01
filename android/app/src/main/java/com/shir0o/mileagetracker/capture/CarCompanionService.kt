package com.shir0o.mileagetracker.capture

import android.app.ForegroundServiceStartNotAllowedException
import android.companion.CompanionDeviceManager
import android.companion.CompanionDeviceService
import android.companion.DevicePresenceEvent
import android.companion.ObservingDevicePresenceRequest
import android.content.Intent
import android.os.Build
import androidx.core.content.ContextCompat
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.mileageApp
import com.shir0o.mileagetracker.notify.CaptureNotifications

/**
 * Primary capture trigger. The system binds this service for each Companion
 * Device Manager association and delivers Bluetooth connect/disconnect events.
 */
class CarCompanionService : CompanionDeviceService() {

    private lateinit var app: com.shir0o.mileagetracker.MileageTrackerApp

    override fun onCreate() {
        super.onCreate()
        app = mileageApp()
        // The system rebinds this service after reboots and app updates; make
        // sure each association is observed again.
        val cdm = getSystemService(CompanionDeviceManager::class.java)
        cdm?.myAssociations?.forEach { association ->
            runCatching {
                if (Build.VERSION.SDK_INT >= 36) {
                    cdm.startObservingDevicePresence(
                        ObservingDevicePresenceRequest.Builder()
                            .setAssociationId(association.id)
                            .build(),
                    )
                } else {
                    val mac = association.deviceMacAddress?.toString()
                        ?.takeIf { it.isNotBlank() }
                        ?: error("Association ${association.id} has no MAC")
                    observeLegacyPresence(cdm, mac)
                }
            }.onFailure { error ->
                app.diagnostics(
                    TAG,
                    "Presence observe failed for association ${association.id}: ${error.message}",
                    DiagnosticEventEntity.LEVEL_WARN,
                )
            }
        }
    }

    @androidx.annotation.RequiresApi(36)
    override fun onDevicePresenceEvent(event: DevicePresenceEvent) {
        val cdm = getSystemService(CompanionDeviceManager::class.java)
        val association = cdm?.myAssociations?.firstOrNull { it.id == event.associationId }
        val mac = association?.deviceMacAddress?.toString()
        if (mac.isNullOrBlank()) {
            app.diagnostics(
                TAG,
                "Presence event ${event.event} for association ${event.associationId} has no MAC",
                DiagnosticEventEntity.LEVEL_WARN,
            )
            return
        }
        val displayName = association.displayName?.toString()?.takeIf { it.isNotBlank() } ?: "Car"

        when (event.event) {
            DevicePresenceEvent.EVENT_BT_CONNECTED -> {
                app.diagnostics(TAG, "BT connected: $displayName ($mac)")
                startTripService(
                    TripForegroundService.startIntent(this, mac, displayName),
                    "connect",
                )
            }

            DevicePresenceEvent.EVENT_BT_DISCONNECTED -> {
                app.diagnostics(TAG, "BT disconnected: $displayName ($mac)")
                startTripService(
                    TripForegroundService.commandIntent(
                        this,
                        TripForegroundService.ACTION_CAR_DISCONNECTED,
                        mac,
                    ),
                    "disconnect",
                )
            }

            else -> Unit
        }
    }

    @Suppress("DEPRECATION")
    private fun observeLegacyPresence(cdm: CompanionDeviceManager, mac: String) {
        cdm.startObservingDevicePresence(mac)
    }

    private fun startTripService(intent: Intent, event: String) {
        try {
            ContextCompat.startForegroundService(this, intent)
        } catch (blocked: ForegroundServiceStartNotAllowedException) {
            app.diagnostics(
                TAG,
                "Foreground service start blocked on $event: ${blocked.message}",
                DiagnosticEventEntity.LEVEL_ERROR,
            )
            CaptureNotifications.postAlert(
                this,
                "Automatic trip start blocked",
                "Android refused to start trip capture. Open Mileage Tracker and re-check battery and background permissions.",
            )
        } catch (error: Exception) {
            app.diagnostics(
                TAG,
                "Foreground service start failed on $event: ${error.message}",
                DiagnosticEventEntity.LEVEL_ERROR,
            )
        }
    }

    private companion object {
        const val TAG = "CarCompanion"
    }
}
