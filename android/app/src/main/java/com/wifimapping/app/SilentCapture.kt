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
import java.util.concurrent.Executors

/**
 * Silent video from this phone. Pose landmarks and text crops are not kept.
 * Audio is never enabled.
 */
class SilentCapture(private val owner: LifecycleOwner) {
    fun start(seconds: Int, done: (JSONObject?, String?) -> Unit) {
        val activity = owner as? android.content.Context
        if (activity == null) {
            done(null, "camera capture is unavailable")
            return
        }
        val clamped = seconds.coerceIn(1, 15)
        val directory = File(activity.filesDir, "silent-video")
        directory.mkdirs()
        val file = File(directory, "${UUID.randomUUID()}.mp4")
        val executor = ContextCompat.getMainExecutor(activity)
        val providerFuture = ProcessCameraProvider.getInstance(activity)
        providerFuture.addListener({
            try {
                val provider = providerFuture.get()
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
                val analysisExecutor = Executors.newSingleThreadExecutor()
                analysis.setAnalyzer(analysisExecutor) { image ->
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
                provider.unbindAll()
                provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, video, analysis)
                val recording = video.output
                    .prepareRecording(activity, FileOutputOptions.Builder(file).build())
                    .start(executor) { event ->
                        if (event is VideoRecordEvent.Finalize) {
                            provider.unbindAll()
                            analysisExecutor.shutdown()
                            textClient.close()
                            pose.close()
                            if (event.hasError() || !file.exists()) {
                                done(null, "clip could not be opened")
                                return@start
                            }
                            val bytes = file.readBytes()
                            val payload = JSONObject()
                            payload.put("seconds", clamped)
                            payload.put("videoBase64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                            payload.put("stillBase64", Base64.encodeToString(still ?: ByteArray(0), Base64.NO_WRAP))
                            payload.put("seenAtMs", seen)
                            payload.put("plateText", plates)
                            done(payload, null)
                        }
                    }
                Handler(Looper.getMainLooper()).postDelayed({ recording.stop() }, clamped * 1000L)
            } catch (error: Exception) {
                done(null, error.message ?: "camera capture is unavailable")
            }
        }, executor)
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
