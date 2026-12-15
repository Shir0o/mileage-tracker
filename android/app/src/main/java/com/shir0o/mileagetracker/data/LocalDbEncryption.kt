package com.shir0o.mileagetracker.data

import java.io.File
import java.io.FileInputStream
import java.security.SecureRandom

/**
 * Pure helpers shared by the SQLCipher database setup and its one-time
 * plaintext-to-encrypted migration.
 */
internal object LocalDbEncryption {
    const val DATABASE_NAME = "mileage_tracker.db"

    private const val PASSPHRASE_BYTES = 32
    private val PLAINTEXT_HEADER = "SQLite format 3\u0000".toByteArray(Charsets.US_ASCII)
    private val HEX_DIGITS = "0123456789abcdef".toCharArray()

    /**
     * SQLite writes this 16-byte header only for unencrypted databases.
     * SQLCipher databases start with a random per-database salt instead.
     */
    fun isPlaintextDatabase(file: File): Boolean {
        if (!file.isFile || file.length() < PLAINTEXT_HEADER.size) return false
        return runCatching {
            FileInputStream(file).use { input ->
                val header = ByteArray(PLAINTEXT_HEADER.size)
                var offset = 0
                while (offset < header.size) {
                    val read = input.read(header, offset, header.size - offset)
                    if (read < 0) return false
                    offset += read
                }
                header.contentEquals(PLAINTEXT_HEADER)
            }
        }.getOrDefault(false)
    }

    /** Generates a 256-bit passphrase as 64 lowercase hex characters. */
    fun generatePassphrase(random: SecureRandom = SecureRandom()): String {
        val bytes = ByteArray(PASSPHRASE_BYTES)
        random.nextBytes(bytes)
        return hexString(bytes)
    }

    fun hexString(bytes: ByteArray): String = buildString(bytes.size * 2) {
        for (byte in bytes) {
            val value = byte.toInt() and 0xFF
            append(HEX_DIGITS[value ushr 4])
            append(HEX_DIGITS[value and 0x0F])
        }
    }
}
