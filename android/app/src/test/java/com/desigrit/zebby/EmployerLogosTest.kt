package com.desigrit.zebby

import android.content.Context
import android.content.ContextWrapper
import androidx.test.core.app.ApplicationProvider
import com.desigrit.zebby.ui.*
import java.io.ByteArrayInputStream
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

    @Test fun allIndexedMarksShipTogetherAndDecodeOffline() {
        val data = context.assets.open("employer-logos.tsv").use { it.readBytes() }
        val index = LogoIndex(data.inputStream())
        val pack = context.assets.open(LOGO_PACK).use { it.readBytes() }
        val lines = data.decodeToString().trimEnd().lines()
        val (digest, size, count) = lines.first().split('\t')
        assertEquals(digest, MessageDigest.getInstance("SHA-256").digest(pack).joinToString("") { "%02x".format(it) })
        assertEquals(size.toInt(), pack.size)
        assertEquals(4291, count.toInt())
        var webps = 0
        var vectors = 0
        for (line in lines.drop(1)) {
            val fields = line.split('\t')
            val mark = checkNotNull(index.find(fields[5])) { fields[5] }
            assertEquals(fields[5], fields[0].toInt(), mark.offset)
            val bytes = pack.copyOfRange(mark.offset, mark.offset + mark.size)
            val image = checkNotNull(mark.decode(bytes)) { fields[5] }
            assertEquals(fields[5], 64, image.width)
            assertEquals(fields[5], 64, image.height)
            image.recycle()
            if (mark.vector) vectors++ else webps++
        }
        assertEquals(1425, webps)
        assertEquals(2866, vectors)
    }

    @Test fun aliasesAreConservative() {
        val index = LogoIndex(context.assets.open("employer-logos.tsv"))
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
        val rows = "digest\t2\t2\n0\t1\tauto\t-\ta\tExample One\tShared\n1\t1\tauto\t-\tb\tExample Two\tShared\n"
        val index = LogoIndex(rows.byteInputStream())
        assertNull(index.find("Shared"))
        assertNotNull(index.find("example-one"))
    }

    @Test fun originalDrawablesAndUnknownNamesSkipThePack() = runBlocking {
        val logos = EmployerLogos(context) { throw AssertionError("Unexpected asset read") }
        assertNotNull(employerIcon("Microsoft Corporation"))
        assertNull(logos.load("Microsoft Corporation"))
        assertNull(logos.load("Outside the catalog"))
        assertNull(logos.load(" "))
    }

    @Test(timeout = 20000) fun afterSaveNeverWaitsAndConcurrentRowsShareOneDecode() = runBlocking {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val count = AtomicInteger()
        val logos = EmployerLogos(context) {
            count.incrementAndGet()
            started.countDown()
            check(release.await(10, TimeUnit.SECONDS))
            context.assets.open(LOGO_PACK)
        }
        assertNull(logos.cached("100tb"))
        logos.afterSave("100tb")
        assertTrue(started.await(5, TimeUnit.SECONDS))
        val rows = List(12) { async(start = CoroutineStart.UNDISPATCHED) { logos.load("100tb, Inc.") } }
        release.countDown()
        val result = rows.awaitAll()
        val first = checkNotNull(result.first())
        result.forEach { assertSame(first, it) }
        assertEquals(1, count.get())
        assertSame(first, logos.cached("100tb"))
    }

    @Test fun coldLookupsSeekToJustTheRequestedRecordAndNeverExtractFiles() = runBlocking {
        val pack = context.assets.open(LOGO_PACK).use { it.readBytes() }
        val index = LogoIndex(context.assets.open("employer-logos.tsv"))
        val reads = AtomicInteger()
        val logos = EmployerLogos(context) {
            object : ByteArrayInputStream(pack) {
                override fun read(buf: ByteArray, off: Int, len: Int): Int {
                    val n = super.read(buf, off, len)
                    if (n > 0) reads.addAndGet(n)
                    return n
                }
            }
        }
        for (company in listOf("Zyte", "3M", "Hugging Face", ".NET")) {
            reads.set(0)
            assertNotNull(company, logos.load(company))
            assertEquals(index.find(company)!!.size, reads.get())
        }
        assertTrue(folder.root.listFiles()!!.isEmpty())
    }

    @Test fun upgradeDropsOnlyObsoletePrivateDownloads() = runBlocking {
        val legacy = listOf("employer-logos.bin", "simple-icons.json").map {
            File(folder.root, it).apply { writeText("old cache") }
        }
        val keep = File(folder.root, "Applications.sqlite").apply { writeText("saved data") }
        val logos = EmployerLogos(context)
        assertNotNull(logos.load("3M"))
        logos.clearOldDownloads().join()
        assertTrue(legacy.none { it.exists() })
        assertEquals("saved data", keep.readText())
        assertNotNull(EmployerLogos(context).load("Hugging Face"))
    }

    @Test fun missingOrTruncatedRecordFallsBackAndDoesNotPoisonOtherLookups() = runBlocking {
        var attempts = 0
        val logos = EmployerLogos(context) {
            when (++attempts) {
                1 -> throw IOException("unavailable")
                2 -> ByteArrayInputStream(ByteArray(12))
                else -> context.assets.open(LOGO_PACK)
            }
        }
        assertNull(logos.load("3M"))
        assertNull(logos.load("Zyte"))
        assertNotNull(logos.load("3M"))
        assertEquals(3, attempts)
    }
}
