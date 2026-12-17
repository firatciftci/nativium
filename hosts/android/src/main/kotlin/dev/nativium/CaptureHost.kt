package dev.nativium

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest as CameraRequest
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.ImageReader
import android.media.MediaRecorder
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Range
import android.util.Size
import android.view.Surface
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import dev.nativium.specs.CaptureKind
import dev.nativium.specs.CapturePermission
import dev.nativium.specs.CaptureRequest
import dev.nativium.specs.CaptureSource
import dev.nativium.specs.CaptureState
import dev.nativium.specs.SnCaptureObservable
import dev.nativium.specs.SnCaptureSpec
import java.util.UUID
import java.util.concurrent.Executor
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

internal object CaptureBridge {
  @JvmStatic external fun open(kind: Int, owner: CaptureStream, width: Int, height: Int, frameRate: Double, sampleRate: Int, channels: Int): Int

  @JvmStatic external fun pushVideo(
    source: Int,
    y: java.nio.ByteBuffer,
    u: java.nio.ByteBuffer,
    v: java.nio.ByteBuffer,
    yStride: Int,
    uvStride: Int,
    uvPixelStride: Int,
    width: Int,
    height: Int,
    rotation: Int,
    timestampUs: Long,
  )

  @JvmStatic external fun track(source: Int): Int
}

internal interface CaptureStream {
  fun stop()
}

internal class CaptureHost : SnCaptureSpec() {
  private val main = Handler(Looper.getMainLooper())
  private var cameraCallback: CameraManager.AvailabilityCallback? = null
  private var audioCallback: AudioDeviceCallback? = null

  private val cameras: CameraManager
    get() = context.getSystemService(CameraManager::class.java)

  private val audio: AudioManager
    get() = context.getSystemService(AudioManager::class.java)

