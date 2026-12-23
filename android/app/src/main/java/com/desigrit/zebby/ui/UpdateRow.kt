package com.desigrit.zebby.ui

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.runtime.*
import com.desigrit.zebby.network.AndroidUpdate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun UpdateRow(check: suspend () -> AndroidUpdate?, download: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var checking by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("") }
    var update by remember { mutableStateOf<AndroidUpdate?>(null) }
    val next = update
    if (next != null) {
        PreferenceRow("Download update", next.version, Icons.Outlined.Download) {
            try {
                download(next.url)
                status = ""
            } catch (_: Exception) {
                status = "Couldn’t open the download."
            }
        }
        if (status.isNotEmpty()) SmallLabel(status)
        return
    }
    PreferenceRow("Check for updates", if (checking) "Checking…" else status,
        Icons.Outlined.SystemUpdate, enabled = !checking) {
        if (checking) return@PreferenceRow
        checking = true
        scope.launch {
            try {
                update = withContext(Dispatchers.IO) { check() }
                status = if (update == null) "Up to date" else ""
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                status = "Check failed. Try again."
            } finally {
                checking = false
            }
        }
    }
}
