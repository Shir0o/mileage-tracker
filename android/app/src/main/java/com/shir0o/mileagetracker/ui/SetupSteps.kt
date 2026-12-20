package com.shir0o.mileagetracker.ui

/**
 * The one-step-at-a-time setup flow: which steps exist, which are done, and
 * which one the screen should show next. Kept free of Android types so it can
 * be unit tested.
 */
internal enum class SetupStepId {
    PRECISE_LOCATION,
    BACKGROUND_LOCATION,
    DRIVE_DETECTION,
    NEARBY_DEVICES,
    NOTIFICATIONS,
    BATTERY,
    HIBERNATION,
    CAR,
    SYNC_SERVER,
}

internal data class SetupFacts(
    val fineLocation: Boolean,
    val backgroundLocation: Boolean,
    val activityRecognition: Boolean,
    val bluetoothConnect: Boolean,
    val notifications: Boolean,
    val batteryOptimized: Boolean,
    val hibernationBlocked: Boolean,
    val hasCar: Boolean,
    val hasSyncServer: Boolean,
)

internal data class SetupStep(val id: SetupStepId, val done: Boolean)

internal data class SetupCopy(
    /** Short name used in the Done list and the "Next:" row. */
    val label: String,
    val title: String,
    val body: String,
    /** Label of the main button; null when the step has its own form. */
    val action: String?,
    /** True when Android's own permission prompt is involved, so app settings is a fallback. */
    val usesPermissionPrompt: Boolean,
)

internal object SetupPlan {

    fun steps(facts: SetupFacts): List<SetupStep> = SetupStepId.entries.map { id ->
        SetupStep(
            id = id,
            done = when (id) {
                SetupStepId.PRECISE_LOCATION -> facts.fineLocation
                SetupStepId.BACKGROUND_LOCATION -> facts.backgroundLocation
                SetupStepId.DRIVE_DETECTION -> facts.activityRecognition
                SetupStepId.NEARBY_DEVICES -> facts.bluetoothConnect
                SetupStepId.NOTIFICATIONS -> facts.notifications
                SetupStepId.BATTERY -> !facts.batteryOptimized
                SetupStepId.HIBERNATION -> !facts.hibernationBlocked
                SetupStepId.CAR -> facts.hasCar
                SetupStepId.SYNC_SERVER -> facts.hasSyncServer
            },
        )
    }

    /**
     * The step to show: the first one that is not done and not skipped.
     * Background location can only be granted after precise location, so it
     * waits while precise location is missing.
     */
    fun current(steps: List<SetupStep>, skipped: Set<SetupStepId>): SetupStep? {
        val fineDone = steps.any { it.id == SetupStepId.PRECISE_LOCATION && it.done }
        return steps.firstOrNull { step ->
            !step.done &&
                step.id !in skipped &&
                (step.id != SetupStepId.BACKGROUND_LOCATION || fineDone)
        }
    }

    /** The next open step after [current], for the "Next:" row. */
    fun next(steps: List<SetupStep>, current: SetupStep): SetupStep? {
        val index = steps.indexOfFirst { it.id == current.id }
        return steps.drop(index + 1).firstOrNull { !it.done }
    }

    fun remaining(steps: List<SetupStep>): Int = steps.count { !it.done }

    fun copy(id: SetupStepId): SetupCopy = when (id) {
        SetupStepId.PRECISE_LOCATION -> SetupCopy(
            label = "Precise location",
            title = "Allow precise location",
            body = "Mileage Tracker measures each drive with GPS. Choose Precise on the next screen.",
            action = "Allow location",
            usesPermissionPrompt = true,
        )
        SetupStepId.BACKGROUND_LOCATION -> SetupCopy(
            label = "Location all the time",
            title = "Allow location all the time",
            body = "Drives record with the phone in your pocket, so Android has to let the app " +
                "use location in the background. Choose Allow all the time.",
            action = "Open location setting",
            usesPermissionPrompt = true,
        )
        SetupStepId.DRIVE_DETECTION -> SetupCopy(
            label = "Drive detection",
            title = "Let it notice when you drive",
            body = "Android's activity detection tells the app when you're in a vehicle, " +
                "alongside your car's Bluetooth.",
            action = "Allow drive detection",
            usesPermissionPrompt = true,
        )
        SetupStepId.NEARBY_DEVICES -> SetupCopy(
            label = "Nearby devices",
            title = "Allow nearby devices",
            body = "This lets the app see when your car's Bluetooth connects, which is what " +
                "starts a drive.",
            action = "Allow nearby devices",
            usesPermissionPrompt = true,
        )
        SetupStepId.NOTIFICATIONS -> SetupCopy(
            label = "Notifications",
            title = "Allow notifications",
            body = "Android shows a notification while a drive records, and the app uses one " +
                "to tell you when something stopped it.",
            action = "Allow notifications",
            usesPermissionPrompt = true,
        )
        SetupStepId.BATTERY -> SetupCopy(
            label = "Battery saver off",
            title = "Let it run in the background",
            body = "Android's battery saver can stop Mileage Tracker mid-drive. Choose Allow on " +
                "the next screen.",
            action = "Open battery setting",
            usesPermissionPrompt = false,
        )
        SetupStepId.HIBERNATION -> SetupCopy(
            label = "Not paused when unused",
            title = "Keep it from being paused",
            body = "If you don't open the app for a while, Android can pause it and remove its " +
                "permissions. In App info, turn off Pause app activity if unused.",
            action = "Open app info",
            usesPermissionPrompt = false,
        )
        SetupStepId.CAR -> SetupCopy(
            label = "Car paired",
            title = "Pair your car",
            body = "Pick your car's Bluetooth from the devices already paired with this phone. " +
                "A drive starts when it connects.",
            action = "Choose your car",
            usesPermissionPrompt = false,
        )
        SetupStepId.SYNC_SERVER -> SetupCopy(
            label = "Sync server",
            title = "Connect your sync server",
            body = "Enter your Worker's address and ingest token so drives upload for review.",
            action = null,
            usesPermissionPrompt = false,
        )
    }
}