  override fun sources(): List<CaptureSource> {
    val list = mutableListOf<CaptureSource>()
    for (id in listOf("default") + inputs().map { it.first }) {
      val label = if (id == "default") "Default" else id
      list.add(CaptureSource(CaptureKind.Audioinput, id, label, "audioinput:$id", "", listOf(listOf(48000.0, 1.0))))
    }
    for ((index, id) in runCatching { cameras.cameraIdList.toList() }.getOrDefault(emptyList()).withIndex()) {
      val traits = runCatching { cameras.getCameraCharacteristics(id) }.getOrNull() ?: continue
      val map = traits.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) ?: continue
      val ceiling = traits.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)?.maxOfOrNull { it.upper } ?: 30
      val formats = mutableListOf<List<Double>>()
      for (size in map.getOutputSizes(ImageFormat.YUV_420_888) ?: emptyArray()) {
        val minimum = map.getOutputMinFrameDuration(ImageFormat.YUV_420_888, size)
        val rate = if (minimum > 0) minOf(ceiling.toDouble(), Math.floor(1e9 / minimum)) else ceiling.toDouble()
        formats.add(listOf(size.width.toDouble(), size.height.toDouble(), rate))
      }
      val facing = facing(traits)
      val side = when (facing) {
        "user" -> "front"
        "environment" -> "back"
        else -> "external"
      }
      list.add(CaptureSource(CaptureKind.Videoinput, id, "camera $index, facing $side", "videoinput:$id", facing, formats))
    }
    return list
  }

  private fun inputs(): List<Pair<String, AudioDeviceInfo?>> {
    val found = audio.getDevices(AudioManager.GET_DEVICES_INPUTS)
    val list = mutableListOf<Pair<String, AudioDeviceInfo?>>("Speakerphone" to found.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC })
    for ((name, types) in INPUT_NAMES) found.firstOrNull { it.type in types }?.let { list.add(name to it) }
    return list
  }

  private fun facing(traits: CameraCharacteristics): String =
    when (traits.get(CameraCharacteristics.LENS_FACING)) {
      CameraCharacteristics.LENS_FACING_FRONT -> "user"
      CameraCharacteristics.LENS_FACING_BACK -> "environment"
      else -> ""
    }

  private fun isGranted(name: CapturePermission): Boolean =
    context.checkSelfPermission(manifest(name)) == PackageManager.PERMISSION_GRANTED

  private fun manifest(name: CapturePermission): String =
    if (name == CapturePermission.Camera) Manifest.permission.CAMERA else Manifest.permission.RECORD_AUDIO

  override fun open(id: String, request: CaptureRequest): Int {
    if (request.sampleRate > 0) {
      if (!isGranted(CapturePermission.Microphone)) return 0
      val preferred = inputs().firstOrNull { it.first == id }?.second
      return MicrophoneStream(request, preferred).start()
    }
    if (!isGranted(CapturePermission.Camera)) return 0
    val traits = runCatching { cameras.getCameraCharacteristics(id) }.getOrNull() ?: return 0
    return CameraStream(cameras, id, traits, request, rotation()).start()
  }

  @Suppress("DEPRECATION")
  private fun rotation(): Int {
    val display = (activity?.display ?: context.getSystemService(WindowManager::class.java)?.defaultDisplay)
    return when (display?.rotation) {
      Surface.ROTATION_90 -> 90
      Surface.ROTATION_180 -> 180
      Surface.ROTATION_270 -> 270
      else -> 0
    }
  }

  override suspend fun permission(name: CapturePermission, isAsking: Boolean): CaptureState {
    if (isGranted(name)) return CaptureState.Granted
    val host = activity as? ComponentActivity
    if (isAsking && host != null) {
      withContext(Dispatchers.Main) {
        suspendCancellableCoroutine { done ->
          val key = "nativium.permission.${UUID.randomUUID()}"
          var launcher: ActivityResultLauncher<String>? = null
          launcher =
            host.activityResultRegistry.register(key, ActivityResultContracts.RequestPermission()) {
              launcher?.unregister()
              done.resume(Unit)
            }
          launcher.launch(manifest(name))
        }
      }
      context.getSharedPreferences("nativium.permissions", 0).edit().putBoolean(name.value, true).apply()
      if (isGranted(name)) return CaptureState.Granted
    }
    val asked = context.getSharedPreferences("nativium.permissions", 0).getBoolean(name.value, false)
    val rationale = host?.shouldShowRequestPermissionRationale(manifest(name)) == true
    return if (!asked || rationale) CaptureState.Prompt else CaptureState.Denied
  }

  override fun observe(member: SnCaptureObservable, active: Boolean) {
    if (!active) return detach()
    if (cameraCallback != null) return
    val camera =
      object : CameraManager.AvailabilityCallback() {
        override fun onCameraAvailable(id: String) = emitChanged(0)

        override fun onCameraUnavailable(id: String) = emitChanged(0)
      }
    val inputs =
      object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = emitChanged(0)

        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = emitChanged(0)
      }
    cameras.registerAvailabilityCallback(camera, main)
    audio.registerAudioDeviceCallback(inputs, main)
    cameraCallback = camera
    audioCallback = inputs
  }

  override fun detach() {
    cameraCallback?.let { cameras.unregisterAvailabilityCallback(it) }
    audioCallback?.let { audio.unregisterAudioDeviceCallback(it) }
    cameraCallback = null
    audioCallback = null
  }
}

