package com.shir0o.mileagetracker.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Option B of the Android redesign: while recording isn't fully set up, the
 * app shows one missing step at a time, with a progress strip like the web
 * app's review queue.
 */
@Composable
internal fun SetupFlowScreen(
    steps: List<SetupStep>,
    current: SetupStep,
    onAction: (SetupStepId) -> Unit,
    onOpenAppSettings: () -> Unit,
    onSkip: (SetupStepId) -> Unit,
    syncServerForm: @Composable () -> Unit,
) {
    val total = steps.size
    val remaining = SetupPlan.remaining(steps)
    val position = steps.indexOfFirst { it.id == current.id } + 1
    val copy = SetupPlan.copy(current.id)
    val next = SetupPlan.next(steps, current)
    val doneSteps = steps.filter { it.done }
    val uriHandler = LocalUriHandler.current

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Mt.Field)
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.Bottom) {
            Text(
                if (remaining <= 2) "Almost ready" else "Set up recording",
                style = HeadlineStyle,
                modifier = Modifier
                    .weight(1f)
                    .semantics { heading() },
            )
            Text("Step $position of $total", fontSize = 14.sp, color = Mt.Muted)
        }
        ProgressStrip(
            colors = steps.map { step ->
                when {
                    step.id == current.id -> Mt.Accent
                    step.done -> Mt.Ink
                    else -> Mt.Track
                }
            },
        )
        Text(
            if (remaining == 1) {
                "One more step and every drive records by itself, with the phone in your pocket."
            } else {
                "$remaining more steps and every drive records by itself, with the phone in your pocket."
            },
            fontSize = 15.sp,
            lineHeight = 22.sp,
            color = Mt.Ink2,
        )

        WhiteCard(radius = 20.dp, contentPadding = PaddingValues(16.dp)) {
            Text(
                PrivacyPolicy.NOTICE_AT_COLLECTION,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                color = Mt.Ink2,
            )
            GhostButton(
                text = "Read the privacy policy",
                onClick = { runCatching { uriHandler.openUri(PrivacyPolicy.URL) } },
                color = Mt.Accent,
            )
        }

        WhiteCard(contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 24.dp, bottom = 12.dp)) {
            Box(
                modifier = Modifier
                    .size(52.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(Mt.AccentSoft),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "$position",
                    color = Mt.Accent,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            Spacer(Modifier.heightIn(min = 14.dp))
            Text(
                copy.title,
                fontSize = 22.sp,
                lineHeight = 26.sp,
                fontWeight = FontWeight.Bold,
                color = Mt.Ink,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(Modifier.heightIn(min = 10.dp))
            Text(copy.body, fontSize = 15.sp, lineHeight = 22.sp, color = Mt.Ink2)
            Spacer(Modifier.heightIn(min = 18.dp))
            if (copy.action == null) {
                syncServerForm()
            } else {
                InkButton(
                    text = copy.action,
                    onClick = { onAction(current.id) },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            if (copy.usesPermissionPrompt) {
                GhostButton(
                    text = "Not working? Open app settings",
                    onClick = onOpenAppSettings,
                    color = Mt.Accent,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            GhostButton(
                text = "Skip for now",
                onClick = { onSkip(current.id) },
                modifier = Modifier.fillMaxWidth(),
            )
        }

        if (doneSteps.isNotEmpty()) {
            WhiteCard(radius = 20.dp, contentPadding = PaddingValues(16.dp)) {
                SectionLabel("Done")
                doneSteps.forEach { step ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 36.dp),
                    ) {
                        StatusDot(ok = true, size = 20.dp)
                        Spacer(Modifier.width(10.dp))
                        Text(SetupPlan.copy(step.id).label, fontSize = 14.sp, color = Mt.Ink2)
                    }
                }
            }
        }

        if (next != null) {
            WhiteCard(radius = 20.dp, contentPadding = PaddingValues(16.dp)) {
                Text(
                    "Next: ${SetupPlan.copy(next.id).label}",
                    fontSize = 14.sp,
                    color = Mt.Muted,
                )
            }
        }
    }
}
