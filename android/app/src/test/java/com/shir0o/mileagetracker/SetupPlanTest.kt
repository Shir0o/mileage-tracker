package com.shir0o.mileagetracker

import com.shir0o.mileagetracker.ui.SetupFacts
import com.shir0o.mileagetracker.ui.SetupPlan
import com.shir0o.mileagetracker.ui.SetupStepId
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class SetupPlanTest {

    private val allDone = SetupFacts(
        fineLocation = true,
        backgroundLocation = true,
        activityRecognition = true,
        bluetoothConnect = true,
        notifications = true,
        batteryOptimized = false,
        hibernationBlocked = false,
        hasCar = true,
        hasSyncServer = true,
    )

    @Test
    fun `a fully set up phone has no current step`() {
        val steps = SetupPlan.steps(allDone)
        assertEquals(0, SetupPlan.remaining(steps))
        assertNull(SetupPlan.current(steps, emptySet()))
    }

    @Test
    fun `the first missing step is shown`() {
        val steps = SetupPlan.steps(allDone.copy(batteryOptimized = true, hasCar = false))
        assertEquals(SetupStepId.BATTERY, SetupPlan.current(steps, emptySet())?.id)
        assertEquals(2, SetupPlan.remaining(steps))
    }

    @Test
    fun `skipping a step moves to the next missing one, then to none`() {
        val steps = SetupPlan.steps(allDone.copy(batteryOptimized = true, hasCar = false))
        assertEquals(SetupStepId.CAR, SetupPlan.current(steps, setOf(SetupStepId.BATTERY))?.id)
        assertNull(SetupPlan.current(steps, setOf(SetupStepId.BATTERY, SetupStepId.CAR)))
    }

    @Test
    fun `background location waits for precise location`() {
        val steps = SetupPlan.steps(
            allDone.copy(fineLocation = false, backgroundLocation = false, notifications = false),
        )
        assertEquals(SetupStepId.PRECISE_LOCATION, SetupPlan.current(steps, emptySet())?.id)
        assertEquals(
            SetupStepId.NOTIFICATIONS,
            SetupPlan.current(steps, setOf(SetupStepId.PRECISE_LOCATION))?.id,
        )
    }

    @Test
    fun `next names the following open step`() {
        val steps = SetupPlan.steps(allDone.copy(batteryOptimized = true, hasSyncServer = false))
        val current = SetupPlan.current(steps, emptySet())!!
        assertEquals(SetupStepId.SYNC_SERVER, SetupPlan.next(steps, current)?.id)
    }

    @Test
    fun `every step has copy, and only the sync server step has its own form`() {
        SetupStepId.entries.forEach { id ->
            val copy = SetupPlan.copy(id)
            assertTrue(copy.label.isNotBlank() && copy.title.isNotBlank() && copy.body.isNotBlank())
            assertEquals(id == SetupStepId.SYNC_SERVER, copy.action == null)
        }
    }
}
