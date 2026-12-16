package dev.nativium

import android.content.Context
import android.graphics.SurfaceTexture
import android.os.Handler
import android.os.Looper
import android.view.Surface
import android.view.TextureView
import dev.nativium.specs.MediaFrame

internal object TrackBridge {
  @JvmStatic external fun attach(track: Int, listener: TrackSurface): Long

  @JvmStatic external fun setWindow(handle: Long, surface: Surface?)

  @JvmStatic external fun frame(handle: Long, id: Int, size: IntArray): Int

  @JvmStatic external fun detach(handle: Long)

  @JvmStatic external fun pushAudio(source: Int, samples: ShortArray, frames: Int, channels: Int, rate: Int)
}

internal class TrackSurface(context: Context, private val onSize: () -> Unit) :
  TextureView(context), TextureView.SurfaceTextureListener {
  private val main = Handler(Looper.getMainLooper())
  private var surface: Surface? = null
  private var handle = 0L
  var track = 0
    set(value) {
      if (value == field) return
      field = value
      videoWidth = 0
      videoHeight = 0
      if (handle != 0L) TrackBridge.detach(handle)
      handle = if (value != 0) TrackBridge.attach(value, this) else 0L
      if (handle != 0L) TrackBridge.setWindow(handle, surface)
      visibility = if (value != 0) VISIBLE else INVISIBLE
    }
  var videoWidth = 0
    private set
  var videoHeight = 0
    private set
  val isAttached get() = track != 0

  init {
    surfaceTextureListener = this
    isOpaque = false
  }

  fun frame(id: Int): MediaFrame? {
    if (handle == 0L) return null
    val size = IntArray(2)
    val stored = TrackBridge.frame(handle, id, size)
    return if (stored == 0) null else MediaFrame(stored, size[0], size[1])
  }

  @Suppress("unused")
  fun resized(width: Int, height: Int) {
    main.post {
      videoWidth = width
      videoHeight = height
      onSize()
    }
  }

  fun close() {
    track = 0
    surface?.release()
    surface = null
  }

  override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
    val created = Surface(texture)
    surface = created
    if (handle != 0L) TrackBridge.setWindow(handle, created)
    onSize()
  }

  override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = onSize()

  override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
    if (handle != 0L) TrackBridge.setWindow(handle, null)
    surface?.release()
    surface = null
    return true
  }

  override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
}
