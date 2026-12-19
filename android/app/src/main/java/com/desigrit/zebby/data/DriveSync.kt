package com.desigrit.zebby.data

import android.content.Context
import androidx.work.*
import com.desigrit.zebby.ZebbyApplication
import com.desigrit.zebby.network.*
import kotlin.coroutines.coroutineContext
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

data class Conflict(val boards:Boolean,val local:String,val remote:String)
enum class Choice { PHONE, DRIVE }
data class SyncInfo(val provider:String="",val time:String="",val paired:Boolean=false,val paused:Boolean=false,
    val error:String="",val conflict:Conflict?=null,val syncing:Boolean=false)

class DriveSync(private val app:ZebbyApplication) {
    val auth=DriveAuth(app.http,app.vault)
    private val store get()=app.store
    private val prefs=app.getSharedPreferences("drive-links",Context.MODE_PRIVATE)
    private val lock=Mutex()
    private val work by lazy { WorkManager.getInstance(app) }
    private val connected=Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
    val version=MutableStateFlow(0L)
    @Volatile private var running=false
    private fun notifyUi() { version.update { it+1 } }
    private fun read(key:String=store.file.name)=prefs.getString(key,null)?.let { JSONObject(it) }
    private fun save(key:String,data:JSONObject?) {
        check(prefs.edit().putString(key,data?.toString()).commit()) { "Could not save sync state." }
        notifyUi()
    }
    fun info():SyncInfo {
        val l=read() ?: return SyncInfo()
        val c=l.optJSONObject("conflict")
        return SyncInfo(l.getString("provider"),l.optString("time"),l.has("boards"),l.optBoolean("paused"),
            l.optString("error"),c?.let {Conflict(it.getBoolean("boards"),it.getString("local"),it.getString("remote"))},running)
    }
    fun schedule(immediate:Boolean=false) {
        val key=store.file.name
        val data=read(key) ?: return
        if(data.optBoolean("paused") || data.has("conflict")) return
        val scope=workDataOf("workspace" to key)
        val job=OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(connected).setInputData(scope)
            .setInitialDelay(if(immediate) 0L else 2L,TimeUnit.SECONDS).build()
        // Do not cancel an in-flight upload. Coalesce repeated edits behind it.
        work.enqueueUniqueWork("sync:$key",ExistingWorkPolicy.KEEP,job)
        if(!immediate) work.enqueueUniqueWork("sync-tail:$key",ExistingWorkPolicy.KEEP,
            OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(connected).setInputData(scope).setInitialDelay(12,TimeUnit.SECONDS).build())
    }
    private fun periodic() {
        work.enqueueUniquePeriodicWork("drive-sync",ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<SyncWorker>(15,TimeUnit.MINUTES).setConstraints(connected).build())
    }
    suspend fun pause(value:Boolean)=lock.withLock {
        val key=store.file.name
        val link=read(key) ?: return@withLock
        save(key,link.put("paused",value))
        if(!value) schedule(true)
    }
    suspend fun disconnect()=lock.withLock {
        val key=store.file.name
        val link=read(key) ?: return@withLock
        save(key,null)
        val account=link.getString("account")
        val provider=link.getString("provider")
        if(prefs.all.values.none { JSONObject(it.toString()).let { j -> j.optString("account")==account && j.optString("provider")==provider } })
            app.vault.put((if(provider=="OneDrive") "ms:" else "google:")+account,"")
        if(prefs.all.isEmpty()) work.cancelUniqueWork("drive-sync")
    }
    private fun temp()=File.createTempFile("transfer",".stage",app.cacheDir)
    private fun verified(drive:RemoteDrive,item:DriveItem,boards:Boolean,to:File):String {
        require(item.etag.isNotBlank() && !item.folder)
        drive.download(item,to)
        require(drive.item(item.id)==item) { "The cloud file changed while downloading. Sync again." }
        to.validateDatabase(boards)
        return to.digest()
    }
    private fun state(item:DriveItem,hash:String)=JSONObject().put("id",item.id).put("name",item.name)
        .put("etag",item.etag).put("parent",item.parent).put("hash",hash)

    suspend fun connect(provider:String,account:String,drive:RemoteDrive,items:List<DriveItem>,enqueue:Boolean=true)=lock.withLock {
        val (apps,boards)=selectPair(items)
        val key=store.file.name
        val linked=prefs.all.entries.firstOrNull { (_,s)->
            val l=JSONObject(s.toString())
            l.getString("provider")==provider && l.getString("account")==account &&
                l.getJSONObject("apps").getString("id")==apps.id
        }
        if(linked!=null) {
            val l=JSONObject(linked.value.toString())
            if(boards!=null && l.has("boards")) require(l.getJSONObject("boards").getString("id")==boards.id) { "The Boards file changed. Disconnect the old pair first." }
            if(boards!=null && !l.has("boards")) error("Disconnect the single file before linking both. The previous phone copy will be kept.")
            store.exclusive { if(store.file.name!=linked.key) store.selectWorkspace(linked.key) }
            save(linked.key,l.put("paused",false).put("error",""))
            if(enqueue) { periodic();schedule(true) }
            return@withLock
        }
        val a=temp()
        val b=boards?.let { temp() }
        try {
            val link=JSONObject().put("provider",provider).put("account",account).put("time",now())
            link.put("apps",state(apps,verified(drive,apps,false,a)))
            if(boards!=null) link.put("boards",state(boards,verified(drive,boards,true,b!!)))
            require(drive.item(apps.id)==apps) { "The database changed. Choose the files again." }
            coroutineContext.ensureActive()
            store.exclusive {
                require(store.file.name==key) { "The open database changed. Select the files again." }
                val fresh=store.importPair(a,apps.name,b)
                link.getJSONObject("apps").put("hash",store.fingerprint())
                save(fresh,link)
            }
            if(enqueue) periodic()
        } finally { a.delete();b?.delete() }
    }

