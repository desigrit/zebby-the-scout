package com.desigrit.zebby

import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.desigrit.zebby.data.*
import com.desigrit.zebby.network.*
import com.desigrit.zebby.ui.checkedLabel
import kotlinx.coroutines.runBlocking
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.net.InetAddress
import java.time.Instant

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35])
class MobileSyncTest {
    private lateinit var app:ZebbyApplication
    private lateinit var store:Store
    private lateinit var remote:Fake
    private val job=Job.fresh(false).with("company","First")
    private class Fake(val files:MutableMap<String,ByteArray>):RemoteDrive {
        var updated=0
        var race=false
        override fun item(id:String)=DriveItem(id,if(id=="a") "Jobs.sqlite" else "Jobs-boards.sqlite",sha256(files.getValue(id)),"folder")
        override fun download(item:DriveItem,destination:File) { destination.writeBytes(files.getValue(item.id)) }
        override suspend fun update(item:DriveItem,file:File):DriveItem {
            if(race) throw HttpFailure(412,"Concurrent update")
            require(item==item(item.id))
            updated++
            files[item.id]=file.readBytes()
            return item(item.id)
        }
    }
    @Before fun setup() {
        app=ApplicationProvider.getApplicationContext()
        store=app.store
        store.changed={}
        store.newWorkspace()
        store.save(job)
        app.boards.save(null,"A","https://jobs.lever.co/sample","")
        remote=Fake(mutableMapOf("a" to store.exportBytes(),"b" to store.boardFile.readBytes()))
    }
    private suspend fun link()=app.sync.connect("OneDrive","account",remote,listOf(remote.item("b"),remote.item("a")),false)
    private fun editDrive(company:String) {
        val file=File(app.cacheDir,"desktop.sqlite").apply { writeBytes(remote.files.getValue("a")) }
        android.database.sqlite.SQLiteDatabase.openDatabase(file.path,null,0).use { db ->
            db.execSQL("UPDATE applications SET company=?,updated_at=? WHERE id=?",arrayOf(company,now(),job.id))
        }
        remote.files["a"]=file.readBytes()
    }
    @Test fun diagnosticForIncompleteDownloadAndWrongCompanion() {
        val empty=File(app.cacheDir,"x.sqlite").apply {writeBytes(byteArrayOf())}
        val error=assertThrows(DatabaseImportError::class.java) { store.importDatabase(Uri.fromFile(empty),"x.sqlite") }
        assertTrue(error.message!!.contains("empty"))
        assertFalse(error.diagnostic.contains(empty.name))
        assertTrue(assertThrows(DatabaseImportError::class.java) { store.boardFile.validateDatabase() }.message!!.contains("Boards"))
        assertEquals("First",store.all(false).single().company)
    }
    @Test fun pairingRejectsUnrelatedFilesAndBackups() {
        assertTrue(databaseChoice("Applications.sqlite"))
        for(file in listOf("PM-boards.sqlite","Zebby-pending-1.sqlite","app-before-Android-345.sqlite",".x.db","x.sqlite-wal"))
            assertFalse(databaseChoice(file))
        assertThrows(IllegalStateException::class.java) { selectPair(listOf(remote.item("b"))) }
        assertThrows(IllegalArgumentException::class.java) { selectPair(listOf(remote.item("a"),remote.item("b").copy(parent="other"))) }
    }
    @Test fun validPairSyncsOnlyChangedFilesAndRestoresAfterRestart()=runBlocking {
        link()
        val sync=DriveSync(app)
        assertTrue(sync.info().paired)
        val initial=store.all(false).single()
        sync.sync(remote=remote)
        assertEquals(0,remote.updated)
        editDrive("Desktop")
        sync.sync(remote=remote)
        assertEquals("Desktop",store.all(false).single().company)
        assertThrows(IllegalArgumentException::class.java) {store.ensureCurrent(initial)}
        assertEquals("A",app.boards.all().single().company)
        store.save(store.all(false).single().with("company","Phone"))
        sync.sync(remote=remote)
        assertEquals(1,remote.updated)
        assertEquals(store.fingerprint(),remote.item("a").etag)
        app.boards.save(null,"B","https://jobs.lever.co/another","")
        sync.sync(remote=remote)
        assertEquals(2,remote.updated)
        assertEquals(store.boardFile.digest(),remote.item("b").etag)
        sync.sync(remote=remote)
        assertEquals(2,remote.updated)
    }
    @Test fun bothEditedRequireExplicitChoiceAndRetainTheOther()=runBlocking {
        link()
        store.save(job.with("company","Phone"))
        val local=store.fingerprint()
        editDrive("Desktop")
        app.sync.sync(remote=remote)
        val conflict=app.sync.info().conflict!!
        assertEquals(0,remote.updated)
        assertEquals(local,store.fingerprint())
        app.sync.sync(Choice.DRIVE,conflict,remote)
        assertEquals("Desktop",store.all(false).single().company)
        assertTrue(store.workspaces().any { it.name.startsWith("Recovery-") && it.digest()==local })
        assertNull(app.sync.info().conflict)
    }
    @Test fun newerEditInvalidatesConfirmationAndProtectsCloud()=runBlocking {
        link()
        store.save(job.with("company","Phone"))
        editDrive("Desktop")
        app.sync.sync(remote=remote)
        val conflict=app.sync.info().conflict!!
        editDrive("Newer")
        val latest=remote.item("a")
        app.sync.sync(Choice.PHONE,conflict,remote)
        assertEquals(latest,remote.item("a"))
        assertNotEquals(conflict,app.sync.info().conflict)
        app.sync.sync(Choice.PHONE,app.sync.info().conflict!!,remote)
        assertTrue(store.workspaces().any { it.name.startsWith("Recovery-") && it.digest()==latest.etag })
        assertEquals(store.fingerprint(),remote.item("a").etag)
    }
    @Test fun failedConditionalWriteAndBadCloudDataNeverReplaceLocal()=runBlocking {
        link()
        store.save(job.with("company","Keep"))
        remote.race=true
        app.sync.sync(remote=remote)
        assertEquals(0,remote.updated)
        assertTrue(app.sync.info().error.isNotBlank())
        remote.files["a"]=byteArrayOf()
        app.sync.sync(remote=remote)
        assertEquals("Keep",store.all(false).single().company)
        assertTrue(app.sync.info().error.contains("empty"))
    }
    @Test fun boardBaselineUnreadFailedAndReview() {
        val boards=app.boards
        val p=Posting("https://jobs.lever.co/sample/1","First")
        val q=Posting("https://jobs.lever.co/sample/2","Second")
        boards.finish(boards.all().single(),Scan(listOf(p),1,"feed",""))
        assertEquals(0,boards.all().single().added)
        boards.finish(boards.all().single(),Scan(listOf(p,q),2,"chatgpt","test"))
        val done=boards.all().single()
        assertEquals(1,done.added)
        assertEquals("Second",boards.listings(done).single {it.fresh}.title)
        boards.finish(done,null,"Temporary failure")
        val failed=boards.all().single()
        assertEquals(done.last,failed.last)
        assertEquals(2,boards.listings(failed).size)
        boards.reviewed(failed)
        assertEquals(0,boards.all().single().added)
        store.boardFile.validateDatabase(true)
        val changed=boards.save(boards.all().single(),"A",done.url,"Only design")
        assertEquals(0L,changed.last)
        assertThrows(IllegalArgumentException::class.java) { boards.finish(done,Scan(emptyList(),1,"feed","")) }
        boards.remove(changed)
        assertTrue(boards.all().isEmpty())
    }
    @Test fun interviewStageRoundTripAndClear() {
        for(type in InterviewType.entries) {
            store.save(if (type == InterviewType.Custom) job.withCustomInterviewType("Pairing")
                else job.withStatus(JobStatus.Interview, interview = type))
            assertEquals(type,store.all(false).single().interviewType)
        }
        store.save(job.withStatus(JobStatus.Offer))
        assertNull(store.all(false).single().interviewType)
    }
    @Test fun feedPreservesFiltersAndChecksPageCoverage()=runBlocking {
        val feed=directFeed("https://www.lifeatcanva.com/en/jobs/?search=&pagesize=20#results")!!
        assertNull(directFeed("https://www.lifeatcanva.com/en/jobs/?search=Marketing#results"))
        assertNull(directFeed("https://jobs.lever.co/org?department=product"))
        val result=fetchFeed(feed) { url ->
            val n=url.substringAfter("offset=").toInt()
            """{"totalFound":2,"offset":$n,"content":[{"id":"$n","name":"Designer","location":{}}]}"""
        }
        assertEquals(2,result.first.size)
        assertEquals(2,result.second)
        assertTrue(runCatching { fetchFeed(feed) { """{"totalFound":10,"offset":0,"content":[]}""" } }.isFailure)
        assertEquals(listOf(false),decisions(JSONObject("""{"decisions":{"l0":false}}"""),listOf("l0")))
        assertTrue(runCatching {decisions(JSONObject("""{"decisions":{}}"""),listOf("l0"))}.isFailure)
    }
    @Test fun mobileAndDesktopSharePostingIdsAndTimes() {
        assertEquals("google-careers:123",postingIdentity("https://www.google.com/about/careers/applications/jobs/results/jobs/results/123-pm?q=pm").first)
        assertEquals("canva:54",postingIdentity("https://www.lifeatcanva.com/en/jobs/54/test/").first)
        assertEquals("greenhouse:acme:42",postingIdentity("https://job-boards.greenhouse.io/acme/jobs/42").first)
        val t=Instant.parse("2026-11-15T02:00:00Z")
        assertEquals("Just now",checkedLabel(t.toString(),t.plusSeconds(3599)))
        assertEquals("1 hour ago",checkedLabel(t.toString(),t.plusSeconds(3600)))
        assertEquals("23 hours ago",checkedLabel(t.toString(),t.plusSeconds(86399)))
        assertFalse(checkedLabel(t.toString(),t.plusSeconds(86400)).contains("ago"))
        listOf("127.0.0.1","192.168.1.3","10.2.3.4","::1","169.254.169.254").forEach { assertFalse(publicAddress(InetAddress.getByName(it))) }
    }
    @Test fun chatPlanOnlyAcceptsBoundCallbacksListedModelsAndCompleteStreams()=runBlocking {
        assertNull(callback("/auth/callback?state=other","right"))
        assertNull(callback("/auth/callback?state=right&state=bad","right"))
        assertNotNull(callback("/auth/callback?state=right&code=x","right"))
        val models=planModels(JSONObject("""{"models":[{"slug":"hidden"},{"slug":"sample","display_name":"Sample","visibility":"list","supported_reasoning_levels":[{"effort":"medium"},"high","unknown"]}]}"""))
        assertEquals(listOf("medium","high"),models.single().levels)
        val first="data: "+JSONObject().put("type","response.output_text.delta").put("delta","{\"a\":1}")+"\n\n"
        assertTrue(runCatching { readPlanStream(Buffer().writeUtf8(first)) }.isFailure)
        val end="data: "+"""{"type":"response.completed","response":{"status":"completed"}}"""+"\n\n"
        assertEquals("{\"a\":1}",readPlanStream(Buffer().writeUtf8(first+end)))
    }
}
