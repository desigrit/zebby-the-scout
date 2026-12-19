package com.desigrit.zebby

import android.app.Application
import com.desigrit.zebby.data.*
import com.desigrit.zebby.network.*
import com.desigrit.zebby.ui.EmployerLogos
import java.io.File

class ZebbyApplication:Application() {
    val store by lazy { Store(this).apply { changed = { sync.schedule() } } }
    val boards by lazy { BoardStore(store) }
    val sync by lazy { DriveSync(this) }
    val vault by lazy { Vault(this) }
    val preferences by lazy { Preferences(this) }
    val contracts by lazy { Contracts(this) }
    val http by lazy { Http() }
    val engine by lazy { AnalysisEngine(http,contracts,vault) }
    val credits by lazy { Credits(http,vault) }
    val cloud by lazy { CloudSync(this,store) }
    internal val employerLogos by lazy { EmployerLogos(this) }
    val listing by lazy { ListingReader(http) }
    override fun onCreate() {
        super.onCreate()
        employerLogos.clearOldDownloads()
    }

    @Synchronized fun log(event:String,error:Throwable?=null) {
        // Deliberately excludes exception messages, URLs, requests, keys, resumes and job content.
        val folder=File(filesDir,"logs").apply { mkdirs() };val file=File(folder,"zebby.log")
        if(file.length()>512*1024) file.renameTo(File(folder,"zebby-previous.log"))
        val info=(error as? DatabaseImportError)?.diagnostic.orEmpty()
        file.appendText("$info ${now()} $event ${error?.javaClass?.simpleName.orEmpty()}\n")
    }
}
