@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.desigrit.zebby.ui

import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.desigrit.zebby.UiState
import com.desigrit.zebby.data.*
import java.time.LocalDate
import java.time.format.DateTimeFormatter

@Composable internal fun FocusWindow(
    title: String, dirty: Boolean, dismiss: () -> Unit, board: Boolean = false,
    content: @Composable ColumnScope.() -> Unit
) {
    var discard by rememberSaveable { mutableStateOf(false) }
    var expanded by rememberSaveable { mutableStateOf(false) }
    val dirtyNow by rememberUpdatedState(dirty)
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = {
        if (it == SheetValue.Hidden && dirtyNow) { discard = true; false } else true
    })
    fun close() { if (dirty) discard = true else dismiss() }
    ModalBottomSheet(
        onDismissRequest = ::close, sheetState = sheet, dragHandle = null,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLowest,
        contentWindowInsets = { WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical) }
    ) {
        val density = LocalDensity.current
        val typing = WindowInsets.ime.getBottom(density) > 0
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val initial = if (maxHeight < 620.dp || density.fontScale > 1.2f) 1f else if (board) .69f else .89f
            val pixels = constraints.maxHeight.coerceAtLeast(1)
            var drag by remember { mutableFloatStateOf(0f) }
            val fraction by animateFloatAsState(
                ((if (typing || expanded) 1f else initial) - drag / pixels).coerceIn(initial, 1f),
                if (drag == 0f) tween(265) else snap(), label = "Editor height"
            )
            Column(Modifier.fillMaxWidth().fillMaxHeight(fraction).testTag("focus-window")) {
                val grip = rememberDraggableState { delta -> drag += delta }
                Row(Modifier.fillMaxWidth().heightIn(min = 64.dp)
                    .draggable(grip, Orientation.Vertical, onDragStopped = {
                        if (drag < -20f) expanded = true
                        if (drag > 20f) expanded = false
                        drag = 0f
                    }).padding(start = 24.dp, end = 12.dp)) {
                    Box(Modifier.weight(1f).clickable(onClickLabel = if (expanded) "Lower editor" else "Expand editor") {
                        expanded = !expanded
                    }) {
                        Box(Modifier.align(Alignment.TopCenter).offset(x = 18.dp)) { DrawerHandle() }
                        Text(title, Modifier.padding(top = 26.dp, bottom = 12.dp).semantics { heading() },
                            style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                    }
                    Box(Modifier.padding(top = 14.dp)) {
                        ActionIcon(Icons.Outlined.Close, "Close editor") { close() }
                    }
                }
                content()
            }
        }
    }
    if (discard) AlertDialog(onDismissRequest = { discard = false }, title = { Text("Discard changes?") },
        confirmButton = { TextButton(onClick = { discard = false; dismiss() }) { Text("Discard") } },
        dismissButton = { TextButton(onClick = { discard = false }) { Text("Keep editing") } })
}

@Composable internal fun InkField(
    label: String, value: String, hint: String, enabled: Boolean = true,
    keyboard: KeyboardType = KeyboardType.Text, lines: Int = 1,
    optional: Boolean = false, company: Boolean = false, trailing: (@Composable () -> Unit)? = null,
    change: (String) -> Unit
) {
    var focused by remember { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val ink by animateColorAsState(if (focused) colors.primary else colors.onSurfaceVariant,
        tween(165), label = "Field label")
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f), color = ink, style = MaterialTheme.typography.labelMedium,
                fontWeight = if (focused) FontWeight.Bold else FontWeight.Medium)
            if (optional) Text("Optional", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
        }
        Row(Modifier.fillMaxWidth().background(colors.surfaceContainerLow, RoundedCornerShape(12.dp))
            .padding(start = 13.dp, end = if (trailing == null) 13.dp else 5.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (keyboard == KeyboardType.Uri) Icon(Icons.Outlined.Link, null, Modifier.size(19.dp), tint = colors.onSurfaceVariant)
            if (company && value.isNotBlank()) EmployerMark(value)
            BasicTextField(
                value = value, onValueChange = change, enabled = enabled,
                modifier = Modifier.weight(1f).heightIn(min = 48.dp).onFocusChanged { focused = it.isFocused }
                    .semantics { contentDescription = label }.testTag("ink-" + label),
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.onSurface,
                    fontWeight = if (label == "Job title") FontWeight.Medium else FontWeight.Normal),
                singleLine = lines == 1, minLines = lines, maxLines = if (lines == 1) 1 else 10,
                keyboardOptions = KeyboardOptions(keyboardType = keyboard), cursorBrush = SolidColor(colors.primary),
                decorationBox = { editor ->
                    Box(Modifier.fillMaxWidth().padding(vertical = if (lines == 1) 0.dp else 10.dp),
                        contentAlignment = if (lines == 1) Alignment.CenterStart else Alignment.TopStart) {
                        if (value.isEmpty()) Text(hint, color = colors.onSurfaceVariant,
                            style = MaterialTheme.typography.bodyLarge, maxLines = if (lines == 1) 1 else lines,
                            overflow = TextOverflow.Ellipsis)
                        editor()
                    }
                }
            )
            trailing?.invoke()
        }
    }
}

