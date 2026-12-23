package com.shir0o.mileagetracker

import com.shir0o.mileagetracker.reminder.ReviewReminderPlan
import com.shir0o.mileagetracker.reminder.ReviewReminderSettings
import com.shir0o.mileagetracker.reminder.ReviewSummary
import java.time.Duration
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

class ReviewReminderPlanTest {

    private val zone = ZoneId.of("America/Los_Angeles")

    @Test
    fun `the reminder fires later today when its time has not passed`() {
        val now = ZonedDateTime.of(2026, 12, 22, 17, 30, 0, 0, zone)
        assertEquals(Duration.ofMinutes(150), ReviewReminderPlan.delayUntilNext(now, 20, 0))
    }

    @Test
    fun `the reminder fires tomorrow once its time has passed`() {
        val now = ZonedDateTime.of(2026, 12, 22, 20, 0, 0, 0, zone)
        assertEquals(Duration.ofHours(24), ReviewReminderPlan.delayUntilNext(now, 20, 0))
    }

    @Test
    fun `nothing is said when no drive waits`() {
        assertNull(ReviewReminderPlan.text(ReviewSummary(0, 0), ReviewReminderSettings()))
        assertEquals(
            "No drives to review",
            ReviewReminderPlan.text(ReviewSummary(0, 0), ReviewReminderSettings(onlyWhenWaiting = false))?.title,
        )
    }

    @Test
    fun `waiting drives and places to save are counted`() {
        val text = ReviewReminderPlan.text(ReviewSummary(5, 1), ReviewReminderSettings())
        assertEquals("5 drives to review", text?.title)
        assertEquals("1 of them ends at a spot you could save as a place.", text?.body)
        assertEquals(
            "Open Mileage Tracker to review them.",
            ReviewReminderPlan.text(ReviewSummary(5, 1), ReviewReminderSettings(mentionPlaces = false))?.body,
        )
        assertEquals("1 drive to review", ReviewReminderPlan.text(ReviewSummary(1, 0), ReviewReminderSettings())?.title)
    }

    @Test
    fun `the clock reads in twelve hours`() {
        assertEquals("8:00 PM", ReviewReminderPlan.clockLabel(20, 0))
        assertEquals("12:05 AM", ReviewReminderPlan.clockLabel(0, 5))
    }
}
