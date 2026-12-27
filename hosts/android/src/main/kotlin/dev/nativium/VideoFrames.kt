package dev.nativium

import android.graphics.Bitmap
import android.graphics.SurfaceTexture
import android.media.MediaFormat
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Surface
import android.view.TextureView
import android.view.View
import androidx.media3.common.Format
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.video.VideoFrameMetadataListener
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal class VideoFrames(private val view: TextureView) : TextureView.SurfaceTextureListener, VideoFrameMetadataListener {
  private val output = SurfaceTexture(false)
  private val surface = Surface(output)
  private val main = Handler(Looper.getMainLooper())
  @Volatile private var released = Released(0)
  private var seeks = 0
  private var pending: (() -> Unit)? = null
  private var isLent = false
  private var isClosed = false

  init {
    view.surfaceTextureListener = this
  }

  fun lend() {
    isLent = true
  }

  fun show(player: ExoPlayer) {
    isLent = false
    player.setVideoFrameMetadataListener(this)
    player.setVideoSurface(surface)
  }

  override fun onVideoFrameAboutToBeRendered(presentationTimeUs: Long, releaseTimeNs: Long, format: Format, mediaFormat: MediaFormat?) {
    val current = released
    if (mediaFormat == null) released = Released(current.seek, current.times, min(current.since, releaseTimeNs))
    else if (current.times.size < KEPT) released = Released(current.seek, current.times + releaseTimeNs, current.since)
  }

  fun seek(player: ExoPlayer, positionMs: Long) {
    cancel()
    seeks += 1
    val seek = seeks
    Handler(player.playbackLooper).post { released = Released(seek) }
    player.seekTo(positionMs)
  }

  private fun cancel() {
    pending = null
    main.removeCallbacksAndMessages(null)
  }

  fun seeked(player: ExoPlayer, done: () -> Unit) {
    main.removeCallbacksAndMessages(null)
    pending = done
    val end = SystemClock.uptimeMillis() + LIMIT_MS
    val check = object : Runnable {
      override fun run() {
        if (player.videoFormat == null || hasSoughtFrame() || SystemClock.uptimeMillis() >= end) settle()
        else main.postDelayed(this, 4)
      }
    }
    check.run()
  }

  fun settle() {
    main.removeCallbacksAndMessages(null)
    pending?.also { pending = null }?.invoke()
  }

  private fun hasSoughtFrame(): Boolean {
    val sought = released
    if (sought.seek != seeks || !sought.hasAny) return false
    if (isLent || (view.isAvailable && view.windowVisibility != View.VISIBLE)) return true
    if (view.isAvailable) view.getBitmap(1, 1)?.recycle() else VideoReader.latch(output)
    return output.timestamp in sought.times || output.timestamp >= sought.since
  }

  fun read(width: Int, height: Int): ByteBuffer? {
    val pixels = ByteBuffer.allocateDirect(width * height * 4).order(ByteOrder.nativeOrder())
    if (!view.isAvailable) return if (VideoReader.read(output, width, height, pixels)) pixels else null
    var buffer = Padded.of(output, width, height)
    var whole = view.getBitmap(buffer.width, buffer.height) ?: return null
    val drawn = Padded.of(output, width, height)
    if (drawn != buffer) {
      buffer = drawn
      whole.recycle()
      whole = view.getBitmap(buffer.width, buffer.height) ?: return null
    }
    val picture = if (buffer.width == width && buffer.height == height) whole else Bitmap.createBitmap(whole, buffer.left, buffer.top, width, height)
    picture.copyPixelsToBuffer(pixels)
    picture.recycle()
    whole.recycle()
    return pixels
  }

  fun close() {
    cancel()
    isClosed = true
    surface.release()
    if (!view.isAvailable) output.release()
  }

  override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
    if (!isClosed && texture !== output) view.setSurfaceTexture(output)
  }

  override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean = isClosed || texture !== output

  override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = Unit

  override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
}

private const val LIMIT_MS = 250L
private const val KEPT = 32
private const val TRIM = 1f

private class Released(val seek: Int, val times: List<Long> = emptyList(), val since: Long = Long.MAX_VALUE) {
  val hasAny get() = times.isNotEmpty() || since != Long.MAX_VALUE
}

private fun SurfaceTexture.untrimmed(width: Int, height: Int): FloatArray {
  val turn = FloatArray(16).also(::getTransformMatrix)
  for ((column, size) in listOf(0 to width, 4 to height)) {
    if (max(abs(turn[column]), abs(turn[column + 1])) > 0.9999f) continue
    for (row in 0..1) {
      val inner = turn[column + row] / (size - 2 * TRIM)
      turn[12 + row] -= inner * TRIM
      turn[column + row] = inner * size
    }
  }
  return turn
}