@Composable internal fun LinkField(
    label: String, value: String, enabled: Boolean, fill: (() -> Unit)?, change: (String) -> Unit
) {
    val clipboard = LocalClipboardManager.current
    InkField(label, value, "Paste a link", enabled, keyboard = KeyboardType.Uri, trailing = {
        if (value.isBlank() || fill != null) TextButton(enabled = enabled, contentPadding = PaddingValues(horizontal = 9.dp),
            onClick = {
                if (value.isBlank()) clipboard.getText()?.text?.trim()?.let(change) else fill?.invoke()
            }) {
            if (value.isBlank()) Text("Paste") else {
                Icon(Icons.Outlined.AutoAwesome, null, Modifier.size(16.dp))
                Spacer(Modifier.width(5.dp))
                Text("Fill")
            }
        }
    }, change = change)
}

@Composable private fun PropertyRow(
    icon: ImageVector, label: String, value: String, enabled: Boolean, end: ImageVector = Icons.Outlined.ChevronRight,
    click: () -> Unit
) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(enabled, onClick = click).padding(vertical = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        val subtle = MaterialTheme.colorScheme.onSurfaceVariant
        Icon(icon, null, Modifier.size(18.dp), tint = subtle)
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        Text(value, Modifier.widthIn(max = 174.dp), style = MaterialTheme.typography.bodyMedium, color = subtle,
            maxLines = 2, overflow = TextOverflow.Ellipsis)
        Icon(end, null, Modifier.size(17.dp), tint = subtle)
    }
}

@Composable internal fun FocusAction(text: String, enabled: Boolean, save: () -> Unit) {
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    Box(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp)) {
        Button(onClick = save, enabled = enabled, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            Text(text, style = MaterialTheme.typography.titleMedium)
        }
    }
}

