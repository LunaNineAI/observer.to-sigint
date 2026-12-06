package com.wifimapping.app

import android.content.Context
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import androidx.security.crypto.EncryptedFile
import androidx.security.crypto.MasterKeys
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class Outbox(context: Context) {
    private val journalFile = File(context.filesDir, "outbox.bin")
    private val catalogFile = File(context.filesDir, "catalog.bin")
    private val appContext = context.applicationContext

    fun clear() {
        synchronized(lock) {
            ensureLoadedLocked()
            generation += 1
            journal = JSONArray()
            catalog = JSONObject()
            journalEpoch += 1
            catalogEpoch += 1
            scheduleWriteLocked()
        }
        whenDurable()
    }

    fun replace(catalogText: String, journalText: String) {
        synchronized(lock) {
            ensureLoadedLocked()
            generation += 1
            catalog = if (catalogText.isBlank()) JSONObject() else JSONObject(catalogText)
            journal = if (journalText.isBlank()) JSONArray() else JSONArray(journalText)
            journalEpoch += 1
            catalogEpoch += 1
            scheduleWriteLocked()
        }
        whenDurable()
    }

    fun append(body: JSONObject) {
        synchronized(lock) {
            ensureLoadedLocked()
            journal.put(body)
            journalEpoch += 1
            scheduleWriteLocked()
        }
    }

    fun readJournalText(): String {
        synchronized(lock) {
            ensureLoadedLocked()
            return journal.toString()
        }
    }

    fun readCatalogText(): String {
        synchronized(lock) {
            ensureLoadedLocked()
            return if (catalog.length() == 0) "" else catalog.toString()
        }
    }

    fun writeCatalog(text: String) {
        synchronized(lock) {
            ensureLoadedLocked()
            val incoming = if (text.isBlank()) JSONObject() else JSONObject(text)
            incoming.put("syncedBssids", union(catalog.optJSONArray("syncedBssids"), incoming.optJSONArray("syncedBssids")))
            incoming.put("foldedScanIds", union(catalog.optJSONArray("foldedScanIds"), incoming.optJSONArray("foldedScanIds")))
            catalog = incoming
            catalogEpoch += 1
            compactLocked()
            scheduleWriteLocked()
        }
        whenDurable()
    }

    fun markUploaded(scanIds: Set<String>) {
        stageUploaded(scanIds)
        whenDurable()
    }

    fun stageUploaded(scanIds: Set<String>) {
        synchronized(lock) { stageUploadedLocked(scanIds) }
    }

    private fun stageUploadedLocked(scanIds: Set<String>) {
        if (scanIds.isEmpty()) return
        ensureLoadedLocked()
        for (index in 0 until journal.length()) {
            val item = journal.getJSONObject(index)
            if (scanIds.contains(item.optString("scanId"))) item.put("uploaded", true)
        }
        journalEpoch += 1
        compactLocked()
        scheduleWriteLocked()
    }

    fun addSyncedBssids(bssids: Collection<String>) {
        stageSynced(bssids)
        whenDurable()
    }

    fun stageSynced(bssids: Collection<String>) {
        synchronized(lock) { stageSyncedLocked(bssids) }
    }

    private fun stageSyncedLocked(bssids: Collection<String>) {
        ensureLoadedLocked()
        val merged = linkedSetOf<String>()
        collect(catalog.optJSONArray("syncedBssids"), merged)
        for (bssid in bssids) {
            val normalized = bssid.trim().lowercase()
            if (normalized.isNotEmpty()) merged += normalized
        }
        catalog.put("syncedBssids", JSONArray(merged.toList()))
        catalogEpoch += 1
        scheduleWriteLocked()
    }

    fun syncedBssids(): Set<String> {
        synchronized(lock) {
            ensureLoadedLocked()
            val saved = linkedSetOf<String>()
            collect(catalog.optJSONArray("syncedBssids"), saved)
            return saved.map { it.lowercase() }.toSet()
        }
    }

    fun countUnuploaded(): Int {
        synchronized(lock) {
            ensureLoadedLocked()
            return countUnuploadedLocked()
        }
    }

    fun unuploaded(): List<JSONObject> {
        synchronized(lock) {
            ensureLoadedLocked()
            return copyUnuploadedLocked()
        }
    }

    fun durableUnuploaded(): List<JSONObject> {
        while (true) {
            synchronized(lock) {
                ensureLoadedLocked()
                if (durable) return copyUnuploadedLocked()
            }
            whenDurable()
        }
    }

    fun whenDurable() {
        synchronized(lock) {
            while (!durable) {
                try {
                    lock.wait()
                } catch (_: InterruptedException) {
                    // Upload waits until the queued journal write finishes.
                }
            }
        }
    }

    private fun countUnuploadedLocked(): Int {
        var count = 0
        for (index in 0 until journal.length()) {
            if (!journal.getJSONObject(index).optBoolean("uploaded", false)) count += 1
        }
        return count
    }

    private fun copyUnuploadedLocked(): List<JSONObject> {
        val pending = mutableListOf<JSONObject>()
        for (index in 0 until journal.length()) {
            val item = journal.getJSONObject(index)
            if (!item.optBoolean("uploaded", false)) pending += JSONObject(item.toString())
        }
        return pending
    }

    private fun compactLocked() {
        val folded = linkedSetOf<String>()
        collect(catalog.optJSONArray("foldedScanIds"), folded)
        val kept = JSONArray()
        for (index in 0 until journal.length()) {
            val item = journal.getJSONObject(index)
            val uploaded = item.optBoolean("uploaded", false)
            val scanId = item.optString("scanId")
            if (uploaded && folded.contains(scanId)) continue
            kept.put(item)
        }
        if (kept.length() != journal.length()) {
            journal = kept
            journalEpoch += 1
        }
        val live = linkedSetOf<String>()
        for (index in 0 until kept.length()) {
            val scanId = kept.getJSONObject(index).optString("scanId").trim()
            if (scanId.isNotEmpty()) live += scanId
        }
        val retained = JSONArray()
        for (id in folded) if (live.contains(id)) retained.put(id)
        if (retained.length() == folded.size) return
        catalog.put("foldedScanIds", retained)
        catalogEpoch += 1
    }

    private fun ensureLoadedLocked() {
        if (loaded) return
        val journalText = readText(journalFile)
        val catalogText = readText(catalogFile)
        journal = if (journalText.isBlank()) JSONArray() else JSONArray(journalText)
        catalog = if (catalogText.isBlank()) JSONObject() else JSONObject(catalogText)
        loaded = true
        durable = true
    }

    private fun scheduleWriteLocked() {
        durable = false
        if (writePosted) return
        writePosted = true
        openWriter().post {
            val journalText: String
            val catalogText: String
            val epochJ: Int
            val epochC: Int
            synchronized(lock) {
                epochJ = journalEpoch
                epochC = catalogEpoch
                journalText = journal.toString()
                catalogText = if (catalog.length() == 0) "" else catalog.toString()
            }
            try {
                writeText(journalFile, journalText)
                writeText(catalogFile, catalogText)
            } catch (_: Exception) {
                Log.e("Outbox", "journal write failed")
                openWriter().postDelayed({
                    synchronized(lock) {
                        writePosted = false
                        scheduleWriteLocked()
                    }
                }, 400)
                return@post
            }
            synchronized(lock) {
                writePosted = false
                if (journalEpoch != epochJ || catalogEpoch != epochC) scheduleWriteLocked()
                else {
                    durable = true
                    lock.notifyAll()
                }
            }
        }
    }

    private fun openWriter(): Handler {
        val existing = writer
        if (existing != null) return existing
        val thread = HandlerThread("observer-outbox")
        thread.start()
        val created = Handler(thread.looper)
        writer = created
        return created
    }

    private fun readText(file: File): String {
        if (!file.exists() || file.length() == 0L) return ""
        return encrypted(file).openFileInput().bufferedReader().use { it.readText() }
    }

    private fun writeText(file: File, text: String) {
        if (file.exists() && !file.delete()) {
            throw IllegalStateException("could not replace the encrypted file")
        }
        encrypted(file).openFileOutput().bufferedWriter().use { it.write(text) }
    }

    private fun encrypted(file: File): EncryptedFile {
        val alias = MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC)
        return EncryptedFile.Builder(
            file,
            appContext,
            alias,
            EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB,
        ).build()
    }

    companion object {
        val lock = Any()

        @Volatile
        var generation: Int = 0
            private set

        private var loaded = false
        private var journal = JSONArray()
        private var catalog = JSONObject()
        private var journalEpoch = 0
        private var catalogEpoch = 0
        private var durable = true
        private var writePosted = false
        private var writer: Handler? = null

        private fun collect(array: JSONArray?, into: MutableSet<String>) {
            if (array == null) return
            for (index in 0 until array.length()) {
                val value = array.optString(index).trim()
                if (value.isNotEmpty()) into += value
            }
        }

        private fun union(left: JSONArray?, right: JSONArray?): JSONArray {
            val merged = linkedSetOf<String>()
            collect(left, merged)
            collect(right, merged)
            return JSONArray(merged.toList())
        }
    }
}
