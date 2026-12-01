package com.mileagetracker

import android.app.Application
import android.content.Context
import com.mileagetracker.data.DiagnosticEventEntity
import com.mileagetracker.data.LocalDb
import com.mileagetracker.data.SecureTokenStore
import com.mileagetracker.notify.CaptureNotifications
import com.mileagetracker.sync.WorkScheduler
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
        CaptureNotifications.ensureChannels(this)
        WorkScheduler.ensureWatchdog(this)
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
