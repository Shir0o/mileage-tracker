package com.shir0o.mileagetracker.reminder

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.shir0o.mileagetracker.data.DiagnosticEventEntity
import com.shir0o.mileagetracker.mileageApp
import com.shir0o.mileagetracker.notify.CaptureNotifications
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject

/**
 * Runs once a day at the owner's chosen time: asks the backend how many drives
 * wait for review (`GET /api/ingest/review-summary`) and posts the reminder.
 * A failed check stays quiet until the next day rather than retrying, so the
 * reminder never arrives hours late.
 */
class ReviewReminderWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val app = applicationContext.mileageApp()
        val settings = ReviewReminderStore(applicationContext).read()
        if (!settings.enabled) return@withContext Result.success()

        val config = app.tokenStore.config() ?: return@withContext Result.success()
        val summary = try {
            fetchSummary(config.backendUrl, config.ingestToken)
        } catch (error: IOException) {
            app.diagnostics(TAG, "Review reminder skipped: ${error.message ?: "offline"}", DiagnosticEventEntity.LEVEL_WARN)
            return@withContext Result.success()
        } catch (error: Exception) {
            app.diagnostics(TAG, "Review reminder skipped: ${error.message ?: error.javaClass.simpleName}", DiagnosticEventEntity.LEVEL_WARN)
            return@withContext Result.success()
        }

        val text = ReviewReminderPlan.text(summary, settings) ?: return@withContext Result.success()
        CaptureNotifications.postReviewReminder(applicationContext, text.title, text.body, config.backendUrl)
        Result.success()
    }

    private fun fetchSummary(backendUrl: String, token: String): ReviewSummary {
        val request = Request.Builder()
            .url("$backendUrl/api/ingest/review-summary")
            .get()
            .header("Authorization", "Bearer $token")
            .header("Accept", "application/json")
            .header("User-Agent", "MileageTracker-Android/1.0")
            .build()
        HTTP_CLIENT.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
            val json = JSONObject(response.body?.string().orEmpty())
            return ReviewSummary(
                unreviewed = json.optInt("unreviewed", 0),
                unreviewedAtUnsavedSpots = json.optInt("unreviewed_at_unsaved_spots", 0),
            )
        }
    }

    private companion object {
        const val TAG = "ReviewReminder"

        val HTTP_CLIENT: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(30, TimeUnit.SECONDS)
                .callTimeout(45, TimeUnit.SECONDS)
                .build()
        }
    }
}
