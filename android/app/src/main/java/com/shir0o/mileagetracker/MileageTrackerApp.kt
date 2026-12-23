package com.shir0o.mileagetracker

import android.app.Application
import android.content.Context
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.data.LocalDb
import com.shir0o.mileagetracker.data.SecureTokenStore
import com.shir0o.mileagetracker.notify.CaptureNotifications
import com.shir0o.mileagetracker.sync.WorkScheduler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class MileageTrackerApp : Application() {

    val applicationScope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    val database: LocalDb by lazy { LocalDb.get(this) }

    val tokenStore: SecureTokenStore by lazy { SecureTokenStore(this) }

    override fun onCreate() {
        super.onCreate()
        System.loadLibrary("sqlcipher")
        CaptureNotifications.ensureChannels(this)
        WorkScheduler.ensureWatchdog(this)
        WorkScheduler.ensureReviewReminder(this)
        diagnostics("app", "Process started")
    }

    fun diagnostics(
        tag: String,
        message: String,
        level: String = DiagnosticEventEntity.LEVEL_INFO,
    ) {
        applicationScope.launch {
            runCatching {
                database.diagnosticEventDao().record(
                    DiagnosticEventEntity(
                        level = level,
                        tag = tag,
                        message = message,
                        createdAtMs = System.currentTimeMillis(),
                    ),
                )
            }
        }
    }
}

fun Context.mileageApp(): MileageTrackerApp = applicationContext as MileageTrackerApp
