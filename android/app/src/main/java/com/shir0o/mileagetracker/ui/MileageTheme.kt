package com.shir0o.mileagetracker.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

/** Colors from DESIGN.md, shared with the web app. */
internal object Mt {
    val Field = Color(0xFFEDEFF2)
    val CardWhite = Color(0xFFFFFFFF)
    val Ink = Color(0xFF0E1116)
    val Ink2 = Color(0xFF3A414B)
    val Muted = Color(0xFF555C66)
    val ControlBorder = Color(0xFFA3AAB5)
    val Hairline = Color(0xFFDCE0E5)
    val Track = Color(0xFFC9CED6)
    val Accent = Color(0xFF2140E8)
    val AccentHover = Color(0xFF1530B8)
    val AccentSoft = Color(0xFFE8ECFD)
    val Danger = Color(0xFFB3261E)
    val DangerSoft = Color(0xFFFDEEEC)
    val WarningInk = Color(0xFF6B3F00)
    val WarningSoft = Color(0xFFFFF4DC)
    val SuccessText = Color(0xFF0B5A3A)
    val SuccessSoft = Color(0xFFE3F4EA)
}

private val MileageColorScheme = lightColorScheme(
    primary = Mt.Accent,
    onPrimary = Color.White,
    primaryContainer = Mt.AccentSoft,
    onPrimaryContainer = Mt.AccentHover,
    secondary = Mt.Ink2,
    onSecondary = Color.White,
    background = Mt.Field,
    onBackground = Mt.Ink,
    surface = Mt.CardWhite,
    onSurface = Mt.Ink,
    surfaceVariant = Mt.Field,
    onSurfaceVariant = Mt.Muted,
    surfaceContainer = Mt.CardWhite,
    surfaceContainerHigh = Mt.CardWhite,
    surfaceContainerHighest = Mt.CardWhite,
    outline = Mt.ControlBorder,
    outlineVariant = Mt.Hairline,
    error = Mt.Danger,
)

@Composable
internal fun MileageTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = MileageColorScheme, content = content)
}

/** Page titles ("Almost ready"). */
internal val HeadlineStyle = TextStyle(
    fontSize = 26.sp,
    fontWeight = FontWeight.Bold,
    lineHeight = 30.sp,
    letterSpacing = (-0.02).em,
    color = Mt.Ink,
)

/** Numbers the owner checks, such as the miles on a live drive. */
internal val FigureStyle = TextStyle(
    fontSize = 64.sp,
    fontWeight = FontWeight.SemiBold,
    lineHeight = 60.sp,
    letterSpacing = (-0.04).em,
    color = Mt.Ink,
)

internal val ButtonShape = RoundedCornerShape(16.dp)

@Composable
internal fun InkButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = ButtonShape,
        colors = ButtonDefaults.buttonColors(
            containerColor = Mt.Ink,
            contentColor = Color.White,
            disabledContainerColor = Mt.CardWhite,
            disabledContentColor = Mt.Muted,
        ),
        border = if (enabled) null else BorderStroke(1.dp, Mt.ControlBorder),
        contentPadding = PaddingValues(horizontal = 18.dp),
        modifier = modifier.heightIn(min = 52.dp),
    ) {
        Text(text, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
internal fun QuietButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        shape = ButtonShape,
        border = BorderStroke(1.dp, Mt.ControlBorder),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = Mt.CardWhite,
            contentColor = Mt.Ink,
            disabledContainerColor = Mt.CardWhite,
            disabledContentColor = Mt.Muted,
        ),
        contentPadding = PaddingValues(horizontal = 16.dp),
        modifier = modifier.heightIn(min = 48.dp),
    ) {
        Text(text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
internal fun GhostButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    color: Color = Mt.Ink2,
) {
    TextButton(
        onClick = onClick,
        shape = ButtonShape,
        colors = ButtonDefaults.textButtonColors(contentColor = color),
        modifier = modifier.heightIn(min = 48.dp),
    ) {
        Text(text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** A white card on the grey field, 24dp corners like the web app. */
@Composable
internal fun WhiteCard(
    modifier: Modifier = Modifier,
    radius: Dp = 24.dp,
    contentPadding: PaddingValues = PaddingValues(20.dp),
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(radius),
        color = Mt.CardWhite,
        shadowElevation = 2.dp,
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(contentPadding), content = content)
    }
}

@Composable
internal fun SectionLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        color = Mt.Ink2,
        modifier = modifier,
    )
}

@Composable
internal fun Pill(text: String, container: Color, content: Color) {
    Text(
        text,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
        color = content,
        modifier = Modifier
            .clip(RoundedCornerShape(50))
            .background(container)
            .padding(horizontal = 10.dp, vertical = 5.dp),
    )
}

/** One 4dp segment per step: ink when done, accent for the current step. */
@Composable
internal fun ProgressStrip(colors: List<Color>, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        colors.forEach { color ->
            Box(
                Modifier
                    .weight(1f)
                    .height(4.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(color),
            )
        }
    }
}

/** A round status mark: a green check when [ok], otherwise an amber "!". */
@Composable
internal fun StatusDot(ok: Boolean, size: Dp = 24.dp) {
    Box(
        modifier = Modifier
            .size(size)
            .clip(CircleShape)
            .background(if (ok) Mt.SuccessSoft else Mt.WarningSoft),
        contentAlignment = Alignment.Center,
    ) {
        if (ok) {
            CheckMark(color = Mt.SuccessText, size = size * 0.6f)
        } else {
            Text("!", color = Mt.WarningInk, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        }
    }
}

@Composable
internal fun CheckMark(color: Color, size: Dp) {
    Canvas(modifier = Modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val path = Path().apply {
            moveTo(w * 0.18f, h * 0.52f)
            lineTo(w * 0.40f, h * 0.74f)
            lineTo(w * 0.82f, h * 0.28f)
        }
        drawPath(
            path = path,
            color = color,
            style = Stroke(width = w * 0.14f, cap = StrokeCap.Round, join = StrokeJoin.Round),
        )
    }
}
