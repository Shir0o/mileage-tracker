package com.shir0o.mileagetracker.sync

import android.content.Context
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.shir0o.mileagetracker.reminder.ReviewReminderPlan
import com.shir0o.mileagetracker.reminder.ReviewReminderStore
import com.shir0o.mileagetracker.reminder.ReviewReminderWorker
import java.time.ZonedDateTime
import java.util.concurrent.TimeUnit

object WorkScheduler {

    const val WATCHDOG_WORK_NAME = "health_watchdog"
    const val SYNC_ALL_WORK_NAME = "trip_sync_all"
    const val REVIEW_REMINDER_WORK_NAME = "review_reminder"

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

    /**
     * Schedules the daily review reminder at the owner's chosen time, or
     * cancels it when turned off. [reschedule] is true after the settings
     * change, so the first run moves to the new time; otherwise an existing
     * schedule is kept.
     */
    fun ensureReviewReminder(context: Context, reschedule: Boolean = false) {
        val settings = ReviewReminderStore(context).read()
        val manager = WorkManager.getInstance(context)
        if (!settings.enabled) {
            manager.cancelUniqueWork(REVIEW_REMINDER_WORK_NAME)
            return
        }
        val delay = ReviewReminderPlan.delayUntilNext(ZonedDateTime.now(), settings.hour, settings.minute)
        val request = PeriodicWorkRequestBuilder<ReviewReminderWorker>(24, TimeUnit.HOURS)
            .setInitialDelay(delay.toMillis(), TimeUnit.MILLISECONDS)
            .setConstraints(
                androidx.work.Constraints.Builder()
                    .setRequiredNetworkType(androidx.work.NetworkType.CONNECTED)
                    .build(),
            )
            .build()
        manager.enqueueUniquePeriodicWork(
            REVIEW_REMINDER_WORK_NAME,
            if (reschedule) ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE else ExistingPeriodicWorkPolicy.KEEP,
            request,
        )
    }
}
