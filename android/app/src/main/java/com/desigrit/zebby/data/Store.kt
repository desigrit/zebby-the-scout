package com.desigrit.zebby.data

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import java.io.File
import java.io.InputStream

class Store(private val context: Context) {
    var changed: () -> Unit = {}
    val boardFile get() = File(File(context.filesDir, "boards").apply { mkdirs() }, file.name)
    @Synchronized fun ensureCurrent(job:Job) {
        val stored=get(job.plan,job.id)
        if(stored!=null) require(stored["updated_at"]==job["updated_at"]) { "This job changed. Reopen it before saving." }
        else require(job.fields["_loaded"].isNullOrEmpty()) { "This job was removed on another device." }
    }
    private val preferences = context.getSharedPreferences("workspace", Context.MODE_PRIVATE)
    private val folder = File(context.filesDir, "workspaces").apply { mkdirs() }
    @Volatile var file: File = File(folder, preferences.getString("file", "Applications.sqlite")!!); private set
    var startupError = ""; private set
    @Volatile private var connection:SQLiteDatabase? = try {
        if (file.exists()) open(file)
        else { if (preferences.contains("file")) startupError="The previous database could not be found. Open a database to continue."; null }
    } catch(e:Exception) { startupError=e.message ?: "The database could not be opened.";null }
    val hasDatabase:Boolean get() = connection != null
    private val db:SQLiteDatabase get() = connection ?: error(startupError.ifBlank { "Create or open a database first." })
    val name: String get() = preferences.getString("name", file.name)!!

