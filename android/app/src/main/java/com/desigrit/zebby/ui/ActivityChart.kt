@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class, androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
package com.desigrit.zebby.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.desigrit.zebby.data.Job
import com.desigrit.zebby.data.JobStatus
import java.time.LocalDate
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

internal data class ActivityDay(val date: LocalDate, val counts: List<Int>) {
    val total = counts.sum()
}

internal fun activityDays(jobs: List<Job>, today: LocalDate): List<ActivityDay> {
    val grouped = jobs.groupBy { it["applied_date"] }
    return (29 downTo 0).map { age ->
        val day = today.minusDays(age.toLong())
        val counts = grouped[day.toString()].orEmpty().groupingBy { it.status }.eachCount()
        ActivityDay(day, JobStatus.entries.map { counts[it] ?: 0 })
    }
}

// The graph is a rolling window. Stage totals filter the entire ledger, including undated records.
internal class ApplicationActivity(jobs: List<Job>, today: LocalDate) {
    val days = activityDays(jobs, today)
    val sent = days.sumOf { it.total }
    val total = jobs.size
    val stages = jobs.groupingBy { it.status }.eachCount()
    val average = jobs.mapNotNull { it.score }.takeIf { it.isNotEmpty() }?.average()?.roundToInt()
    val match get() = average?.let { "$it%" } ?: "N/A"
}

@Composable private fun ActivityBars(days: List<ActivityDay>, expanded: Boolean, modifier: Modifier) {
    val colors = JobStatus.entries.map { statusColor(it) }
    val peak = days.maxOf { it.total }.coerceAtLeast(1)
    val theme = MaterialTheme.colorScheme
    Canvas(modifier.height(if (expanded) 98.dp else 21.dp)) {
        val step = size.width / days.size
        val gap = minOf((if (expanded) 3.dp else 2.dp).toPx(), step * .46f)
        val barWidth = (step - gap).coerceAtLeast(0f)
        val radius = CornerRadius(minOf(2.dp.toPx(), barWidth / 2))
        days.forEachIndexed { i, day ->
            val left = i * step + gap / 2
            val h = if (day.total == 0) 2.dp.toPx() else (size.height * day.total / peak).coerceAtLeast(1f)
            val top = size.height - h
            if (day.total == 0 || !expanded) {
                val strength = if (i >= 23) .9f else (.30f + .07f * day.total).coerceAtMost(.86f)
                val color = if (day.total == 0) theme.outlineVariant else lerp(theme.surface, theme.primary, strength)
                drawRoundRect(color, Offset(left, top), Size(barWidth, h), radius)
            } else {
                var bottom = size.height
                day.counts.forEachIndexed { stage, count ->
                    if (count > 0) {
                        val edge = bottom - h * count / day.total
                        clipRect(top = edge, bottom = bottom) {
                            drawRoundRect(colors[stage], Offset(left, top), Size(barWidth, h), radius)
                        }
                        bottom = edge
                    }
                }
            }
        }
    }
}

@Composable private fun Metric(value: String, label: String, large: Boolean = false) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(value, fontWeight = FontWeight.SemiBold, fontSize = if (large) 17.sp else 13.sp)
        Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = if (large) 13.sp else 12.sp)
    }
}

@Composable fun ActivityChart(jobs: List<Job>, filter: (JobStatus?) -> Unit) {
    val today = localDay()
    val activity = remember(jobs, today) { ApplicationActivity(jobs, today) }
    var details by rememberSaveable { mutableStateOf(false) }
    val tint = MaterialTheme.colorScheme.onSurfaceVariant
    BoxWithConstraints(Modifier.fillMaxWidth().testTag("activity-summary")
        .clickable(role = Role.Button, onClickLabel = "View application activity") { details = true }
        .heightIn(min = 48.dp), contentAlignment = Alignment.Center) {
        val stacked = maxWidth < 310.dp * androidx.compose.ui.platform.LocalDensity.current.fontScale ||
            activity.sent > 999
        Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(vertical = 7.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(if (stacked) 4.dp else 10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (!stacked) Icon(Icons.Outlined.BarChart, null, Modifier.size(16.dp), tint = tint)
                    Metric(activity.sent.toString(), "in 30 days")
                }
                if (stacked) Spacer(Modifier.weight(1f)) else ActivityBars(activity.days, false, Modifier.weight(1f))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    Metric(activity.match, "match")
                    Icon(Icons.Outlined.NorthEast, null, Modifier.size(14.dp), tint = tint)
                }
            }
            if (stacked) ActivityBars(activity.days, false, Modifier.fillMaxWidth())
        }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    if (details) ActivitySheet(activity, { details = false }, filter)
}

@Composable private fun ActivitySheet(activity: ApplicationActivity, dismiss: () -> Unit, filter: (JobStatus?) -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    fun close(after: () -> Unit = {}) {
        scope.launch {
            sheet.hide()
            if (!sheet.isVisible) {
                dismiss()
                after()
            }
        }
    }
    ModalBottomSheet(onDismissRequest = dismiss, sheetState = sheet,
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        containerColor = MaterialTheme.colorScheme.surface,
        scrimColor = Color(0xff1e1612).copy(alpha = .30f),
        contentWindowInsets = { WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical) },
        dragHandle = { DrawerHandle() }) {
        DrawerTitle("Last 30 days", "Close activity", { close() })
        Column(Modifier.fillMaxWidth().testTag("activity-detail").verticalScroll(rememberScrollState())
            .padding(horizontal = 22.dp).padding(top = 5.dp, bottom = 16.dp)) {
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Metric(activity.sent.toString(), "sent", large = true)
                Metric(activity.match, "average match", large = true)
            }
            Spacer(Modifier.height(20.dp))
            ActivityBars(activity.days, true, Modifier.fillMaxWidth())
            Row(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                SmallLabel(shortDate(activity.days.first().date.toString()))
                SmallLabel(shortDate(activity.days[14].date.toString()))
                SmallLabel("Today")
            }
            ActivityRow(null, activity.total) { close { filter(null) } }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            JobStatus.entries.forEach { stage ->
                ActivityRow(stage, activity.stages[stage] ?: 0) { close { filter(stage) } }
            }
        }
    }
}

@Composable private fun ActivityRow(stage: JobStatus?, count: Int, select: () -> Unit) {
    val name = stage?.label ?: "All applications"
    Row(Modifier.fillMaxWidth().testTag("activity-" + (stage?.name ?: "all"))
        .clickable(role = Role.Button, onClickLabel = "Show $name", onClick = select)
        .heightIn(min = 48.dp).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (stage != null) StageIcon(stage) else Icon(Icons.Outlined.WorkOutline, null, Modifier.size(16.dp))
        Text(name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium,
            fontWeight = if (stage == null) FontWeight.SemiBold else FontWeight.Medium)
        Text(count.toString(), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
        Icon(Icons.Outlined.ChevronRight, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
