package com.desigrit.zebby.data

import android.database.sqlite.SQLiteDatabase
import android.util.Log
import java.io.File
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption

const val BOARD_APP_ID = 0x5a424259
const val DB_MAX_BYTES = 512L * 1024 * 1024
fun companionName(name: String) = name.substringBeforeLast('.') + "-boards.sqlite"

fun databaseChoice(name: String): Boolean {
    val base = name.substringBeforeLast('.').lowercase()
    return name.substringAfterLast('.').lowercase() in listOf("sqlite", "db", "sqlite3") &&
        !base.endsWith("-boards") && !base.startsWith("zebby-pending-") &&
        "-before-android-" !in base && !base.endsWith("-backup") && !base.startsWith(".")
}

fun InputStream.copyDatabase(to: File) {
    to.outputStream().use { out ->
        val buffer = ByteArray(65536)
        var bytes = 0L
        while (true) {
            val n = read(buffer)
            if (n == -1) break
            bytes += n
            require(bytes <= DB_MAX_BYTES) { "This database is larger than 512 MB." }
            out.write(buffer, 0, n)
        }
        out.fd.sync()
    }
}

fun File.digest() = inputStream().use { it.sha256Bounded() }

fun File.validateDatabase(boards: Boolean = false) {
    var version = -1
    try {
        require(length() > 0) { "The file is empty. Let it finish downloading, then try again." }
        require(length() <= DB_MAX_BYTES) { "This database is larger than 512 MB." }
        require(inputStream().use { it.readBounded(16) }.contentEquals("SQLite format 3\u0000".toByteArray())) {
            "This file isn't a complete SQLite database. Download it again."
        }
        SQLiteDatabase.openDatabase(path, null, SQLiteDatabase.OPEN_READONLY, {
            throw IllegalArgumentException("The database is damaged. Choose a complete copy.")
        }).use { db ->
            version = db.version
            val isBoards = db.rawQuery("PRAGMA application_id", null).use { it.moveToFirst(); it.getInt(0) == BOARD_APP_ID }
            if (boards) {
                require(isBoards) { "Choose the matching Boards file." }
                BoardStore.verify(db)
            } else {
                require(!isBoards) { "This is a Boards file. Choose the Applications database first." }
                Store.verify(db)
            }
        }
    } catch (e: Exception) {
        val diagnostic = "database.validate kind=" + (if (boards) "boards" else "applications") +
            " bytes=" + length() + " schema=" + version + " reason=" + e.javaClass.simpleName
        Log.w("Zebby", diagnostic)
        throw DatabaseImportError(diagnostic, if (e is IllegalArgumentException) e.message!! else
            "This database couldn't be read. Download a complete copy and try again.")
    }
}
class DatabaseImportError(val diagnostic: String, message: String) : IllegalArgumentException(message)

fun File.replaceFile(destination: File) {
    Files.move(toPath(), destination.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
}