@Composable internal fun ApplicationFields(
    job: Job, state: UiState, enabled: Boolean, auto: Boolean, fill: () -> Unit, upload: () -> Unit,
    change: (String, String) -> Unit, status: (Job) -> Unit
) {
    var panel by rememberSaveable(job.id) { mutableStateOf("") }
    var notes by rememberSaveable(job.id) { mutableStateOf(job["notes"].isNotBlank()) }
    val places = locations(job["locations"])
    LinkField("Job listing link", job["listing_url"], enabled, fill) { change("listing_url", it) }
    InkField("Job title", job["title"], "Role name", enabled) { change("title", it) }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        @Composable fun company() {
            InkField("Company", job.company, "Company name", enabled, company = true) { change("company", it) }
        }
        @Composable fun team() {
            InkField("Team", job["team"], "Team name", enabled) { change("team", it) }
        }
        if (maxWidth < 322.dp || LocalDensity.current.fontScale > 1.2f) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { company(); team() }
        } else Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.weight(1f)) { company() }
            Box(Modifier.weight(1f)) { team() }
        }
    }
    Column {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        PropertyRow(Icons.Outlined.Place, "Locations", when (places.size) {
            0 -> "Add location"
            1 -> places.first()
            else -> places.size.toString() + " locations"
        }, enabled) { panel = "Locations" }
        val date = runCatching { LocalDate.parse(job["applied_date"]).format(DateTimeFormatter.ofPattern("MMM d, yyyy")) }
            .getOrDefault("Set date")
        PropertyRow(Icons.Outlined.CalendarToday, "Date applied", date, enabled) { panel = "Date applied" }
        PropertyRow(Icons.Outlined.Adjust, "Status", job.statusLabel, enabled, Icons.Outlined.ExpandMore) { panel = "Status" }
        PropertyRow(Icons.Outlined.Description, "Resume",
            state.resumes.firstOrNull { it.id == job["resume_id"] }?.name ?: "Choose resume", enabled) { panel = "Resume" }
        PropertyRow(Icons.Outlined.Speed, "Match", job.score?.let { "$it%" } ?: if (auto) "On save" else "Score later",
            enabled, Icons.Outlined.Edit) { panel = "Match" }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
    InkField("Job description", job.description, "Paste the job description", enabled, lines = 3) {
        change(job.descriptionKey, it)
    }
    AnimatedVisibility(visible = notes) {
        InkField("Notes", job["notes"], "Contacts, next steps or reminders", enabled, lines = 3) { change("notes", it) }
    }
    TextButton(onClick = { notes = !notes }, contentPadding = PaddingValues(horizontal = 2.dp)) {
        Icon(if (notes) Icons.Outlined.Remove else Icons.Outlined.Add, null, Modifier.size(18.dp))
        Spacer(Modifier.width(6.dp))
        Text(if (notes) "Hide notes" else if (job["notes"].isEmpty()) "Add notes" else "Show notes")
    }

    if (panel == "Date applied") {
        ApplicationDateDialog(job["applied_date"], onDismiss = { panel = "" }) {
            change("applied_date", it)
            panel = ""
        }
    } else if (panel.isNotEmpty()) {
        ModalBottomSheet(onDismissRequest = { panel = "" },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = MaterialTheme.colorScheme.surfaceContainerLowest, dragHandle = { DrawerHandle() }) {
            DrawerTitle(panel, "Close " + panel.lowercase(), { panel = "" })
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).imePadding()
                .padding(horizontal = 22.dp).padding(bottom = 20.dp)) {
                when (panel) {
                    "Status" -> StatusChoices(job) { status(it); panel = "" }
                    "Resume" -> {
                        TextButton(onClick = { panel = ""; upload() }) {
                            Icon(Icons.Outlined.UploadFile, null); Spacer(Modifier.width(8.dp)); Text("Upload resume")
                        }
                        for (file in state.resumes) {
                            DropdownMenuItem(text = { Text(file.name) }, onClick = { change("resume_id", file.id); panel = "" },
                                trailingIcon = { if (file.id == job["resume_id"]) Icon(Icons.Outlined.Check, "Selected") })
                        }
                        if (job["resume_id"].isNotEmpty()) TextButton(onClick = { change("resume_id", ""); panel = "" }) {
                            Text("Remove resume")
                        }
                    }
                    "Match" -> {
                        var value by rememberSaveable { mutableStateOf(job["match_strength"]) }
                        InkField("Manual score", value, "0 to 100", keyboard = KeyboardType.Number) {
                            if (it.isEmpty() || it.length <= 3 && it.toIntOrNull() in 0..100) value = it
                        }
                        Row(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                            TextButton(onClick = { change("match_strength", ""); panel = "" }) { Text("Clear score") }
                            Button(onClick = { change("match_strength", value); panel = "" }) { Text("Done") }
                        }
                    }
                    "Locations" -> {
                        var text by rememberSaveable { mutableStateOf("") }
                        fun add(value: String) {
                            if (value.isNotBlank()) change("locations",
                                (places + value.trim()).distinctBy(String::lowercase).joinToString("; "))
                            text = ""
                        }
                        InkField("Location", text, "City or remote", trailing = {
                            TextButton(enabled = text.isNotBlank(), onClick = { add(text) }) { Text("Add") }
                        }) { text = it }
                        for (place in places) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text(place, Modifier.weight(1f))
                                ActionIcon(Icons.Outlined.Close, "Remove " + place) {
                                    change("locations", places.filterNot { it == place }.joinToString("; "))
                                }
                            }
                        }
                        val recent = state.recents.filter { it !in places && it.contains(text, true) }.take(5)
                        if (recent.isNotEmpty()) {
                            Spacer(Modifier.height(10.dp)); SmallLabel("Recent locations")
                            recent.forEach { place -> DropdownMenuItem(text = { Text(place) }, onClick = { add(place) }) }
                        }
                        Button(modifier = Modifier.fillMaxWidth(), onClick = { add(text); panel = "" }) { Text("Done") }
                    }
                }
            }
        }
    }
}
