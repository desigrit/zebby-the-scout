@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
package com.desigrit.zebby.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.desigrit.zebby.UiState
import com.desigrit.zebby.ZebbyViewModel
import com.desigrit.zebby.data.*
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

internal fun checkedLabel(at:String,now:Instant):String=runCatching {
    val time=Instant.parse(at)
    when(val hours=Duration.between(time,now).toHours()) {
        in Long.MIN_VALUE..0L -> "Just now"
        1L -> "1 hour ago"
        in 2..23 -> "$hours hours ago"
        else -> DateTimeFormatter.ofPattern("MMM d, yyyy").withZone(ZoneId.systemDefault()).format(time)
    }
}.getOrDefault("Not checked")

@Composable fun BoardsScreen(vm:ZebbyViewModel,state:UiState,query:String,clear:()->Unit,adding:Boolean,added:()->Unit,plan:(Board,Posting)->Unit) {
    val boards by vm.boardList.collectAsStateWithLifecycle()
    val checks by vm.checks.collectAsStateWithLifecycle()
    var show by rememberSaveable { mutableStateOf(false) }
    var editID by rememberSaveable { mutableStateOf<String?>(null) }
    val editing = boards.firstOrNull { it.id == editID }
    var expanded by rememberSaveable { mutableStateOf("") }
    var newOnly by rememberSaveable { mutableStateOf(false) }
    fun open(board: Board, fresh: Boolean) { newOnly = fresh; expanded = board.id }
    var tick by remember { mutableStateOf(Instant.now()) }
    LaunchedEffect(state.version) { vm.loadBoards() }
    LaunchedEffect(Unit) { while(true) { delay(60000); tick=Instant.now() } }
    val active=boards.find { it.id==expanded }
    var retry by remember(active) { mutableIntStateOf(0) }
    var listings by remember(active,retry) { mutableStateOf<List<Posting>?>(null) }
    var failed by remember(active,retry) { mutableStateOf(false) }
    LaunchedEffect(active,retry) {
        if(active!=null) try {
            listings=withContext(Dispatchers.IO) { vm.app.boards.listings(active) }
        } catch (e:kotlinx.coroutines.CancellationException) { throw e }
        catch (e:Exception) {
            failed=true
            withContext(Dispatchers.IO) { vm.app.log("boards.listings.failed",e) }
        }
    }
    fun edit(board:Board?) { editID=board?.id;show=true;vm.clearError() }
    LaunchedEffect(adding) { if (adding) { edit(null); added() } }
    val visible = boards.filter { "${it.company} ${it.newestTitle} ${it.url}".contains(query.trim(), true) }
    val scroll = rememberLazyListState()
    LaunchedEffect(query) { if (query.isNotEmpty()) scroll.scrollToItem(0) }
    if (boards.isEmpty()) EmptyState(Icons.Outlined.ViewAgenda, "Follow a careers page",
        "Keep an eye on openings at your favorite companies.", "Add board") { edit(null) }
    else if (visible.isEmpty()) EmptyState(Icons.Outlined.SearchOff, "No matching boards", "Try a different company.", "Clear search", clear)
    else LazyColumn(Modifier.fillMaxSize(), state = scroll, contentPadding = PaddingValues(horizontal = 20.dp)) {
        item {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                val count = visible.size
                SmallLabel("$count " + (if (count == 1) "board" else "boards") + " · ${visible.sumOf { it.added }} new")
                Spacer(Modifier.weight(1f))
                TextButton(onClick = { if (checks.isEmpty()) vm.checkBoards(boards) else checks.keys.forEach(vm::stopBoard) },
                    contentPadding = PaddingValues(horizontal = 3.dp)) {
                    Icon(if (checks.isEmpty()) Icons.Outlined.Refresh else Icons.Outlined.Stop, null, Modifier.size(17.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(if (checks.isEmpty()) "Check all" else "Stop all")
                }
            }
        }
        val groups = visible.groupBy {
            when {
                it.added > 0 -> "New listings"
                it.error.isNotBlank() -> "Check incomplete"
                it.last == 0L -> "Not checked"
                else -> "Up to date"
            }
        }
        for (label in listOf("New listings", "Check incomplete", "Not checked", "Up to date")) {
            val group = groups[label] ?: continue
            item(key = "heading:$label") { BriefHeading(label) }
            items(group, key = { it.id }) { board ->
                val progress = checks[board.id]
                Row(Modifier.fillMaxWidth().heightIn(min = 65.dp), verticalAlignment = Alignment.CenterVertically) {
                    val time = if (progress == null) checkedLabel(board.checked, tick)
                        else if (board.last == 0L) "Indexing" else progress
                    Row(Modifier.weight(1f).clickable(role = Role.Button, onClickLabel = "View board") { open(board, false) }
                        .heightIn(min = 60.dp).padding(vertical = 9.dp, horizontal = 1.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        EmployerMark(board.company)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Box(Modifier.weight(1f, fill = false)) { RoleHeading(board.company) }
                                if (board.instructions.isNotBlank()) Icon(Icons.Outlined.Edit, "Custom instructions",
                                    Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            SmallLabel(time)
                            if (board.error.isNotEmpty() && progress == null) Text(board.error, maxLines = 2,
                                overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.error,
                                style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    val fresh = board.added > 0
                    val count = if (fresh) "${board.added} new" else "${board.matched} checked"
                    val color = if (fresh) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                    Row(Modifier.testTag("board-count-" + board.company).clickable(role = Role.Button,
                        onClickLabel = if (fresh) "Show new listings for " + board.company else "View " + board.company) {
                            open(board, fresh)
                        }.heightIn(min = 48.dp).widthIn(min = 48.dp).padding(start = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically) {
                        if (board.last > 0L) Text(count, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = color)
                        Icon(Icons.Outlined.ChevronRight, if (board.last == 0L) "View " + board.company else null,
                            Modifier.size(15.dp), tint = color)
                    }
                    if (progress == null) ActionIcon(Icons.Outlined.Refresh, "Check " + board.company) { vm.checkBoards(listOf(board)) }
                    else ActionIcon(Icons.Outlined.Stop, "Stop " + board.company) { vm.stopBoard(board.id) }
                }
            }
        }
    }
    if (active != null) {
        val board = active
        val uri = LocalUriHandler.current
        var confirm by remember(board.id) { mutableStateOf(false) }
        RecordDrawer("board-drawer", { expanded = "" }) { close ->
            LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(start = 22.dp, end = 22.dp, bottom = 26.dp)) {
                item {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(board.company, style = MaterialTheme.typography.titleLarge)
                            if (!newOnly && board.last > 0L) SmallLabel("${board.matched} " + if (board.matched == 1) "listing checked" else "listings checked")
                        }
                        if (!newOnly) ActionIcon(Icons.Outlined.Edit, "Edit " + board.company, board.id !in checks) { expanded = ""; edit(board) }
                        if (!newOnly) Box {
                            ActionIcon(Icons.Outlined.DeleteOutline, "Remove " + board.company, board.id !in checks) { confirm = true }
                            DropdownMenu(expanded = confirm, onDismissRequest = { confirm = false }) {
                                Text("Remove " + board.company + " and its history?", Modifier.widthIn(max = 280.dp).padding(16.dp))
                                Row(Modifier.align(Alignment.End)) {
                                    TextButton(onClick = { confirm = false }) { Text("Cancel") }
                                    TextButton(onClick = {
                                        confirm = false; expanded = ""
                                        vm.action { vm.app.boards.remove(board); vm.loadBoards() }
                                    }) { Text("Remove", color = MaterialTheme.colorScheme.error) }
                                }
                            }
                        }
                        ActionIcon(Icons.Outlined.Close, "Close listings", onClick = close)
                    }
                    val host = runCatching { publicLink(board.url).host.removePrefix("www.") }.getOrNull()
                    if (!newOnly && host != null) TextButton(onClick = {
                        runCatching { uri.openUri(board.url) }.onFailure { vm.action { error("Couldn’t open this board.") } }
                    }, contentPadding = PaddingValues(0.dp)) {
                        Text(host, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Icon(Icons.Outlined.OpenInNew, null, Modifier.padding(start = 6.dp).size(15.dp))
                    }
                    if (board.error.isNotBlank()) Text(board.error, color = MaterialTheme.colorScheme.error)
                }
                val results=listings
                if(failed) item {
                    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) {
                        Text("Couldn’t load saved listings.",Modifier.weight(1f),style=MaterialTheme.typography.bodyMedium,
                            color=MaterialTheme.colorScheme.error)
                        TextButton(onClick={retry++}) {
                            Icon(Icons.Outlined.Refresh,null,Modifier.size(17.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Retry")
                        }
                    }
                }
                else if(results==null) item { SmallLabel("Loading listings…",Modifier.padding(vertical=12.dp)) }
                else {
                    for (fresh in if (newOnly) listOf(true) else listOf(true, false)) {
                        val group=results.filter { it.fresh==fresh }
                        item {
                            Row(Modifier.fillMaxWidth().heightIn(min=44.dp),verticalAlignment=Alignment.CenterVertically) {
                                Text(if(fresh) "New listings" else "Existing listings checked",Modifier.weight(1f),
                                    style=MaterialTheme.typography.labelLarge,fontWeight=FontWeight.SemiBold)
                                if(fresh && group.isNotEmpty()) TextButton(onClick={close();vm.action {vm.app.boards.reviewed(board);vm.loadBoards()}}) { Text("Mark reviewed") }
                            }
                            if(group.isEmpty()) SmallLabel("None",Modifier.padding(bottom=12.dp))
                        }
                        items(group) { job ->
                            val valid=remember(job.url) {runCatching { publicLink(job.url) }.isSuccess}
                            Row(Modifier.fillMaxWidth().heightIn(min=54.dp),verticalAlignment=Alignment.CenterVertically) {
                                Column(Modifier.weight(1f).clickable(enabled=valid) {
                                    runCatching { uri.openUri(job.url) }.onFailure { vm.action { error("Couldn’t open this listing.") } }
                                }.padding(vertical=12.dp)) {
                                    Text(job.title.ifBlank {job.url},color=MaterialTheme.colorScheme.primary,style=MaterialTheme.typography.bodyMedium)
                                    val subtitle=listOf(job.department,job.location).filter(String::isNotBlank).joinToString(" · ")
                                    if(subtitle.isNotEmpty()) SmallLabel(subtitle)
                                }
                                ActionIcon(Icons.Outlined.PostAdd,"Create plan for "+job.title,valid) {plan(board,job)}
                            }
                        }
                    }
                    item { Spacer(Modifier.height(12.dp)) }
                }
            }
        }
    }
    if (show && (editID == null || editing != null)) {
        var company by rememberSaveable(editID) { mutableStateOf(editing?.company.orEmpty()) }
        var link by rememberSaveable(editID) { mutableStateOf(editing?.url.orEmpty()) }
        var rule by rememberSaveable(editID) { mutableStateOf(editing?.instructions.orEmpty()) }
        val changed = company != editing?.company.orEmpty() || link != editing?.url.orEmpty() || rule != editing?.instructions.orEmpty()
        val url = remember(link) { runCatching { publicLink(link) }.getOrNull() }
        val suggestion = url?.let {
            val domain = it.topPrivateDomain()?.substringBefore('.') ?: it.host.substringBefore('.')
            val name = if (domain in setOf("ashbyhq", "lever", "greenhouse", "smartrecruiters"))
                it.pathSegments.firstOrNull().orEmpty() else domain
            name.replace('-', ' ').replaceFirstChar { c -> c.uppercase() }
        }.orEmpty()
        FocusWindow(if (editing == null) "Add board" else "Edit board", changed, { show = false }, board = true) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp)) {
                LinkField("Careers page", link, !state.busy,
                    if (company.isBlank() && suggestion.isNotBlank()) ({ company = suggestion }) else null) { link = it }
                InkField("Company", company, "Company name", !state.busy, company = true) { company = it }
                InkField("Tracking instructions", rule, "Which roles should Zebby track?", !state.busy,
                    lines = 5, optional = true) { rule = it }
                if (link.isNotBlank() && url == null) Text("Use a public HTTPS careers link.", color = MaterialTheme.colorScheme.error)
                if (state.error.isNotBlank()) ErrorBanner(state.error, vm::clearError)
                SmallLabel("Page navigation and custom filters may use your model or credits.")
            }
            FocusAction(if (editing == null) "Add board" else "Save changes", !state.busy && company.isNotBlank() && url != null) {
                vm.saveBoard(editing, company, link, rule) { show = false }
            }
        }
    }
}
