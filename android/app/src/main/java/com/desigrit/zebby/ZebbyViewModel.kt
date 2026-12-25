package com.desigrit.zebby

import com.desigrit.zebby.network.*
import android.app.Application
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.work.*
import com.desigrit.zebby.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.CancellationException
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

data class Directory(val drive:String,val path:List<DriveItem>,val files:List<DriveItem>)
internal fun autoMatchOnSave(job:Job,provider:String,isNew:Boolean):Boolean =
    !job.plan && job.score==null && job["resume_id"].isNotBlank() && job.description.trim().length>=80 &&
        provider!="credits" && (isNew || provider=="chatgpt")

data class UiState(val plans:List<Job> = emptyList(),val applications:List<Job> = emptyList(),val resumes:List<Resume> = emptyList(),val recents:List<String> = emptyList(),
    val loading:Boolean=true,val busy:Boolean=false,val error:String="",val runs:List<WorkInfo> = emptyList(),val version:Int=0,val hasDatabase:Boolean=false,
    val connectingChat:Boolean=false)
class ZebbyViewModel(application:Application):AndroidViewModel(application) {
    val app=application as ZebbyApplication
    private val _state=MutableStateFlow(UiState());val state=_state.asStateFlow()
    val notices=MutableSharedFlow<String>(extraBufferCapacity=4)
    private val work=WorkManager.getInstance(app)
    val boardList=MutableStateFlow<List<Board>>(emptyList())
    val checks=MutableStateFlow<Map<String,String>>(emptyMap())
    private val checksInFlight=ConcurrentHashMap<String,kotlinx.coroutines.Job>()
    fun loadBoards() {
        viewModelScope.launch(Dispatchers.IO) {
            try { boardList.value=if(app.store.hasDatabase) app.boards.all() else emptyList() }
            catch(e:Exception) { boardList.value=emptyList();app.log("boards.read.failed",e);_state.update { it.copy(error="Unable to open Boards. Reconnect the matching file.") } }
        }
    }
    fun saveBoard(b:Board?,company:String,url:String,rule:String,done:()->Unit)=action {
        val next=app.boards.save(b,company,url,rule)
        app.employerLogos.afterSave(next.company)
        withContext(Dispatchers.Main) {
            done();loadBoards()
            if(next.last==0L) checkBoards(listOf(next))
        }
    }
    fun checkBoards(list:List<Board>) {
        val pending=list.filterNot { it.id in checks.value }
        if(pending.isEmpty()) return
        checks.update { it+pending.associate { b-> b.id to if(b.last==0L) "Indexing" else "Queued" } }
        viewModelScope.launch {
            for(board in pending) {
                if(board.id !in checks.value) continue
                val job=launch(Dispatchers.IO) {
                    try {
                        val reader=BoardReader(app,board) { message -> checks.update { it+(board.id to message) } }
                        val result=withTimeoutOrNull(360000) { reader.scan() } ?: error("Check timed out. Narrow the search and retry.")
                        kotlinx.coroutines.currentCoroutineContext().ensureActive()
                        app.boards.finish(board,result)
                        reader.acknowledge()
                    } catch(e:CancellationException) { throw e }
                    catch(e:Exception) {
                        app.log("boards.check.failed",e)
                        val safe=if(e is IllegalStateException || e is HttpFailure) e.message else null
                        runCatching { app.boards.finish(board,null,safe?.take(300) ?: "Couldn’t verify every page. Previous results kept.") }
                    } finally {
                        checks.update { it-board.id }
                        checksInFlight.remove(board.id)
                        loadBoards()
                    }
                }
                checksInFlight[board.id]=job
                job.join()
            }
        }
    }
    fun stopBoard(id:String) { checks.update { it-id };checksInFlight.remove(id)?.cancel() }
    val directory=MutableStateFlow<Directory?>(null)
    private val resumed=MutableStateFlow(false)
    fun setResumed(value:Boolean) { resumed.value=value }
    fun connectChat(previous:String,open:suspend (Uri)->Unit,select:suspend (String)->Unit)=action {
        _state.update { it.copy(connectingChat=true) }
        try {
            val id=app.engine.chat.connect(previous,awaitReturn={ resumed.first { it } },open=open)
            select(id)
        } finally {
            _state.update { it.copy(connectingChat=false) }
        }
    }
    fun foregroundSync() { viewModelScope.launch(Dispatchers.IO) { app.sync.schedule(true) } }
    private suspend fun browse(account:String,path:List<DriveItem>) {
        val rows=app.sync.auth.oneDrive(account).children(path.lastOrNull()?.id.orEmpty())
        directory.value=Directory(account,path,rows)
    }
    fun oneDriveReturn(uri:Uri)=action { browse(app.sync.auth.finish(uri),emptyList()) }
    fun openFolder(account:String,path:List<DriveItem>)=action { browse(account,path) }
    fun selectOneDrive(folder:Directory,file:DriveItem)=action {
        ensureIdle()
        val pair=folder.files.filter { it.id==file.id || it.name.equals(companionName(file.name),true) }
        val drive=app.sync.auth.oneDrive(folder.drive)
        app.sync.connect("OneDrive",folder.drive,drive,pair)
        directory.value=null
    }
    fun googleResult(result:com.google.android.gms.auth.api.identity.AuthorizationResult)=action {
        ensureIdle()
        val ids=result.tokenResponseParams?.getString("picked_file_ids").orEmpty().split(",").filter { it.isNotBlank() }
        require(ids.size in 1..2) { "Choose your Applications database and the matching Boards file." }
        val drive=GoogleDrive(app.http,requireNotNull(result.accessToken))
        val id=drive.driveId()
        app.vault.put("google:$id",result.toGoogleSignInAccount()?.account?.name.orEmpty())
        app.sync.connect("Google Drive",id,drive,ids.map { drive.item(it) })
    }
    init {
        viewModelScope.launch { app.sync.version.collect { reload();if(boardList.value.isNotEmpty()) loadBoards() } }
        reload()
        viewModelScope.launch { work.getWorkInfosByTagFlow("analysis").collect { values ->
            _state.update { it.copy(runs=values) };reload()
        } }
    }
    fun action(saved:Boolean=false, block:suspend ()->Unit) {
        viewModelScope.launch {
            _state.update { it.copy(busy=true,error="") }
            try { withContext(Dispatchers.IO) { block() };if(saved) notices.emit("Saved") }
            catch(e:kotlinx.coroutines.CancellationException) {throw e}
            catch(e:Exception) { app.log("ui.operation.failed",e);_state.update { it.copy(error=e.message ?: "This action could not be completed.") } }
            finally { _state.update { it.copy(busy=false) };reload() }
        }
    }
    fun reload() { viewModelScope.launch {
        try {
            val ready=withContext(Dispatchers.IO) {app.store.hasDatabase}
            if(!ready) {
                _state.update {it.copy(plans=emptyList(),applications=emptyList(),resumes=emptyList(),recents=emptyList(),hasDatabase=false,loading=false,
                    error=app.store.startupError.ifBlank {it.error},version=it.version+1)}
                return@launch
            }
            val data=withContext(Dispatchers.IO) { Triple(app.store.all(true),app.store.all(false),app.store.resumes()) };val recents=withContext(Dispatchers.IO) { app.store.recents() }
            _state.update { it.copy(plans=data.first,applications=data.second,resumes=data.third,recents=recents,hasDatabase=true,loading=false,version=it.version+1) }
        } catch(e:Exception) { app.log("database.open.failed",e);_state.update { it.copy(loading=false,error=e.message ?: "Could not open this database.") } }
    } }
    fun clearError() { _state.update { it.copy(error="") } }
    fun createDatabase()=action {ensureIdle();app.store.newWorkspace()}
    fun active(job:Job):WorkInfo? = state.value.runs.firstOrNull { "record:${job.id}" in it.tags && !it.state.isFinished }
    fun latest(job:Job):WorkInfo? = state.value.runs.filter { "record:${job.id}" in it.tags }.maxByOrNull { info -> info.tags.firstOrNull { it.startsWith("created:") }?.substringAfter(':')?.toLongOrNull() ?: 0L }
    fun paidPending(job:Job)=app.credits.pending("${app.store.file.name}:${if(job.plan) "plan" else "match"}:${job.id}") || job.plan && app.credits.pending("${app.store.file.name}:resume:${job.id}")
    fun anyActive()=checks.value.isNotEmpty() || state.value.runs.any { !it.state.isFinished }
    fun ensureIdle() { require(!anyActive()) { "Wait for analysis to finish, or cancel it, before switching or syncing databases." } }
    fun save(job:Job,done:(Job)->Unit={})=persist(job,true,done,autoMatch=true)
    fun saveNotes(job:Job)=persist(job,true,{})
    fun updateStatus(job:Job,done:(Job)->Unit={})=persist(job,false,done)
    private fun persist(job:Job,notify:Boolean,done:(Job)->Unit,autoMatch:Boolean=false)=action(notify) {
        require(active(job)==null) { "This job is being analyzed. Cancel analysis to edit it." }
        val previous=app.store.get(job.plan,job.id)
        require(!paidPending(job) || previous?.source()==job.source()) {"Recover the pending paid analysis before changing this job's source."}
        val saved=app.store.exclusive {app.store.ensureCurrent(job);app.store.save(job)}
        app.employerLogos.afterSave(saved.company)
        withContext(Dispatchers.Main) { done(saved) }
        val provider=app.preferences.provider
        if(autoMatch && autoMatchOnSave(saved,provider,previous==null) && !paidPending(saved)) {
            enqueueAnalysis(saved,false,provider)
        }
    }
    fun analyze(job:Job,done:(Job)->Unit={},tailor:Boolean=false)=action {
        require(active(job)==null) {"This job is already being analyzed."}
        val otherKind=if(tailor) "plan" else "resume"
        require(!app.credits.pending("${app.store.file.name}:$otherKind:${job.id}")) {"Recover the pending ${if(tailor) "analysis" else "tailored resume"} first."}
        require(!tailor || job.plan && (job.score!=null || job["keywords_json"].length>2)) {"Analyze this plan before creating a tailored resume."}
        require(!paidPending(job) || app.store.get(job.plan,job.id)?.source()==job.source()) {"Recover the pending paid analysis before changing this job's source."}
        val saved=app.store.exclusive {app.store.ensureCurrent(job);app.store.save(job)}
        app.employerLogos.afterSave(saved.company)
        require(saved.description.length >= (if(job.plan) 100 else 80) && saved["resume_id"].isNotBlank()) { "Add a job description and a resume to analyze." }
        require(!saved.plan || saved["listing_url"].isNotBlank()) { "Add a job link before analyzing." }
        enqueueAnalysis(saved,tailor,app.preferences.provider)
        withContext(Dispatchers.Main) { done(saved) }
    }
    private fun enqueueAnalysis(saved:Job,tailor:Boolean,provider:String) {
        val settings=app.preferences
        val model=settings.model()
        val target=settings.target()
        val catalog=(if(provider=="chatgpt") app.engine.chat.models(target) else app.contracts.models).firstOrNull { it.id==model }
        if(provider=="chatgpt") require(target.isNotBlank() && catalog!=null) { "Choose a connected ChatGPT account and model in Settings." }
        require(model.isNotBlank()) { "Choose a model in Settings." }
        val request=OneTimeWorkRequestBuilder<AnalysisWorker>().addTag("analysis").addTag("record:${saved.id}").addTag(if(tailor) "tailored-resume" else "job-analysis").addTag("created:${System.currentTimeMillis()}").setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
        app.vault.put("run:${request.id}",JSONObject().put("plan",saved.plan).put("record",saved.id).put("workspace",app.store.file.name).put("source",saved.source())
            .put("tailor",tailor).put("provider",provider).put("model",model).put("thinking",settings.thinking(catalog)).put("server",target).toString())
        work.enqueueUniqueWork("analysis:${app.store.file.name}:${saved.id}",ExistingWorkPolicy.KEEP,request)
    }
    fun cancel(job:Job) { active(job)?.let { work.cancelWorkById(it.id) } }
    fun fill(job:Job,done:(Job)->Unit)=action { val filled=app.listing.fill(job);withContext(Dispatchers.Main) { done(filled) } }
    fun move(job:Job,done:(Job)->Unit)=action(true) {
        require(active(job)==null)
        val next=app.store.exclusive {app.store.ensureCurrent(job);app.store.moveToApplied(job)}
        app.employerLogos.afterSave(next.company)
        withContext(Dispatchers.Main) { done(next) }
    }
    fun delete(job:Job,done:()->Unit)=action { require(active(job)==null);require(!paidPending(job)) {"Recover the pending paid analysis before deleting this job."};app.store.delete(job);withContext(Dispatchers.Main) { done() } }
    fun importResume(uri:Uri,done:(Resume)->Unit)=action {
        val name=fileName(uri);val mime=app.contentResolver.getType(uri).orEmpty()
        require(name.substringAfterLast('.').lowercase() in listOf("pdf","docx","txt")) { "Choose a PDF, DOCX or text resume." }
        val bytes=app.contentResolver.openInputStream(uri).use { requireNotNull(it);it.readBounded(10*1024*1024+1) }
        val resume=app.store.addResume(name,mime,bytes);withContext(Dispatchers.Main) { done(resume) }
    }
    fun openResume(resumeId:String)=action {
        val resume=app.store.resumes().firstOrNull {it.id==resumeId} ?: error("This resume could not be found.")
        val folder=File(app.cacheDir,"exports/${resume.id.replace(Regex("[^a-zA-Z0-9-]"),"_")}").apply {mkdirs()}
        val file=File(folder,resume.name.replace(Regex("[<>:\"/\\\\|?*\\x00-\\x1f]"),"_")).apply {writeBytes(app.store.resumeBytes(resumeId))}
        val content=androidx.core.content.FileProvider.getUriForFile(app,app.packageName+".files",file)
        withContext(Dispatchers.Main) {
            val intent=Intent(Intent.ACTION_VIEW).setDataAndType(content,resume.mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            try {app.startActivity(intent)} catch(_:android.content.ActivityNotFoundException) {
                app.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType(resume.mime).putExtra(Intent.EXTRA_STREAM,content).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),"Open resume").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        }
    }
    fun exportResume(resumeId:String,uri:Uri)=action {
        val bytes=app.store.resumeBytes(resumeId)
        app.contentResolver.openOutputStream(uri,"w").use {requireNotNull(it);it.write(bytes)}
    }
    fun fileName(uri:Uri):String=app.contentResolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use { if(it.moveToFirst()) it.getString(0) else null } ?: "Resume"
    fun importDatabase(uri:Uri)=action { ensureIdle();app.store.importDatabase(uri,fileName(uri)) }
    fun exportDatabase(uri:Uri)=action { ensureIdle();app.contentResolver.openOutputStream(uri,"w").use { requireNotNull(it);app.store.exportTo(it) };notices.emit("Database exported") }
    fun refreshCredits()=action { app.credits.checkoutStatus();app.credits.refresh() }
    fun exportLogs(uri:Uri)=action { val logs=File(app.filesDir,"logs").listFiles().orEmpty().filter { it.extension=="log" }.joinToString("\n") { it.readText() }
        app.contentResolver.openOutputStream(uri,"w").use { requireNotNull(it);it.write(logs.toByteArray()) } }
}
