@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class,androidx.compose.material3.ExperimentalMaterial3Api::class)
package com.desigrit.zebby.ui

import android.content.Intent
import androidx.core.content.FileProvider
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.desigrit.zebby.UiState
import com.desigrit.zebby.ZebbyViewModel
import com.desigrit.zebby.data.*
import java.io.File
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal data class PlanGroup(val title: String?, val jobs: List<Job>)

internal fun planGroups(rows: List<Job>, today: LocalDate, zone: ZoneId): List<PlanGroup> {
    val recent = today.minusDays(7)
    val grouped = rows.groupBy { job ->
        val stamp = job["updated_at"].ifBlank { job["created_at"] }
        val day = runCatching { Instant.parse(stamp).atZone(zone).toLocalDate() }
            .getOrElse { runCatching { LocalDate.parse(stamp.take(10)) }.getOrNull() }
        when {
            day == null || day < recent -> 2
            day >= today -> 0
            else -> 1
        }
    }
    return listOf("Today", "Last 7 days", "Older").mapIndexedNotNull { index, name ->
        grouped[index]?.let { PlanGroup(if (index == 2 && grouped.size == 1) null else name, it) }
    }
}

@Composable private fun localDay(): LocalDate {
    val day by produceState(LocalDate.now()) {
        while (true) {
            value = LocalDate.now()
            kotlinx.coroutines.delay(60000)
        }
    }
    return day
}

@Composable internal fun BriefHeading(title: String, detail: String = "") {
    Row(Modifier.fillMaxWidth().heightIn(min = 40.dp).padding(top = 5.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, Modifier.semantics { heading() }, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        HorizontalDivider(Modifier.weight(1f), color = MaterialTheme.colorScheme.outlineVariant)
        if (detail.isNotBlank()) SmallLabel(detail)
    }
}

@Composable internal fun EmployerLine(company: String, detail: String? = null, score: Int? = null) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (company.isNotBlank()) EmployerMark(company)
        Text(company.ifBlank { "No company" }, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (score != null || !detail.isNullOrBlank()) {
            Box(Modifier.size(3.dp).background(MaterialTheme.colorScheme.outline, CircleShape))
            Text(detail ?: "$score%", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = if (score == null) Modifier else Modifier.clearAndSetSemantics { contentDescription = "$score% match" })
        }
    }
}

@Composable internal fun RoleHeading(title: String) {
    Text(title, style = MaterialTheme.typography.titleSmall.copy(fontSize = 15.sp, lineHeight = 19.sp,
        letterSpacing = (-.2).sp, fontWeight = FontWeight.SemiBold), maxLines = 2, overflow = TextOverflow.Ellipsis)
}

@Composable private fun RoleText(job: Job, modifier: Modifier = Modifier) {
    Column(modifier.padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        RoleHeading(job.title)
        EmployerLine(job.company, score = if (job.plan) null else job.score)
    }
}