private data class Padded(val left: Int, val top: Int, val width: Int, val height: Int) {
  companion object {
    fun of(output: SurfaceTexture, width: Int, height: Int): Padded {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return Padded(0, 0, width, height)
      val turn = output.untrimmed(width, height)
      val row = if (abs(turn[1]) > abs(turn[0])) 1 else 0
      val (left, full) = side(turn[row], turn[12 + row], width)
      val (bottom, tall) = side(turn[5 - row], turn[13 - row], height)
      return Padded(left, tall - height - bottom, full, tall)
    }

    private fun side(scale: Float, start: Float, shown: Int): Pair<Int, Int> {
      if (scale == 0f) return 0 to shown
      val full = (shown / abs(scale)).roundToInt().coerceAtLeast(shown)
      return (max(start / scale, (start - 1) / scale) * shown).roundToInt().coerceIn(0, full - shown) to full
    }
  }
}

private object VideoReader {
  private const val VERTEX =
    "attribute vec2 at; uniform mat4 turn; varying vec2 from; void main() { from = (turn * vec4(at.x, 1.0 - at.y, 0.0, 1.0)).xy; gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0); }"
  private const val FRAGMENT =
    "#extension GL_OES_EGL_image_external : require\nprecision highp float; varying vec2 from; uniform samplerExternalOES image; void main() { gl_FragColor = vec4(texture2D(image, from).rgb, 1.0); }"
  private val corners = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()).asFloatBuffer().put(floatArrayOf(0f, 0f, 1f, 0f, 0f, 1f, 1f, 1f))
  private val display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY).also { EGL14.eglInitialize(it, null, 0, null, 0) }
  private val config = arrayOfNulls<EGLConfig>(1).also {
    val wanted = intArrayOf(EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT, EGL14.EGL_NONE)
    EGL14.eglChooseConfig(display, wanted, 0, it, 0, 1, IntArray(1), 0)
  }[0]
  private val context =
    EGL14.eglCreateContext(display, config, EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
  private val scratch =
    EGL14.eglCreatePbufferSurface(display, config, intArrayOf(EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE), 0)
  private val program by lazy {
    val made = GLES20.glCreateProgram()
    for ((kind, source) in listOf(GLES20.GL_VERTEX_SHADER to VERTEX, GLES20.GL_FRAGMENT_SHADER to FRAGMENT)) {
      val shader = GLES20.glCreateShader(kind)
      GLES20.glShaderSource(shader, source)
      GLES20.glCompileShader(shader)
      GLES20.glAttachShader(made, shader)
    }
    GLES20.glBindAttribLocation(made, 0, "at")
    GLES20.glLinkProgram(made)
    made
  }

  fun latch(output: SurfaceTexture): Boolean = read(output, 0, 0, null)

  fun read(output: SurfaceTexture, width: Int, height: Int, pixels: ByteBuffer?): Boolean {
    val previous = EGL14.eglGetCurrentContext()
    val previousDisplay = EGL14.eglGetCurrentDisplay()
    val draw = EGL14.eglGetCurrentSurface(EGL14.EGL_DRAW)
    val read = EGL14.eglGetCurrentSurface(EGL14.EGL_READ)
    if (!EGL14.eglMakeCurrent(display, scratch, scratch, context)) return false
    val names = IntArray(3)
    GLES20.glGenTextures(2, names, 0)
    GLES20.glGenFramebuffers(1, names, 2)
    try {
      output.attachToGLContext(names[0])
      output.updateTexImage()
      val isDrawn = output.timestamp != 0L
      if (isDrawn && pixels != null) draw(output, names[1], names[2], width, height, pixels)
      output.detachFromGLContext()
      return isDrawn
    } catch (_: RuntimeException) {
      return false
    } finally {
      GLES20.glDeleteFramebuffers(1, names, 2)
      GLES20.glDeleteTextures(2, names, 0)
      if (previous == EGL14.EGL_NO_CONTEXT)
        EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
      else EGL14.eglMakeCurrent(previousDisplay, draw, read, previous)
    }
  }

  private fun draw(output: SurfaceTexture, target: Int, frame: Int, width: Int, height: Int, pixels: ByteBuffer) {
    val turn = output.untrimmed(width, height)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, target)
    GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, width, height, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, frame)
    GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, target, 0)
    GLES20.glViewport(0, 0, width, height)
    GLES20.glUseProgram(program)
    GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(program, "turn"), 1, false, turn, 0)
    GLES20.glEnableVertexAttribArray(0)
    GLES20.glVertexAttribPointer(0, 2, GLES20.GL_FLOAT, false, 0, corners.rewind())
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_NEAREST)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_NEAREST)
    GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    GLES20.glReadPixels(0, 0, width, height, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, pixels)
  }
}
