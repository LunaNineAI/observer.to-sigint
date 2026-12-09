package com.wifimapping.app

import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.pm.PackageManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.Location
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.ArrayDeque
import java.util.UUID
import javax.net.ssl.HttpsURLConnection
import kotlin.math.max

class WardriveService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val scanTimes = ArrayDeque<Long>()
    private var wakeLock: PowerManager.WakeLock? = null
    private var apiUrl = ""
    private var token = ""
    private var accountId = ""
    private var recorderAccount = ""
    private var authParked = false
    private var offsite = false
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var speedMps: Double? = null
    private var periodMs = 3_000L
    private var throttleUntil = 0L
    private var flushing = false
    private var flushAgain = false
    private var uploadArmed = false
    private var uploadedPicture: SweepDiff.Picture? = null
    private var locationCallback: LocationCallback? = null
    private var sensorManager: SensorManager? = null
    private var pressureListener: SensorEventListener? = null
    private var referencePressure: Float? = null
    private var altitudeM: Double? = null
    private var verticalAccuracyM: Double? = null
    private var relativeM: Double? = null
    private lateinit var outbox: Outbox
    private var driveId: String? = null
    private var siteId = ""
    private var orgId = ""
    private lateinit var wifiManager: WifiManager
    private var bleScanner: BluetoothLeScanner? = null
    private val adverts = LinkedHashMap<String, org.json.JSONObject>()
    private val bleCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val json = advertJson(result) ?: return
            synchronized(adverts) { adverts[json.getString("address")] = json }
        }
    }

    private val scanTask = Runnable { requestScan() }
    private val uploadTask = Runnable {
        uploadArmed = false
        if (!authParked && offsite && ::outbox.isInitialized && outbox.countUnuploaded() > 0) {
            Thread { flush() }.start()
        }
    }
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val updated = intent.getBooleanExtra(WifiManager.EXTRA_RESULTS_UPDATED, false)
            if (!updated) {
                updateStatus("Android throttled the scan")
                return
            }
            @Suppress("DEPRECATION")
            publish(wifiManager.scanResults ?: emptyList())
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val saved = DriveCredentials(this).read()
        if (intent?.action == ACTION_SET_SYNC) {
            offsite = intent.getBooleanExtra(EXTRA_SYNC, false)
            if (offsite && !authParked) scheduleUpload(0L, replace = true)
            return START_STICKY
        }
        if (intent?.action == ACTION_SET_SESSION) {
            if ((!resumeOnRestart && !saved.running) || (saved.siteId.isBlank() && !saved.viewer)) {
                startForeground(NOTIFICATION_ID, notification(), foregroundTypes())
                stopSelf()
                return START_NOT_STICKY
            }
            restore(saved)
            resumeOnRestart = true
            ensureStarted()
            applySession(intent.getStringExtra(EXTRA_TOKEN) ?: "")
            return START_STICKY
        }
        apiUrl = ApiOrigin.trusted(textOrSaved(intent?.getStringExtra(EXTRA_API_URL), saved.apiUrl)) ?: ""
        token = textOrSaved(intent?.getStringExtra(EXTRA_TOKEN), saved.token)
        accountId = saved.accountId
        recorderAccount = saved.recorderAccount
        siteId = saved.siteId
        orgId = saved.orgId
        offsite = saved.sync
        if (intent == null && !saved.running) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (siteId.isBlank() && !saved.viewer) {
            startForeground(NOTIFICATION_ID, notification(), foregroundTypes())
            DriveCredentials(this).update { it.copy(running = false) }
            stopSelf()
            return START_NOT_STICKY
        }
        if (apiUrl.isBlank() || !apiUrl.startsWith("https://")) {
            stopSelf()
            return START_NOT_STICKY
        }
        val sub = DriveCredentials.accountIdFromToken(token)
        if (accountId.isBlank()) accountId = sub.ifBlank { LOCAL_OPERATOR_ID }
        if (recorderAccount.isBlank()) recorderAccount = sub.ifBlank { accountId }
        authParked = false
        resumeOnRestart = true
        persistDrive()
        ensureStarted()
        return START_STICKY
    }

    private fun restore(saved: DriveCredentials.Saved) {
        if (apiUrl.isBlank()) apiUrl = ApiOrigin.trusted(saved.apiUrl) ?: ""
        if (token.isBlank()) token = saved.token
        if (accountId.isBlank()) accountId = saved.accountId
        if (recorderAccount.isBlank()) recorderAccount = saved.recorderAccount
        if (siteId.isBlank()) siteId = saved.siteId
        if (orgId.isBlank()) orgId = saved.orgId
    }

    private fun ensureStarted() {
        startForeground(NOTIFICATION_ID, notification(), foregroundTypes())
        watchNetwork()
        if (!::outbox.isInitialized) {
            driveId = UUID.randomUUID().toString()
            outbox = Outbox(this)
            wifiManager = applicationContext.getSystemService(WIFI_SERVICE) as WifiManager
            val lock = (getSystemService(POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "wifi-mapping:drive")
            lock.setReferenceCounted(false)
            lock.acquire()
            wakeLock = lock
            val filter = IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION)
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(receiver, filter, RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(receiver, filter)
            }
            startLocation()
            startBarometer()
            startBluetooth()
            running = true
            updateStatus("Drive is running")
            requestScan()
        }
    }

    private fun textOrSaved(extra: String?, saved: String): String {
        if (extra == null) return saved
        return extra.trim()
    }

    private fun persistDrive() {
        DriveCredentials(this).update { current ->
            current.copy(
                apiUrl = apiUrl,
                token = token,
                accountId = accountId,
                recorderAccount = recorderAccount,
                running = resumeOnRestart,
            )
        }
    }

    private fun applySession(next: String) {
        if (!running && apiUrl.isBlank()) return
        token = next
        val sub = DriveCredentials.accountIdFromToken(next)
        if (accountId.isBlank()) accountId = sub.ifBlank { LOCAL_OPERATOR_ID }
        if (recorderAccount.isBlank()) recorderAccount = sub.ifBlank { accountId }
        authParked = false
        resumeOnRestart = true
        persistDrive()
        uploadedPicture = null
        clearUploadSchedule()
        Thread { flush() }.start()
    }

    private fun watchNetwork() {
        if (networkCallback != null) return
        val manager = getSystemService(ConnectivityManager::class.java) ?: return
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                handler.post {
                    if (authParked || !offsite) return@post
                    clearUploadSchedule()
                    Thread { flush() }.start()
                }
            }
        }
        networkCallback = callback
        manager.registerNetworkCallback(request, callback)
    }

    private fun clearUploadSchedule() {
        uploadArmed = false
        handler.removeCallbacks(uploadTask)
    }

    private fun scheduleUpload(delayMs: Long, replace: Boolean = false) {
        handler.post {
            if (authParked || !offsite) {
                clearUploadSchedule()
                return@post
            }
            if (uploadArmed && !replace) return@post
            handler.removeCallbacks(uploadTask)
            uploadArmed = true
            handler.postDelayed(uploadTask, delayMs)
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(scanTask)
        clearUploadSchedule()
        networkCallback?.let { callback ->
            getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(callback)
        }
        networkCallback = null
        locationCallback?.let {
            LocationServices.getFusedLocationProviderClient(this).removeLocationUpdates(it)
        }
        try {
            unregisterReceiver(receiver)
        } catch (_: IllegalArgumentException) {
            // The receiver was not registered.
        }
        pressureListener?.let { sensorManager?.unregisterListener(it) }
        pressureListener = null
        stopBluetooth()
        wakeLock?.release()
        running = false
        updateStatus("Drive is stopped.")
        super.onDestroy()
    }

    @SuppressLint("MissingPermission")
    private fun startLocation() {
        val client = LocationServices.getFusedLocationProviderClient(this)
        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 3_000L)
            .setMinUpdateIntervalMillis(3_000L)
            .build()
        val callback = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                result.lastLocation?.let { onLocation(it) }
            }
        }
        locationCallback = callback
        client.requestLocationUpdates(request, callback, mainLooper)
    }

    private fun startBarometer() {
        val manager = getSystemService(SensorManager::class.java)
        val sensor = manager.getDefaultSensor(Sensor.TYPE_PRESSURE) ?: return
        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent) {
                val pressure = event.values.firstOrNull() ?: return
                val reference = referencePressure ?: pressure.also { referencePressure = it }
                relativeM = SensorManager.getAltitude(reference, pressure).toDouble()
            }

            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
        }
        sensorManager = manager
        pressureListener = listener
        manager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_NORMAL)
    }

    @Suppress("DEPRECATION")
    private fun isMockLocation(location: Location): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) location.isMock else location.isFromMockProvider
    }

    private fun onLocation(location: Location) {
        if (isMockLocation(location)) return
        val ageMs = System.currentTimeMillis() - location.time
        val accuracy = if (location.hasAccuracy()) location.accuracy.toDouble() else null
        if (ageMs < 0 || ageMs > 5_000 || accuracy == null || accuracy < 0 || accuracy > 50.0) return
        lastLat = location.latitude
        lastLon = location.longitude
        lastAccuracy = accuracy
        lastFixAt = location.time
        altitudeM = if (location.hasAltitude()) location.altitude else null
        verticalAccuracyM = if (location.hasVerticalAccuracy()) location.verticalAccuracyMeters.toDouble() else null
        if (!location.hasSpeed()) return
        speedMps = location.speed.toDouble()
        val next = periodFor(speedMps)
        if (System.currentTimeMillis() < throttleUntil) {
            periodMs = next
            return
        }
        if (next + 100 < periodMs) {
            periodMs = next
            schedule(next)
            updateStatus("Speed changed. Next scan in ${"%.2f".format(next / 1000.0)}s")
        } else {
            periodMs = next
        }
    }

    private fun requestScan() {
        val now = System.currentTimeMillis()
        while (scanTimes.isNotEmpty() && now - scanTimes.first() > 120_000) scanTimes.removeFirst()
        if (scanTimes.size >= 4) {
            updateStatus("Android throttled the scan")
            val wait = throttleDelay(now)
            throttleUntil = now + wait
            schedule(wait)
            return
        }
        @Suppress("DEPRECATION")
        val started = wifiManager.startScan()
        if (started) {
            scanTimes.addLast(now)
            throttleUntil = 0L
            periodMs = periodFor(speedMps)
            schedule(periodMs)
            return
        }
        updateStatus("Android throttled the scan")
        throttleUntil = now + 1_000L
        schedule(1_000L)
    }

    private fun throttleDelay(now: Long): Long {
        val oldest = scanTimes.firstOrNull() ?: return 1_000L
        return max(oldest + 120_000 - now, 1L)
    }

    private fun schedule(delayMs: Long) {
        handler.removeCallbacks(scanTask)
        handler.postDelayed(scanTask, delayMs)
    }

    private fun publish(results: List<android.net.wifi.ScanResult>) {
        if (!running || !uploadsOpen) return
        val generation = Outbox.generation
        val networks = JSONArray()
        for (result in results) {
            if (result.BSSID.isNullOrBlank()) continue
            networks.put(scanResultJson(result))
        }
        val fixAt = lastFixAt
        val ageMs = if (fixAt == null) null else System.currentTimeMillis() - fixAt
        val fresh = lastLat != null && lastLon != null && ageMs != null && ageMs in 0..5_000 && lastAccuracy != null && lastAccuracy!! <= 50.0
        val heardBluetooth = synchronized(adverts) { adverts.isNotEmpty() }
        if (networks.length() == 0 && !heardBluetooth && !fresh) return
        val body = JSONObject()
        body.put("scanId", UUID.randomUUID().toString())
        body.put("observedAt", java.time.Instant.now().toString())
        body.put("driveId", driveId ?: JSONObject.NULL)
        body.put("scannerId", scannerId())
        body.put("scannerLabel", Build.MODEL)
        body.put("lat", if (fresh) lastLat else JSONObject.NULL)
        body.put("lon", if (fresh) lastLon else JSONObject.NULL)
        body.put("accuracy", if (fresh) lastAccuracy else JSONObject.NULL)
        if (fresh && ageMs != null) body.put("locationAgeMs", ageMs)
        body.put("altitudeM", altitudeM ?: JSONObject.NULL)
        body.put("verticalAccuracyM", verticalAccuracyM ?: JSONObject.NULL)
        body.put("relativeM", relativeM ?: JSONObject.NULL)
        body.put("speedMps", speedMps ?: JSONObject.NULL)
        body.put("networks", networks)
        body.put("wifiOn", wifiManager.isWifiEnabled)
        body.put("bluetoothOn", bluetoothEnabled(this))
        val owner = recorderAccount.ifBlank { accountId }
        if (owner.isNotBlank()) body.put("accountId", owner)
        if (siteId.isNotBlank()) body.put("siteId", siteId)
        if (orgId.isNotBlank()) body.put("orgId", orgId)
        synchronized(Outbox.lock) {
            if (!running || !uploadsOpen || Outbox.generation != generation) return
            val radios = radioPayload()
            body.put("devices", radios.first)
            body.put("cells", radios.second)
            body.put("cellOn", radios.second.let { cells ->
                (0 until cells.length()).any { index -> cells.getJSONObject(index).optBoolean("registered") }
            })
            outbox.append(body)
        }
        WardrivePlugin.emitScanQueued()
        if (authParked || !offsite) updateStatus(waitingStatus())
        else scheduleUpload(30_000L)
    }

    private fun flush() {
        synchronized(this) {
            if (flushing) {
                flushAgain = true
                return
            }
            flushing = true
        }
        flushActive = true
        var accepted = 0
        var failed = false
        try {
            var again = true
            while (again && !authParked && offsite) {
                synchronized(this) { flushAgain = false }
                val generation = Outbox.generation
                val pending = outbox.durableUnuploaded()
                val chosen = SweepDiff.partition(pending.filter { canUpload(it) }, uploadedPicture)
                if (chosen.skip.isNotEmpty()) {
                    val wroteSkip = synchronized(Outbox.lock) {
                        if (!uploadsOpen || Outbox.generation != generation) false
                        else {
                            outbox.stageUploaded(chosen.skip)
                            true
                        }
                    }
                    if (wroteSkip) outbox.whenDurable()
                }
                val uploadedIds = mutableListOf<String>()
                val synced = mutableListOf<String>()
                var persisted = chosen.upload.isEmpty()
                failed = false
                for (body in chosen.upload) {
                    if (!uploadsOpen) {
                        failed = true
                        break
                    }
                    if (!canUpload(body)) continue
                    val response = postScan(uploadJson(body))
                    if (response.status == 401) {
                        authParked = true
                        token = ""
                        persistDrive()
                        failed = true
                        break
                    }
                    val saved = response.body
                    if (saved == null) {
                        failed = true
                        break
                    }
                    notifyEvilTwins(saved)
                    notifyNewAdvertisers(saved)
                    uploadedIds += body.getString("scanId")
                    val networks = body.optJSONArray("networks")
                    if (networks != null) {
                        for (index in 0 until networks.length()) {
                            val bssid = networks.getJSONObject(index).optString("bssid").trim().lowercase()
                            if (bssid.isNotEmpty()) synced += bssid
                        }
                    }
                }
                if (uploadedIds.isNotEmpty()) {
                    val wrote = synchronized(Outbox.lock) {
                        if (!uploadsOpen || Outbox.generation != generation) false
                        else {
                            outbox.stageUploaded(uploadedIds.toSet())
                            outbox.stageSynced(synced)
                            true
                        }
                    }
                    if (wrote) {
                        persisted = true
                        outbox.whenDurable()
                        accepted += uploadedIds.size
                    }
                }
                if (failed) break
                if (persisted) uploadedPicture = chosen.picture
                again = synchronized(this) { flushAgain }
            }
        } finally {
            flushActive = false
            synchronized(this) { flushing = false }
        }
        if (accepted > 0) {
            val noun = if (accepted == 1) "scan" else "scans"
            updateStatus("Synced $accepted $noun.")
            WardrivePlugin.emitScansSynced(accepted)
        } else if (outbox.countUnuploaded() > 0) {
            updateStatus(waitingStatus())
        }
        if (authParked || !offsite) return
        if (failed) scheduleUpload(15_000L, replace = true)
        else if (outbox.durableUnuploaded().any { canUpload(it) }) scheduleUpload(30_000L)
    }

    private fun canUpload(body: JSONObject): Boolean {
        val sub = DriveCredentials.accountIdFromToken(token)
        if (token.isBlank() || sub.isBlank() || sub == LOCAL_OPERATOR_ID) return true
        val owner = body.optString("accountId").ifBlank { accountId }
        return owner.isNotBlank() && owner == sub
    }

    private fun uploadJson(body: JSONObject): JSONObject {
        val copy = JSONObject(body.toString())
        copy.remove("uploaded")
        copy.remove("accountId")
        return copy
    }

    private fun waitingStatus(): String {
        val count = if (::outbox.isInitialized) outbox.countUnuploaded() else 0
        if (count == 0) return if (running) "Drive is running" else message
        val noun = if (count == 1) "scan" else "scans"
        val pronoun = if (count == 1) "It" else "They"
        val whenText = if (!offsite) "offsite sync is on" else if (authParked) "the upload is accepted" else "the device is online"
        return "$count $noun on this device. $pronoun will sync when $whenText."
    }

    private class UploadResult(val body: JSONObject?, val status: Int)

    private fun postScan(body: JSONObject): UploadResult {
        if (authParked || !offsite) return UploadResult(null, 0)
        val connection = (URL("${apiUrl.trimEnd('/')}/api/scans").openConnection() as HttpsURLConnection)
        return try {
            connection.requestMethod = "POST"
            if (token.isNotBlank()) connection.setRequestProperty("Authorization", "Bearer $token")
            connection.setRequestProperty("Content-Type", "application/json")
            val workspace = body.optString("orgId")
            if (workspace.isNotBlank()) connection.setRequestProperty("X-Observer-Org", workspace)
            connection.doOutput = true
            connection.outputStream.use { it.write(uploadJson(body).toString().toByteArray()) }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (code == HttpURLConnection.HTTP_OK) UploadResult(JSONObject(text), code) else UploadResult(null, code)
        } catch (_: Exception) {
            UploadResult(null, 0)
        } finally {
            connection.disconnect()
        }
    }

    @SuppressLint("MissingPermission")
    private fun startBluetooth() {
        if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission(android.Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) return
        val scanner = getSystemService(BluetoothManager::class.java)?.adapter?.bluetoothLeScanner ?: return
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        try {
            scanner.startScan(emptyList(), settings, bleCallback)
            bleScanner = scanner
        } catch (_: SecurityException) {
            bleScanner = null
        }
    }

    @SuppressLint("MissingPermission")
    private fun stopBluetooth() {
        try {
            bleScanner?.stopScan(bleCallback)
        } catch (_: SecurityException) {
            // The scan was already stopped.
        }
        bleScanner = null
    }

    private fun radioPayload(): Pair<JSONArray, JSONArray> {
        val devices = JSONArray()
        synchronized(adverts) {
            adverts.values.forEach { devices.put(it) }
            adverts.clear()
        }
        val cells = try {
            cellTowers(this)
        } catch (_: Exception) {
            JSONArray()
        }
        return devices to cells
    }

    private fun scannerId(): String {
        val prefs = getSharedPreferences("observer", MODE_PRIVATE)
        val existing = prefs.getString("scannerId", null)
        if (!existing.isNullOrBlank()) return existing
        val created = UUID.randomUUID().toString()
        prefs.edit().putString("scannerId", created).apply()
        return created
    }

    private fun notifyEvilTwins(response: JSONObject) {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        val twins = response.optJSONArray("evilTwins") ?: return
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(ALERT_CHANNEL_ID, "Site alerts", NotificationManager.IMPORTANCE_HIGH)
        manager.createNotificationChannel(channel)
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        for (index in 0 until twins.length()) {
            val item = twins.optJSONObject(index) ?: continue
            val site = item.optString("site").ifBlank { "Site" }
            val ssid = item.optString("ssid").ifBlank { "Network" }
            val bssid = item.optString("bssid")
            if (bssid.isBlank()) continue
            val alert = Notification.Builder(this, ALERT_CHANNEL_ID)
                .setContentTitle("$site: Evil twin")
                .setContentText("$ssid heard on $bssid")
                .setSmallIcon(android.R.drawable.stat_notify_error)
                .setAutoCancel(true)
                .setContentIntent(open)
                .build()
            manager.notify(ALERT_NOTIFICATION_ID + (bssid.hashCode() and 0x0fff), alert)
        }
    }

    private fun notifyNewAdvertisers(response: JSONObject) {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        val rows = response.optJSONArray("newAdvertisers") ?: return
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(ALERT_CHANNEL_ID, "Site alerts", NotificationManager.IMPORTANCE_HIGH)
        manager.createNotificationChannel(channel)
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        for (index in 0 until rows.length()) {
            val item = rows.optJSONObject(index) ?: continue
            val site = noticeText(item.optString("site"), "Site")
            val body = noticeText(item.optString("name"), "Unnamed Bluetooth")
            val alert = Notification.Builder(this, ALERT_CHANNEL_ID)
                .setContentTitle("$site: New Bluetooth")
                .setContentText(body)
                .setSmallIcon(android.R.drawable.stat_notify_error)
                .setAutoCancel(true)
                .setContentIntent(open)
                .build()
            val address = item.optString("address")
            manager.notify(ALERT_NOTIFICATION_ID + 0x1000 + (("$site|$body|$address").hashCode() and 0x0fff), alert)
        }
    }

    private fun noticeText(value: String, fallback: String): String {
        val cleaned = value.filter { it.code >= 32 && it.code != 127 }.trim().take(80)
        return cleaned.ifBlank { fallback }
    }

    private fun notification(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(CHANNEL_ID, "Wardrive", NotificationManager.IMPORTANCE_LOW)
        manager.createNotificationChannel(channel)
        return Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("Wi-Fi mapping")
            .setContentText("Collecting networks while the device is on")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .build()
    }

    private fun updateStatus(text: String) {
        message = text
    }

    companion object {
        const val EXTRA_API_URL = "apiUrl"
        const val EXTRA_TOKEN = "token"
        const val LOCAL_OPERATOR_ID = "00000000-0000-4000-8000-000000000001"
        const val ACTION_SET_SESSION = "observer.setSession"
        const val ACTION_SET_SYNC = "observer.setSync"
        const val EXTRA_SYNC = "sync"

        @Volatile var resumeOnRestart = false
        private const val CHANNEL_ID = "wardrive"
        private const val ALERT_CHANNEL_ID = "site-alerts"
        private const val NOTIFICATION_ID = 41
        private const val ALERT_NOTIFICATION_ID = 80

        @Volatile var running = false
        @Volatile var uploadsOpen = true
        @Volatile var flushActive = false
        @Volatile var message = "Drive is stopped."
        @Volatile var lastLat: Double? = null
        @Volatile var lastLon: Double? = null
        @Volatile var lastAccuracy: Double? = null
        @Volatile var lastFixAt: Long? = null

        fun foregroundTypes(): Int {
            val location = ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            return if (Build.VERSION.SDK_INT >= 34) {
                location or ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
            } else {
                location
            }
        }

        fun periodFor(speedMps: Double?): Long {
            if (speedMps != null && !speedMps.isFinite()) return 3_000L
            return 3_000L
        }
    }
}

private fun Double.isFinite(): Boolean = !this.isNaN() && !this.isInfinite()