@Composable fun PlansScreen(state: UiState, vm: ZebbyViewModel, query: String, clear: () -> Unit,
    onSelect: (Job) -> Unit, onNew: () -> Unit) {
    val day = localDay()
    val zone = ZoneId.systemDefault()
    val groups = remember(state.plans, query, day, zone) {
        planGroups(state.plans.filter { "${it.title} ${it.company}".contains(query.trim(), true) }, day, zone)
    }
    if (state.plans.isEmpty()) {
        EmptyState(Icons.Outlined.ManageSearch, "Make your next move", "Save a job, shape your resume, and keep the details together.", "Create a plan", onNew)
        return
    }
    val scroll = rememberLazyListState()
    LaunchedEffect(query) { if (query.isNotEmpty()) scroll.scrollToItem(0) }
    LazyColumn(Modifier.fillMaxSize(), state = scroll, contentPadding = PaddingValues(horizontal = 20.dp, vertical = 6.dp)) {
        groups.forEach { group ->
            if (group.title != null) item(key = "date:" + group.title) {
                BriefHeading(group.title, if (group.title == "Today") day.format(DateTimeFormatter.ofPattern("EEE, MMM d")) else "")
            }
            items(group.jobs, key = { it.id }) { job ->
                Row(Modifier.fillMaxWidth().clickable { onSelect(job) }.heightIn(min = 66.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    RoleText(job, Modifier.weight(1f))
                    val score = job.score
                    if (vm.active(job) != null) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    else if (score == null) SmallLabel("Draft")
                    else Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        Text("$score%", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                        Box(Modifier.size(30.dp, 3.dp).clip(CircleShape).background(MaterialTheme.colorScheme.outlineVariant)) {
                            Box(Modifier.fillMaxHeight().fillMaxWidth(score / 100f).background(MaterialTheme.colorScheme.tertiary))
                        }
                    }
                }
            }
        }
        if (groups.isEmpty()) item { EmptyState(Icons.Outlined.SearchOff, "No plans found", "Try a different role or company.", "Clear search", clear) }
    }
}

@Composable private fun QuickStatus(job: Job, enabled: Boolean, save: (Job) -> Unit) {
    var show by remember(job.id, enabled) { mutableStateOf(false) }
    val label = when (job.status) {
        JobStatus.Interview -> when (job.interviewType) {
            null -> "Interview"
            InterviewType.Recruiter -> "Recruiter"
            else -> job.interviewType!!.label
        }
        JobStatus.Offer -> "Offer"
        else -> job.status.label
    }
    Box {
        Row(Modifier.widthIn(max = 146.dp).clickable(enabled, role = Role.Button) { show = true }
            .semantics { contentDescription = "Change status for ${job.title} at ${job.company}"; stateDescription = job.statusLabel }
            .heightIn(min = 48.dp).padding(start = 4.dp), horizontalArrangement = Arrangement.spacedBy(5.dp),
            verticalAlignment = Alignment.CenterVertically) {
            StageIcon(job.status)
            Text(label, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.labelMedium,
                color = statusColor(job.status), maxLines = 2, overflow = TextOverflow.Ellipsis)
            Icon(Icons.Outlined.KeyboardArrowDown, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        DropdownMenu(expanded = show, onDismissRequest = { show = false },
            shape = RoundedCornerShape(16.dp), containerColor = MaterialTheme.colorScheme.surfaceContainerHigh) {
            StatusChoices(job) { show = false; if (it.statusLabel != job.statusLabel) save(it) }
        }
    }
}

internal fun applicationRows(rows: List<Job>, query: String, status: String, company: String?, order: Int): List<Job> {
    val matches = rows.filter { job ->
        (company == null || job.company == company) && (status.isBlank() || job.status.label == status) &&
            "${job.title} ${job.company} ${job["team"]}".contains(query.trim(), true)
    }
    return when (order) {
        1 -> matches.sortedByDescending { it.score ?: -1 }
        2 -> matches.sortedBy { it.company.lowercase() }
        else -> matches
    }
}

@Composable fun ApplicationsScreen(state: UiState, vm: ZebbyViewModel, selected: String, wide: Boolean,
    query: String, clear: () -> Unit, onSelect: (String) -> Unit, onEdit: (Job) -> Unit, onNew: () -> Unit, onClose: () -> Unit) {
    var company by rememberSaveable { mutableStateOf<String?>(null) }
    var status by rememberSaveable { mutableStateOf("") }
    var order by rememberSaveable { mutableIntStateOf(0) }
    var filter by remember { mutableStateOf(false) }
    var sorting by remember { mutableStateOf(false) }
    var celebrate by remember { mutableStateOf(false) }
    val scroll = rememberLazyListState()
    val current = state.applications.firstOrNull { it.id == selected }
    if (!wide && current != null) { JobDetail(current, vm, onEdit, onClose); return }
    if (state.applications.isEmpty()) {
        EmptyState(Icons.Outlined.WorkOutline, "Every application, in one place", "Keep the role, resume, notes and next steps close.", "Add an application", onNew)
        return
    }
    val rows = remember(state.applications, query, company, status, order) {
        applicationRows(state.applications, query, status, company, order)
    }
    val filters = listOfNotNull(company?.ifBlank { "No company" }, status.ifBlank { null })
    val orders = listOf("Most recent", "Highest match", "Company")
    val scope = rememberCoroutineScope()
    fun reset() { company = null; status = ""; clear(); scope.launch { scroll.scrollToItem(0) } }
    LaunchedEffect(query) { if (query.isNotBlank()) scroll.scrollToItem(0) }
    Box {
        Row(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.weight(1f), state = scroll, contentPadding = PaddingValues(horizontal = 20.dp, vertical = 6.dp)) {
                if (query.isBlank()) item(key = "trend") { ActivityChart(state.applications) }
                item(key = "sort") {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween) {
                        Box {
                            Row(Modifier.heightIn(min = 48.dp).clickable { sorting = true },
                                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(orders[order], style = MaterialTheme.typography.labelLarge)
                                Icon(Icons.Outlined.KeyboardArrowDown, null, Modifier.size(16.dp))
                            }
                            DropdownMenu(sorting, { sorting = false }) {
                                orders.forEachIndexed { i, name ->
                                    DropdownMenuItem(text = { Text(name) }, onClick = { order = i; sorting = false; scope.launch { scroll.scrollToItem(0) } },
                                        trailingIcon = { if (i == order) Icon(Icons.Outlined.Check, null) })
                                }
                            }
                        }
                        TextButton(onClick = { filter = true }, contentPadding = PaddingValues(horizontal = 2.dp)) {
                            Icon(Icons.Outlined.Tune, null, Modifier.size(16.dp))
                            Spacer(Modifier.width(5.dp))
                            Text(if (filters.isEmpty()) "Filter" else "Filter (${filters.size})")
                        }
                    }
                    if (filters.isNotEmpty()) TextButton(onClick = ::reset) {
                        Text(filters.joinToString(" · ") + " · " + rows.size, Modifier.weight(1f, fill = false), maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Icon(Icons.Outlined.Close, "Clear filters", Modifier.size(17.dp))
                    }
                }
                itemsIndexed(rows, key = { _, it -> it.id }) { index, job ->
                    if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    Row(Modifier.fillMaxWidth().background(if (job.id == selected) MaterialTheme.colorScheme.primaryContainer else Color.Transparent)
                        .heightIn(min = 63.dp), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RoleText(job, Modifier.weight(1f).clickable { onSelect(job.id) }.heightIn(min = 54.dp))
                        if (wide && current == null) {
                            SmallLabel(job["locations"], Modifier.widthIn(max = 170.dp))
                            SmallLabel(shortDate(job["applied_date"]), Modifier.width(75.dp))
                        }
                        if (vm.active(job) != null) CircularProgressIndicator(Modifier.size(17.dp), strokeWidth = 2.dp)
                        else QuickStatus(job, true) { next ->
                            vm.updateStatus(next) { if (next.status == JobStatus.Offer && job.status != JobStatus.Offer) celebrate = true }
                        }
                    }
                }
                if (rows.isEmpty()) item { EmptyState(Icons.Outlined.SearchOff, "No matching applications", "Try another company, status or search.", "Clear filters", ::reset) }
            }
            if (wide && current != null) { VerticalDivider(); Box(Modifier.weight(1f)) { JobDetail(current, vm, onEdit, onClose) } }
        }
        if (celebrate) OfferCelebration { celebrate = false }
    }
    if (filter) {
        val names = remember(state.applications) { state.applications.map { it.company }.distinct().sortedBy { it.lowercase() } }
        ModalBottomSheet(onDismissRequest = { filter = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 22.dp).padding(bottom = 24.dp)) {
                Text("Filter applications", style = MaterialTheme.typography.titleLarge)
                ChoiceRow("Status", status.ifBlank { "All statuses" }, listOf("" to "All statuses") + JobStatus.entries.map { it.label to it.label }) { status = it }
                ChoiceRow("Company", company?.ifBlank { "No company" } ?: "All companies",
                    listOf("-1" to "All companies") + names.mapIndexed { i, name -> i.toString() to name.ifBlank { "No company" } }) { company = names.getOrNull(it.toInt()) }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(onClick = { company = null; status = "" }) { Text("Clear filters") }
                    Button(onClick = { scope.launch { scroll.scrollToItem(0) }; filter = false }) { Text("Show ${rows.size}") }
                }
            }
        }
    }
}

