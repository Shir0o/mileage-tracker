package com.shir0o.mileagetracker.notify

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.shir0o.mileagetracker.R
import com.shir0o.mileagetracker.capture.CaptureUiState
import com.shir0o.mileagetracker.capture.TripForegroundService
import com.shir0o.mileagetracker.capture.TripState
import com.shir0o.mileagetracker.reminder.ReviewReminderReceiver
import com.shir0o.mileagetracker.ui.DiagnosticsActivity
import java.util.Locale

object CaptureNotifications {

    const val CHANNEL_CAPTURE = "capture"
    const val CHANNEL_ALERTS = "capture_alerts"
    const val CHANNEL_REVIEW_REMINDER = "review_reminder"
    const val TRIP_NOTIFICATION_ID = 4101
    const val ALERT_NOTIFICATION_ID = 4102
    const val REVIEW_REMINDER_NOTIFICATION_ID = 4103

    fun ensureChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val capture = NotificationChannel(
            CHANNEL_CAPTURE,
            context.getString(R.string.channel_capture_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = context.getString(R.string.channel_capture_description)
            setShowBadge(false)
        }
        val alerts = NotificationChannel(
            CHANNEL_ALERTS,
            context.getString(R.string.channel_alerts_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = context.getString(R.string.channel_alerts_description)
            enableVibration(true)
        }
        val reminder = NotificationChannel(
            CHANNEL_REVIEW_REMINDER,
            context.getString(R.string.channel_review_reminder_name),
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = context.getString(R.string.channel_review_reminder_description)
        }
        manager.createNotificationChannels(listOf(capture, alerts, reminder))
    }

    fun tripNotification(context: Context, state: CaptureUiState): Notification {
        val title = when (state.state) {
            TripState.RECORDING -> context.getString(R.string.notification_recording_title)
            TripState.GRACE_PAUSE -> context.getString(R.string.notification_paused_title)
            TripState.FINALIZED -> "Trip saved"
            TripState.IDLE -> "Waiting for car Bluetooth"
        }
        val detail = when (state.state) {
            TripState.RECORDING -> String.format(
                Locale.US,
                "%.1f mi • %d fixes • %s",
                state.distanceMiles,
                state.acceptedFixes,
                state.vehicleName ?: "vehicle",
            )
            TripState.GRACE_PAUSE -> String.format(
                Locale.US,
                "Paused. Finalizing in %ds unless %s reconnects.",
                (state.graceRemainingMs / 1000L).coerceAtLeast(0L),
                state.vehicleName ?: "the car",
            )
            TripState.FINALIZED -> String.format(
                Locale.US,
                "Saved %.1f mi locally; upload queued.",
                state.distanceMiles,
            )
            TripState.IDLE -> "Recording starts automatically when a paired car connects."
        }

        val builder = NotificationCompat.Builder(context, CHANNEL_CAPTURE)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(detail)
            .setStyle(NotificationCompat.BigTextStyle().bigText(detail))
            .setContentIntent(diagnosticsIntent(context))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)

        if (state.state == TripState.RECORDING || state.state == TripState.GRACE_PAUSE) {
            val stopIntent = TripForegroundService.commandIntent(
                context,
                TripForegroundService.ACTION_FINALIZE,
            )
            val stopPending = PendingIntent.getService(
                context,
                11,
                stopIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            builder.addAction(
                0,
                context.getString(R.string.notification_stop_action),
                stopPending,
            )
        }
        return builder.build()
    }

    fun notifyTrip(context: Context, state: CaptureUiState) {
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        runCatching {
            NotificationManagerCompat.from(context).notify(
                TRIP_NOTIFICATION_ID,
                tripNotification(context, state),
            )
        }
    }

    fun postAlert(context: Context, title: String, message: String) {
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val builder = NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setContentIntent(diagnosticsIntent(context))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ERROR)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        runCatching {
            NotificationManagerCompat.from(context).notify(ALERT_NOTIFICATION_ID, builder.build())
        }
    }

    /** The daily review reminder: opens the web app at [webAppUrl]; Tomorrow just clears it. */
    fun postReviewReminder(context: Context, title: String, message: String, webAppUrl: String) {
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val open = PendingIntent.getActivity(
            context,
            20,
            Intent(Intent.ACTION_VIEW, Uri.parse(webAppUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val tomorrow = PendingIntent.getBroadcast(
            context,
            21,
            Intent(context, ReviewReminderReceiver::class.java).setAction(ReviewReminderReceiver.ACTION_TOMORROW),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = NotificationCompat.Builder(context, CHANNEL_REVIEW_REMINDER)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setContentIntent(open)
            .setAutoCancel(true)
            .addAction(0, context.getString(R.string.review_reminder_open_action), open)
            .addAction(0, context.getString(R.string.review_reminder_tomorrow_action), tomorrow)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        runCatching {
            NotificationManagerCompat.from(context).notify(REVIEW_REMINDER_NOTIFICATION_ID, builder.build())
        }
    }

    private fun diagnosticsIntent(context: Context): PendingIntent {
        val intent = Intent(context, DiagnosticsActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(
            context,
            10,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
