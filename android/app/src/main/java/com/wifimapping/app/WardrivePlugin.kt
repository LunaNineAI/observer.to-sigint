package com.wifimapping.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.wifi.WifiManager
import android.annotation.SuppressLint
import android.location.Location
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import org.json.JSONArray

@CapacitorPlugin(
    name = "Wardrive",
    permissions = [
        Permission(strings = [Manifest.permission.ACCESS_FINE_LOCATION], alias = "location"),
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications"),
        Permission(strings = [Manifest.permission.NEARBY_WIFI_DEVICES], alias = "nearby"),
        Permission(strings = [Manifest.permission.BLUETOOTH_SCAN], alias = "bluetoothScan"),
        Permission(strings = [Manifest.permission.BLUETOOTH_CONNECT], alias = "bluetoothConnect"),
        Permission(strings = [Manifest.permission.CAMERA], alias = "camera"),
    ],
)
class WardrivePlugin : Plugin() {
    private var silent: SilentCapture? = null

    override fun load() {
        instance = this
        super.load()
    }

    override fun handleOnDestroy() {
        if (instance === this) instance = null
        super.handleOnDestroy()
    }

    @PluginMethod
    fun armSite(call: PluginCall) {
        val viewer = call.getBoolean("viewer") == true
        val siteId = call.getString("siteId") ?: ""
        val orgId = call.getString("orgId") ?: ""
        if (!viewer && !SITE_ID.matches(siteId)) {
            call.reject("Choose a site before sensing")
            return
        }
        if (orgId.isNotBlank() && !SITE_ID.matches(orgId)) {
            call.reject("Choose a workspace before sensing")
            return
        }
        if (WardriveService.running) {
            parkDrive(clearToken = false)
            context.stopService(Intent(context, WardriveService::class.java))
        }
        WardriveService.lastLat = null
        WardriveService.lastLon = null
        WardriveService.lastAccuracy = null
        WardriveService.lastFixAt = null
        DriveCredentials(context).update { current ->
            current.copy(
                siteId = if (viewer) "" else siteId,
                orgId = if (viewer) "" else orgId,
                viewer = viewer,
                running = false,
            )
        }
        call.resolve()
    }

    @PluginMethod
    fun disarmSite(call: PluginCall) {
        parkDrive(clearToken = false)
        context.stopService(Intent(context, WardriveService::class.java))
        DriveCredentials(context).update { current ->
            current.copy(siteId = "", orgId = "", viewer = false, running = false)
        }
        call.resolve()
    }

    @PluginMethod
    fun startDrive(call: PluginCall) {
        val missing = requiredPermissions().filter { permission ->
            ContextCompat.checkSelfPermission(context, permission) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isNotEmpty()) {
            requestPermissionForAliases(aliasesFor(missing), call, "startPermitted")
            return
        }
        launch(call)
    }