internal data class ActivityDay(val date: LocalDate, val counts: List<Int>) {
    val total = counts.sum()
}

internal fun activityDays(jobs: List<Job>, today: LocalDate): List<ActivityDay> {
    val grouped = jobs.groupBy { it["applied_date"] }
    return (29 downTo 0).map { age ->
        val day = today.minusDays(age.toLong())
        val counts = grouped[day.toString()].orEmpty().groupingBy { it.status }.eachCount()
        ActivityDay(day, JobStatus.entries.map { counts[it] ?: 0 })
    }
}

@Composable private fun Histogram(days: List<ActivityDay>, expanded: Boolean) {
    val colors = JobStatus.entries.map { statusColor(it) }
    val max = days.maxOf { it.total }.coerceAtLeast(1)
    val accent = MaterialTheme.colorScheme.primary
    val muted = MaterialTheme.colorScheme.outlineVariant
    Canvas(Modifier.fillMaxWidth().height(if (expanded) 105.dp else 31.dp)) {
        val slot = size.width / days.size
        val w = (slot - 3.dp.toPx()).coerceAtLeast(1f)
        days.forEachIndexed { i, day ->
            val left = i * slot + (slot - w) / 2
            val h = if (day.total == 0) 2.dp.toPx() else size.height * day.total / max
            if (day.total == 0 || !expanded) {
                val color = if (day.total == 0) muted else accent.copy(alpha = if (i >= 23) .9f else .52f)
                drawRoundRect(color, Offset(left, size.height - h), Size(w, h), cornerRadius = CornerRadius(2.dp.toPx()))
            } else {
                var bottom = size.height
                day.counts.forEachIndexed { status, count ->
                    val block = size.height * count / max
                    bottom -= block
                    if (count > 0) drawRect(colors[status], Offset(left, bottom), Size(w, block))
                }
            }
        }
    }
}

