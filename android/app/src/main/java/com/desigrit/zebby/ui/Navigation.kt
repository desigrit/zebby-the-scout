package com.desigrit.zebby.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.desigrit.zebby.R

internal val destinations = listOf("Plan", "Applications", "Boards", "Settings")
private val addLabels = listOf("New plan", "Add application", "Add board")

@Composable internal fun MobileDock(tab: Int, switch: (Int) -> Unit) {
    val night = MaterialTheme.colorScheme.surface.luminance() < .5f
    val ink = if (night) Color(0xff272524) else Color(0xfffffaf3)
    BoxWithConstraints(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 20.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center) {
        val measurer = rememberTextMeasurer()
        val label = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold, letterSpacing = 0.sp)
        val available = minOf(420.dp, maxWidth)
        val width = with(LocalDensity.current) { measurer.measure(destinations[tab], style = label, softWrap = false).size.width.toDp() }
        val fits = available >= 144.dp + width + 51.dp
        Row(Modifier.width(available).clip(CircleShape)
            .background(if (night) Color(0xffeee9e0) else Color(0xff282726))
            .selectableGroup().padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            destinations.forEachIndexed { i, title ->
                val current = tab == i
                val base = (available - 12.dp - if (fits) width else 0.dp) / 4
                val slot = if (current && fits) base + width else base
                Box(Modifier.width(slot)
                    .selectable(current, onClick = { switch(i) }, role = Role.Tab)
                    .semantics { contentDescription = title }
                    .heightIn(min = 52.dp), contentAlignment = Alignment.Center) {
                    Row(Modifier.animateContentSize(tween(220)), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(DockIcons.entries[i], null, Modifier.size(21.dp),
                            tint = if (current) (if (night) Color(0xff973c21) else Color(0xffffb292)) else ink.copy(alpha = .81f))
                        if (current && fits) Text(title, color = ink, style = label, maxLines = 1)
                    }
                }
            }
        }
    }
}

@Composable internal fun MobileHeader(
    tab: Int, title: String, back: Boolean, wide: Boolean, list: Boolean, busy: Boolean,
    searching: Boolean, query: String, onSearch: (Boolean) -> Unit, onQuery: (String) -> Unit,
    onBack: () -> Unit, onAdd: () -> Unit, credits: @Composable () -> Unit
) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.statusBars.only(WindowInsetsSides.Top))) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = if (back || searching) 6.dp else 20.dp, end = 10.dp),
            verticalAlignment = Alignment.CenterVertically) {
            if (list && searching) {
                val focus = remember { FocusRequester() }
                val keyboard = LocalFocusManager.current
                ActionIcon(Icons.AutoMirrored.Outlined.ArrowBack, "Close search") { onSearch(false) }
                BasicTextField(query, onQuery, Modifier.weight(1f).focusRequester(focus).semantics { contentDescription = "Search " + destinations[tab] },
                    singleLine = true, cursorBrush = SolidColor(colors.primary),
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.onSurface),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { keyboard.clearFocus() }),
                    decorationBox = { input ->
                        Box(contentAlignment = Alignment.CenterStart) {
                            if (query.isEmpty()) Text(if (tab == 2) "Search boards" else "Company or role", color = colors.onSurfaceVariant)
                            input()
                        }
                    })
                if (query.isNotEmpty()) ActionIcon(Icons.Outlined.Close, "Clear search") { onQuery("") }
                LaunchedEffect(Unit) { focus.requestFocus() }
            } else {
                if (back) ActionIcon(Icons.AutoMirrored.Outlined.ArrowBack, "Back", onClick = onBack)
                else if (!wide) {
                    Image(painterResource(R.drawable.zebby), "Zebby", Modifier.size(29.dp))
                    Spacer(Modifier.width(10.dp))
                }
                Text(title, Modifier.weight(1f).semantics { heading() }, maxLines = 2,
                    style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-.6).sp),
                    overflow = TextOverflow.Ellipsis)
                if (tab == 3 || wide || back) credits()
                if (list) {
                    ActionIcon(Icons.Outlined.Search, "Search " + destinations[tab]) { onSearch(true) }
                    IconButton(onClick = onAdd, modifier = Modifier.size(48.dp)) {
                        Box(Modifier.size(32.dp).background(colors.primary, CircleShape), contentAlignment = Alignment.Center) {
                            Icon(Icons.Outlined.Add, addLabels[tab], Modifier.size(21.dp), tint = colors.onPrimary)
                        }
                    }
                }
            }
        }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp))
    }
}
