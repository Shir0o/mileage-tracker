package com.shir0o.mileagetracker.capture

import android.companion.CompanionDeviceManager
import android.companion.ObservingDevicePresenceRequest
import android.content.Context
import android.os.Build
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.mileageApp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Re-enables Companion Device Manager presence observation. */
object DevicePresenceRegistrar {

    private const val TAG = "Presence"

    suspend fun observe(context: Context, associationId: Int): Boolean = withContext(Dispatchers.IO) {
        val app = context.mileageApp()
        runCatching {
            val cdm = context.getSystemService(CompanionDeviceManager::class.java)
                ?: return@runCatching false
            if (Build.VERSION.SDK_INT >= 36) {
                cdm.startObservingDevicePresence(
                    ObservingDevicePresenceRequest.Builder()
                        .setAssociationId(associationId)
                        .build(),
                )
            } else {
                val mac = cdm.myAssociations
                    ?.firstOrNull { it.id == associationId }
                    ?.deviceMacAddress
                    ?.toString()
                    ?.takeIf { it.isNotBlank() }
                    ?: error("No MAC address for association $associationId")
                observeLegacyPresence(cdm, mac)
            }
            true
        }.getOrElse { error ->
            app.diagnostics(
                TAG,
                "Could not observe association $associationId: ${error.message}",
                DiagnosticEventEntity.LEVEL_WARN,
            )
            false
        }
    }

    @Suppress("DEPRECATION")
    private fun observeLegacyPresence(cdm: CompanionDeviceManager, mac: String) {
        cdm.startObservingDevicePresence(mac)
    }

    /** Observes every association known to both Room and Companion Device Manager. */
    suspend fun observeAll(context: Context): Int = withContext(Dispatchers.IO) {
        val app = context.mileageApp()
        val cdm = context.getSystemService(CompanionDeviceManager::class.java)
        val storedIds = app.database.pairedVehicleDao().allOnce().mapNotNull { it.associationId }
        val associationIds = (storedIds + (cdm?.myAssociations?.map { it.id } ?: emptyList()))
            .distinct()

        var observed = 0
        for (id in associationIds) {
            if (observe(context, id)) observed += 1
        }
        if (associationIds.isEmpty()) {
            app.diagnostics(TAG, "No companion associations to observe", DiagnosticEventEntity.LEVEL_WARN)
        } else {
            app.diagnostics(TAG, "Observing $observed of ${associationIds.size} companion association(s)")
        }
        observed
    }
}
