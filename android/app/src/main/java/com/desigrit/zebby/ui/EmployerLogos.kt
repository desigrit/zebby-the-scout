package com.desigrit.zebby.ui

import android.content.Context
import android.content.res.AssetManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.util.AtomicFile
import android.util.LruCache
import androidx.core.graphics.PathParser
import androidx.core.graphics.createBitmap
import androidx.core.graphics.toColorInt
import java.io.DataInputStream
import java.io.File
import java.io.InputStream
import java.text.Normalizer
import java.util.Locale
import java.util.zip.InflaterInputStream
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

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
        val commands = InflaterInputStream(bytes.inputStream()).bufferedReader(Charsets.US_ASCII).use { it.readText() }
        val path = PathParser.createPathFromPathData(commands) ?: return null
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = "#$rgb".toColorInt() }
        return createBitmap(64, 64).also { image ->
            val canvas = Canvas(image)
            canvas.scale(64f / 24, 64f / 24)
            canvas.drawPath(path, paint)
        }
    }
}

/** Original names take precedence. Only accept a spelling variant when it identifies a single mark. */
internal class LogoIndex(input: InputStream) {
    private val names = HashMap<String, LogoEntry>()
    private val variants = HashMap<String, LogoEntry?>()

    init {
        input.bufferedReader().use { reader ->
            val header = reader.readLine().split('\t')
            val packSize = header[1].toInt()
            var offset = 0
            repeat(header[2].toInt()) {
                val fields = reader.readLine().split('\t')
                val mark = LogoEntry(fields[0].toInt(), fields[1].toInt(), fields[2], fields[3])
                require(mark.offset == offset && mark.size in 1..65536)
                offset += mark.size
                val title = employerName(fields[5])
                require(names.put(title, mark) == null)
                for (i in 5 until fields.size) {
                    val key = compact(employerName(fields[i]))
                    if (key.isNotEmpty()) variants[key] =
                        if (key !in variants || variants[key] == mark) mark else null
                }
            }
            require(offset == packSize && reader.readLine() == null)
        }
    }

    fun find(company: String): LogoEntry? {
        val name = employerName(company)
        val base = name.withoutLegalSuffix()
        return names[name] ?: names[base] ?: variants[compact(name)] ?: variants[compact(base)]
    }
}

internal const val LOGO_PACK = "employer-logos.zlogos"

internal class EmployerLogos(
    private val context: Context,
    private val openPack: () -> InputStream = { context.assets.open(LOGO_PACK, AssetManager.ACCESS_RANDOM) }
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val catalog = lazy { LogoIndex(context.assets.open("employer-logos.tsv")) }
    private val index by catalog
    private val images = LruCache<LogoEntry, EmployerBitmap>(96)
    private val decodeLock = Mutex()

    // 0.4.2 stored these two downloads outside the APK. No other user files are involved.
    fun clearOldDownloads() = scope.launch {
        for (name in listOf("employer-logos.bin", "simple-icons.json")) {
            AtomicFile(File(context.noBackupFilesDir, name)).delete()
        }
    }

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
            images[mark] ?: decodeLock.withLock {
                images[mark] ?: read(mark)?.also { images.put(mark, it) }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // An unavailable logo must never affect the saved record or raise a form error.
            null
        }
    }

    // The APK stores the pack uncompressed. Seeking skips all preceding icons without
    // unpacking them, and the stream is closed before we decode the selected record.
    private fun read(mark: LogoEntry): EmployerBitmap? {
        val bytes = ByteArray(mark.size)
        DataInputStream(openPack()).use {
            check(it.skipBytes(mark.offset) == mark.offset)
            it.readFully(bytes)
        }
        val bitmap = mark.decode(bytes) ?: return null
        return EmployerBitmap(bitmap, mark.background)
    }
}
