package com.shir0o.mileagetracker.reminder

import android.content.Context
import java.time.Duration
import java.time.ZonedDateTime

/** The owner's choices for the daily review reminder. */
data class ReviewReminderSettings(
    val enabled: Boolean = true,
    val hour: Int = 20,
    val minute: Int = 0,
    /** Stay quiet on days when no drive waits for review. */
    val onlyWhenWaiting: Boolean = true,
    /** Say how many waiting drives end at a spot that could be saved as a place. */
    val mentionPlaces: Boolean = true,
)

/** Keeps the reminder settings in plain SharedPreferences; none of them is sensitive. */
class ReviewReminderStore(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun read(): ReviewReminderSettings {
        val defaults = ReviewReminderSettings()
        return ReviewReminderSettings(
            enabled = prefs.getBoolean(KEY_ENABLED, defaults.enabled),
            hour = prefs.getInt(KEY_HOUR, defaults.hour).coerceIn(0, 23),
            minute = prefs.getInt(KEY_MINUTE, defaults.minute).coerceIn(0, 59),
            onlyWhenWaiting = prefs.getBoolean(KEY_ONLY_WHEN_WAITING, defaults.onlyWhenWaiting),
            mentionPlaces = prefs.getBoolean(KEY_MENTION_PLACES, defaults.mentionPlaces),
        )
    }

    fun write(settings: ReviewReminderSettings) {
        prefs.edit()
            .putBoolean(KEY_ENABLED, settings.enabled)
            .putInt(KEY_HOUR, settings.hour)
            .putInt(KEY_MINUTE, settings.minute)
            .putBoolean(KEY_ONLY_WHEN_WAITING, settings.onlyWhenWaiting)
            .putBoolean(KEY_MENTION_PLACES, settings.mentionPlaces)
            .apply()
    }

    private companion object {
        const val PREFS = "review_reminder"
        const val KEY_ENABLED = "enabled"
        const val KEY_HOUR = "hour"
        const val KEY_MINUTE = "minute"
        const val KEY_ONLY_WHEN_WAITING = "only_when_waiting"
        const val KEY_MENTION_PLACES = "mention_places"
    }
}

/** What the backend says waits for review. */
data class ReviewSummary(
    val unreviewed: Int,
    val unreviewedAtUnsavedSpots: Int,
)

data class ReminderText(val title: String, val body: String)

/** The pure parts of the reminder: when it next fires, and what it says. */
object ReviewReminderPlan {

    /** Time from [now] until the next [hour]:[minute] in [now]'s zone; tomorrow if that time has passed. */
    fun delayUntilNext(now: ZonedDateTime, hour: Int, minute: Int): Duration {
        var next = now.withHour(hour).withMinute(minute).withSecond(0).withNano(0)
        if (!next.isAfter(now)) {
            next = next.plusDays(1)
        }
        return Duration.between(now, next)
    }

    /** "12:05 PM" or "8:00 PM". */
    fun clockLabel(hour: Int, minute: Int): String {
        val suffix = if (hour < 12) "AM" else "PM"
        val twelve = when (val h = hour % 12) {
            0 -> 12
            else -> h
        }
        return "$twelve:${minute.toString().padStart(2, '0')} $suffix"
    }

    /** The notification's words, or null when there is nothing worth saying. */
    fun text(summary: ReviewSummary, settings: ReviewReminderSettings): ReminderText? {
        val waiting = summary.unreviewed
        if (waiting <= 0) {
            return if (settings.onlyWhenWaiting) {
                null
            } else {
                ReminderText("No drives to review", "You're caught up.")
            }
        }
        val title = if (waiting == 1) "1 drive to review" else "$waiting drives to review"
        val atSpots = summary.unreviewedAtUnsavedSpots.coerceIn(0, waiting)
        val body = when {
            !settings.mentionPlaces || atSpots == 0 -> "Open Mileage Tracker to review them."
            atSpots == 1 && waiting == 1 -> "It ends at a spot you could save as a place."
            atSpots == 1 -> "1 of them ends at a spot you could save as a place."
            atSpots == waiting -> "They end at spots you could save as places."
            else -> "$atSpots of them end at spots you could save as places."
        }
        return ReminderText(title, body)
    }
}
