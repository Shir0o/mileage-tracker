package com.shir0o.mileagetracker.data

import java.io.File
import net.zetetic.database.sqlcipher.SQLiteDatabase

/**
 * Converts a legacy plaintext Room database to SQLCipher in place, exactly
 * once. The plaintext file is only replaced after the encrypted copy has been
 * exported and verified, so a failure leaves the original readable and the
 * migration is retried on the next launch.
 */
internal class LocalDbMigrator(
    private val databaseFile: File,
    private val passphrase: String,
) {
    private val encryptedTemp = File(databaseFile.parentFile, "${databaseFile.name}.encrypted")
    private val plaintextBackup = File(databaseFile.parentFile, "${databaseFile.name}.plaintext.bak")

    fun migrateIfNeeded() {
        recoverInterruptedMigration()

        if (!LocalDbEncryption.isPlaintextDatabase(databaseFile)) {
            encryptedTemp.delete()
            deleteSidecars(encryptedTemp)
            return
        }

        encryptedTemp.delete()
        deleteSidecars(encryptedTemp)
        try {
            val userVersion = exportPlaintextTo(encryptedTemp)
            verifyEncrypted(encryptedTemp, userVersion)
            replacePlaintextWithEncrypted()
        } catch (error: Throwable) {
            encryptedTemp.delete()
            deleteSidecars(encryptedTemp)
            throw error
        }
    }

    private fun recoverInterruptedMigration() {
        when {
            plaintextBackup.exists() && !databaseFile.exists() && encryptedTemp.exists() -> {
                check(encryptedTemp.renameTo(databaseFile)) {
                    "Failed to finish interrupted database migration"
                }
                plaintextBackup.delete()
            }
            plaintextBackup.exists() && !databaseFile.exists() -> {
                check(plaintextBackup.renameTo(databaseFile)) {
                    "Failed to restore plaintext database backup"
                }
            }
            plaintextBackup.exists() && databaseFile.exists() -> {
                plaintextBackup.delete()
            }
        }
    }

    private fun exportPlaintextTo(output: File): Int {
        var userVersion = 0
        val plaintext = SQLiteDatabase.openOrCreateDatabase(databaseFile, ByteArray(0), null, null)
        try {
            userVersion = plaintext.rawQuery("PRAGMA user_version", emptyArray<String>()).use { cursor ->
                if (cursor.moveToFirst()) cursor.getInt(0) else 0
            }
            plaintext.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", emptyArray<String>()).use { it.moveToFirst() }
            plaintext.execSQL(
                "ATTACH DATABASE ? AS encrypted KEY ?",
                arrayOf<Any>(output.absolutePath, passphrase),
            )
            try {
                plaintext.rawExecSQL("SELECT sqlcipher_export('encrypted')")
            } finally {
                plaintext.execSQL("DETACH DATABASE encrypted")
            }
        } finally {
            plaintext.close()
        }
        return userVersion
    }

    private fun verifyEncrypted(file: File, expectedUserVersion: Int) {
        check(file.isFile && file.length() > 0) { "Encrypted database was not created" }
        check(!LocalDbEncryption.isPlaintextDatabase(file)) {
            "Encrypted database still has a plaintext SQLite header"
        }

        val encrypted = SQLiteDatabase.openDatabase(
            file.absolutePath,
            passphrase,
            null,
            SQLiteDatabase.OPEN_READWRITE,
            null,
        )
        try {
            val version = encrypted.rawQuery("PRAGMA user_version", emptyArray<String>()).use { cursor ->
                if (cursor.moveToFirst()) cursor.getInt(0) else -1
            }
            if (version != expectedUserVersion) {
                encrypted.rawExecSQL("PRAGMA user_version = $expectedUserVersion")
            }
            val tables = encrypted.rawQuery("SELECT COUNT(*) FROM sqlite_master", emptyArray<String>()).use { cursor ->
                if (cursor.moveToFirst()) cursor.getInt(0) else 0
            }
            check(tables > 0) { "Encrypted database contains no schema" }
        } finally {
            encrypted.close()
        }
    }

    private fun replacePlaintextWithEncrypted() {
        deleteSidecars(databaseFile)
        check(databaseFile.renameTo(plaintextBackup)) {
            "Failed to back up plaintext database"
        }
        if (!encryptedTemp.renameTo(databaseFile)) {
            plaintextBackup.renameTo(databaseFile)
            throw IllegalStateException("Failed to replace plaintext database with encrypted database")
        }
        plaintextBackup.delete()
    }

    private fun deleteSidecars(file: File) {
        val parent = file.parentFile ?: return
        for (suffix in SIDECAR_SUFFIXES) {
            File(parent, file.name + suffix).delete()
        }
    }

    private companion object {
        val SIDECAR_SUFFIXES = listOf("-wal", "-shm", "-journal")
    }
}