@Composable fun ActivityChart(jobs: List<Job>) {
    val today = localDay()
    val days = remember(jobs, today) { activityDays(jobs, today) }
    val total = days.sumOf { it.total }
    val interviews = days.sumOf { it.counts[JobStatus.Interview.ordinal] }
    val replies = days.sumOf { day -> listOf(JobStatus.HeardBack, JobStatus.Interview, JobStatus.Offer).sumOf { day.counts[it.ordinal] } }
    var details by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().clickable(onClickLabel = "View activity") { details = true }.padding(top = 5.dp, bottom = 14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(4.dp)) {
            listOf(total to "sent", replies to (if (replies == 1) "reply" else "replies"),
                interviews to (if (interviews == 1) "interview" else "interviews")).forEach { (n, label) ->
                Row(Modifier.padding(end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(n.toString(), fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    SmallLabel(" $label")
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                SmallLabel("30 days")
                Icon(Icons.Outlined.NorthEast, null, Modifier.size(15.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Histogram(days, false)
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    if (details) ModalBottomSheet(onDismissRequest = { details = false },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(horizontal = 22.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(15.dp)) {
            item {
                Text("Application activity", style = MaterialTheme.typography.titleLarge)
                SmallLabel("${jobs.size} total · $total in the last 30 days")
                Spacer(Modifier.height(20.dp))
                Histogram(days, true)
                Row(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    SmallLabel(shortDate(days.first().date.toString()))
                    SmallLabel("Today")
                }
            }
            item {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    JobStatus.entries.forEach { status ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            StageIcon(status)
                            SmallLabel(" ${status.label}")
                        }
                    }
                }
            }
            items(days.asReversed()) { day ->
                Row {
                    Text(shortDate(day.date.toString()), Modifier.widthIn(min = 70.dp), style = MaterialTheme.typography.labelLarge)
                    SmallLabel(day.counts.mapIndexedNotNull { i, count ->
                        if (count > 0) "${JobStatus.entries[i].label}: $count" else null
                    }.joinToString(" · ").ifBlank { "No applications" })
                }
            }
        }
    }
}

@Composable fun JobDetail(job:Job,vm:ZebbyViewModel,onEdit:(Job)->Unit,onClose:()->Unit) {
    val state by vm.state.collectAsStateWithLifecycle()
    var deleting by remember { mutableStateOf(false) };var notes by remember { mutableStateOf<String?>(null) };var celebrate by remember {mutableStateOf(false)}
    val uri=LocalUriHandler.current;val context=LocalContext.current;val run=vm.active(job)
    Box {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),verticalArrangement=Arrangement.spacedBy(20.dp)) {
            Row(verticalAlignment=Alignment.Top) {
                Column(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(8.dp)) { Text(job.title,style=MaterialTheme.typography.headlineSmall);Text(job.company,style=MaterialTheme.typography.bodyLarge,color=MaterialTheme.colorScheme.onSurfaceVariant) }
                ActionIcon(Icons.Outlined.Edit,"Edit application",run==null) {onEdit(job)};ActionIcon(Icons.Outlined.Close,"Close application",onClick=onClose)
            }
            StatusPicker(job, enabled = run == null) { next ->
                vm.updateStatus(next) { if (next.status == JobStatus.Offer && job.status != JobStatus.Offer) celebrate = true }
            }
            Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=Alignment.CenterVertically) {
                Column { SmallLabel("Applied");Text(shortDate(job["applied_date"]).ifBlank { "Not dated" },style=MaterialTheme.typography.bodyLarge) }
                Match(job.score,if(run==null) ({vm.analyze(job)}) else null)
            }
            if(run!=null) RunStatus(run) {vm.cancel(job)}
            val failure=vm.latest(job)?.takeIf { it.state==androidx.work.WorkInfo.State.FAILED }?.outputData?.getString("error")
            var dismissedFailure by remember(job.id) {mutableStateOf("")}
            if(failure!=null && failure!=dismissedFailure) {
                ErrorBanner(failure) {dismissedFailure=failure}
                TextButton(onClick={dismissedFailure="";vm.analyze(job)},enabled=run==null) {Icon(Icons.Outlined.Refresh,null);Spacer(Modifier.width(8.dp));Text("Try again")}
            }
            if(job["match_notes"].isNotBlank()) Disclosure("Why this score") {Text(job["match_notes"],style=MaterialTheme.typography.bodyMedium)}
            HorizontalDivider()
            if(job["team"].isNotBlank()) Section("Team") {Text(job["team"],style=MaterialTheme.typography.bodyMedium)}
            if(job["locations"].isNotBlank()) Section("Locations") {FlowRow(horizontalArrangement=Arrangement.spacedBy(8.dp)) {locations(job["locations"]).forEach {AssistChip(onClick={},label={Text(it)})}}}
            if(job["listing_url"].startsWith("https://")) TextButton(onClick={uri.openUri(job["listing_url"])}) {Icon(Icons.Outlined.OpenInNew,null,Modifier.size(18.dp));Spacer(Modifier.width(8.dp));Text("View listing")}
            val resume=state.resumes.firstOrNull {it.id==job["resume_id"]}
            if(resume!=null) Section("Resume") {OutlinedButton(onClick={vm.action {
                val folder=File(context.cacheDir,"exports").apply {mkdirs()};val file=File(folder,resume.name.replace(Regex("[^a-zA-Z0-9._ -]"),"_"));file.writeBytes(vm.app.store.resumeBytes(resume.id))
                val content=FileProvider.getUriForFile(context,context.packageName+".files",file)
                withContext(Dispatchers.Main) {context.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(content,resume.mime.ifBlank {"application/octet-stream"}).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))}
            }}) {Icon(Icons.Outlined.Description,null);Spacer(Modifier.width(8.dp));Text(resume.name,maxLines=2,overflow=TextOverflow.Ellipsis)}}
            Section("Notes",trailing={ActionIcon(Icons.Outlined.EditNote,"Edit notes",run==null) {notes=job["notes"]}}) {Text(job["notes"].ifBlank {"Add people, questions or next steps."},style=MaterialTheme.typography.bodyMedium,color=if(job["notes"].isBlank()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)}
            if(job.description.isNotBlank()) Section("Job description") {Text(job.description,style=MaterialTheme.typography.bodyMedium)}
            TextButton(enabled=run==null,onClick={deleting=true},colors=ButtonDefaults.textButtonColors(contentColor=MaterialTheme.colorScheme.error)) {Icon(Icons.Outlined.DeleteOutline,null);Spacer(Modifier.width(8.dp));Text("Delete application")}
        }
        if(celebrate) OfferCelebration {celebrate=false}
    }
    if(deleting) AlertDialog(onDismissRequest={deleting=false},title={Text("Delete this application?")},text={Text("${job.title} at ${job.company} will be removed from this database.")},confirmButton={TextButton(onClick={deleting=false;vm.delete(job,onClose)}){Text("Delete")}},dismissButton={TextButton(onClick={deleting=false}){Text("Cancel")}})
    if(notes!=null) AlertDialog(onDismissRequest={notes=null},title={Text("Notes")},text={OutlinedTextField(value=notes!!,onValueChange={notes=it},modifier=Modifier.fillMaxWidth().heightIn(min=160.dp,max=360.dp))},confirmButton={TextButton(onClick={vm.save(job.with("notes",notes!!));notes=null}){Text("Save")}},dismissButton={TextButton(onClick={notes=null}){Text("Cancel")}})
}
@Composable private fun OfferCelebration(onFinish:()->Unit) {
    val progress=remember {Animatable(0f)};val colors=listOf(MaterialTheme.colorScheme.primary,MaterialTheme.colorScheme.onSurface,MaterialTheme.colorScheme.surfaceContainerLowest,Color(0xFF3E85BD))
    LaunchedEffect(Unit) {if(android.animation.ValueAnimator.areAnimatorsEnabled()) progress.animateTo(1f,androidx.compose.animation.core.tween(3000)) else kotlinx.coroutines.delay(3000);onFinish()}
    Box(Modifier.fillMaxSize()) {
        if(android.animation.ValueAnimator.areAnimatorsEnabled()) Canvas(Modifier.fillMaxSize()) {repeat(48) {i -> val x=((i*73)%101)/100f*size.width;val y=((progress.value*1.3f+i%7*.08f)%1.3f-.2f)*size.height
            drawRect(colors[i%4],Offset(x,y),Size(5.dp.toPx(),(8+i%4).dp.toPx()))
            if(i%4==1) drawLine(colors[2],Offset(x,y+3.dp.toPx()),Offset(x+5.dp.toPx(),y+6.dp.toPx()),2.dp.toPx())
        } }
        Surface(Modifier.align(Alignment.TopCenter).padding(20.dp),shape=MaterialTheme.shapes.medium,color=MaterialTheme.colorScheme.primaryContainer) {Text("An offer. A very good next move!",Modifier.padding(16.dp),style=MaterialTheme.typography.titleSmall)}
    }
}
