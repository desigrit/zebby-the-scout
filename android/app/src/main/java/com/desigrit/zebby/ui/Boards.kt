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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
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

@Composable fun BoardsScreen(vm:ZebbyViewModel,state:UiState,plan:(Board,Posting)->Unit) {
    val boards by vm.boardList.collectAsStateWithLifecycle()
    val checks by vm.checks.collectAsStateWithLifecycle()
    var show by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<Board?>(null) }
    var expanded by remember { mutableStateOf("") }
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
    fun edit(board:Board?) { editing=board;show=true;vm.clearError() }
    if(boards.isEmpty()) EmptyState(Icons.Outlined.ViewAgenda,"Follow a careers page","Keep an eye on openings at your favorite companies.","Add board") { edit(null) }
    else LazyColumn(Modifier.fillMaxSize(),contentPadding=PaddingValues(horizontal=20.dp,vertical=10.dp)) {
        item {
            Row(Modifier.fillMaxWidth().padding(bottom=16.dp),verticalAlignment=Alignment.CenterVertically) {
                TextButton(onClick={if(checks.isEmpty()) vm.checkBoards(boards) else checks.keys.forEach(vm::stopBoard)}) {
                    Icon(if(checks.isEmpty()) Icons.Outlined.Refresh else Icons.Outlined.Stop,null,Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(if(checks.isEmpty()) "Check all" else "Stop all")
                }
                Spacer(Modifier.weight(1f))
                Button(onClick={edit(null)},shape=MaterialTheme.shapes.small) {
                    Icon(Icons.Outlined.Add,null,Modifier.size(18.dp));Spacer(Modifier.width(6.dp));Text("Add board")
                }
            }
        }
        boards.forEach { board ->
            item(key=board.id) {
                HorizontalDivider()
                BoardHeading(board,tick,checks[board.id],expanded==board.id,
                    toggle={expanded=if(expanded==board.id) "" else board.id},
                    edit={edit(board)},check={vm.checkBoards(listOf(board))},stop={vm.stopBoard(board.id)},
                    remove={vm.action {vm.app.boards.remove(board);vm.loadBoards()}})
            }
            if(active==board) {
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
                    for(fresh in listOf(true,false)) {
                        val group=results.filter { it.fresh==fresh }
                        item {
                            Row(Modifier.fillMaxWidth().heightIn(min=44.dp),verticalAlignment=Alignment.CenterVertically) {
                                Text(if(fresh) "New listings" else "Existing listings checked",Modifier.weight(1f),
                                    style=MaterialTheme.typography.labelLarge,fontWeight=FontWeight.SemiBold)
                                if(fresh && group.isNotEmpty()) TextButton(onClick={vm.action {vm.app.boards.reviewed(board);vm.loadBoards()}}) { Text("Mark reviewed") }
                            }
                            if(group.isEmpty()) SmallLabel("None",Modifier.padding(bottom=12.dp))
                        }
                        items(group) { job ->
                            val uri=LocalUriHandler.current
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
    if(show) {
        var company by remember { mutableStateOf(editing?.company.orEmpty()) }
        var link by remember { mutableStateOf(editing?.url.orEmpty()) }
        var rule by remember { mutableStateOf(editing?.instructions.orEmpty()) }
        ModalBottomSheet(onDismissRequest={show=false},containerColor=MaterialTheme.colorScheme.surface,sheetState=rememberModalBottomSheetState(skipPartiallyExpanded=true)) {
            Column(Modifier.verticalScroll(rememberScrollState()).imePadding().padding(horizontal=24.dp).padding(bottom=28.dp),
                verticalArrangement=Arrangement.spacedBy(16.dp)) {
                Text(if(editing==null) "Add board" else "Edit board",style=MaterialTheme.typography.headlineSmall)
                Field("Company",company) {company=it}
                Field("Careers page",link) {link=it}
                Field("Tracking instructions (optional)",rule,multiline=true) {rule=it}
                if(state.error.isNotBlank()) ErrorBanner(state.error,vm::clearError)
                SmallLabel("Page navigation and custom filters may use your selected model or credits.")
                Button(onClick={vm.saveBoard(editing,company,link,rule) { show=false }},enabled=!state.busy && company.isNotBlank() && link.isNotBlank(),
                    shape=MaterialTheme.shapes.small,modifier=Modifier.fillMaxWidth().heightIn(min=48.dp)) {
                    Text(if(editing==null) "Add board" else "Save")
                }
            }
        }
    }
}

@Composable private fun BoardHeading(board:Board,tick:Instant,progress:String?,open:Boolean,
    toggle:()->Unit,edit:()->Unit,check:()->Unit,stop:()->Unit,remove:()->Unit) {
    var confirm by remember {mutableStateOf(false)}
    val uri=LocalUriHandler.current
    Column(Modifier.padding(vertical=12.dp)) {
        Row(verticalAlignment=Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(board.company,style=MaterialTheme.typography.titleMedium)
                val host=runCatching {publicLink(board.url).host.removePrefix("www.")}.getOrNull()
                if(host!=null) Text(host,Modifier.clickable {runCatching {uri.openUri(board.url)}},style=MaterialTheme.typography.bodySmall,
                    maxLines=1,overflow=TextOverflow.Ellipsis,color=MaterialTheme.colorScheme.onSurfaceVariant)
            }
            ActionIcon(Icons.Outlined.Edit,"Edit "+board.company,progress==null,edit)
            Box {
                ActionIcon(Icons.Outlined.Close,"Remove "+board.company,progress==null) {confirm=true}
                DropdownMenu(expanded=confirm,onDismissRequest={confirm=false}) {
                    Text("Remove "+board.company+" and its history?",Modifier.widthIn(max=280.dp).padding(16.dp))
                    Row(Modifier.align(Alignment.End)) {
                        TextButton(onClick={confirm=false}) {Text("Cancel")}
                        TextButton(onClick={confirm=false;remove()}) {Text("Remove",color=MaterialTheme.colorScheme.error)}
                    }
                }
            }
        }
        Row(verticalAlignment=Alignment.CenterVertically) {
            Column(Modifier.weight(1f).clickable(enabled=board.last>0,onClick=toggle).padding(vertical=10.dp)) {
                if(progress!=null) Text(if(board.last==0L) "Indexing" else progress,color=MaterialTheme.colorScheme.primary,style=MaterialTheme.typography.labelLarge)
                else if(board.last>0) {
                    val count=if(board.added==0) "No new listings" else if(board.added==1) "1 new listing" else board.added.toString()+" new listings"
                    Text(count,color=if(board.added>0) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,style=MaterialTheme.typography.labelLarge)
                    Row(verticalAlignment=Alignment.CenterVertically) {
                        SmallLabel(board.matched.toString()+if(board.matched==1) " listing checked" else " listings checked")
                        Icon(if(open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,if(open) "Hide listings" else "Show listings",Modifier.size(18.dp))
                    }
                }
                if(board.last!=0L) SmallLabel(checkedLabel(board.checked,tick))
            }
            TextButton(onClick=if(progress==null) check else stop) {
                if(progress==null) Icon(Icons.Outlined.Refresh,null,Modifier.size(17.dp))
                else CircularProgressIndicator(Modifier.size(15.dp),strokeWidth=2.dp)
                Spacer(Modifier.width(6.dp))
                Text(if(progress==null) "Check" else "Stop")
            }
        }
        if(board.error.isNotEmpty() && progress==null) Text("Check incomplete. "+board.error,style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.error)
    }
}
