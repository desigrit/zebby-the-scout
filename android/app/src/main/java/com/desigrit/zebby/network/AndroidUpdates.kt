package com.desigrit.zebby.network

import com.desigrit.zebby.BuildConfig
import org.json.JSONObject

private const val feed = "https://zebbythescout.com/android-preview.json"
private val versionPattern = Regex("""(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}""")

internal data class AndroidUpdate(val version: String) {
    init { require(versionPattern.matches(version)) }
    // The feed supplies a version only. Never open a server-supplied download URL.
    val url: String get() = "https://github.com/desigrit/zebby-the-scout/releases/download/" +
        "android-v$version/Zebby-$version-Android-preview.apk"
}

internal suspend fun checkAndroidUpdate(http: Http, installed: String = BuildConfig.VERSION_NAME): AndroidUpdate? {
    require(installed.endsWith("-preview"))
    val current = installed.removeSuffix("-preview")
    require(versionPattern.matches(current))
    val request = http.response(feed, headers = mapOf("Cache-Control" to "no-cache"), deadlineSeconds = 12)
    return http.consume(request) { response ->
        require(response.code == 200 && response.request.url.toString() == feed)
        val data = JSONObject(Http.bounded(response, 4096))
        require(data.getString("channel") == "android-preview")
        val latest = AndroidUpdate(data.getString("version"))
        val device = current.split('.').map(String::toInt)
        val remote = latest.version.split('.').map(String::toInt)
        val difference = device.indices.firstOrNull { device[it] != remote[it] }
        latest.takeIf { difference != null && remote[difference] > device[difference] }
    }
}