    private fun open(path: File, create:Boolean=false): SQLiteDatabase {
        val exists = path.exists()
        require(exists || create) { "This database could not be found. Open a database to continue." }
        val db = SQLiteDatabase.openDatabase(path.path, null, if(create) SQLiteDatabase.CREATE_IF_NECESSARY else SQLiteDatabase.OPEN_READWRITE, preserveCorruptFile)
        try {
            db.rawQuery("PRAGMA journal_mode=DELETE",null).use { it.moveToFirst() }
            db.setForeignKeyConstraintsEnabled(true)
            if (!exists) { createSchema(db); db.version = 10 }
            verify(db)
            return db
        } catch (e: Exception) { db.close(); throw e }
    }
    @Synchronized fun all(plan: Boolean): List<Job> = db.rawQuery("SELECT * FROM ${table(plan)} ORDER BY ${if (plan) "updated_at" else "applied_date"} DESC, created_at DESC", null).use { c -> buildList { while (c.moveToNext()) add(row(c, plan)) } }
    @Synchronized fun get(plan: Boolean, id: String): Job? = db.rawQuery("SELECT * FROM ${table(plan)} WHERE id=?", arrayOf(id)).use { if (it.moveToFirst()) row(it, plan) else null }
    @Synchronized fun save(job: Job, expectedSource: String? = null, analysis: Boolean = false): Job {
        db.beginTransaction()
        try {
            val previous = get(job.plan, job.id)
            if (expectedSource!=null) ensureCurrent(job)
            if (expectedSource != null) require(previous?.source() == expectedSource) { "This job changed during analysis. The newer version was kept." }
            var next = job.with("updated_at", now())
            if (!analysis && previous != null && previous.source() != job.source()) {
                next = next.with("match_strength", "").with("match_notes", "").with("match_analyzed_at", "")
                val jobChanged = listOf("listing_url", "company", "title", "team", "locations", job.descriptionKey).any { previous[it] != job[it] }
                if (jobChanged && job.plan) next = next.with("keyword_importance_json", "[]").with("theme_importance_json", "[]")
            }
            var known = columns(db, table(job.plan))
            if (!job.plan) {
                if (next.interviewType == InterviewType.Custom) require(next.customInterviewType.isNotBlank())
                if (next.customInterviewType.isNotEmpty() && "custom_interview_type" !in known) {
                    db.execSQL("ALTER TABLE applications ADD COLUMN custom_interview_type TEXT NOT NULL DEFAULT ''")
                    known = known + "custom_interview_type"
                }
                if (next.status != JobStatus.Declined) next = next.with("declined_from", "")
                else if ("declined_from" !in known) {
                    db.execSQL("ALTER TABLE applications ADD COLUMN declined_from TEXT NOT NULL DEFAULT ''")
                    db.execSQL("""CREATE TRIGGER IF NOT EXISTS clear_declined_from AFTER UPDATE OF status ON applications
                        WHEN NEW.status <> 'Declined' AND NEW.declined_from <> ''
                        BEGIN UPDATE applications SET declined_from = '' WHERE id = NEW.id; END;""")
                    known = known + "declined_from"
                }
            }
            if (!job.plan && next["rejection_stage"].isNotEmpty()) {
                if (next.status != JobStatus.Rejected) next = next.with("rejection_stage", "")
                else {
                    require(next.rejectionStage != null) { "Choose a rejection stage." }
                    if ("rejection_stage" !in known) {
                        db.execSQL("ALTER TABLE applications ADD COLUMN rejection_stage TEXT NOT NULL DEFAULT ''")
                        db.execSQL("""CREATE TRIGGER clear_rejection_stage AFTER UPDATE OF status ON applications
                            WHEN NEW.status <> 'Rejected' AND NEW.rejection_stage <> ''
                            BEGIN UPDATE applications SET rejection_stage = '' WHERE id = NEW.id; END;""")
                        known = known + "rejection_stage"
                    }
                }
            }
            if(!job.plan && next["interview_type"].isNotEmpty()) {
                if(next.status!=JobStatus.Interview) next=next.with("interview_type","")
                else {
                    require(next.interviewType!=null) { "Choose an interview type." }
                    if("interview_type" !in known) {
                        db.execSQL("ALTER TABLE applications ADD COLUMN interview_type TEXT NOT NULL DEFAULT ''")
                        db.execSQL("""CREATE TRIGGER IF NOT EXISTS clear_interview_type AFTER UPDATE OF status ON applications
                            WHEN NEW.status <> 'Interview scheduled' AND NEW.interview_type <> ''
                            BEGIN UPDATE applications SET interview_type = '' WHERE id = NEW.id; END;""")
                        known=known+"interview_type"
                    }
                }
            }
            val values = ContentValues().apply { next.fields.filterKeys { it in known }.forEach { (k, v) ->
                if ((k == "match_strength" || k == "resume_id") && v.isBlank()) putNull(k) else put(k, v)
            } }
            if (previous != null) {
                // Older desktop databases clear stage details on a status transition.
                val details = ContentValues()
                if (!job.plan) for (name in listOf("interview_type", "rejection_stage", "declined_from")) {
                    if (values.containsKey(name)) {
                        details.put(name, next[name])
                        values.remove(name)
                    }
                }
                db.update(table(job.plan), values, "id=?", arrayOf(job.id))
                if (details.size() > 0) db.update("applications", details, "id=?", arrayOf(job.id))
            }
            else {
                for (column in listOf("company", "title", "listing_url")) if (!values.containsKey(column)) values.put(column, "")
                if (!values.containsKey("created_at")) values.put("created_at", now())
                db.insertOrThrow(table(job.plan), null, values)
            }
            if (job.plan) db.execSQL("INSERT OR REPLACE INTO workspace_preferences(key,value) VALUES('last_current_overview', ?)", arrayOf(job["current_overview"]))
            db.setTransactionSuccessful(); changed(); return next.with("_loaded","1")
        } finally { db.endTransaction() }
    }
    @Synchronized fun delete(job: Job) { ensureCurrent(job);db.delete(table(job.plan), "id=?", arrayOf(job.id)); changed() }
    @Synchronized fun duplicate(url: String, excluding: String = ""): Job? = if (url.isBlank()) null else all(false).firstOrNull { it.id != excluding && canonicalUrl(it["listing_url"]) == canonicalUrl(url) }
    @Synchronized fun moveToApplied(plan: Job): Job {
        require(plan.plan)
        val duplicate = duplicate(plan["listing_url"])
        require(duplicate == null) { "This listing is already in Applications." }
        db.beginTransaction()
        try {
            val saved = save(plan)
            val common = listOf("company", "title", "team", "locations", "listing_url", "resume_id", "match_strength", "match_notes", "match_analyzed_at", "snapshot_text", "snapshot_captured_at", "snapshot_source")
            val application = Job.fresh(false).copy(fields = Job.fresh(false).fields + common.associateWith { saved[it] })
                .with("job_description", saved.description)
            val next = save(application, analysis = true)
            db.setTransactionSuccessful(); return next
        } finally { db.endTransaction() }
    }
    @Synchronized fun lastSummary(): String = db.rawQuery("SELECT value FROM workspace_preferences WHERE key='last_current_overview'", null).use { if (it.moveToFirst()) it.getString(0) else "" }
    @Synchronized fun tailored(planId:String):org.json.JSONObject? = db.rawQuery("SELECT value FROM workspace_preferences WHERE key=?",arrayOf("tailored_resume:$planId")).use {c ->
        if(c.moveToFirst()) runCatching {org.json.JSONObject(c.getString(0))}.getOrNull() else null
    }
    @Synchronized fun saveTailored(job:Job,name:String,hash:String,word:ByteArray,pdf:ByteArray) {
        require(job.plan)
        db.beginTransaction()
        try {
            val current=get(true,job.id)
            require(current?.get("updated_at")==job["updated_at"] && current.source()==job.source()) {"This plan changed while creating the resume. Try again from the latest version."}
            val docx=addResume("$name.docx","application/vnd.openxmlformats-officedocument.wordprocessingml.document",word)
            val document=addResume("$name.pdf","application/pdf",pdf);val generated=now()
            val value=org.json.JSONObject().put("docx",org.json.JSONObject().put("id",docx.id).put("filename",docx.name))
                .put("pdf",org.json.JSONObject().put("id",document.id).put("filename",document.name)).put("generatedAt",generated).put("sourceHash",hash)
            db.execSQL("INSERT OR REPLACE INTO workspace_preferences(key,value) VALUES(?,?)",arrayOf("tailored_resume:${job.id}",value.toString()))
            db.execSQL("UPDATE plans SET updated_at=? WHERE id=?",arrayOf(generated,job.id));db.setTransactionSuccessful()
        } finally {db.endTransaction()}
    }
    @Synchronized fun recents(): List<String> = (all(true) + all(false)).sortedByDescending { it["updated_at"] }.flatMap { locations(it["locations"]) }.distinctBy(String::lowercase).take(40)
    @Synchronized fun resumes(): List<Resume> = db.rawQuery("SELECT id,filename,size,content_type FROM resumes ORDER BY created_at DESC", null).use { c -> buildList { while(c.moveToNext()) add(Resume(c.getString(0),c.getString(1),c.getLong(2),c.getString(3))) } }
    @Synchronized fun resumeBytes(id: String): ByteArray {
        val size=db.rawQuery("SELECT length(file_data) FROM resumes WHERE id=?",arrayOf(id)).use {require(it.moveToFirst()) {"Choose a resume."};it.getInt(0)}
        require(size in 1..10*1024*1024) {"Choose a resume up to 10 MB."}
        val bytes=java.io.ByteArrayOutputStream(size)
        // CursorWindow cannot hold a large resume BLOB in one row on many devices.
        var offset=1
        while(offset<=size) {
            val chunk=db.rawQuery("SELECT substr(file_data,?,524288) FROM resumes WHERE id=?",arrayOf(offset.toString(),id)).use {require(it.moveToFirst());it.getBlob(0)}
            require(chunk.isNotEmpty());bytes.write(chunk);offset+=chunk.size
        }
        return bytes.toByteArray()
    }
    @Synchronized fun addResume(name: String, mime: String, bytes: ByteArray): Resume {
        require(bytes.isNotEmpty() && bytes.size <= 10 * 1024 * 1024) { "Choose a resume up to 10 MB." }
        val resume = Resume(id(), name, bytes.size.toLong(), mime)
        db.insertOrThrow("resumes", null, ContentValues().apply { put("id",resume.id);put("filename",name);put("content_type",mime);put("size",bytes.size);put("file_data",bytes);put("created_at",now()) })
        changed()
        return resume
    }
    @Synchronized fun exportTo(output:java.io.OutputStream) {require(!db.inTransaction());file.inputStream().use {it.copyTo(output,65536)};output.flush()}
    @Synchronized fun fingerprint():String {require(!db.inTransaction());return file.inputStream().use {it.sha256Bounded()}}
    @Synchronized fun exportBytes(): ByteArray { require(!db.inTransaction()); return file.readBytes() }
    @Synchronized fun <T> exclusive(block: () -> T): T = block()
    @Synchronized fun newWorkspace() { val next = File(folder, "Applications-${id()}.sqlite"); val connection = open(next,create=true); switch(next, connection, "Applications.sqlite") }
    /** Only reads the selected URI. No delete, rename, overwrite, or write permission is requested. */
    @Synchronized fun importDatabase(uri: Uri, displayName: String) {
        val next = File.createTempFile("import", ".stage", folder)
        try {
            context.contentResolver.openInputStream(uri).use { input ->
                requireNotNull(input) { "Could not read this file." }.copyDatabase(next)
            }
            importPair(next, displayName, null)
        } finally { next.delete() }
    }

