@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
package com.desigrit.zebby.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.desigrit.zebby.UiState
import com.desigrit.zebby.ZebbyViewModel
import com.desigrit.zebby.data.Job
import kotlinx.coroutines.launch

// A full-height child gives Material both drag anchors, even for a short record.
// Its nested scroll connection expands the sheet before scrolling the content.
@Composable internal fun RecordDrawer(
    id: String,
    onDismiss: () -> Unit,
    state: SheetState = rememberModalBottomSheetState(),
    content: @Composable ColumnScope.(close: () -> Unit) -> Unit
) {
    val scope = rememberCoroutineScope()
    fun close() {
        scope.launch {
            state.hide()
            if (!state.isVisible) onDismiss()
        }
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = state,
        containerColor = MaterialTheme.colorScheme.surface,
        scrimColor = Color(0xff1e1612).copy(alpha = .30f),
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        contentWindowInsets = { WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical) },
        dragHandle = { DrawerHandle() }
    ) {
        Column(Modifier.fillMaxSize().testTag(id)) { content(::close) }
    }
}

@Composable internal fun DrawerHandle() {
    Box(Modifier.padding(vertical = 10.dp).size(34.dp, 4.dp)
        .background(MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(2.dp)))
}

@Composable internal fun DrawerTitle(title: String, closeLabel: String, close: () -> Unit,
    actions: @Composable RowScope.() -> Unit = {}) {
    Row(Modifier.fillMaxWidth().padding(start = 22.dp, end = 10.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f).semantics { heading() }, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
        actions()
        ActionIcon(Icons.Outlined.Close, closeLabel, onClick = close)
    }
}

@Composable internal fun RecordIdentity(job: Job, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(job.title, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold)
        EmployerLine(job.company)
    }
}

@Composable internal fun JobDrawer(
    job: Job, state: UiState, vm: ZebbyViewModel, onApplied: (Job) -> Unit, onClose: () -> Unit
) = key(job.id) {
    var editing by rememberSaveable { mutableStateOf(job.plan) }
    var dirty by rememberSaveable { mutableStateOf(false) }
    var discard by rememberSaveable { mutableStateOf(false) }
    val sheet = rememberModalBottomSheetState(confirmValueChange = { destination ->
        if (destination == SheetValue.Hidden && dirty) {
            discard = true
            false
        } else true
    })
    val scope = rememberCoroutineScope()
    val kind = if (job.plan) "Plan" else "Application"
    RecordDrawer("record-drawer", { if (dirty) discard = true else onClose() }, sheet) { close ->
        DrawerTitle(kind, "Close " + kind.lowercase(), close) {
            if (!editing) ActionIcon(Icons.Outlined.Edit, "Edit application", vm.active(job) == null) {
                scope.launch {
                    sheet.expand()
                    editing = true
                }
            }
        }
        if (state.error.isNotBlank()) ErrorBanner(state.error, vm::clearError)
        if (editing) {
            JobEditor(vm, job, state, wide = false, inDrawer = true, onDirty = { dirty = it },
                onSaved = { dirty = false }, onApplied = onApplied, onClose = onClose)
        } else {
            JobDetail(job, vm, onEdit = null, onClose = onClose)
        }
        if (discard) AlertDialog(onDismissRequest = { discard = false },
            title = { Text("Discard your changes?") },
            text = { Text("Your saved version will be kept.") },
            confirmButton = { TextButton(onClick = { discard = false; dirty = false; close() }) { Text("Discard") } },
            dismissButton = { TextButton(onClick = { discard = false }) { Text("Keep editing") } })
    }
}
