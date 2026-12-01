package com.shir0o.mileagetracker.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import java.nio.ByteBuffer
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.io.IOException

private val Context.secureConfigStore: DataStore<Preferences> by preferencesDataStore(name = "secure_config")

data class BackendConfig(
    val backendUrl: String,
    val ingestToken: String,
)

/**
 * Stores the backend URL and the scoped ingest bearer token in Jetpack
 * DataStore, encrypted with an AES/GCM key held in the Android Keystore.
 */
class SecureTokenStore(private val context: Context) {

    private val dataStore = context.secureConfigStore

    private val preferences: Flow<Preferences> = dataStore.data.catch { error ->
        if (error is IOException) {
            emit(emptyPreferences())
        } else {
            throw error
        }
    }

    val backendUrl: Flow<String?> = preferences.map { prefs ->
        prefs[KEY_BACKEND_URL]?.let(::decryptSafely)
    }

    val ingestToken: Flow<String?> = preferences.map { prefs ->
        prefs[KEY_INGEST_TOKEN]?.let(::decryptSafely)
    }

    suspend fun config(): BackendConfig? {
        val prefs = preferences.first()
        val url = prefs[KEY_BACKEND_URL]?.let(::decryptSafely)?.takeIf { it.isNotBlank() }
        val token = prefs[KEY_INGEST_TOKEN]?.let(::decryptSafely)?.takeIf { it.isNotBlank() }
        if (url == null || token == null) return null
        return BackendConfig(backendUrl = normalizeUrl(url), ingestToken = token)
    }

    suspend fun saveBackend(url: String, token: String) {
        dataStore.edit { prefs ->
            prefs[KEY_BACKEND_URL] = encrypt(normalizeUrl(url))
            prefs[KEY_INGEST_TOKEN] = encrypt(token.trim())
        }
    }

    suspend fun saveBackendUrl(url: String) {
        dataStore.edit { prefs ->
            prefs[KEY_BACKEND_URL] = encrypt(normalizeUrl(url))
        }
    }

    suspend fun saveIngestToken(token: String) {
        dataStore.edit { prefs ->
            prefs[KEY_INGEST_TOKEN] = encrypt(token.trim())
        }
    }

    suspend fun clear() {
        dataStore.edit { prefs -> prefs.clear() }
    }

    private fun normalizeUrl(url: String): String = url.trim().trimEnd('/')

    private fun encrypt(plainText: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val iv = cipher.iv
        val cipherText = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))
        val payload = ByteBuffer.allocate(1 + iv.size + cipherText.size)
            .put(iv.size.toByte())
            .put(iv)
            .put(cipherText)
            .array()
        return Base64.encodeToString(payload, Base64.NO_WRAP)
    }

    private fun decrypt(payload: String): String {
        val bytes = Base64.decode(payload, Base64.NO_WRAP)
        require(bytes.isNotEmpty()) { "Empty encrypted payload" }
        val ivLength = bytes[0].toInt() and 0xFF
        require(ivLength in 12..16) { "Unexpected GCM IV length: $ivLength" }
        require(bytes.size > 1 + ivLength) { "Truncated encrypted payload" }
        val iv = bytes.copyOfRange(1, 1 + ivLength)
        val cipherText = bytes.copyOfRange(1 + ivLength, bytes.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(cipherText), Charsets.UTF_8)
    }

    private fun decryptSafely(payload: String): String? = runCatching { decrypt(payload) }.getOrNull()

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = (keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
        if (existing != null) return existing

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(false)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val KEY_ALIAS = "mileage_tracker_ingest_key"
        const val TRANSFORMATION = "AES/GCM/NoPadding"

        val KEY_BACKEND_URL = stringPreferencesKey("backend_url")
        val KEY_INGEST_TOKEN = stringPreferencesKey("ingest_token")
    }
}
