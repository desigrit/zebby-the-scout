package com.desigrit.zebby.ui

import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import com.desigrit.zebby.UiState
import com.desigrit.zebby.ZebbyViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable fun ChatControl(vm:ZebbyViewModel,state:UiState) {
    val settings=vm.app.preferences
    val chat=vm.app.engine.chat
    val context=LocalContext.current
    val handler=LocalUriHandler.current
    var revision by remember { mutableIntStateOf(0) }
    val current=settings["chat-account"]
    val saved=remember(state.version,current,revision) { runCatching { chat.accounts() }.getOrNull() }
    if (saved == null) {
        TextButton(onClick = { revision++ }) { Text("Retry loading accounts") }
        return
    }
    val accounts=saved
    val active=accounts.find { it.first==current }
    var disconnect by remember { mutableStateOf(false) }
    suspend fun select(id:String) {
        settings.put("chat-account",id)
        // The account is already connected while the model catalog loads.
        withContext(Dispatchers.Main) { revision++ }
        val models=chat.refresh(id)
        if(settings.provider=="chatgpt" && settings.target()==id && models.none { it.id==settings.model() })
            settings.setModel(models.first().id)
    }
    fun signIn(existing:String="")=vm.connectChat(existing,open={ url ->
        withContext(Dispatchers.Main) { CustomTabsIntent.Builder().build().launchUrl(context,url) }
    },select={ select(it) })
    if (accounts.isEmpty()) {
        TextButton(enabled = !state.busy, onClick = { signIn() }) {
            Text(when {
                state.connectingChat -> "Connecting…"
                current.isBlank() -> "Connect ChatGPT"
                else -> "Reconnect"
            })
        }
        return
    }
    ChoiceRow("Account",active?.second ?: "Choose account",accounts,!state.busy) { id -> vm.action {select(id)} }
    var menu by remember(current) { mutableStateOf(false) }
    if (active != null) TextButton(onClick = { menu = !menu }) { Text("Manage accounts") }
    if (active == null || menu) FlowRow {
        TextButton(enabled=!state.busy,onClick={signIn()}) { Text("Add account") }
        if(active!=null) {
            TextButton(enabled=!state.busy,onClick={vm.action {select(current)}}) { Text("Refresh models") }
            TextButton(enabled=!state.busy,onClick={signIn(current)}) { Text("Reconnect") }
            TextButton(onClick={handler.openUri("https://chatgpt.com/settings/usage")}) { Text("Usage") }
            TextButton(enabled=!state.busy,onClick={disconnect=true}) { Text("Disconnect") }
        }
    }
    if(disconnect) AlertDialog(onDismissRequest={disconnect=false},title={Text("Disconnect ChatGPT?")},
        text={Text(active?.second.orEmpty())},confirmButton={TextButton(onClick={
            disconnect=false
            vm.action {
                try { chat.disconnect(current) } finally { settings.put("chat-account","") }
            }
        }) { Text("Disconnect") }},dismissButton={TextButton(onClick={disconnect=false}) { Text("Cancel") }})
}
