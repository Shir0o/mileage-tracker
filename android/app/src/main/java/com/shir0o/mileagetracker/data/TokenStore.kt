package com.shir0o.mileagetracker.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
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
    private val cipher = KeystoreAesCipher(KEY_ALIAS)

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
            prefs[KEY_BACKEND_URL] = cipher.encrypt(normalizeUrl(url))
            prefs[KEY_INGEST_TOKEN] = cipher.encrypt(token.trim())
        }
    }

    suspend fun saveBackendUrl(url: String) {
        dataStore.edit { prefs ->
            prefs[KEY_BACKEND_URL] = cipher.encrypt(normalizeUrl(url))
        }
    }

    suspend fun saveIngestToken(token: String) {
        dataStore.edit { prefs ->
            prefs[KEY_INGEST_TOKEN] = cipher.encrypt(token.trim())
        }
    }

    suspend fun clear() {
        dataStore.edit { prefs -> prefs.clear() }
    }

    private fun normalizeUrl(url: String): String = url.trim().trimEnd('/')

    private fun decryptSafely(payload: String): String? = cipher.decryptOrNull(payload)

    private companion object {
        const val KEY_ALIAS = "mileage_tracker_ingest_key"

        val KEY_BACKEND_URL = stringPreferencesKey("backend_url")
        val KEY_INGEST_TOKEN = stringPreferencesKey("ingest_token")
    }
}
