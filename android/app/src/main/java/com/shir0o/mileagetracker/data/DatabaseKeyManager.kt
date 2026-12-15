package com.shir0o.mileagetracker.data

import android.content.Context

/**
 * Owns the SQLCipher passphrase for [LocalDb]. The random 256-bit passphrase
 * is generated once, encrypted under a dedicated Android Keystore AES/GCM key,
 * and persisted as ciphertext. Only the ciphertext touches disk.
 */
internal class DatabaseKeyManager(private val context: Context) {

    private val preferences =
        context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
    private val cipher = KeystoreAesCipher(KEY_ALIAS)

    @Synchronized
    fun getOrCreatePassphrase(): String {
        val stored = preferences.getString(KEY_PASSPHRASE, null)
        if (stored != null) {
            val passphrase = runCatching { cipher.decrypt(stored) }.getOrElse { error ->
                throw IllegalStateException(
                    "Unable to decrypt local database passphrase; Keystore key may be unavailable",
                    error,
                )
            }
            check(passphrase.matches(PASSPHRASE_PATTERN)) {
                "Stored local database passphrase is malformed"
            }
            return passphrase
        }

        val passphrase = LocalDbEncryption.generatePassphrase()
        val committed = preferences.edit()
            .putString(KEY_PASSPHRASE, cipher.encrypt(passphrase))
            .commit()
        check(committed) { "Unable to persist local database passphrase" }
        return passphrase
    }

    private companion object {
        const val PREFERENCES_NAME = "database_cipher"
        const val KEY_PASSPHRASE = "passphrase"
        const val KEY_ALIAS = "mileage_tracker_database_key"
        val PASSPHRASE_PATTERN = Regex("[0-9a-f]{64}")
    }
}