    @Synchronized fun importPair(apps: File, displayName: String, boards: File?): String {
        apps.validateDatabase()
        boards?.validateDatabase(true)
        val next = File(folder, "Imported-" + id() + ".sqlite")
        val companion = File(File(context.filesDir, "boards").apply { mkdirs() }, next.name)
        try {
            apps.copyTo(next)
            boards?.copyTo(companion)
            val connection = open(next)
            try { switch(next, connection, displayName) } catch (e: Exception) { connection.close(); throw e }
            return next.name
        } catch (e: Exception) { next.delete(); companion.delete(); throw e }
    }

    // Caller holds the workspace lock and has checked both revisions.
    @Synchronized fun acceptRemote(incoming: File, boards: Boolean) {
        val target = if (boards) boardFile else file
        val backup = File(target.parentFile, target.name + ".previous")
        if (!boards) connection?.close()
        try {
            target.copyTo(backup, overwrite=true)
            incoming.replaceFile(target)
            if (!boards) connection = open(target)
        } catch (e: Exception) {
            if (!incoming.exists() && backup.exists()) backup.replaceFile(target)
            if (!boards) connection = open(target)
            throw e
        }
    }
    private fun switch(next: File, connection: SQLiteDatabase, name: String) {
        require(preferences.edit().putString("file", next.name).putString("name", name).putString("label:"+next.name, name).commit()) { "Could not save the database selection." }
        this.connection?.close(); this.connection = connection; file = next;startupError=""
    }
    @Synchronized fun workspaces(): List<File> = folder.listFiles()?.filter { it.extension == "sqlite" }?.sortedByDescending { it.lastModified() }.orEmpty()
    @Synchronized fun selectWorkspace(name: String) { val next = workspaces().firstOrNull { it.name == name } ?: error("Database not found."); val connection = open(next); switch(next,connection,preferences.getString("label:"+next.name, next.name)!!) }
    companion object {
        // Android's default handler deletes corrupt databases. Retain the file for recovery instead.
        private val preserveCorruptFile=android.database.DatabaseErrorHandler {throw android.database.sqlite.SQLiteException("This database could not be read. Its file has been retained for recovery.")}
        fun table(plan: Boolean) = if(plan) "plans" else "applications"
        private fun row(c: Cursor, plan: Boolean) = Job(plan, c.columnNames.associateWith { name -> val i=c.getColumnIndexOrThrow(name); if(c.isNull(i)) "" else c.getString(i) }).with("_loaded","1")
        fun columns(db: SQLiteDatabase, table: String): Set<String> = db.rawQuery("PRAGMA table_info($table)", null).use { c -> buildSet { while(c.moveToNext()) add(c.getString(1)) } }
        fun verify(db: SQLiteDatabase) {
            require(db.version == 10) { when {
                db.version > 10 -> "Database version " + db.version + " needs a newer version of Zebby for Android."
                db.version == 0 -> "This file has no Zebby version. Check that the download finished."
                else -> "Open this version " + db.version + " database in desktop Zebby to update it first."
            } }
            db.rawQuery("PRAGMA quick_check",null).use { require(it.moveToFirst() && it.getString(0) == "ok") { "The database did not pass its integrity check. Your original file was not changed." } }
            for(table in listOf("applications","plans","resumes","workspace_preferences")) require(columns(db,table).isNotEmpty()) { "This is not a Zebby database." }
            require(columns(db,"applications").containsAll(listOf("id","company","title","job_description","notes","match_strength","resume_id","status","applied_date","updated_at"))) { "The Applications schema is incomplete." }
            require(columns(db,"plans").containsAll(listOf("id","description","overview_rationale","keyword_importance_json","theme_importance_json","match_notes","current_overview","resume_id"))) { "The Plan schema is incomplete." }
        }
        fun createSchema(db: SQLiteDatabase) {
            db.execSQL("CREATE TABLE resumes (id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, file_data BLOB NOT NULL, created_at TEXT NOT NULL)")
            db.execSQL("""CREATE TABLE applications (id TEXT PRIMARY KEY, company TEXT NOT NULL, title TEXT NOT NULL,
                team TEXT NOT NULL DEFAULT '', locations TEXT NOT NULL DEFAULT '', listing_url TEXT NOT NULL DEFAULT '', job_description TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '', snapshot_text TEXT NOT NULL DEFAULT '', snapshot_captured_at TEXT NOT NULL DEFAULT '', snapshot_source TEXT NOT NULL DEFAULT '',
                applied_date TEXT NOT NULL DEFAULT '', match_strength INTEGER CHECK(match_strength BETWEEN 0 AND 100), match_notes TEXT NOT NULL DEFAULT '', match_analyzed_at TEXT NOT NULL DEFAULT '',
                resume_id TEXT REFERENCES resumes(id), status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""")
            db.execSQL("""CREATE TABLE plans (id TEXT PRIMARY KEY, listing_url TEXT NOT NULL, company TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
                team TEXT NOT NULL DEFAULT '', locations TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', snapshot_text TEXT NOT NULL DEFAULT '', snapshot_captured_at TEXT NOT NULL DEFAULT '', snapshot_source TEXT NOT NULL DEFAULT '',
                current_overview TEXT NOT NULL DEFAULT '', resume_id TEXT REFERENCES resumes(id), keywords_json TEXT NOT NULL DEFAULT '[]', themes_json TEXT NOT NULL DEFAULT '[]',
                keyword_importance_json TEXT NOT NULL DEFAULT '[]', theme_importance_json TEXT NOT NULL DEFAULT '[]', overview TEXT NOT NULL DEFAULT '', overview_rationale TEXT NOT NULL DEFAULT '',
                match_strength INTEGER CHECK(match_strength BETWEEN 0 AND 100), match_notes TEXT NOT NULL DEFAULT '', match_analyzed_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""")
            db.execSQL("CREATE INDEX applications_date_idx ON applications(applied_date DESC,created_at DESC)")
            db.execSQL("CREATE INDEX plans_updated_idx ON plans(updated_at DESC)")
            db.execSQL("CREATE TABLE workspace_preferences(key TEXT PRIMARY KEY,value TEXT NOT NULL)")
        }
    }
}
