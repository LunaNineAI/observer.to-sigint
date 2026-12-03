package com.wifimapping.app

import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.YuvImage
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.pose.PoseDetection
import com.google.mlkit.vision.pose.defaults.PoseDetectorOptions
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

/**
 * Silent video from this phone. Pose landmarks and text crops are not kept.
 * Audio is never enabled. Motion comparison frames are not stored.
 * The change rule matches motionTriggered in shared/cameras.ts.
 */
class SilentCapture(private val owner: LifecycleOwner) {
    private val cancelled = AtomicBoolean(false)
    private val delivered = AtomicBoolean(false)
    private var provider: ProcessCameraProvider? = null
    private var activeRecording: Recording? = null
    private var analysisExecutor: ExecutorService? = null
    private var callback: ((JSONObject?, String?) -> Unit)? = null

    fun stop() {
        cancelled.set(true)
        val recording = activeRecording
        if (recording != null) {
            recording.stop()
            return
        }
        provider?.unbindAll()
        analysisExecutor?.shutdown()
        finish(null, "camera stopped")
    }

    fun watch(seconds: Int, done: (JSONObject?, String?) -> Unit) {
        callback = done
        cancelled.set(false)
        delivered.set(false)
        val activity = owner as? android.content.Context
        if (activity == null) {
            finish(null, "camera capture is unavailable")
            return
        }
        val main = ContextCompat.getMainExecutor(activity)
        val providerFuture = ProcessCameraProvider.getInstance(activity)
        providerFuture.addListener({
            if (cancelled.get()) {
                finish(null, "camera stopped")
                return@addListener
            }
            val analyzer = Executors.newSingleThreadExecutor()
            analysisExecutor = analyzer
            try {
                val bound = providerFuture.get()
                provider = bound
                val analysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888)
                    .build()
                var previous: IntArray? = null
                var previousAt = 0L
                val triggered = AtomicBoolean(false)
                analysis.setAnalyzer(analyzer) { image ->
                    try {
                        if (cancelled.get() || triggered.get()) return@setAnalyzer
                        val now = SystemClock.elapsedRealtime()
                        if (previousAt != 0L && now - previousAt < 500L) return@setAnalyzer
                        val grid = luminanceGrid(image) ?: return@setAnalyzer
                        val prior = previous
                        val gap = if (previousAt == 0L) 0L else now - previousAt
                        previous = grid
                        previousAt = now
                        if (prior != null && sceneChanged(prior, grid, gap) && triggered.compareAndSet(false, true)) {
                            main.execute {
                                bound.unbindAll()
                                analyzer.shutdown()
                                if (cancelled.get()) {
                                    finish(null, "camera stopped")
                                    return@execute
                                }
                                start(seconds, done)
                            }
                        }
                    } finally {
                        image.close()
                    }
                }
                if (cancelled.get()) {
                    analyzer.shutdown()
                    finish(null, "camera stopped")
                    return@addListener
                }
                bound.unbindAll()
                bound.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, analysis)
            } catch (error: Exception) {
                analyzer.shutdown()
                finish(null, error.message ?: "camera capture is unavailable")
            }
        }, main)
    }

    fun start(seconds: Int, done: (JSONObject?, String?) -> Unit) {
        if (cancelled.get()) {
            finish(null, "camera stopped")
            return
        }
        callback = done
        delivered.set(false)
        val activity = owner as? android.content.Context
        if (activity == null) {
            finish(null, "camera capture is unavailable")
            return
        }
        val clamped = seconds.coerceIn(1, 15)
        val directory = File(activity.filesDir, "silent-video")
        directory.mkdirs()
        val file = File(directory, "${UUID.randomUUID()}.mp4")
        val executor = ContextCompat.getMainExecutor(activity)
        val providerFuture = ProcessCameraProvider.getInstance(activity)
        providerFuture.addListener({
            if (cancelled.get()) {
                file.delete()
                finish(null, "camera stopped")
                return@addListener
            }
            try {
                val bound = providerFuture.get()
                provider = bound
                val recorder = Recorder.Builder()
                    .setQualitySelector(QualitySelector.from(Quality.SD))
                    .build()
                val video = VideoCapture.withOutput(recorder)
                val analysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()
                val started = SystemClock.elapsedRealtime()
                val seen = JSONArray()
                val plates = JSONArray()
                var still: ByteArray? = null
                val textClient = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
                val pose = PoseDetection.getClient(
                    PoseDetectorOptions.Builder()
                        .setDetectorMode(PoseDetectorOptions.STREAM_MODE)
                        .build(),
                )
                val frameExecutor = Executors.newSingleThreadExecutor()
                analysisExecutor = frameExecutor
                analysis.setAnalyzer(frameExecutor) { image ->
                    val media = image.image
                    if (media == null) {
                        image.close()
                        return@setAnalyzer
                    }
                    val input = InputImage.fromMediaImage(media, image.imageInfo.rotationDegrees)
                    val elapsed = (SystemClock.elapsedRealtime() - started).toInt()
                    val bodies = pose.process(input).addOnSuccessListener {
                        if (it.isNotEmpty() && seen.length() < 32) seen.put(elapsed)
                    }
                    val words = textClient.process(input).addOnSuccessListener { result ->
                        for (block in result.textBlocks) {
                            val line = block.text.trim()
                            if (line.length in 2..12 && plates.length() < 8) plates.put(line)
                        }
                    }
                    Tasks.whenAll(bodies, words).addOnCompleteListener {
                        if (still == null) still = jpegOf(image)
                        image.close()
                    }
                }
                if (cancelled.get()) {
                    frameExecutor.shutdown()
                    textClient.close()
                    pose.close()
                    file.delete()
                    finish(null, "camera stopped")
                    return@addListener
                }
                bound.unbindAll()
                bound.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, video, analysis)
                val recording = video.output
                    .prepareRecording(activity, FileOutputOptions.Builder(file).build())
                    .start(executor) { event ->
                        if (event is VideoRecordEvent.Finalize) {
                            activeRecording = null
                            frameExecutor.shutdown()
                            textClient.close()
                            pose.close()
                            if (cancelled.get()) {
                                file.delete()
                                finish(null, "camera stopped")
                                return@start
                            }
                            bound.unbindAll()
                            if (event.hasError() || !file.exists()) {
                                file.delete()
                                finish(null, "clip could not be opened")
                                return@start
                            }
                            LocalClips.pending = file
                            val bytes = file.readBytes()
                            val payload = JSONObject()
                            payload.put("seconds", clamped)
                            payload.put("videoBase64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                            payload.put("stillBase64", Base64.encodeToString(still ?: ByteArray(0), Base64.NO_WRAP))
                            payload.put("seenAtMs", seen)
                            payload.put("plateText", plates)
                            finish(payload, null)
                        }
                    }
                activeRecording = recording
                Handler(Looper.getMainLooper()).postDelayed({
                    if (!cancelled.get()) recording.stop()
                }, clamped * 1000L)
            } catch (error: Exception) {
                file.delete()
                finish(null, error.message ?: "camera capture is unavailable")
            }
        }, executor)
    }

    private fun finish(result: JSONObject?, error: String?) {
        if (!delivered.compareAndSet(false, true)) return
        val done = callback
        callback = null
        done?.invoke(result, error)
    }

    private fun sceneChanged(previous: IntArray, next: IntArray, gapMs: Long): Boolean {
        if (gapMs < 500L || previous.isEmpty() || previous.size != next.size) return false
        var changed = 0
        for (index in previous.indices) {
            if (abs(previous[index] - next[index]) > 24) changed += 1
        }
        return changed.toDouble() / previous.size > 0.08
    }

    private fun luminanceGrid(image: ImageProxy): IntArray? {
        val plane = image.planes.firstOrNull() ?: return null
        val buffer = plane.buffer
        val width = image.width
        val height = image.height
        if (width < 32 || height < 18) return null
        val grid = IntArray(32 * 18)
        val rowStride = plane.rowStride
        val pixelStride = plane.pixelStride
        for (row in 0 until 18) {
            val y = row * height / 18
            for (col in 0 until 32) {
                val x = col * width / 32
                val offset = y * rowStride + x * pixelStride
                if (offset < 0 || offset >= buffer.limit()) return null
                grid[row * 32 + col] = buffer.get(offset).toInt() and 0xff
            }
        }
        return grid
    }

    private fun jpegOf(image: ImageProxy): ByteArray? {
        return try {
            val nv21 = nv21(image) ?: return null
            val output = ByteArrayOutputStream()
            YuvImage(nv21, ImageFormat.NV21, image.width, image.height, null)
                .compressToJpeg(Rect(0, 0, image.width, image.height), 50, output)
            val bytes = output.toByteArray()
            if (bytes.size in 4..1_500_000) bytes else null
        } catch (_: Exception) {
            null
        }
    }

    private fun nv21(image: ImageProxy): ByteArray? {
        val y = image.planes.getOrNull(0) ?: return null
        val u = image.planes.getOrNull(1) ?: return null
        val v = image.planes.getOrNull(2) ?: return null
        val width = image.width
        val height = image.height
        val out = ByteArray(width * height * 3 / 2)
        var offset = 0
        val yBuffer = y.buffer
        val yRow = y.rowStride
        for (row in 0 until height) {
            yBuffer.position(row * yRow)
            yBuffer.get(out, offset, width)
            offset += width
        }
        val chromaHeight = height / 2
        val chromaWidth = width / 2
        val uBuffer = u.buffer
        val vBuffer = v.buffer
        val uRow = u.rowStride
        val vRow = v.rowStride
        val uPixel = u.pixelStride
        val vPixel = v.pixelStride
        for (row in 0 until chromaHeight) {
            for (col in 0 until chromaWidth) {
                out[offset++] = vBuffer.get(row * vRow + col * vPixel)
                out[offset++] = uBuffer.get(row * uRow + col * uPixel)
            }
        }
        return out
    }
}
