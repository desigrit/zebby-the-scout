package com.desigrit.zebby.data

import android.database.sqlite.SQLiteDatabase
import android.database.Cursor
import org.json.JSONArray
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.net.URLEncoder

data class Board(val id:String, val company:String, val url:String, val instructions:String,
    val revision:Int, val last:Long, val checked:String, val reviewed:Long, val matched:Int, val error:String,
    val added:Int, val workspace:String, val newestTitle:String = "")
data class Posting(val url:String, val title:String, val department:String="", val location:String="",
    val matches:Boolean=true, val fresh:Boolean=false) {
    val identity get() = postingIdentity(url).first
}
data class Scan(val jobs:List<Posting>, val pages:Int, val provider:String, val model:String)

fun publicLink(link:String) = link.trim().toHttpUrl().also {
    require(it.isHttps && it.port==443 && it.username.isEmpty() && it.password.isEmpty() &&
        it.host.matches(Regex("[a-z0-9.-]+\\.[a-z]{2,}")) &&
        it.host.substringAfterLast('.') !in setOf("localhost","local","internal","test","invalid","onion","lan","home","arpa")) {
        "Use a public HTTPS careers link."
    }
}
fun searchKey(url:String, tracking:Boolean=false):String {
    val link=publicLink(url)
    fun encode(value:String)=URLEncoder.encode(value,"UTF-8")
    val params=(0 until link.querySize).filterNot {tracking && link.queryParameterName(it).startsWith("utm_",true)}
        .sortedBy { link.queryParameterName(it) }.joinToString("&") {
            encode(link.queryParameterName(it))+"="+encode(link.queryParameterValue(it).orEmpty())
        }
    return link.newBuilder().encodedPath(link.encodedPath.removeSuffix("/").ifBlank { "/" })
        .encodedQuery(params.ifBlank { null }).build().toString()
}
fun postingIdentity(link:String):Pair<String,String> {
    val u=publicLink(link)
    val parts=u.pathSegments.filter(String::isNotEmpty)
    val host=u.host.removePrefix("www.")
    val number=Regex("/jobs/(\\d+)/?$").find(u.encodedPath)?.groupValues?.get(1)
    val key=when {
        host=="google.com" -> {
            val g=Regex("^/about/careers/applications/(?:jobs/results/)+(\\d+)(-[^/]+)?/?$").matchEntire(u.encodedPath)
            if (g!=null) return "google-careers:"+g.groupValues[1] to
                "https://www.google.com/about/careers/applications/jobs/results/"+g.groupValues[1]+g.groupValues[2]
            null
        }
        host=="lifeatcanva.com" && u.encodedPath.startsWith("/en/jobs/") ||
            host=="jobs.smartrecruiters.com" && u.encodedPath.startsWith("/Canva/") ->
            Regex("/(\\d+)(?:[-/]|$)").find(u.encodedPath)?.let { "canva:"+it.groupValues[1] }
        host=="jobs.uber.com" && number!=null -> "$host:$number"
        host=="metacareers.com" -> Regex("/job_details/(\\d+)/?$").find(u.encodedPath)?.let { "$host:"+it.groupValues[1] }
        host.endsWith(".myworkdayjobs.com") -> Regex("_(JR[\\w-]+|R[-\\w]+)/?$",RegexOption.IGNORE_CASE).find(u.encodedPath)?.let {
            u.host+":"+parts.dropWhile { it=="en-US" }.first()+":"+it.groupValues[1]
        }
        host in setOf("job-boards.greenhouse.io","boards.greenhouse.io") && number!=null -> "greenhouse:"+parts.first()+":"+number
        host in setOf("jobs.lever.co","jobs.eu.lever.co","jobs.ashbyhq.com") && parts.size>=2 -> "$host:"+parts[0]+":"+parts[1]
        else -> null
    }
    return if(key==null) searchKey(link,true).let { it to it } else key to u.toString()
}

