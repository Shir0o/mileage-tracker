package com.shir0o.mileagetracker.reminder

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import com.shir0o.mileagetracker.notify.CaptureNotifications

/** "Tomorrow" on the reminder: clears it; the next one comes at the usual time. */
class ReviewReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_TOMORROW) {
            NotificationManagerCompat.from(context).cancel(CaptureNotifications.REVIEW_REMINDER_NOTIFICATION_ID)
        }
    }

    companion object {
        const val ACTION_TOMORROW = "com.shir0o.mileagetracker.action.REVIEW_TOMORROW"
    }
}
