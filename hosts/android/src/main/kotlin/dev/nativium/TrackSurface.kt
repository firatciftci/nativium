package dev.nativium

import android.content.Context
import android.graphics.SurfaceTexture
import android.os.Handler
import android.os.Looper
import android.view.Surface
import android.view.TextureView

internal object TrackBridge {
  @JvmStatic external fun attach(track: Int, surface: Surface, listener: TrackSurface): Long

  @JvmStatic external fun detach(handle: Long)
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
      connect()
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

  private fun connect() {
    if (handle != 0L) TrackBridge.detach(handle)
    handle = 0L
    visibility = if (track != 0) VISIBLE else INVISIBLE
    val target = surface ?: return
    if (track != 0) handle = TrackBridge.attach(track, target, this)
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
    surface = Surface(texture)
    connect()
    onSize()
  }

  override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = onSize()

  override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
    if (handle != 0L) TrackBridge.detach(handle)
    handle = 0L
    surface?.release()
    surface = null
    return true
  }

  override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
}
