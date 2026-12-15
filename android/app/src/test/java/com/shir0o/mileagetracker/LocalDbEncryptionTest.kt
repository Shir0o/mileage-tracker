package com.shir0o.mileagetracker

import com.shir0o.mileagetracker.data.LocalDbEncryption
import java.io.File
import java.nio.file.Files
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class LocalDbEncryptionTest {

    private fun withTempDir(block: (File) -> Unit) {
        val dir = Files.createTempDirectory("local-db-encryption-test").toFile()
        try {
            block(dir)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun `plaintext sqlite database header is detected`() = withTempDir { dir ->
        val database = File(dir, "mileage_tracker.db")
        database.writeBytes("SQLite format 3\u0000".toByteArray(Charsets.US_ASCII) + byteArrayOf(1, 2, 3))

        assertTrue(LocalDbEncryption.isPlaintextDatabase(database))
    }

    @Test
    fun `encrypted database without sqlite header is not treated as plaintext`() = withTempDir { dir ->
        val database = File(dir, "mileage_tracker.db")
        database.writeBytes(ByteArray(64) { index -> (index * 7).toByte() })

        assertFalse(LocalDbEncryption.isPlaintextDatabase(database))
    }

    @Test
    fun `missing, empty, and truncated files are not treated as plaintext`() = withTempDir { dir ->
        val missing = File(dir, "missing.db")
        val empty = File(dir, "empty.db").apply { writeBytes(byteArrayOf()) }
        val truncated = File(dir, "truncated.db").apply { writeText("SQLite format 3") }

        assertFalse(LocalDbEncryption.isPlaintextDatabase(missing))
        assertFalse(LocalDbEncryption.isPlaintextDatabase(empty))
        assertFalse(LocalDbEncryption.isPlaintextDatabase(truncated))
    }

    @Test
    fun `generated passphrases are 64 lowercase hex characters and unique`() {
        val first = LocalDbEncryption.generatePassphrase()
        val second = LocalDbEncryption.generatePassphrase()

        assertEquals(64, first.length)
        assertTrue(first.matches(Regex("[0-9a-f]{64}")))
        assertFalse(first == second)
    }
}
