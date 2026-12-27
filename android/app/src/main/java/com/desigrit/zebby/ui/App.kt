@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
package com.desigrit.zebby.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.SyncProblem
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.desigrit.zebby.R
import com.desigrit.zebby.ZebbyViewModel
import com.desigrit.zebby.data.Job
import androidx.compose.runtime.saveable.rememberSaveableStateHolder

@Composable fun ZebbyRoot(vm:ZebbyViewModel,sharedText:String?=null) {
    val state by vm.state.collectAsStateWithLifecycle()
    val sync=remember(state.version) { if(state.hasDatabase) vm.app.sync.info() else null }
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var showSync by remember { mutableStateOf(false) }
    var selected by rememberSaveable { mutableStateOf("") }
    var drawer by rememberSaveable { mutableStateOf(false) }
    var editor by rememberSaveable { mutableStateOf<String?>(null) }
    var dirty by remember { mutableStateOf(false) }
    var leave by remember { mutableStateOf<(() -> Unit)?>(null) }
    var buy by remember { mutableStateOf(false) }
    var buyPack by remember { mutableStateOf("starter") }
    var consumedShare by rememberSaveable { mutableStateOf<String?>(null) }
    val snackbar=remember { SnackbarHostState() }
    val pages = rememberSaveableStateHolder()
    var searching by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var addingBoard by rememberSaveable { mutableStateOf(false) }
    fun clearSearch() { searching = false; query = "" }
    fun navigate(action:()->Unit) { if(dirty) leave=action else action() }
    fun close() { editor=null;selected="";drawer=false;dirty=false }
    fun switch(destination: Int) = navigate {
        snackbar.currentSnackbarData?.dismiss()
        tab = destination
        clearSearch()
        close()
    }
    fun create() { val summary=runCatching { vm.app.store.lastSummary() }.getOrDefault("");editor=Job.fresh(tab==0,summary).toJson();selected="" }
    LaunchedEffect(sharedText,state.hasDatabase) { if(state.hasDatabase && !sharedText.isNullOrBlank() && consumedShare!=sharedText) {
        consumedShare=sharedText;clearSearch();close();tab=0;editor=Job.fresh(true).with("listing_url",Regex("https?://\\S+").find(sharedText)?.value.orEmpty()).let { if(it["listing_url"].isBlank()) it.with("description",sharedText) else it }.toJson()
    } }
    LaunchedEffect(Unit) { vm.notices.collect { snackbar.showSnackbar(it,duration=SnackbarDuration.Short) } }
    BackHandler(enabled=editor!=null || selected.isNotBlank()) { navigate(::close) }
    BackHandler(enabled=searching && editor==null && selected.isBlank()) { clearSearch() }
    ZebbyTheme(vm.app.preferences["appearance"], vm.app.preferences["palette"]) {
        Surface(Modifier.fillMaxSize()) {
            BoxWithConstraints {
                val expanded=maxWidth>=840.dp
                fun openRecord(id: String) { selected = id; drawer = !expanded }
                fun applied(job: Job) { clearSearch(); tab = 1; editor = null; dirty = false; openRecord(job.id) }
                // Keep an active editor in its sheet if the window is resized.
                if (selected.isNotBlank() && !expanded && !drawer) LaunchedEffect(selected) { drawer = true }
                val overlay = drawer && selected.isNotBlank() && editor == null
                val editing = editor?.let(Job::fromJson)
                val application = editing?.takeUnless { it.plan }
                val tabs = destinations
                val icons = DockIcons.entries
                val measurer=rememberTextMeasurer()
                val railLabelWidth = with(LocalDensity.current) { 86.dp.roundToPx() }
                val compact = expanded && measurer.measure(tabs[1], style = MaterialTheme.typography.labelMedium,
                    softWrap = false).size.width > railLabelWidth
                Row {
                    if(expanded) NavigationRail(modifier = Modifier.widthIn(min = 96.dp),
                        containerColor=MaterialTheme.colorScheme.surfaceContainerLow,header={
                        Image(painterResource(R.drawable.zebby),"Zebby",Modifier.padding(vertical=16.dp).size(40.dp))
                    }) {
                        tabs.forEachIndexed { i, name ->
                            NavigationRailItem(selected = tab == i, onClick = { switch(i) },
                                modifier = Modifier.semantics { contentDescription = name },
                                icon = { Icon(icons[i], null) },
                                label = { Text(if (i == 1 && compact) "Applied" else name,
                                    Modifier.clearAndSetSemantics { }, style = MaterialTheme.typography.labelMedium, maxLines = 1) },
                                alwaysShowLabel = true)
                        }
                    }
                    Scaffold(modifier=Modifier.weight(1f),containerColor=MaterialTheme.colorScheme.background,
                        topBar = {
                            val back = editing?.plan == true || (selected.isNotBlank() && !overlay)
                            val title = when {
                                !state.hasDatabase && tab < 3 -> "Zebby"
                                editing?.plan == true -> "Plan"
                                else -> tabs[tab]
                            }
                            MobileHeader(tab, title, back, expanded, state.hasDatabase && tab < 3 && !back, state.busy,
                                searching && !back, query, { if (it) searching = true else clearSearch() },
                                { query = it }, { navigate(::close) },
                                { if (tab == 2) addingBoard = true else create() }) {
                                CreditCompact(vm) { buyPack = "starter"; buy = true }
                            }
                        },
                        bottomBar = { if (!expanded) MobileDock(tab, ::switch) },
                        snackbarHost = { SnackbarHost(snackbar) }
                    ) { insets ->
                        Column(Modifier.padding(insets).consumeWindowInsets(insets).imePadding().fillMaxSize()) {
                            if(state.error.isNotBlank()) Box(Modifier.padding(horizontal=20.dp,vertical=8.dp)) { ErrorBanner(state.error,vm::clearError) }
                            if(tab!=3 && sync!=null && (sync.conflict!=null || sync.error.isNotBlank())) {
                                TextButton(onClick={navigate {showSync=true;clearSearch();tab=3;close()}},modifier=Modifier.padding(horizontal=14.dp)) {
                                    Icon(Icons.Outlined.SyncProblem,null,Modifier.size(18.dp))
                                    Spacer(Modifier.width(8.dp))
                                    Text(if(sync.conflict!=null) "Resolve sync conflict in Settings" else "Review sync in Settings")
                                }
                            }
                            Box(Modifier.fillMaxSize(),contentAlignment=Alignment.TopCenter) {
                            val contentWidth=if(tab>=2 && editing==null) 840.dp else if(tab==0 && editing==null) 840.dp else 1240.dp
                            Box(Modifier.widthIn(max=contentWidth).fillMaxSize()) {
                            when {
                                state.loading -> Box(Modifier.fillMaxSize(),contentAlignment=Alignment.Center) { CircularProgressIndicator() }
                                !state.hasDatabase && tab<3 -> WelcomeScreen(vm,state)
                                editing?.plan == true -> JobEditor(vm,editing,state,wide=expanded,onDirty={dirty=it},onSaved={editor=it.toJson();dirty=false},onApplied=::applied,onClose={close()})
                                tab==0 -> pages.SaveableStateProvider("plans") {
                                    PlansScreen(state, vm, query, ::clearSearch, onSelect={ if (expanded) editor=it.toJson() else openRecord(it.id) }, onNew=::create)
                                }
                                tab==1 -> pages.SaveableStateProvider("applications") {
                                    ApplicationsScreen(state, vm, if (overlay) "" else selected, expanded, query, ::clearSearch,
                                        onSelect=::openRecord, onEdit={editor=it.toJson()}, onNew=::create, onClose={selected=""})
                                }
                                tab==2 -> BoardsScreen(vm, state, query, ::clearSearch, addingBoard, { addingBoard=false }) { board,posting ->
                                    clearSearch();tab=0
                                    editor=Job.fresh(true,vm.app.store.lastSummary()).with("listing_url",posting.url)
                                        .with("company",board.company).with("title",posting.title)
                                        .with("team",posting.department).with("locations",posting.location).toJson()
                                }
                                else -> SettingsScreen(vm,state,showSync=showSync,onSyncShown={showSync=false},onBuy={buyPack="starter";buy=true},onBuyPremium={buyPack="regular";buy=true})
                            }
                            }
                            }
                        }
                    }
                }
                if (application != null) {
                    fun closeEditor() { editor = null; dirty = false }
                    FocusWindow(if (state.applications.any { it.id == application.id }) "Edit application" else "Add application",
                        dirty, ::closeEditor) {
                        if (state.error.isNotBlank()) Box(Modifier.padding(horizontal = 22.dp)) { ErrorBanner(state.error, vm::clearError) }
                        JobEditor(vm, application, state, wide = expanded, onDirty = { dirty = it },
                            onSaved = { editor = it.toJson(); dirty = false }, onApplied = ::applied, onClose = ::closeEditor, inDrawer = true)
                    }
                }
                if (overlay) {
                    val records = if (tab == 0) state.plans else state.applications
                    records.firstOrNull { it.id == selected }?.let { job ->
                        JobDrawer(job, state, vm, ::applied, ::close) { editor = job.toJson() }
                    }
                }
            }
        }
        if(leave!=null) AlertDialog(onDismissRequest={leave=null},title={Text("Discard your changes?")},text={Text("Your saved version will be kept.")},confirmButton={TextButton(onClick={val action=leave;leave=null;dirty=false;action?.invoke()}){Text("Discard")}},dismissButton={TextButton(onClick={leave=null}){Text("Keep editing")}})
        if(buy) CreditsSheet(vm,onDismiss={buy=false;buyPack="starter"},initialPack=buyPack)
    }
}