private class CameraStream(
  private val cameras: CameraManager,
  private val id: String,
  private val traits: CameraCharacteristics,
  private val request: CaptureRequest,
  private val display: Int,
) : CaptureStream {
  private val thread = HandlerThread("nativium-camera").apply { start() }
  private val handler = Handler(thread.looper)
  private val executor = Executor { if (isStopped) it.run() else handler.post(it) }
  private var camera: CameraDevice? = null
  private var reader: ImageReader? = null
  @Volatile private var source = 0
  @Volatile private var isStopped = false

  @SuppressLint("MissingPermission")
  fun start(): Int {
    val isTurned = rotation() % 180 != 0
    val width = if (isTurned) request.height else request.width
    val height = if (isTurned) request.width else request.height
    source = CaptureBridge.open(1, this, width, height, request.frameRate, 0, 0)
    if (source == 0) return 0
    val track = CaptureBridge.track(source)
    val size = Size(request.width, request.height)
    val next = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 3)
    reader = next
    next.setOnImageAvailableListener({ push(it) }, handler)
    try {
      cameras.openCamera(
        id,
        executor,
        object : CameraDevice.StateCallback() {
          override fun onOpened(device: CameraDevice) {
            if (isStopped) return device.close()
            camera = device
            session(device, next.surface)
          }

          override fun onDisconnected(device: CameraDevice) = device.close()

          override fun onError(device: CameraDevice, error: Int) = device.close()
        },
      )
    } catch (_: Exception) {
      stop()
    }
    return track
  }

  private fun session(device: CameraDevice, surface: Surface) {
    val callback =
      object : CameraCaptureSession.StateCallback() {
        override fun onConfigured(session: CameraCaptureSession) {
          if (isStopped) return session.close()
          val builder = device.createCaptureRequest(CameraDevice.TEMPLATE_RECORD)
          builder.addTarget(surface)
          range()?.let { builder.set(CameraRequest.CONTROL_AE_TARGET_FPS_RANGE, it) }
          try {
            session.setRepeatingRequest(builder.build(), null, handler)
          } catch (_: Exception) {
            session.close()
          }
        }

        override fun onConfigureFailed(session: CameraCaptureSession) = session.close()
      }
    try {
      device.createCaptureSession(
        SessionConfiguration(SessionConfiguration.SESSION_REGULAR, listOf(OutputConfiguration(surface)), executor, callback)
      )
    } catch (_: Exception) {
      device.close()
    }
  }

  private fun range(): Range<Int>? {
    val ranges = traits.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES) ?: return null
    val wanted = Math.round(request.frameRate).toInt()
    return ranges.filter { it.upper >= wanted }.minByOrNull { it.upper - wanted + (it.upper - it.lower) }
      ?: ranges.maxByOrNull { it.upper }
  }

  private fun rotation(): Int {
    val sensor = traits.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 0
    val isFront = traits.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT
    return if (isFront) (sensor + display) % 360 else (sensor - display + 360) % 360
  }

  private fun push(reader: ImageReader) {
    val image = reader.acquireLatestImage() ?: return
    image.use {
      if (isStopped) return
      val planes = it.planes
      CaptureBridge.pushVideo(
        source,
        planes[0].buffer,
        planes[1].buffer,
        planes[2].buffer,
        planes[0].rowStride,
        planes[1].rowStride,
        planes[1].pixelStride,
        it.width,
        it.height,
        rotation(),
        it.timestamp / 1000,
      )
    }
  }

  override fun stop() {
    isStopped = true
    handler.post {
      camera?.close()
      camera = null
      reader?.close()
      reader = null
      thread.quitSafely()
    }
  }
}

private val INPUT_NAMES =
  listOf(
    "Wired headset" to setOf(AudioDeviceInfo.TYPE_WIRED_HEADSET),
    "Bluetooth headset" to setOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO),
    "USB audio" to setOf(AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET),
  )

private class MicrophoneStream(private val request: CaptureRequest, private val preferred: AudioDeviceInfo?) : CaptureStream {
  @Volatile private var isStopped = false

  @SuppressLint("MissingPermission")
  fun start(): Int {
    val rate = if (request.sampleRate > 0) request.sampleRate else 48000
    val minimum = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (minimum <= 0) return 0
    val input = if (request.isProcessed) MediaRecorder.AudioSource.VOICE_COMMUNICATION else MediaRecorder.AudioSource.MIC
    val record =
      runCatching { AudioRecord(input, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, rate / 50 * 2)) }
        .getOrNull() ?: return 0
    if (record.state != AudioRecord.STATE_INITIALIZED) {
      record.release()
      return 0
    }
    if (preferred != null) record.preferredDevice = preferred
    val source = CaptureBridge.open(0, this, 0, 0, 0.0, rate, 1)
    if (source == 0) {
      record.release()
      return 0
    }
    val track = CaptureBridge.track(source)
    Thread({
      val chunk = ShortArray(rate / 100)
      record.startRecording()
      while (!isStopped) {
        val count = record.read(chunk, 0, chunk.size)
        if (count > 0) TrackBridge.pushAudio(source, chunk, count, 1, rate)
      }
      record.stop()
      record.release()
    }, "nativium-microphone").start()
    return track
  }

  override fun stop() {
    isStopped = true
  }
}
