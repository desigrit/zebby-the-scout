package com.desigrit.zebby.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable internal fun GroupLabel(title: String, value: String = "") {
    Row(Modifier.fillMaxWidth().padding(top = if (title == "Analysis") 8.dp else 14.dp, bottom = 3.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f).semantics { heading() }, color = MaterialTheme.colorScheme.primary,
            style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
        if (value.isNotBlank()) SmallLabel(value)
    }
}

@Composable internal fun PreferenceRow(label: String, value: String, icon: ImageVector? = null,
    enabled: Boolean = true, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick, role = Role.Button)
        .heightIn(min = 48.dp).padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (icon != null) Icon(icon, null, Modifier.size(19.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(label, Modifier.weight(1f), fontSize = 14.sp, fontWeight = FontWeight.Medium)
        if (value.isNotBlank()) Text(value, Modifier.widthIn(max = 190.dp), color = MaterialTheme.colorScheme.onSurfaceVariant,
            fontSize = 13.sp, lineHeight = 17.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (icon != null) Icon(Icons.Outlined.ChevronRight, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    HorizontalDivider()
}

@Composable internal fun ChoiceRow(label: String, value: String, options: List<Pair<String,String>>,
    enabled: Boolean = true, onSelect: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        Column { PreferenceRow(label, value, enabled = enabled) { open = true } }
        DropdownMenu(open, { open = false }, modifier = Modifier.heightIn(max = 420.dp),
            shape = RoundedCornerShape(16.dp), containerColor = MaterialTheme.colorScheme.surfaceContainerHigh) {
            options.forEach { (key, text) ->
                DropdownMenuItem(text = { Text(text) }, onClick = { open = false; onSelect(key) },
                    trailingIcon = { if (text == value) Icon(Icons.Outlined.Check, "Selected") })
            }
        }
    }
}

@Composable internal fun ThinSegments(values: List<String>, selected: String, onChange: (String) -> Unit) {
    if (values.isEmpty()) return
    val style = MaterialTheme.typography.labelMedium.copy(letterSpacing = 0.sp)
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val track = RoundedCornerShape(10.dp)
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val available = maxWidth.value
        val full = values.map(::thinkingLabel)
        val short = values.mapIndexed { index, value ->
            when (value) { "xhigh" -> "X-high"; "max" -> "Max"; else -> full[index] }
        }
        fun measure(labels: List<String>) = labels.map {
            with(density) { measurer.measure(it, style = style, softWrap = false).size.width.toDp() }
        }
        val fullWidths = measure(full)
        val widths = measure(short)
        fun fits(sizes: List<androidx.compose.ui.unit.Dp>) =
            sizes.sumOf { maxOf(48.dp, it + 13.dp).value.toDouble() } <= maxWidth.value - 4
        val compact = !fits(fullWidths)
        val lines = if (!compact || fits(widths)) 1 else if (widths.chunked((values.size + 1) / 2).all(::fits)) 2 else 3
        val labels = if (compact && lines == 1) short else full
        val size = if (labels == short) widths else fullWidths
        Column(Modifier.selectableGroup()) {
            values.indices.toList().chunked((values.size + lines - 1) / lines).forEach { line ->
                val total = line.sumOf { maxOf(48.dp, size[it] + 13.dp).value.toDouble() }.toFloat()
                val extra = ((available - total - 4) / line.size).coerceAtLeast(0f)
                Box(contentAlignment = Alignment.Center) {
                    Box(Modifier.fillMaxWidth().height(32.dp).background(MaterialTheme.colorScheme.surfaceContainer, track))
                    Row(Modifier.fillMaxWidth().padding(horizontal = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        for (index in line) {
                            val active = selected == values[index]
                            Box(Modifier.weight(maxOf(48f, size[index].value + 13f) + extra)
                                .heightIn(min = 48.dp).selectable(active, role = Role.RadioButton, onClick = { onChange(values[index]) })
                                .semantics { contentDescription = full[index] }, contentAlignment = Alignment.Center) {
                                Box(Modifier.fillMaxWidth().heightIn(min = 28.dp)
                                    .background(if (active) MaterialTheme.colorScheme.surfaceContainerLowest else Color.Transparent, RoundedCornerShape(8.dp))
                                    .padding(horizontal = 2.dp, vertical = 4.dp), contentAlignment = Alignment.Center) {
                                    Text(labels[index], style = style, fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                        color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable internal fun ThemeChoices(current: Palette, select: (String) -> Unit) {
    val night = MaterialTheme.colorScheme.surface.luminance() < .5f
    GroupLabel("Theme", current.name)
    Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.SpaceBetween) {
        palettes.forEach { palette ->
            val active = palette == current
            val color = if (night) palette.night else palette.accent
            Box(Modifier.size(48.dp).selectable(active, role = Role.RadioButton) { select(palette.name) }
                .semantics { contentDescription = palette.name }, contentAlignment = Alignment.Center) {
                if (active) Box(Modifier.size(36.dp).border(1.5.dp, color, RoundedCornerShape(11.dp)))
                Box(Modifier.size(28.dp).background(color, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
                    if (active) Icon(Icons.Outlined.Check, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onPrimary)
                }
            }
        }
    }
}
