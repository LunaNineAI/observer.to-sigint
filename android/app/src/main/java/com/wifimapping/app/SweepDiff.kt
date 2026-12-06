package com.wifimapping.app

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.round
import kotlin.math.sin
import kotlin.math.sqrt

internal object SweepDiff {
    private const val REPEAT_UPLOADS = 2
    private const val PIN_SHIFT_M = 8.0
    private const val PIN_REFRESH_MS = 15 * 60 * 1000L
    private const val RSSI_HOLD_DB = 6.0
    private const val STILL_MPS = 1.5
    private const val RUN_LIMIT_MPS = 10.0

    class Picture(
        val key: String,
        val uploads: Int,
        val at: Long,
        val lat: Double?,
        val lon: Double?,
        val altitudeM: Double?,
    )

    class Choice(val upload: List<JSONObject>, val skip: Set<String>, val picture: Picture?)

    fun partition(scans: List<JSONObject>, picture: Picture?): Choice {
        val ordered = scans.sortedWith(compareBy<JSONObject> { sweepTime(it) }.thenBy { it.optString("scanId") })
        val upload = mutableListOf<JSONObject>()
        val skip = linkedSetOf<String>()
        var current = picture
        for (scan in ordered) {
            val scanId = scan.optString("scanId")
            if (scanId.isBlank()) {
                upload += scan
                continue
            }
            val decision = judge(current, scan)
            if (decision.first) {
                upload += scan
                current = decision.second
            } else {
                skip += scanId
            }
        }
        return Choice(upload, skip, current)
    }

    private fun judge(picture: Picture?, scan: JSONObject): Pair<Boolean, Picture> {
        val key = sweepKey(scan)
        val at = sweepTime(scan)
        val lat = finite(scan, "lat")
        val lon = finite(scan, "lon")
        val altitudeM = finite(scan, "altitudeM")
        if (picture == null || picture.key != key || moved(picture, lat, lon, altitudeM)) {
            return true to Picture(key, 1, at, lat, lon, altitudeM)
        }
        if (picture.uploads < REPEAT_UPLOADS || at - picture.at >= PIN_REFRESH_MS) {
            return true to Picture(key, picture.uploads + 1, at, lat, lon, altitudeM)
        }
        return false to picture
    }

    private fun moved(picture: Picture, lat: Double?, lon: Double?, altitudeM: Double?): Boolean {
        if (lat != null && lon != null) {
            if (picture.lat == null || picture.lon == null) return true
            if (meters(picture.lat, picture.lon, lat, lon) > PIN_SHIFT_M) return true
        }
        if (altitudeM != null && picture.altitudeM != null && abs(altitudeM - picture.altitudeM) > PIN_SHIFT_M) return true
        return false
    }

    private fun sweepKey(scan: JSONObject): String {
        val lines = mutableListOf(
            "account:${scan.optString("accountId").trim()}",
            "drive:${scan.optString("driveId").trim()}",
            "site:${scan.optString("siteId").trim()}",
            "org:${scan.optString("orgId").trim()}",
            "wifi:${scan.optBoolean("wifiOn")}",
            "bt:${scan.optBoolean("bluetoothOn")}",
            "cell:${scan.optBoolean("cellOn")}",
            "band:${scan.optString("interfaceBand").trim()}",
            "channel:${whole(scan, "interfaceChannel")}",
            "noise:${bucket(scan, "interfaceNoise")}",
            "speed:${speedClass(finite(scan, "speedMps"))}",
        )
        val radios = mutableListOf<String>()
        val networks = scan.optJSONArray("networks") ?: JSONArray()
        for (index in 0 until networks.length()) {
            val network = networks.optJSONObject(index) ?: continue
            val bssid = network.optString("bssid").trim().lowercase()
            if (bssid.isEmpty()) continue
            val capabilities = network.optString("capabilities").trim()
            radios += listOf(
                "w",
                bssid,
                network.optString("ssid").trim(),
                security(capabilities, network.optJSONArray("securityTypes")),
                capabilities,
                whole(network, "channel"),
                network.optString("band").trim(),
                bucket(network, "rssi"),
            ).joinToString("\t")
        }
        val devices = scan.optJSONArray("devices") ?: JSONArray()
        for (index in 0 until devices.length()) {
            val device = devices.optJSONObject(index) ?: continue
            val address = device.optString("address").trim().lowercase()
            if (address.isEmpty()) continue
            val uuids = mutableListOf<String>()
            val raw = device.optJSONArray("serviceUuids")
            if (raw != null) {
                for (uuidIndex in 0 until raw.length()) {
                    val uuid = raw.optString(uuidIndex).trim()
                    if (uuid.isNotEmpty()) uuids += uuid
                }
            }
            radios += listOf(
                "b",
                address,
                device.optString("name").trim(),
                device.optString("addressType").trim(),
                bucket(device, "rssi"),
                uuids.sorted().joinToString(","),
            ).joinToString("\t")
        }
        val cells = scan.optJSONArray("cells") ?: JSONArray()
        for (index in 0 until cells.length()) {
            val cell = cells.optJSONObject(index) ?: continue
            radios += listOf(
                "c",
                cell.optString("radio").trim(),
                cell.optString("mcc").trim(),
                cell.optString("mnc").trim(),
                cell.optString("area").trim(),
                cell.optString("cellId").trim(),
                if (cell.optBoolean("registered")) "1" else "0",
                bucket(cell, "rssi"),
            ).joinToString("\t")
        }
        radios.sort()
        return (lines + radios).joinToString("\n")
    }

    private fun security(capabilities: String, types: JSONArray?): String {
        val names = mutableListOf<String>()
        if (types != null) {
            for (index in 0 until types.length()) names += types.optString(index)
        }
        val blob = "$capabilities ${names.joinToString(" ")}".uppercase()
        if (Regex("ENTERPRISE|\\bEAP\\b|WPA3-ENT").containsMatchIn(blob)) return "enterprise"
        if (Regex("SAE|WPA3").containsMatchIn(blob)) return "wpa3"
        if (Regex("WPA2|\\bRSN\\b").containsMatchIn(blob)) return "wpa2"
        if (blob.contains("WPA")) return "wpa"
        if (blob.contains("OWE")) return "owe"
        if (blob.contains("WEP")) return "wep"
        return "open"
    }

    private fun speedClass(speed: Double?): String {
        if (speed == null || speed <= STILL_MPS) return "still"
        if (speed <= RUN_LIMIT_MPS) return "walk"
        return "drive"
    }

    private fun bucket(body: JSONObject, key: String): String {
        val reading = finite(body, key) ?: return ""
        return (round(reading / RSSI_HOLD_DB) * RSSI_HOLD_DB).toInt().toString()
    }

    private fun whole(body: JSONObject, key: String): String {
        val reading = finite(body, key) ?: return ""
        return reading.toInt().toString()
    }

    private fun finite(body: JSONObject, key: String): Double? {
        if (!body.has(key) || body.isNull(key)) return null
        val value = body.optDouble(key, Double.NaN)
        return if (value.isFinite()) value else null
    }

    private fun sweepTime(scan: JSONObject): Long {
        val raw = scan.optString("observedAt")
        return try {
            java.time.Instant.parse(raw).toEpochMilli()
        } catch (_: Exception) {
            0L
        }
    }

    private fun meters(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val radius = 6_371_000.0
        val dLat = Math.toRadians(lat2 - lat1)
        val dLon = Math.toRadians(lon2 - lon1)
        val a = sin(dLat / 2).pow(2) + cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLon / 2).pow(2)
        return 2 * radius * asin(min(1.0, sqrt(a)))
    }
}
