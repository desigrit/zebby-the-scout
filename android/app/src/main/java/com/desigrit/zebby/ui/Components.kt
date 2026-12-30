@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class,androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
package com.desigrit.zebby.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.work.WorkInfo
import com.desigrit.zebby.data.*
import kotlinx.coroutines.delay
import java.time.LocalDate
import java.time.format.DateTimeFormatter

@Composable fun ActionIcon(icon:ImageVector,label:String,enabled:Boolean=true,onClick:()->Unit) {
    IconButton(onClick=onClick,enabled=enabled,modifier=Modifier.sizeIn(minWidth=48.dp,minHeight=48.dp)) { Icon(icon,label,Modifier.size(22.dp)) }
}
@Composable fun SmallLabel(text:String,modifier:Modifier=Modifier) { Text(text,modifier,style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant) }
@Composable fun Section(title:String,trailing:@Composable ()->Unit = {},content:@Composable ColumnScope.()->Unit) {
    Column(verticalArrangement=Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) { Text(title,Modifier.weight(1f),style=MaterialTheme.typography.titleMedium);trailing() }
        content()
    }
}
@Composable fun EmptyState(icon:ImageVector,title:String,description:String,action:String,onAction:()->Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal=32.dp,vertical=48.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(16.dp)) {
        Icon(icon,null,Modifier.size(40.dp),tint=MaterialTheme.colorScheme.primary)
        Text(title,style=MaterialTheme.typography.headlineSmall)
        Text(description,style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
        FilledTonalButton(onClick=onAction) { Text(action) }
    }
}
@Composable fun ErrorBanner(text:String,onDismiss:()->Unit) {
    Surface(color=MaterialTheme.colorScheme.errorContainer,shape=MaterialTheme.shapes.medium) {
        Row(Modifier.fillMaxWidth().padding(start=16.dp,top=8.dp,bottom=8.dp,end=4.dp),verticalAlignment=Alignment.CenterVertically) {
            Text(text,Modifier.weight(1f),color=MaterialTheme.colorScheme.onErrorContainer,style=MaterialTheme.typography.bodyMedium)
            ActionIcon(Icons.Outlined.Close,"Dismiss error",onClick=onDismiss)
        }
    }
}
@Composable fun Disclosure(label:String,content:@Composable ()->Unit) {
    var expanded by remember { mutableStateOf(false) }
    Column { Row(Modifier.fillMaxWidth().clickable { expanded=!expanded }.heightIn(min=48.dp),verticalAlignment=Alignment.CenterVertically) {
        Icon(if(expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,null,Modifier.size(20.dp))
        Spacer(Modifier.width(8.dp));Text(label,style=MaterialTheme.typography.labelLarge)
    };if(expanded) content() }
}
@Composable fun Selector(label:String,value:String,options:List<Pair<String,String>>,enabled:Boolean=true,onSelect:(String)->Unit) {
    var expanded by remember { mutableStateOf(false) }
    Column(verticalArrangement=Arrangement.spacedBy(4.dp)) {
        SmallLabel(label)
        ExposedDropdownMenuBox(expanded=expanded,onExpandedChange={ if(enabled) expanded=it }) {
            OutlinedTextField(value=value,onValueChange={},readOnly=true,enabled=enabled,singleLine=true,
                modifier=Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable),trailingIcon={ ExposedDropdownMenuDefaults.TrailingIcon(expanded) })
            ExposedDropdownMenu(expanded=expanded,onDismissRequest={ expanded=false }) {
                options.forEach { (key,title) -> DropdownMenuItem(text={ Text(title) },onClick={ expanded=false;onSelect(key) }) }
            }
        }
    }
}
@Composable fun StatusPicker(job: Job, enabled: Boolean, onSelect: (Job) -> Unit) {
    var open by remember(job.id, enabled) { mutableStateOf(false) }
    ExposedDropdownMenuBox(expanded = open, onExpandedChange = {
        if (enabled) { open = it }
    }) {
        OutlinedTextField(value = job.statusLabel, onValueChange = {}, readOnly = true, enabled = enabled,
            label = { Text("Status") }, modifier = Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable, enabled),
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) })
        ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            StatusChoices(job) { open = false; onSelect(it) }
        }
    }
}

@Composable internal fun StageIcon(status: JobStatus) {
    val icon = when (status) {
        JobStatus.Applied -> Icons.Outlined.Adjust
        JobStatus.HeardBack -> Icons.Outlined.ChatBubbleOutline
        JobStatus.Interview -> Icons.Outlined.EventAvailable
        JobStatus.Rejected -> Icons.Outlined.RemoveCircleOutline
        JobStatus.Declined -> Icons.Outlined.Block
        JobStatus.Offer -> Icons.Outlined.StarOutline
    }
    Icon(icon, null, Modifier.size(16.dp), tint = statusColor(status))
}

