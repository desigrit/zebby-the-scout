package com.desigrit.zebby.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.SystemClock
import android.util.AtomicFile
import android.util.LruCache
import androidx.core.graphics.PathParser
import java.io.File
import java.io.InputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.text.Normalizer
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.OkHttpClient
import okhttp3.Request

private val spaces = Regex("""\s+""")
private val legalSuffix = Regex("""(?:[,\s]+(?:incorporated|inc|corporation|corp|llc|ltd|limited|plc|pbc|gmbh|sarl|pty|pvt)\.?)+$""")
private val separators = Regex("""[\p{M}\s\-‐‑’']+""")

internal fun employerName(name: String): String =
    Normalizer.normalize(name.trim(), Normalizer.Form.NFKC).lowercase(Locale.ROOT).replace(spaces, " ")

internal fun String.withoutLegalSuffix(): String = replace(legalSuffix, "")

private fun compact(name: String) = Normalizer.normalize(name, Normalizer.Form.NFD).replace(separators, "")

internal data class EmployerBitmap(val bitmap: Bitmap, val background: String)

internal data class LogoEntry(val offset: Int, val size: Int, val background: String, val rgb: String) {
    val vector get() = rgb != "-"
    fun decode(bytes: ByteArray): Bitmap? {
        if (!vector) return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        val path = PathParser.createPathFromPathData(bytes.toString(Charsets.US_ASCII)) ?: return null
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#$rgb") }
        return Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888).also { image ->
            val canvas = Canvas(image)
            canvas.scale(64f / 24, 64f / 24)
            canvas.drawPath(path, paint)
        }
    }
}

internal data class LogoSource(val url: String, val digest: String, val size: Int) {
    fun valid(bytes: ByteArray): Boolean = bytes.size == size &&
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) } == digest
}

/** Original names take precedence. Only accept a spelling variant when it identifies a single mark. */
internal class LogoIndex(input: InputStream) {
    val logos: LogoSource
    val simple: LogoSource
    private val names = HashMap<String, LogoEntry>()
    private val variants = HashMap<String, LogoEntry?>()

    init {
        input.bufferedReader().use { reader ->
            val header = reader.readLine().split('\t')
            logos = LogoSource(PACK_URL, header[0], header[1].toInt())
            simple = LogoSource(SIMPLE_URL, header[2], header[3].toInt())
            var offset = 0
            repeat(header[4].toInt()) {
                val fields = reader.readLine().split('\t')
                val mark = LogoEntry(fields[0].toInt(), fields[1].toInt(), fields[2], fields[3])
                require(mark.size in 1..65536)
                if (mark.vector) require(mark.offset in 0..simple.size - mark.size)
                else {
                    require(mark.offset == offset)
                    offset += mark.size
                }
                val title = employerName(fields[5])
                require(names.put(title, mark) == null)
                for (i in 5 until fields.size) {
                    val key = compact(employerName(fields[i]))
                    if (key.isNotEmpty()) variants[key] =
                        if (key !in variants || variants[key] == mark) mark else null
                }
            }
            require(offset == logos.size && reader.readLine() == null)
        }
    }

    fun find(company: String): LogoEntry? {
        val name = employerName(company)
        val base = name.withoutLegalSuffix()
        return names[name] ?: names[base] ?: variants[compact(name)] ?: variants[compact(base)]
    }
}

// The two fixed public URLs are independent of user input. No employer names are transmitted.
private const val PACK_URL = "https://github.com/desigrit/zebby-the-scout/releases/download/android-v0.4.2/employer-logos.bin"
private const val SIMPLE_URL = "https://cdn.jsdelivr.net/npm/@iconify-json/simple-icons@1.2.107/icons.json"

private val logoClient by lazy {
    OkHttpClient.Builder().followSslRedirects(false).callTimeout(45, TimeUnit.SECONDS).build()
}

private fun downloadLogos(source: LogoSource): ByteArray =
    logoClient.newCall(Request.Builder().url(source.url).build()).execute().use { response ->
        check(response.isSuccessful)
        val stream = checkNotNull(response.body).source()
        check(!stream.request(source.size + 1L))
        stream.readByteArray()
    }

internal class EmployerLogos(
    context: Context,
    private val fetch: (LogoSource) -> ByteArray = ::downloadLogos,
    private val now: () -> Long = SystemClock::elapsedRealtime,
    private val indexSource: () -> InputStream = { context.assets.open("employer-logos.tsv") }
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val catalog = lazy { LogoIndex(indexSource()) }
    private val index by catalog
    private val logos by lazy { Pack(context, "employer-logos.bin", index.logos) }
    private val simple by lazy { Pack(context, "simple-icons.json", index.simple) }
    private val images = LruCache<LogoEntry, EmployerBitmap>(96)

    // A warm row can paint immediately without touching storage on the UI thread.
    fun cached(company: String): EmployerBitmap? =
        if (catalog.isInitialized()) index.find(company)?.let { images[it] } else null

    fun afterSave(company: String) {
        scope.launch { load(company) }
    }

    suspend fun load(company: String): EmployerBitmap? = withContext(Dispatchers.IO) {
        if (company.isBlank() || employerIcon(company) != null) return@withContext null
        try {
            val mark = index.find(company) ?: return@withContext null
            images[mark] ?: (if (mark.vector) simple else logos).image(mark)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // An unavailable logo must never affect the saved record or raise a form error.
            null
        }
    }

    // Each library has its own download and retry window. Concurrent rows share one verified copy.
    private inner class Pack(context: Context, filename: String, private val source: LogoSource) {
        private val lock = Mutex()
        private val file = AtomicFile(File(context.noBackupFilesDir, filename))
        private var verified = false
        private var retryAt = 0L

        suspend fun image(mark: LogoEntry): EmployerBitmap? = lock.withLock {
            images[mark]?.let { return it }
            if (now() < retryAt) return null
            val bytes = ByteArray(mark.size)
            try {
                ensurePack()
                RandomAccessFile(file.baseFile, "r").use {
                    it.seek(mark.offset.toLong())
                    it.readFully(bytes)
                }
            } catch (error: Exception) {
                verified = false
                retryAt = now() + 60_000L
                throw error
            }
            val bitmap = mark.decode(bytes) ?: return null
            EmployerBitmap(bitmap, mark.background).also { images.put(mark, it) }
        }

        private fun ensurePack() {
            if (verified && file.baseFile.length() == source.size.toLong()) return
            if (file.baseFile.length() != source.size.toLong() || !source.valid(file.readFully())) {
                val bytes = fetch(source)
                check(source.valid(bytes))
                val output = file.startWrite()
                try {
                    output.write(bytes)
                    file.finishWrite(output)
                } catch (error: Exception) {
                    file.failWrite(output)
                    throw error
                }
            }
            verified = true
        }
    }
}