    suspend fun sync(choice:Choice?=null,expected:Conflict?=null,remote:RemoteDrive?=null,workspace:String?=null)=lock.withLock {
        val key=store.file.name
        if(workspace!=null && workspace!=key) return@withLock
        val l=read(key) ?: return@withLock
        if(l.optBoolean("paused") || !store.hasDatabase) return@withLock
        if(l.has("conflict") && choice==null) return@withLock
        if(choice!=null) require(expected!=null && info().conflict==expected) { "Refresh the conflict before choosing a copy." }
        running=true; notifyUi()
        try {
            val account=l.getString("account")
            val drive=remote ?: if(l.getString("provider")=="OneDrive") auth.oneDrive(account) else auth.google(app,account)
            l.remove("conflict")
            l.remove("error")
            for(kind in listOf("apps","boards")) {
                val slot=l.optJSONObject(kind) ?: continue
                val boards=kind=="boards"
                val file=store.exclusive { require(store.file.name==key); if(boards) store.boardFile else store.file }
                val item=drive.item(slot.getString("id"))
                require(!item.folder && item.etag.isNotBlank() && item.name==slot.getString("name") && item.parent==slot.getString("parent")) {
                    "A linked file moved or changed its name. Reconnect the pair."
                }
                val base=slot.getString("hash")
                val local=store.exclusive { require(store.file.name==key);file.digest() }
                if(item.etag==slot.getString("etag") && local==base) continue
                val copy=temp()
                val incoming=temp()
                try {
                    val cloud=if(item.etag==slot.getString("etag")) base else verified(drive,item,boards,incoming)
                    val conflict=cloud!=local && local!=base && cloud!=base
                    if(conflict && expected!=Conflict(boards,local,item.etag)) {
                        l.put("conflict",JSONObject().put("boards",boards).put("local",local).put("remote",item.etag))
                        save(key,l)
                        return@withLock
                    }
                    coroutineContext.ensureActive()
                    val useRemote=local==base || conflict && choice==Choice.DRIVE
                    store.exclusive {
                        require(store.file.name==key && file.digest()==local) { "Saved new changes on this phone. Sync again." }
                        if(conflict) {
                            val recovery=File(app.filesDir,"workspaces")
                            val saved=File(recovery,"Recovery-"+id()+".sqlite")
                            val backupBoards=File(store.boardFile.parentFile,saved.name)
                            (if(!boards && !useRemote) incoming else store.file).copyTo(saved)
                            if(store.boardFile.exists()) (if(boards && !useRemote) incoming else store.boardFile).copyTo(backupBoards)
                        }
                        if(cloud==local) l.put(kind,state(item,local))
                        else if(useRemote) {
                            store.acceptRemote(incoming,boards)
                            l.put(kind,state(item,file.digest()))
                        } else file.copyTo(copy,overwrite=true)
                    }
                    if(copy.length()>0) {
                        copy.validateDatabase(boards)
                        require(copy.digest()==local && drive.item(item.id)==item) { "Cloud changes found. Sync again." }
                        coroutineContext.ensureActive()
                        val updated=drive.update(item,copy)
                        require(verified(drive,updated,boards,incoming)==local) { "Could not verify the uploaded file. Your phone copy is safe." }
                        l.put(kind,state(updated,local))
                    }
                    save(key,l)
                } finally { copy.delete();incoming.delete() }
            }
            save(key,l.put("time",now()))
        } catch(e:CancellationException) { throw e }
        catch(e:Exception) {
            app.log("drive.sync.failed",e)
            val msg=when(e) {
                is HttpFailure,is IllegalArgumentException,is IllegalStateException -> e.message
                else -> null
            } ?: "Sync paused. Check your connection or reconnect your drive."
            if(expected!=null && !l.has("conflict")) l.put("conflict",JSONObject().put("boards",expected.boards).put("local",expected.local).put("remote",expected.remote))
            save(key,l.put("error",msg))
            if(e is IOException && (e !is HttpFailure || e.status>=500 || e.status==429)) throw IOException("Sync interrupted.")
        } finally { running=false;notifyUi() }
    }
}

class SyncWorker(context:Context,params:WorkerParameters):CoroutineWorker(context,params) {
    override suspend fun doWork():Result=withContext(Dispatchers.IO) {
        try { (applicationContext as ZebbyApplication).sync.sync(workspace=inputData.getString("workspace"));Result.success() }
        catch(e:IOException) { if(runAttemptCount<3) Result.retry() else Result.failure() }
    }
}