@Composable internal fun StatusChoices(job: Job, onSelect: (Job) -> Unit) {
    var interviews by remember(job.id) { mutableStateOf(false) }
    var stages by remember(job.id) { mutableStateOf(false) }
    fun choose(status: JobStatus, stage: RejectionStage? = null) = onSelect(job.withStatus(status, stage))
    if(interviews) {
        DropdownMenuItem(text={Text("Interview scheduled")},leadingIcon={Icon(Icons.Outlined.ArrowBack,"Back to statuses")},onClick={interviews=false})
        val custom = job.customInterviewType
        var editing by remember(job.id) { mutableStateOf(false) }
        InterviewType.entries.filter { it != InterviewType.Custom || custom.isNotBlank() }.forEach { type ->
            DropdownMenuItem(text={Text(if (type == InterviewType.Custom) custom else type.label, maxLines=2, overflow=androidx.compose.ui.text.style.TextOverflow.Ellipsis)},onClick={onSelect(job.withStatus(JobStatus.Interview,interview=type))},
                trailingIcon={if(job.interviewType==type) Icon(Icons.Outlined.Check,"Selected")})
        }
        DropdownMenuItem(text={Text("Type unspecified")},onClick={choose(JobStatus.Interview)})
        DropdownMenuItem(text = { Text(if (custom.isEmpty()) "Add custom type" else "Edit custom type",
            color = MaterialTheme.colorScheme.primary) }, onClick = { editing = true })
        if (editing) {
            var name by remember(job.id) { mutableStateOf(custom) }
            fun save(label: String) {
                editing = false
                onSelect(job.withCustomInterviewType(label))
            }
            AlertDialog(onDismissRequest = { editing = false }, title = { Text("Interview type") },
                text = {
                    Column {
                        OutlinedTextField(name, { if (it.length <= 60 && '\n' !in it && '\r' !in it) name = it },
                            singleLine = true, label = { Text("Name") })
                        if (custom.isNotEmpty()) TextButton(onClick = { save("") }) {
                            Text("Delete custom type", color = MaterialTheme.colorScheme.error)
                        }
                    }
                }, confirmButton = { TextButton(enabled = name.isNotBlank(), onClick = { save(name) }) { Text("Save") } },
                dismissButton = { TextButton(onClick = { editing = false }) { Text("Cancel") } })
        }
    } else if (stages) {
        DropdownMenuItem(text = { Text("Rejected") }, leadingIcon = { Icon(Icons.Outlined.ArrowBack, "Back to statuses") },
            onClick = { stages = false })
        RejectionStage.entries.forEach { stage ->
            DropdownMenuItem(text = { Text(stage.label) }, onClick = { choose(JobStatus.Rejected, stage) },
                trailingIcon = { if (job.rejectionStage == stage) Icon(Icons.Outlined.Check, "Selected") })
        }
        DropdownMenuItem(text = { Text("Stage unspecified") }, onClick = { choose(JobStatus.Rejected) },
            trailingIcon = { if (job.status == JobStatus.Rejected && job.rejectionStage == null) Icon(Icons.Outlined.Check, "Selected") })
    } else JobStatus.entries.forEach { status ->
        DropdownMenuItem(text = { Text(status.label) }, leadingIcon = { StageIcon(status) },
            onClick = { if (status == JobStatus.Rejected) stages = true else if(status==JobStatus.Interview) interviews=true else choose(status) },
            trailingIcon = {
                if (status == JobStatus.Rejected || status==JobStatus.Interview) Icon(Icons.Outlined.ChevronRight, "Choose stage")
                else if (status == job.status) Icon(Icons.Outlined.Check, "Selected")
            })
    }
}

