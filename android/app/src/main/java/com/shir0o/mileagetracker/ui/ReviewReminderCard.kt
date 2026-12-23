package com.shir0o.mileagetracker.ui

import android.app.TimePickerDialog
import android.text.format.DateFormat
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.shir0o.mileagetracker.reminder.ReviewReminderPlan
import com.shir0o.mileagetracker.reminder.ReviewReminderSettings
import com.shir0o.mileagetracker.reminder.ReviewReminderStore
import com.shir0o.mileagetracker.sync.WorkScheduler
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/**
 * The daily review reminder's settings: on or off, the time, and whether it
 * stays quiet when nothing waits or mentions places to save. Every change is
 * saved and reschedules the reminder.
 */
@Composable
internal fun ReviewReminderCard() {
    val context = LocalContext.current
    val store = remember { ReviewReminderStore(context) }
    var settings by remember { mutableStateOf(store.read()) }

    fun change(next: ReviewReminderSettings) {
        settings = next
        store.write(next)
        WorkScheduler.ensureReviewReminder(context, reschedule = true)
    }

    val timeLabel = if (DateFormat.is24HourFormat(context)) {
        LocalTime.of(settings.hour, settings.minute).format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT))
    } else {
        ReviewReminderPlan.clockLabel(settings.hour, settings.minute)
    }

    WhiteCard(contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .toggleable(
                    value = settings.enabled,
                    role = Role.Switch,
                    onValueChange = { change(settings.copy(enabled = it)) },
                ),
        ) {
            Column(Modifier.weight(1f)) {
                Text("Daily review reminder", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    "A nudge on this phone to review the day's drives",
                    fontSize = 13.sp,
                    color = Mt.Muted,
                )
            }
            Spacer(Modifier.width(12.dp))
            Switch(
                checked = settings.enabled,
                onCheckedChange = null,
                colors = SwitchDefaults.colors(checkedTrackColor = Mt.Accent),
            )
        }
        if (settings.enabled) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 52.dp),
            ) {
                Text("Time", fontSize = 15.sp, modifier = Modifier.weight(1f))
                QuietButton(
                    timeLabel,
                    onClick = {
                        TimePickerDialog(
                            context,
                            { _, hour, minute -> change(settings.copy(hour = hour, minute = minute)) },
                            settings.hour,
                            settings.minute,
                            DateFormat.is24HourFormat(context),
                        ).show()
                    },
                )
            }
            ReminderCheckRow(
                text = "Only when drives are waiting for review",
                checked = settings.onlyWhenWaiting,
                onChange = { change(settings.copy(onlyWhenWaiting = it)) },
            )
            ReminderCheckRow(
                text = "Mention places you could save",
                checked = settings.mentionPlaces,
                onChange = { change(settings.copy(mentionPlaces = it)) },
            )
        }
    }
}

@Composable
private fun ReminderCheckRow(text: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .toggleable(value = checked, role = Role.Checkbox, onValueChange = onChange),
    ) {
        Checkbox(
            checked = checked,
            onCheckedChange = null,
            colors = CheckboxDefaults.colors(checkedColor = Mt.Accent),
        )
        Spacer(Modifier.width(12.dp))
        Text(text, fontSize = 15.sp)
    }
}