// Uses the desktop companion schema. Each operation closes its connection before a snapshot can be taken.
class BoardStore(private val store:Store) {
    companion object {
        fun verify(db:SQLiteDatabase) {
            require(db.version in 1..2) { "Update Zebby to open this Boards file." }
            db.rawQuery("PRAGMA application_id",null).use { require(it.moveToFirst() && it.getInt(0)==BOARD_APP_ID) { "Choose a Zebby Boards file." } }
            db.rawQuery("PRAGMA quick_check",null).use { require(it.moveToFirst() && it.getString(0)=="ok") { "The Boards file is damaged." } }
            val columns=mapOf("boards" to "id,company,url,search_key,revision,last_check_id,reviewed_through,last_checked_at,last_attempt_at,total_count,error,created_at",
                "board_checks" to "id,board_id,revision,checked_at,status,pages,total,provider,model,error",
                "board_jobs" to "board_id,revision,identity,url,first_check_id,last_check_id")
            columns.forEach { (t,c) -> require(Store.columns(db,t).containsAll(c.split(","))) { "Incomplete Boards file." } }
            if(db.version==2) require("instructions" in Store.columns(db,"boards") && "matches" in Store.columns(db,"board_jobs"))
        }
    }
    private fun <T> access(write:Boolean=false,block:(SQLiteDatabase)->T):T=store.exclusive {
        require(store.hasDatabase)
        val file=store.boardFile
        val fresh=!file.exists()
        SQLiteDatabase.openDatabase(file.path,null,if(fresh) SQLiteDatabase.CREATE_IF_NECESSARY else SQLiteDatabase.OPEN_READWRITE,
            { throw IllegalArgumentException("Unable to open Boards. Your file was kept.") }).use { db ->
            db.rawQuery("PRAGMA journal_mode=DELETE",null).use { it.moveToFirst() }
            db.setForeignKeyConstraintsEnabled(true)
            if(!fresh) require(db.version in 1..2) { "Update Zebby before editing these boards." }
            val prepare=fresh || db.version==1 || Store.columns(db,"board_job_details").isEmpty()
            if(!write && !prepare) return@use block(db)
            db.beginTransaction()
            try {
                if(fresh) {
                    db.execSQL("PRAGMA application_id=$BOARD_APP_ID")
                    db.version=2
                    db.execSQL("""CREATE TABLE boards (id TEXT PRIMARY KEY, company TEXT NOT NULL, url TEXT NOT NULL,
      search_key TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL DEFAULT 1, instructions TEXT NOT NULL DEFAULT '',
      last_check_id INTEGER NOT NULL DEFAULT 0, reviewed_through INTEGER NOT NULL DEFAULT 0,
      last_checked_at TEXT NOT NULL DEFAULT '', last_attempt_at TEXT NOT NULL DEFAULT '',
      total_count INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)""")
                    db.execSQL("""CREATE TABLE board_checks (id INTEGER PRIMARY KEY AUTOINCREMENT, board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, checked_at TEXT NOT NULL, status TEXT NOT NULL,
      pages INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '')""")
                    db.execSQL("""CREATE TABLE board_jobs (board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, identity TEXT NOT NULL, url TEXT NOT NULL,
      first_check_id INTEGER NOT NULL, last_check_id INTEGER NOT NULL, matches INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY(board_id, revision, identity))""")
                    db.execSQL("""CREATE INDEX board_jobs_unreviewed ON board_jobs(board_id, revision, first_check_id)""")
                } else if(db.version==1) {
                    verify(db)
                    db.execSQL("ALTER TABLE boards ADD COLUMN instructions TEXT NOT NULL DEFAULT ''")
                    db.execSQL("ALTER TABLE board_jobs ADD COLUMN matches INTEGER NOT NULL DEFAULT 1")
                    db.version=2
                }
                if(prepare) db.execSQL("""CREATE TABLE IF NOT EXISTS board_job_details (board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, identity TEXT NOT NULL, title TEXT NOT NULL, department TEXT NOT NULL, location TEXT NOT NULL,
      check_id INTEGER NOT NULL, PRIMARY KEY(board_id,revision,identity))""")
                val result=block(db)
                db.setTransactionSuccessful()
                result
            } finally { db.endTransaction(); if(write || !fresh) store.changed() }
        }
    }
    private fun Cursor.s(key:String)=getString(getColumnIndexOrThrow(key)).orEmpty()
    private fun rows(db:SQLiteDatabase)=db.rawQuery("""SELECT b.*, (SELECT count(*) FROM board_jobs j WHERE
        j.board_id=b.id AND j.revision=b.revision AND j.matches=1 AND j.first_check_id>b.reviewed_through) AS added,
        (SELECT d.title FROM board_jobs j JOIN board_job_details d ON d.board_id=j.board_id AND d.revision=j.revision
            AND d.identity=j.identity AND d.check_id=j.last_check_id
            WHERE j.board_id=b.id AND j.revision=b.revision AND j.matches=1 AND j.first_check_id>b.reviewed_through
            ORDER BY j.first_check_id DESC,lower(d.title),j.url LIMIT 1) AS newest_title
        FROM boards b ORDER BY created_at,id""",null).use { c -> buildList {
        while(c.moveToNext()) add(Board(c.s("id"),c.s("company"),c.s("url"),c.s("instructions"),c.s("revision").toInt(),
            c.s("last_check_id").toLong(),c.s("last_checked_at"),c.s("reviewed_through").toLong(),c.s("total_count").toInt(),
            c.s("error"),c.s("added").toInt(),store.file.name,c.s("newest_title")))
    } }
    fun all()=access { rows(it) }
    private fun checkBoard(db:SQLiteDatabase,b:Board) {
        require(rows(db).any { it==b }) { "This board changed. Open it again." }
    }
    fun save(original:Board?,company:String,url:String,rule:String)=access(true) { db ->
        if(original!=null) checkBoard(db,original)
        require(company.isNotBlank() && company.length<=120 && rule.length<=2000 && url.length<=4000) { "Check the company, link and instructions." }
        val normalized=searchKey(url)
        val key=if(rule.isBlank()) normalized else JSONArray(listOf(normalized,rule.trim())).toString().replace("\\/","/")
        val id=original?.id ?: id()
        require(rows(db).none { it.id!=id && searchKey(it.url)==normalized && it.instructions==rule.trim() }) { "This board is already saved." }
        val values=arrayOf(company.trim(),url.trim(),key,rule.trim(),id)
        if(original==null) db.execSQL("INSERT INTO boards(company,url,search_key,instructions,id,created_at) VALUES(?,?,?,?,?,?)",values+now())
        else {
            db.execSQL("UPDATE boards SET company=?,url=?,search_key=?,instructions=? WHERE id=?",values)
            if(searchKey(original.url)!=normalized || original.instructions!=rule.trim()) db.execSQL("""UPDATE boards SET revision=revision+1,
                last_check_id=0,reviewed_through=0,last_checked_at='',last_attempt_at='',total_count=0,error='' WHERE id=?""",arrayOf(id))
        }
        rows(db).first { it.id==id }
    }
    fun remove(b:Board)=access(true) { db -> checkBoard(db,b); db.delete("boards","id=?",arrayOf(b.id)) }
    fun reviewed(b:Board)=access(true) { db ->
        checkBoard(db,b);db.execSQL("UPDATE boards SET reviewed_through=last_check_id WHERE id=?",arrayOf(b.id))
    }
    fun listings(b:Board)=access { db ->
        checkBoard(db,b)
        db.rawQuery("""SELECT j.url,j.first_check_id,d.title,d.department,d.location FROM board_jobs j
            LEFT JOIN board_job_details d ON d.board_id=j.board_id AND d.revision=j.revision AND d.identity=j.identity AND d.check_id=j.last_check_id
            WHERE j.board_id=? AND j.revision=? AND j.matches=1 AND (j.first_check_id>? OR j.last_check_id=?) ORDER BY lower(d.title),j.url""",
            arrayOf(b.id,b.revision.toString(),b.reviewed.toString(),b.last.toString())).use { c -> buildList {
            while(c.moveToNext()) add(Posting(c.s("url"),c.s("title"),c.s("department"),c.s("location"),fresh=c.getLong(1)>b.reviewed))
        } }
    }
    fun known(b:Board)=access { db ->
        checkBoard(db,b)
        db.rawQuery("SELECT identity,matches FROM board_jobs WHERE board_id=? AND revision=?",arrayOf(b.id,b.revision.toString())).use { c ->
            buildMap { while(c.moveToNext()) put(c.getString(0),c.getInt(1)==1) }
        }
    }
    fun finish(b:Board,scan:Scan?,error:String="")=access(true) { db ->
        checkBoard(db,b)
        val time=now()
        val jobs=scan?.jobs.orEmpty().associateBy { it.identity }
        val matched=jobs.values.count { it.matches }
        val check=db.compileStatement("""INSERT INTO board_checks(board_id,revision,checked_at,status,pages,total,provider,model,error)
            VALUES(?,?,?,?,?,?,?,?,?)""").use { q ->
            q.bindString(1,b.id);q.bindLong(2,b.revision.toLong());q.bindString(3,time);q.bindString(4,if(scan==null) "failed" else "complete")
            q.bindLong(5,scan?.pages?.toLong() ?: 0);q.bindLong(6,matched.toLong());q.bindString(7,scan?.provider.orEmpty())
            q.bindString(8,scan?.model.orEmpty());q.bindString(9,error);q.executeInsert()
        }
        if(scan==null) db.execSQL("UPDATE boards SET last_attempt_at=?,error=? WHERE id=?",arrayOf<Any>(time,error,b.id))
        else {
            jobs.forEach { (key,job) ->
                val url=postingIdentity(job.url).second
                db.execSQL("INSERT OR IGNORE INTO board_jobs(board_id,revision,identity,url,first_check_id,last_check_id,matches) VALUES(?,?,?,?,?,?,?)",arrayOf<Any>(b.id,b.revision,key,url,check,check,if(job.matches) 1 else 0))
                db.execSQL("UPDATE board_jobs SET last_check_id=?,url=? WHERE board_id=? AND revision=? AND identity=?",arrayOf<Any>(check,url,b.id,b.revision,key))
                db.execSQL("INSERT OR REPLACE INTO board_job_details(board_id,revision,identity,title,department,location,check_id) VALUES(?,?,?,?,?,?,?)",
                    arrayOf<Any>(b.id,b.revision,key,job.title.take(300),job.department.take(200),job.location.take(300),check))
            }
            db.execSQL("""UPDATE boards SET last_check_id=?,last_checked_at=?,last_attempt_at=?,total_count=?,error='',
                reviewed_through=CASE WHEN last_check_id=0 THEN ? ELSE reviewed_through END WHERE id=?""",arrayOf<Any>(check,time,time,matched,check,b.id))
        }
    }
}
