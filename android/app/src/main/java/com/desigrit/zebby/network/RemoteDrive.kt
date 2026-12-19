package com.desigrit.zebby.network

import com.desigrit.zebby.data.*
import kotlinx.coroutines.ensureActive
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject
import java.io.File
import kotlin.coroutines.coroutineContext

data class DriveItem(val id:String,val name:String,val etag:String,val parent:String,val folder:Boolean=false)
interface RemoteDrive {
    fun item(id:String):DriveItem
    fun download(item:DriveItem,destination:File)
    suspend fun update(item:DriveItem,file:File):DriveItem
}

fun selectPair(items:List<DriveItem>):Pair<DriveItem,DriveItem?> {
    val apps=items.singleOrNull { !it.folder && databaseChoice(it.name) }
        ?: error("Choose one Applications database and its matching Boards file.")
    val boards=items.singleOrNull { it.name.equals(companionName(apps.name),true) && !it.folder &&
        it.parent.isNotEmpty() && it.parent==apps.parent }
    require(items.size==if(boards==null) 1 else 2) { "Choose the matching Boards file from the same folder." }
    return apps to boards
}

private const val GRAPH="https://graph.microsoft.com/v1.0/me/drive"
private const val GOOGLE="https://www.googleapis.com/drive/v2"
private val binary="application/octet-stream".toMediaType()
private fun fileId(value:String):String {
    require(value.matches(Regex("[A-Za-z0-9_!.-]{1,512}")) && value!="." && value!="..") { "Invalid file identifier." }
    return value
}

abstract class DriveApi(private val http:Http,private val token:String,private val origin:String):RemoteDrive {
    abstract fun driveId():String
    protected fun request(url:String,authenticated:Boolean=true):Request.Builder {
        val link=url.toHttpUrl()
        require(link.isHttps && link.port==443 && link.username.isEmpty() && link.password.isEmpty())
        return Request.Builder().url(link).apply {
            if(authenticated) {
                require(link.host==origin)
                header("Authorization","Bearer $token")
            }
        }
    }
    protected fun Response.checkStatus() {
        if(!isSuccessful) throw HttpFailure(code,when(code) {
            401,403 -> "Reconnect your drive and grant access to these files."
            404,410 -> "A linked file was moved or deleted. Choose the database again."
            409,412 -> "The file changed during sync. Sync again to compare both copies."
            else -> "Drive sync could not finish ($code). Try again."
        })
    }
    protected fun fetch(req:Request.Builder)=http.client.newCall(req.build()).execute()
    protected fun json(req:Request.Builder)=fetch(req).use {
        it.checkStatus();JSONObject(Http.bounded(it,8*1024*1024))
    }
    protected fun Response.copyFile(file:File) {
        checkStatus()
        require(code==200) { "The download was incomplete." }
        body!!.byteStream().use { it.copyDatabase(file) }
    }
}
class GoogleDrive(http:Http,token:String):DriveApi(http,token,"www.googleapis.com") {
    override fun driveId()=json(request("$GOOGLE/about?fields=user(permissionId)")).getJSONObject("user").getString("permissionId")
    override fun item(id:String):DriveItem {
        val row=json(request("$GOOGLE/files/"+fileId(id)+"?fields=id,title,etag,parents(id),labels(trashed),fileSize"))
        require(!row.getJSONObject("labels").optBoolean("trashed")) { "This database is in the trash." }
        return DriveItem(row.getString("id"),row.getString("title"),row.getString("etag"),
            row.optJSONArray("parents")?.optJSONObject(0)?.optString("id").orEmpty())
    }
    override fun download(item:DriveItem,destination:File) {
        fetch(request("$GOOGLE/files/"+fileId(item.id)+"?alt=media").header("If-Match",item.etag)).use { it.copyFile(destination) }
    }
    override suspend fun update(item:DriveItem,file:File):DriveItem {
        coroutineContext.ensureActive()
        val response=json(request("https://www.googleapis.com/upload/drive/v2/files/"+fileId(item.id)+"?uploadType=media&fields=id,etag")
            .header("If-Match",item.etag).put(file.asRequestBody(binary)))
        require(response.getString("id")==item.id)
        return item.copy(etag=response.getString("etag"))
    }
}
class OneDrive(http:Http,token:String):DriveApi(http,token,"graph.microsoft.com") {
    override fun driveId()=json(request("$GRAPH?%24select=id")).getString("id")
    private fun read(row:JSONObject)=DriveItem(row.getString("id"),row.getString("name"),row.optString("eTag"),
        row.optJSONObject("parentReference")?.optString("id").orEmpty(),row.has("folder"))
    fun children(parent:String):List<DriveItem> {
        val path=if(parent.isEmpty()) "root" else "items/"+fileId(parent)
        var url="$GRAPH/$path/children?%24select=id,name,eTag,parentReference,folder,file,remoteItem&%24top=200"
        val items=mutableListOf<DriveItem>()
        val seen=mutableSetOf<String>()
        while(url.isNotBlank()) {
            require(seen.add(url) && seen.size<=100) { "Choose a smaller folder." }
            val page=json(request(url))
            val a=page.getJSONArray("value")
            for(i in 0 until a.length()) {
                val row=a.getJSONObject(i)
                if(!row.has("remoteItem") && (row.has("file") || row.has("folder"))) items+=read(row)
            }
            url=page.optString("@odata.nextLink")
        }
        return items.sortedWith(compareByDescending<DriveItem> { it.folder }.thenBy { it.name.lowercase() })
    }
    override fun item(id:String)=read(json(request("$GRAPH/items/"+fileId(id)+"?%24select=id,name,eTag,parentReference,folder")))
    override fun download(item:DriveItem,destination:File) {
        fetch(request("$GRAPH/items/"+fileId(item.id)+"/content")).use { response ->
            if(response.code==302) {
                // Only Graph gets the OAuth token. The temporary URL authorizes the download itself.
                fetch(request(response.header("Location") ?: error("Download expired."),false)).use { it.copyFile(destination) }
            } else response.copyFile(destination)
        }
    }
    override suspend fun update(item:DriveItem,file:File):DriveItem {
        val target="$GRAPH/items/"+fileId(item.id)+"/createUploadSession"
        val session=json(request(target).header("If-Match",item.etag).post("{}".toRequestBody("application/json".toMediaType())))
        val size=file.length()
        val bytes=ByteArray(5*1024*1024)
        var offset=0L
        java.io.DataInputStream(file.inputStream()).use { input ->
            while(offset<size) {
                coroutineContext.ensureActive()
                val count=minOf(bytes.size.toLong(),size-offset).toInt()
                val end=offset+count-1
                input.readFully(bytes,0,count)
                if(end+1==size) require(item(item.id).etag==item.etag) { "OneDrive changed during upload. Sync again." }
                val part=request(session.getString("uploadUrl"),false)
                    .header("Content-Range","bytes $offset-$end/$size").put(bytes.toRequestBody(binary,0,count))
                fetch(part).use { r ->
                    r.checkStatus()
                    if(end+1==size) {
                        require(r.code==200 || r.code==201) { "OneDrive has not confirmed the upload." }
                        val updated=read(JSONObject(Http.bounded(r,1024*1024)))
                        require(updated.id==item.id && updated.etag.isNotBlank())
                        return updated
                    }
                    require(r.code==202)
                }
                offset+=count
            }
        }
        error("The database was empty.")
    }
}
