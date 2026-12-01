package com.shir0o.mileagetracker.sync

import android.content.Context
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

object WorkScheduler {

    const val WATCHDOG_WORK_NAME = "health_watchdog"
    const val SYNC_ALL_WORK_NAME = "trip_sync_all"

    /** Schedules the 24-hour reliability watchdog, keeping any existing job. */
    fun ensureWatchdog(context: Context) {
        val request = PeriodicWorkRequestBuilder<HealthWatchdogWorker>(24, TimeUnit.HOURS)
            .setInitialDelay(1, TimeUnit.HOURS)
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            WATCHDOG_WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            request,
        )
    }

    /** Manual "Sync Now" from diagnostics; replaces any queued bulk sync. */
    fun syncAll(context: Context) {
        val request = OneTimeWorkRequestBuilder<TripSyncWorker>()
            .setConstraints(
                androidx.work.Constraints.Builder()
                    .setRequiredNetworkType(androidx.work.NetworkType.CONNECTED)
                    .build(),
            )
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            SYNC_ALL_WORK_NAME,
            ExistingWorkPolicy.REPLACE,
            request,
        )
    }
}
