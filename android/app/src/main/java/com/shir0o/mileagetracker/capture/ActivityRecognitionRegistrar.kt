package com.shir0o.mileagetracker.capture

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import com.google.android.gms.location.ActivityRecognition
import com.google.android.gms.location.ActivityTransition
import com.google.android.gms.location.ActivityTransitionRequest
import com.google.android.gms.location.DetectedActivity
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.mileageApp
import kotlinx.coroutines.tasks.await

/** Registers and removes the fallback IN_VEHICLE activity transition listener. */
object ActivityRecognitionRegistrar {

    private const val TAG = "ActivityRecognition"
    private const val REQUEST_CODE = 5_001

    fun transitionsPendingIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context,
        REQUEST_CODE,
        Intent(context, ActivityTransitionReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
    )

    suspend fun register(context: Context): Boolean {
        val app = context.mileageApp()
        val granted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACTIVITY_RECOGNITION,
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            app.diagnostics(
                TAG,
                "Activity recognition permission missing; fallback start disabled",
                DiagnosticEventEntity.LEVEL_WARN,
            )
            return false
        }

        val request = ActivityTransitionRequest(
            listOf(
                ActivityTransition.Builder()
                    .setActivityType(DetectedActivity.IN_VEHICLE)
                    .setActivityTransition(ActivityTransition.ACTIVITY_TRANSITION_ENTER)
                    .build(),
                ActivityTransition.Builder()
                    .setActivityType(DetectedActivity.IN_VEHICLE)
                    .setActivityTransition(ActivityTransition.ACTIVITY_TRANSITION_EXIT)
                    .build(),
            ),
        )

        return runCatching<Boolean> {
            ActivityRecognition.getClient(context)
                .requestActivityTransitionUpdates(request, transitionsPendingIntent(context))
                .await()
            app.diagnostics(
                TAG,
                "IN_VEHICLE transition updates registered",
                DiagnosticEventEntity.LEVEL_INFO,
            )
            true
        }.getOrElse { error ->
            app.diagnostics(
                TAG,
                "IN_VEHICLE registration threw: ${error.message}",
                DiagnosticEventEntity.LEVEL_ERROR,
            )
            false
        }
    }

    suspend fun unregister(context: Context): Boolean {
        val granted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACTIVITY_RECOGNITION,
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            context.mileageApp().diagnostics(
                TAG,
                "Activity recognition permission missing; nothing to unregister",
                DiagnosticEventEntity.LEVEL_WARN,
            )
            return false
        }
        return runCatching {
            ActivityRecognition.getClient(context)
                .removeActivityTransitionUpdates(transitionsPendingIntent(context))
                .await()
            true
        }.getOrElse { error ->
            context.mileageApp().diagnostics(
                TAG,
                "IN_VEHICLE unregister threw: ${error.message}",
                DiagnosticEventEntity.LEVEL_WARN,
            )
            false
        }
    }
}
