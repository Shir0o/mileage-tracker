package com.shir0o.mileagetracker.sync

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.PowerManager
import androidx.core.content.ContextCompat
import androidx.core.content.PackageManagerCompat
import androidx.core.content.UnusedAppRestrictionsConstants
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.shir0o.mileagetracker.capture.TripRecovery
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.mileageApp
import com.shir0o.mileagetracker.notify.CaptureNotifications
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Daily reliability watchdog. Alerts loudly when a permission, battery
 * exemption, hibernation state, orphaned trip, or stale upload could cause
 * silently missed mileage.
 */
class HealthWatchdogWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val app = applicationContext.mileageApp()
        val issues = mutableListOf<String>()

        checkPermissions(app, issues)
        checkBatteryOptimization(issues)
        checkHibernation(issues)

        val recovered = runCatching {
            TripRecovery.finalizeAllOrphaned(
                app,
                force = false,
                orphanAfterMs = ORPHAN_AFTER_MS,
            )
        }.getOrElse { error ->
            issues += "Orphaned-trip recovery failed: ${error.message}"
            0
        }
        if (recovered > 0) {
            issues += "$recovered incomplete trip(s) were recovered from local checkpoints."
        }

        val staleCutoff = System.currentTimeMillis() - STALE_UPLOAD_MS
        val staleUploads = app.database.tripDao().pendingCountOlderThan(staleCutoff)
        if (staleUploads > 0) {
            issues += "$staleUploads trip(s) have waited more than 24 hours to upload."
            TripSyncWorker.enqueueAll(applicationContext)
        }

        CaptureNotifications.ensureChannels(applicationContext)
        if (issues.isEmpty()) {
            app.diagnostics(TAG, "Health check passed")
        } else {
            val message = issues.joinToString(separator = "\n")
            app.diagnostics(
                TAG,
                "Health check found ${issues.size} issue(s): $message",
                DiagnosticEventEntity.LEVEL_ERROR,
            )
            CaptureNotifications.postAlert(
                applicationContext,
                "Mileage capture needs attention",
                message,
            )
        }
        Result.success()
    }

    private fun checkPermissions(
        app: com.shir0o.mileagetracker.MileageTrackerApp,
        issues: MutableList<String>,
    ) {
        val required = listOf(
            Manifest.permission.ACCESS_FINE_LOCATION to "Precise location",
            Manifest.permission.ACCESS_BACKGROUND_LOCATION to "Background location",
            Manifest.permission.ACTIVITY_RECOGNITION to "Activity recognition",
            Manifest.permission.BLUETOOTH_CONNECT to "Bluetooth access",
            Manifest.permission.POST_NOTIFICATIONS to "Notifications",
        )
        val revoked = required.filter { (permission, _) ->
            ContextCompat.checkSelfPermission(app, permission) != PackageManager.PERMISSION_GRANTED
        }
        if (revoked.isNotEmpty()) {
            issues += "Revoked permissions: " + revoked.joinToString { it.second }
        }
    }

    private fun checkBatteryOptimization(issues: MutableList<String>) {
        val power = applicationContext.getSystemService(PowerManager::class.java)
        val ignored = runCatching {
            power?.isIgnoringBatteryOptimizations(applicationContext.packageName) == true
        }.getOrDefault(false)
        if (!ignored) {
            issues += "Battery optimization is enabled; background capture may be delayed or killed."
        }
    }

    private fun checkHibernation(issues: MutableList<String>) {
        val status = runCatching {
            PackageManagerCompat.getUnusedAppRestrictionsStatus(applicationContext)
                .get(2, TimeUnit.SECONDS)
        }.getOrNull()
        when (status) {
            UnusedAppRestrictionsConstants.API_30,
            UnusedAppRestrictionsConstants.API_30_BACKPORT,
            UnusedAppRestrictionsConstants.API_31 -> {
                issues += "App hibernation or auto-revocation is active for Mileage Tracker."
            }
        }
    }

    companion object {
        private const val TAG = "Watchdog"
        private const val ORPHAN_AFTER_MS = 30 * 60_000L
        private const val STALE_UPLOAD_MS = 24 * 60 * 60_000L

        fun schedule(context: Context) {
            WorkScheduler.ensureWatchdog(context)
        }
    }
}
