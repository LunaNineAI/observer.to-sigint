package com.wifimapping.app

import android.content.Context
import android.util.Base64
import androidx.security.crypto.EncryptedFile
import androidx.security.crypto.MasterKeys
import org.json.JSONObject
import java.io.File

class DriveCredentials(context: Context) {
    private val file = File(context.filesDir, "drive.bin")
    private val appContext = context.applicationContext

    data class Saved(
        val apiUrl: String = "",
        val token: String = "",
        val accountId: String = "",
        val recorderAccount: String = "",
        val running: Boolean = false,
        val siteId: String = "",
        val orgId: String = "",
        val viewer: Boolean = false,
        val sync: Boolean = false,
    )

    fun read(): Saved {
        synchronized(lock) {
            val text = readText()
            if (text.isBlank()) return Saved()
            return try {
                val json = JSONObject(text)
                Saved(
                    apiUrl = json.optString("apiUrl"),
                    token = json.optString("token"),
                    accountId = json.optString("accountId"),
                    recorderAccount = json.optString("recorderAccount"),
                    running = json.optBoolean("running"),
                    siteId = json.optString("siteId"),
                    orgId = json.optString("orgId"),
                    viewer = json.optBoolean("viewer"),
                    sync = json.optBoolean("sync"),
                )
            } catch (_: Exception) {
                Saved()
            }
        }
    }

    fun write(saved: Saved) {
        synchronized(lock) {
            val json = JSONObject()
            json.put("apiUrl", saved.apiUrl)
            json.put("token", saved.token)
            json.put("accountId", saved.accountId)
            json.put("recorderAccount", saved.recorderAccount)
            json.put("running", saved.running)
            json.put("siteId", saved.siteId)
            json.put("orgId", saved.orgId)
            json.put("viewer", saved.viewer)
            json.put("sync", saved.sync)
            writeText(json.toString())
        }
    }

    fun update(block: (Saved) -> Saved) {
        synchronized(lock) {
            write(block(read()))
        }
    }

    private fun readText(): String {
        if (!file.exists() || file.length() == 0L) return ""
        return encrypted().openFileInput().bufferedReader().use { it.readText() }
    }

    private fun writeText(text: String) {
        if (file.exists() && !file.delete()) {
            throw IllegalStateException("could not replace the encrypted file")
        }
        encrypted().openFileOutput().bufferedWriter().use { it.write(text) }
    }

    private fun encrypted(): EncryptedFile {
        val alias = MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC)
        return EncryptedFile.Builder(
            file,
            appContext,
            alias,
            EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB,
        ).build()
    }

    companion object {
        private val lock = Any()

        fun accountIdFromToken(token: String): String {
            val parts = token.split('.')
            if (parts.size < 2 || parts[1].isBlank()) return ""
            return try {
                var payload = parts[1]
                val mod = payload.length % 4
                if (mod > 0) payload += "=".repeat(4 - mod)
                val decoded = Base64.decode(payload, Base64.URL_SAFE)
                JSONObject(String(decoded, Charsets.UTF_8)).optString("sub")
            } catch (_: Exception) {
                ""
            }
        }
    }
}
