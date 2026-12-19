package com.desigrit.zebby

import android.content.Context
import android.content.ContextWrapper
import androidx.test.core.app.ApplicationProvider
import com.desigrit.zebby.ui.*
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EmployerLogosTest {
    @get:Rule val folder = TemporaryFolder()
    private val context by lazy {
        object : ContextWrapper(ApplicationProvider.getApplicationContext<Context>()) {
            override fun getNoBackupFilesDir(): File = folder.root
        }
    }

    @Test fun everySourceTitleResolvesAndAliasesAreConservative() {
        val data = context.assets.open("employer-logos.tsv").readBytes()
        val index = LogoIndex(data.inputStream())
        val lines = data.decodeToString().trimEnd().lines().drop(1)
        assertEquals(4291, lines.size)
        val realCatalog = System.getenv("ZEBBY_LOGO_SOURCES")?.let { path ->
            val pack = File(path, "employer-logos.bin").readBytes()
            val simple = File(path, "simple-data.json").readBytes()
            assertTrue(index.logos.valid(pack))
            assertTrue(index.simple.valid(simple))
            pack to simple
        }
        for (line in lines) {
            val fields = line.split('\t')
            val mark = checkNotNull(index.find(fields[5])) { fields[5] }
            assertEquals(fields[5], fields[0].toInt(), mark.offset)
            if (realCatalog != null) {
                val source = if (mark.vector) realCatalog.second else realCatalog.first
                val dataSlice = source.copyOfRange(mark.offset, mark.offset + mark.size)
                val image = checkNotNull(mark.decode(dataSlice)) { fields[5] }
                assertEquals(fields[5], 64, image.width)
                assertEquals(fields[5], 64, image.height)
                image.recycle()
            }
        }
        assertNotNull(index.find("Hugging Face"))
        assertEquals(index.find("Hugging Face"), index.find("  HUGGINGFACE, Inc. "))
        assertEquals(index.find("AIB"), index.find("Allied Irish Banks plc"))
        assertEquals(index.find("Métro de Paris"), index.find("Metro de Paris"))
        assertNotNull(index.find("Volkswagen GmbH"))
        assertNotNull(index.find("3M"))
        assertNotEquals(index.find("C"), index.find("C++"))
        assertNull(index.find("Apple Valley"))
        assertNull(index.find("jobs.lever.co"))
        assertNull(index.find("Future Widget Works"))
        assertNull(index.find(""))
    }

    @Test fun ambiguousAliasesNeverGuess() {
        val rows = "digest\t2\tother\t1\t2\n0\t1\tauto\t-\ta\tExample One\tShared\n1\t1\tauto\t-\tb\tExample Two\tShared\n"
        val index = LogoIndex(rows.byteInputStream())
        assertNull(index.find("Shared"))
        assertNotNull(index.find("example-one"))
    }

    private val bytes by lazy { javaClass.getResourceAsStream("/marks.webptest")!!.use { it.readBytes() } }

    private val vector = "M0 0h24v24H0z".toByteArray()
    private fun store(clock: () -> Long = { 0L }, fetch: (LogoSource) -> ByteArray): EmployerLogos {
        fun digest(data: ByteArray) = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }
        val index = "${digest(bytes)}\t${bytes.size}\t${digest(vector)}\t${vector.size}\t3\n" +
            "0\t326\tlight\t-\tlogos/dotnet.svg\t.NET\tdotnet\n" +
            "326\t994\tauto\t-\tlogos/100tb.svg\t100tb\n" +
            "0\t${vector.size}\tlight\tFF0000\tsimple-icons/3m.svg\t3M\n"
        return EmployerLogos(context, fetch, clock) { index.byteInputStream() }
    }

    @Test fun bundledAndUnknownCompaniesSkipTheNetwork() = runBlocking {
        val logos = store { throw AssertionError("Unexpected request") }
        assertNull(logos.load("Microsoft Corporation"))
        assertNull(logos.load("Outside the catalog"))
        assertNull(logos.load(" "))
    }

    @Test(timeout = 20000) fun afterSaveReturnsBeforeDownloadAndConcurrentRowsShareIt() = runBlocking {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val count = AtomicInteger()
        val logos = store { source ->
            count.incrementAndGet()
            started.countDown()
            assertTrue(release.await(10, TimeUnit.SECONDS))
            assertEquals(bytes.size, source.size)
            bytes
        }
        assertNull(logos.cached("100tb"))
        logos.afterSave("100tb")
        assertTrue(started.await(5, TimeUnit.SECONDS))
        val rows = List(12) { async(start = CoroutineStart.UNDISPATCHED) { logos.load("100tb, Inc.") } }
        release.countDown()
        val first = rows.awaitAll().first()!!
        assertEquals(64, first.bitmap.width)
        assertEquals(1, count.get())
        assertSame(first, logos.load("100tb"))
        assertSame(first, logos.cached("100tb"))
        val offline = store { throw AssertionError("Catalog should be available offline") }
        assertEquals(64, offline.load("dotnet")!!.bitmap.height)
        assertFalse(offline.load(".NET")!!.bitmap.sameAs(first.bitmap))
    }

    @Test fun librariesLoadIndependentlyAndUseOnlyFixedUrls() = runBlocking {
        val requests = mutableListOf<String>()
        val logos = store { source ->
            requests.add(source.url)
            if (source.url.endsWith("icons.json")) vector else throw IOException("offline")
        }
        assertNull(logos.load("100tb"))
        val icon = logos.load("3M, Inc.")!!
        assertEquals(android.graphics.Color.RED, icon.bitmap.getPixel(32,32))
        assertEquals(2, requests.size)
        assertTrue(requests.first().endsWith("/employer-logos.bin"))
        assertTrue(requests.last().endsWith("/icons.json"))
        assertTrue(requests.none { it.contains("3M") || it.contains("100tb") })
        assertNotNull(store { throw AssertionError("No download needed") }.load("3M"))
    }

    @Test fun failedAndCorruptPacksRecoverWithoutRepeatedRequests() = runBlocking {
        var time = 0L
        var attempts = 0
        val logos = store({ time }) {
            when (++attempts) {
                1 -> throw IOException("offline")
                2 -> ByteArray(bytes.size)
                else -> bytes
            }
        }
        assertNull(logos.load("100tb"))
        assertNull(logos.load(".NET"))
        assertEquals(1, attempts)
        time += 60_000
        assertNull(logos.load("100tb"))
        assertFalse(File(folder.root, "employer-logos.bin").exists())
        time += 60_000
        assertNotNull(logos.load("100tb"))
        assertEquals(3, attempts)
        File(folder.root, "employer-logos.bin").writeBytes(ByteArray(bytes.size))
        assertNotNull(store { attempts++; bytes }.load("100tb"))
        assertEquals(4, attempts)
    }
}