@Composable fun LocationEditor(value:String,recents:List<String>,enabled:Boolean,onChange:(String)->Unit) {
    var adding by remember { mutableStateOf(false) };var text by remember { mutableStateOf("") }
    val items=locations(value)
    Column(verticalArrangement=Arrangement.spacedBy(8.dp)) {
        SmallLabel("Locations")
        FlowRow(horizontalArrangement=Arrangement.spacedBy(8.dp),verticalArrangement=Arrangement.spacedBy(4.dp)) {
            items.forEach { location -> InputChip(selected=false,enabled=enabled,onClick={},label={ Text(location) },trailingIcon={
                ActionIcon(Icons.Outlined.Close,"Remove $location",enabled) { onChange(items.filterNot { it==location }.joinToString("; ")) }
            }) }
            AssistChip(enabled=enabled,onClick={ adding=true },label={ Text("Add location") },leadingIcon={ Icon(Icons.Outlined.Add,null,Modifier.size(18.dp)) },modifier=Modifier.heightIn(min=48.dp))
        }
    }
    if(adding) {
        fun add(location:String) { if(location.isNotBlank()) { onChange((items+location.trim()).distinctBy(String::lowercase).joinToString("; "));text="" } }
        AlertDialog(onDismissRequest={ adding=false },title={ Text("Add locations") },text={ Column(verticalArrangement=Arrangement.spacedBy(12.dp)) {
            OutlinedTextField(value=text,onValueChange={text=it},label={ Text("City or region") },singleLine=true,keyboardOptions=KeyboardOptions(imeAction=ImeAction.Done),keyboardActions=KeyboardActions(onDone={ add(text) }))
            val filtered=recents.filter { it !in items && it.contains(text,true) }.take(5)
            if(filtered.isNotEmpty()) { SmallLabel("Recents");filtered.forEach { place -> TextButton(onClick={add(place)},Modifier.fillMaxWidth()) { Text(place,Modifier.fillMaxWidth()) } } }
        } },confirmButton={ TextButton(onClick={add(text)},enabled=text.isNotBlank()) {Text("Add")} },dismissButton={TextButton(onClick={adding=false}) {Text("Done")}})
    }
}
@Composable fun Match(score:Int?,onRefresh:(()->Unit)?=null) {
    Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(10.dp)) {
        if(score!=null) {
            Text("$score%",style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.SemiBold)
            LinearProgressIndicator(progress={score/100f},modifier=Modifier.width(44.dp).height(4.dp),color=if(score>=75) MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.primary,trackColor=MaterialTheme.colorScheme.outlineVariant,drawStopIndicator={})
        } else { Surface(color=MaterialTheme.colorScheme.primaryContainer,shape=MaterialTheme.shapes.small) { Text("Not analyzed",Modifier.padding(horizontal=8.dp,vertical=4.dp),style=MaterialTheme.typography.labelSmall,color=MaterialTheme.colorScheme.onPrimaryContainer) } }
        if(onRefresh!=null) ActionIcon(Icons.Outlined.Refresh,"Analyze match",onClick=onRefresh)
    }
}
fun shortDate(date:String):String=runCatching { LocalDate.parse(date).format(DateTimeFormatter.ofPattern("MMM d")) }.getOrDefault(date)
@Composable fun statusColor(status:JobStatus):Color = when(status) {
    JobStatus.Applied -> MaterialTheme.colorScheme.onSurfaceVariant
    JobStatus.HeardBack -> if(MaterialTheme.colorScheme.surface.luminance()<0.5f) Color(0xFFF0D7A7) else Color(0xFF855D1E)
    JobStatus.Interview -> MaterialTheme.colorScheme.tertiary
    JobStatus.Rejected -> MaterialTheme.colorScheme.error
    JobStatus.Declined -> if(MaterialTheme.colorScheme.surface.luminance()<0.5f) Color(0xFFCEB8F1) else Color(0xFF765295)
    JobStatus.Offer -> if(MaterialTheme.colorScheme.surface.luminance()<0.5f) Color(0xFFA7CEFF) else Color(0xFF2868AA)
}
@Composable fun RunStatus(run:WorkInfo,onCancel:()->Unit) {
    var elapsed by remember { mutableLongStateOf(0) }
    val started=run.progress.getLong("started",System.currentTimeMillis())
    LaunchedEffect(started) { while(true) { elapsed=((System.currentTimeMillis()-started)/1000).coerceAtLeast(0);delay(1000) } }
    Row(Modifier.fillMaxWidth().heightIn(min=48.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)) {
        CircularProgressIndicator(Modifier.size(16.dp),strokeWidth=2.dp)
        SmallLabel("${elapsed/60}:${(elapsed%60).toString().padStart(2,'0')} ·")
        AnimatedContent(targetState=run.progress.getString("stage") ?: "Queued",modifier=Modifier.weight(1f),transitionSpec={ (slideInVertically { -it }+fadeIn()) togetherWith (slideOutVertically { it }+fadeOut()) },label="Analysis stage") { SmallLabel(it) }
        ActionIcon(Icons.Outlined.Close,"Cancel analysis",onClick=onCancel)
    }
}