    @PermissionCallback
    fun startPermitted(call: PluginCall) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("Location permission is required to scan Wi-Fi")
            return
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            call.reject("Notifications are required so the drive can keep running")
            return
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("nearby") != PermissionState.GRANTED) {
            call.reject("Nearby Wi-Fi permission is required to read scan results")
            return
        }
        if (Build.VERSION.SDK_INT >= 31 && getPermissionState("bluetoothScan") != PermissionState.GRANTED) {
            call.reject("Bluetooth scan permission is required to map nearby advertisements")
            return
        }
        if (Build.VERSION.SDK_INT >= 31 && getPermissionState("bluetoothConnect") != PermissionState.GRANTED) {
            call.reject("Bluetooth permission is required to read advertisement addresses")
            return
        }
        launch(call)
    }

    @PluginMethod
    fun captureSilent(call: PluginCall) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "capturePermitted")
            return
        }
        startCapture(call)
    }

    @PermissionCallback
    fun capturePermitted(call: PluginCall) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.reject("Camera permission is required. Audio is not recorded.")
            return
        }
        startCapture(call)
    }

    @PluginMethod
    fun watchSilent(call: PluginCall) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "watchPermitted")
            return
        }
        beginWatch(call)
    }

    @PermissionCallback
    fun watchPermitted(call: PluginCall) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.reject("Camera permission is required. Audio is not recorded.")
            return
        }
        beginWatch(call)
    }

    @PluginMethod
    fun stopWatch(call: PluginCall) {
        silent?.stop()
        call.resolve()
    }

    @PluginMethod
    fun rememberClip(call: PluginCall) {
        if (!LocalClips.remember(context, call.getString("workspaceId") ?: "", call.getString("clipId") ?: "")) {
            call.reject("clip could not be kept")
            return
        }
        call.resolve()
    }

    @PluginMethod
    fun forgetClip(call: PluginCall) {
        if (!LocalClips.forget(context, call.getString("workspaceId") ?: "", call.getString("clipId") ?: "")) {
            call.reject("clip is invalid")
            return
        }
        call.resolve()
    }

    @PluginMethod
    fun discardPendingClip(call: PluginCall) {
        LocalClips.discard()
        call.resolve()
    }

    @PluginMethod
    fun localClipIds(call: PluginCall) {
        val ids = JSObject()
        val listed = org.json.JSONArray()
        for (id in LocalClips.list(context, call.getString("workspaceId") ?: "")) listed.put(id)
        ids.put("ids", listed)
        call.resolve(ids)
    }

    private fun startCapture(call: PluginCall) {
        val activity = activity
        if (activity !is androidx.activity.ComponentActivity) {
            call.reject("camera capture is unavailable")
            return
        }
        silent?.stop()
        val seconds = call.getInt("seconds", 8) ?: 8
        val capture = SilentCapture(activity)
        silent = capture
        capture.start(seconds) { result, error -> resolveClip(call, result, error, seconds) }
    }

    private fun beginWatch(call: PluginCall) {
        val activity = activity
        if (activity !is androidx.activity.ComponentActivity) {
            call.reject("camera capture is unavailable")
            return
        }
        silent?.stop()
        val seconds = call.getInt("seconds", 8) ?: 8
        val capture = SilentCapture(activity)
        silent = capture
        capture.watch(seconds) { result, error -> resolveClip(call, result, error, seconds) }
    }

    private fun resolveClip(call: PluginCall, result: org.json.JSONObject?, error: String?, seconds: Int) {
        if (error != null) {
            call.reject(error)
            return
        }
        val data = JSObject()
        data.put("seconds", result?.optInt("seconds") ?: seconds)
        data.put("videoBase64", result?.optString("videoBase64") ?: "")
        data.put("stillBase64", result?.optString("stillBase64") ?: "")
        data.put("seenAtMs", result?.optJSONArray("seenAtMs") ?: org.json.JSONArray())
        data.put("plateText", result?.optJSONArray("plateText") ?: org.json.JSONArray())
        call.resolve(data)
    }

    @PluginMethod
    fun stopDrive(call: PluginCall) {
        parkDrive(clearToken = true)
        context.stopService(Intent(context, WardriveService::class.java))
        call.resolve()
    }

    @PluginMethod
    fun setOffsite(call: PluginCall) {
        val on = call.getBoolean("on") ?: false
        DriveCredentials(context).update { it.copy(sync = on) }
        if (WardriveService.running) {
            val intent = Intent(context, WardriveService::class.java)
            intent.action = WardriveService.ACTION_SET_SYNC
            intent.putExtra(WardriveService.EXTRA_SYNC, on)
            ContextCompat.startForegroundService(context, intent)
        }
        val data = JSObject()
        data.put("on", on)
        call.resolve(data)
    }

    @PluginMethod
    fun setSession(call: PluginCall) {
        val next = call.getString("token") ?: ""
        val saved = DriveCredentials(context).read()
        if (WardriveService.running && (WardriveService.resumeOnRestart || saved.running)) {
            val intent = Intent(context, WardriveService::class.java)
            intent.action = WardriveService.ACTION_SET_SESSION
            intent.putExtra(WardriveService.EXTRA_TOKEN, next)
            ContextCompat.startForegroundService(context, intent)
        } else {
            DriveCredentials(context).update { current ->
                if (!current.running) return@update current
                val sub = DriveCredentials.accountIdFromToken(next).ifBlank { WardriveService.LOCAL_OPERATOR_ID }
                current.copy(
                    token = next,
                    accountId = current.accountId.ifBlank { sub },
                    recorderAccount = current.recorderAccount.ifBlank { sub },
                )
            }
        }
        call.resolve()
    }

    @PluginMethod
    fun clearLocal(call: PluginCall) {
        WardriveService.uploadsOpen = false
        WardriveService.resumeOnRestart = false
        context.stopService(Intent(context, WardriveService::class.java))
        while (WardriveService.flushActive) Thread.sleep(25)
        DriveCredentials(context).write(DriveCredentials.Saved())
        Outbox(context).clear()
        call.resolve()
    }

    @PluginMethod
    fun replaceLocal(call: PluginCall) {
        Outbox(context).replace(call.getString("catalog") ?: "", call.getString("journal") ?: "[]")
        call.resolve()
    }

    @PluginMethod
    fun catalogSubnet(call: PluginCall) {
        if (call.getBoolean("consent", false) != true) {
            call.reject("Cataloging IP addresses stays off until you allow it for a network you own")
            return
        }
        try {
            call.resolve(SubnetCataloger(context).catalog())
        } catch (error: Exception) {
            call.reject(error.message ?: "The subnet could not be cataloged")
        }
    }

    @PluginMethod
    fun deviceDetails(call: PluginCall) {
        if (call.getBoolean("consent", false) != true) {
            call.reject("Device details stay off until you allow them for a network you own")
            return
        }
        try {
            call.resolve(SubnetCataloger(context).details(call.getString("browser") ?: ""))
        } catch (error: Exception) {
            call.reject(error.message ?: "Device details could not be read")
        }
    }

    @PluginMethod
    fun joinedNetwork(call: PluginCall) {
        val result = JSObject()
        val joined = currentWifi()
        if (joined != null) {
            result.put("ssid", joined.first)
            result.put("bssid", joined.second)
        }
        call.resolve(result)
    }

    @Suppress("DEPRECATION")
    private fun currentWifi(): Pair<String, String>? {
        return try {
            val manager = context.applicationContext.getSystemService(android.content.Context.WIFI_SERVICE) as? WifiManager
                ?: return null
            val info = manager.connectionInfo ?: return null
            val ssid = info.ssid ?: ""
            val bssid = info.bssid ?: ""
            if (ssid.isBlank() && bssid.isBlank()) return null
            ssid to bssid
        } catch (_: SecurityException) {
            null
        }
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        val status = JSObject()
        status.put("running", WardriveService.running)
        status.put("message", WardriveService.message)
        call.resolve(status)
    }

    @PluginMethod
    fun getLocalCatalog(call: PluginCall) {
        val store = Outbox(context)
        val result = JSObject()
        result.put("catalog", store.readCatalogText())
        result.put("journal", store.readJournalText())
        call.resolve(result)
    }

    @PluginMethod
    fun saveLocalCatalog(call: PluginCall) {
        val catalog = call.getString("catalog") ?: ""
        Outbox(context).writeCatalog(catalog)
        call.resolve()
    }

    @PluginMethod
    fun markUploaded(call: PluginCall) {
        val raw = call.getString("scanIds") ?: "[]"
        val ids = JSONArray(raw)
        val saved = mutableSetOf<String>()
        for (index in 0 until ids.length()) {
            val id = ids.optString(index)
            if (id.isNotEmpty()) saved += id
        }
        Outbox(context).markUploaded(saved)
        call.resolve()
    }

    @PluginMethod
    fun freshFix(call: PluginCall) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "freshFixPermitted")
            return
        }
        readFreshFix(call)
    }

    @PermissionCallback
    private fun freshFixPermitted(call: PluginCall) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("Location is unavailable. Allow location, then save the site.")
            return
        }
        readFreshFix(call)
    }

    @SuppressLint("MissingPermission")
    private fun readFreshFix(call: PluginCall) {
        val client = LocationServices.getFusedLocationProviderClient(context)
        val token = CancellationTokenSource()
        client.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, token.token)
            .addOnSuccessListener { location ->
                val pin = acceptedFix(location)
                if (pin == null) {
                    call.reject("Location is unavailable. Allow location, then save the site.")
                    return@addOnSuccessListener
                }
                val result = JSObject()
                result.put("lat", pin.first)
                result.put("lon", pin.second)
                call.resolve(result)
            }
            .addOnFailureListener {
                call.reject("Location is unavailable. Allow location, then save the site.")
            }
    }

    private fun acceptedFix(location: Location?): Pair<Double, Double>? {
        if (location == null || mockLocation(location)) return null
        val age = System.currentTimeMillis() - location.time
        val accuracy = if (location.hasAccuracy()) location.accuracy.toDouble() else -1.0
        if (age < 0 || age > 5_000 || accuracy < 0.0 || accuracy > 50.0) return null
        if (location.latitude < -90.0 || location.latitude > 90.0 || location.longitude < -180.0 || location.longitude > 180.0) return null
        return location.latitude to location.longitude
    }

    @Suppress("DEPRECATION")
    private fun mockLocation(location: Location): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) location.isMock else location.isFromMockProvider
    }

    companion object {
        private val SITE_ID = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$")

        @Volatile
        private var instance: WardrivePlugin? = null

        fun emitScanQueued() {
            val plugin = instance ?: return
            Handler(Looper.getMainLooper()).post {
                plugin.notifyListeners("scanQueued", JSObject())
            }
        }

        fun emitScansSynced(count: Int) {
            val plugin = instance ?: return
            Handler(Looper.getMainLooper()).post {
                val data = JSObject()
                data.put("count", count)
                plugin.notifyListeners("scansSynced", data)
            }
        }
    }

    private fun parkDrive(clearToken: Boolean) {
        WardriveService.resumeOnRestart = false
        DriveCredentials(context).update { saved ->
            saved.copy(token = if (clearToken) "" else saved.token, running = false)
        }
    }

    private fun launch(call: PluginCall) {
        val apiUrl = ApiOrigin.trusted(call.getString("apiUrl"))
        val token = call.getString("token")
        if (apiUrl == null) {
            call.reject("apiUrl must be the Observer.to service")
            return
        }
        val saved = DriveCredentials(context).read()
        if (saved.siteId.isBlank() && !saved.viewer) {
            call.reject("Choose a site before sensing")
            return
        }
        WardriveService.uploadsOpen = true
        val intent = Intent(context, WardriveService::class.java)
        intent.putExtra(WardriveService.EXTRA_API_URL, apiUrl)
        intent.putExtra(WardriveService.EXTRA_TOKEN, token ?: "")
        ContextCompat.startForegroundService(context, intent)
        call.resolve()
    }

    private fun requiredPermissions(): List<String> {
        val permissions = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION)
        if (Build.VERSION.SDK_INT >= 33) {
            permissions += Manifest.permission.POST_NOTIFICATIONS
            permissions += Manifest.permission.NEARBY_WIFI_DEVICES
        }
        if (Build.VERSION.SDK_INT >= 31) {
            permissions += Manifest.permission.BLUETOOTH_SCAN
            permissions += Manifest.permission.BLUETOOTH_CONNECT
        }
        return permissions
    }

    private fun aliasesFor(permissions: List<String>): Array<String> {
        return permissions.map { permission ->
            when (permission) {
                Manifest.permission.POST_NOTIFICATIONS -> "notifications"
                Manifest.permission.NEARBY_WIFI_DEVICES -> "nearby"
                Manifest.permission.BLUETOOTH_SCAN -> "bluetoothScan"
                Manifest.permission.BLUETOOTH_CONNECT -> "bluetoothConnect"
                else -> "location"
            }
        }.toTypedArray()
    }
}
