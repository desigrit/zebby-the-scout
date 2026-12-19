package com.desigrit.zebby.ui

import android.app.Activity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.desigrit.zebby.UiState
import com.desigrit.zebby.ZebbyViewModel
import com.desigrit.zebby.data.*
import com.google.android.gms.auth.api.identity.Identity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@Composable fun DriveControls(vm:ZebbyViewModel,state:UiState) {
    val context=LocalContext.current
    val sync=vm.app.sync
    val info=sync.info()
    val enabled=!vm.anyActive() && !state.busy && !info.syncing
    val directory by vm.directory.collectAsState()
    var resolve by remember { mutableStateOf<Conflict?>(null) }
    var disconnect by remember { mutableStateOf(false) }
    var choose by remember { mutableStateOf(false) }
    var google by remember { mutableStateOf(false) }
    val picker=rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        if(r.resultCode==Activity.RESULT_OK) {
            val selected=runCatching { Identity.getAuthorizationClient(context).getAuthorizationResultFromIntent(r.data) }
            selected.onSuccess(vm::googleResult).onFailure { vm.action { error("Google Drive couldn’t open the selection. Try again.") } }
        }
    }
    fun openPicker()=vm.action {
        val result=withContext(Dispatchers.Main) {
            try { Identity.getAuthorizationClient(context).authorize(sync.auth.picker()).await() }
            catch(_:com.google.android.gms.common.api.ApiException) { error("Google Drive sign-in is unavailable. Check your Google account and Play services.") }
        }
        withContext(Dispatchers.Main) {
            val intent=result.pendingIntent
            if(intent!=null) picker.launch(IntentSenderRequest.Builder(intent.intentSender).build())
            else vm.googleResult(result)
        }
    }
    if(info.provider.isNotBlank()) {
        Row(verticalAlignment=Alignment.CenterVertically) {
            Icon(Icons.Outlined.CloudSync,null,tint=MaterialTheme.colorScheme.primary)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(info.provider)
                SmallLabel(if(info.paired) "Applications and Boards" else "Applications only · Boards on this phone")
            }
            if(info.syncing) CircularProgressIndicator(Modifier.size(20.dp),strokeWidth=2.dp)
            else ActionIcon(Icons.Outlined.Sync,"Sync now",enabled && !info.paused && info.conflict==null) { vm.action { sync.sync() } }
        }
        val time=runCatching { DateTimeFormatter.ofPattern("MMM d, h:mm a").withZone(ZoneId.systemDefault()).format(Instant.parse(info.time)) }.getOrDefault("")
        if(info.error.isNotBlank()) Text(info.error,color=MaterialTheme.colorScheme.error)
        if(info.conflict!=null) {
            TextButton(onClick={resolve=info.conflict},enabled=enabled) { Text("Choose which copy to keep") }
        } else SmallLabel(when { info.paused -> "Sync paused";info.syncing -> "Syncing…";else -> "Last synced $time" })
        FlowRow {
            TextButton(enabled=enabled,onClick={vm.action {sync.pause(!info.paused)}}) { Text(if(info.paused) "Resume sync" else "Pause sync") }
            TextButton(enabled=enabled,onClick={choose=!choose}) { Text("Reconnect") }
            TextButton(enabled=enabled,onClick={disconnect=true}) { Text("Disconnect") }
        }
    }
    if(info.provider.isBlank() || choose) {
        FlowRow(horizontalArrangement=Arrangement.spacedBy(6.dp)) {
            TextButton(enabled=enabled,onClick={
                vm.action {
                    val uri=sync.auth.authorize()
                    withContext(Dispatchers.Main) { CustomTabsIntent.Builder().build().launchUrl(context,uri) }
                }
            }) { Icon(Icons.Outlined.Cloud,null,Modifier.size(18.dp));Spacer(Modifier.width(7.dp));Text("OneDrive") }
            TextButton(enabled=enabled,onClick={google=true}) {
                Icon(Icons.Outlined.AddToDrive,null,Modifier.size(18.dp));Spacer(Modifier.width(7.dp));Text("Google Drive")
            }
        }
    }
    if(google) AlertDialog(onDismissRequest={google=false},title={Text("Open from Google Drive")},
        text={Text("During testing, use an approved Google account. Select the Applications database and its matching -boards.sqlite file together.")},
        confirmButton={TextButton(onClick={google=false;openPicker()}) { Text("Choose files") }},
        dismissButton={TextButton(onClick={google=false}) { Text("Cancel") }})
    if(disconnect) AlertDialog(onDismissRequest={disconnect=false},title={Text("Disconnect "+info.provider+"?")},
        text={Text("Both copies stay where they are. Changes will stop syncing.")},
        confirmButton={TextButton(onClick={disconnect=false;vm.action {sync.disconnect()}}) { Text("Disconnect") }},
        dismissButton={TextButton(onClick={disconnect=false}) { Text("Cancel") }})
    resolve?.let { conflict ->
        fun use(choice:Choice) { resolve=null;vm.action {sync.sync(choice,conflict)} }
        AlertDialog(onDismissRequest={resolve=null},title={Text(if(conflict.boards) "Boards changed on both devices" else "Applications changed on both devices")},
            text={Text("Choose a copy to sync. The other will be saved under Saved on this device.")},
            confirmButton={TextButton(onClick={use(Choice.DRIVE)}) { Text("Use "+info.provider) }},
            dismissButton={TextButton(onClick={use(Choice.PHONE)}) { Text("Use this phone") }})
    }
    directory?.let { folder ->
        val entries=folder.files.filter { it.folder || databaseChoice(it.name) }
        AlertDialog(onDismissRequest={vm.directory.value=null},title={Text(folder.path.lastOrNull()?.name ?: "OneDrive")},
            text={
                LazyColumn(Modifier.fillMaxWidth().heightIn(max=420.dp)) {
                    if(folder.path.isNotEmpty()) item {
                        TextButton(enabled=enabled,onClick={vm.openFolder(folder.drive,folder.path.dropLast(1))}) { Text("Up one folder") }
                    }
                    if(entries.isEmpty()) item { SmallLabel("No databases in this folder") }
                    items(entries,key={it.id}) { entry ->
                        TextButton(modifier=Modifier.fillMaxWidth(),enabled=enabled,onClick={
                            if(entry.folder) vm.openFolder(folder.drive,folder.path+entry) else vm.selectOneDrive(folder,entry)
                        }) {
                            Icon(if(entry.folder) Icons.Outlined.Folder else Icons.Outlined.Storage,null)
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)) {
                                Text(entry.name)
                                if(!entry.folder) SmallLabel(if(folder.files.any { it.name.equals(companionName(entry.name),true) }) "Includes Boards" else "Applications only")
                            }
                        }
                    }
                    if(state.error.isNotBlank()) item { Text(state.error,color=MaterialTheme.colorScheme.error) }
                }
            },confirmButton={TextButton(onClick={vm.directory.value=null}) { Text("Cancel") }})
    }
}
