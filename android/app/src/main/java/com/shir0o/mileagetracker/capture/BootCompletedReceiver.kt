package com.shir0o.mileagetracker.capture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.mileageApp
import com.shir0o.mileagetracker.sync.WorkScheduler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/** Restores triggers and recovers checkpoints after a reboot or app update. */
class BootCompletedReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
            return
        }

        val pendingResult = goAsync()
        val app = context.mileageApp()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        scope.launch {
            try {
                app.diagnostics(TAG, "Handling $action")
                ActivityRecognitionRegistrar.register(context)
                DevicePresenceRegistrar.observeAll(context)
                val recovered = TripRecovery.finalizeAllOrphaned(app, force = true)
                WorkScheduler.ensureWatchdog(context)
                app.diagnostics(
                    TAG,
                    "Boot recovery complete; $recovered orphaned trip(s) finalized",
                )
            } catch (error: Exception) {
                app.diagnostics(
                    TAG,
                    "Boot recovery failed: ${error.message}",
                    DiagnosticEventEntity.LEVEL_ERROR,
                )
            } finally {
                pendingResult.finish()
                scope.cancel()
            }
        }
    }

    private companion object {
        const val TAG = "Boot"
    }
}
