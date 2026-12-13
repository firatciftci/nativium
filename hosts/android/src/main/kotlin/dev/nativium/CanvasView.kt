package dev.nativium

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathIterator
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.SurfaceTexture
import android.graphics.Typeface
import android.os.Build
import android.os.Looper
import android.text.TextPaint
import android.view.Choreographer
import android.view.Surface
import android.view.TextureView
import android.widget.FrameLayout
import dev.nativium.specs.SnCanvasChanges
import dev.nativium.specs.SnCanvasEvents
import dev.nativium.specs.SnCanvasProps
import dev.nativium.specs.SnCanvasViewSpec
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal class SnCanvasView(
  context: Context,
  @Suppress("UNUSED_PARAMETER") events: SnCanvasEvents,
) : FrameLayout(context), Choreographer.FrameCallback, SnCanvasViewSpec, TextureView.SurfaceTextureListener {
  private var canvas = 0
  private var surface: TextureView? = null
  private var window: Surface? = null
  private var windowCanvas = 0
  private var pixelWidth = 0
  private var pixelHeight = 0
  private var isDirect = false
  private val transform = Matrix()
  private var version = 0L
  private var bitmap: Bitmap? = null
  private var buffer: ByteBuffer? = null
  private val info = LongArray(3)
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
  private val target = RectF()
  private var isTicking = false

  var isLive = false
    set(value) {
      field = value
      updateTicks()
    }

  var fit = "fill"
    set(value) {
      field = value
      invalidate()
      placeSurface()
    }

  var position = listOf(0.5, 0.5)
    set(value) {
      field = value
      invalidate()
      placeSurface()
    }

  var rendering = "auto"
    set(value) {
      field = value
      paint.isFilterBitmap = value != "pixelated" && value != "crisp-edges"
      invalidate()
    }

  init {
    setWillNotDraw(false)
  }

  override fun update(props: SnCanvasProps, changed: SnCanvasChanges) {
    if (changed.live) isLive = props.live
    if (changed.fit) fit = props.fit
    if (changed.position) position = props.position
    if (changed.rendering) rendering = props.rendering
    if (changed.canvas || changed.gpu || changed.width || changed.height) {
      pixelWidth = props.width
      pixelHeight = props.height
      if (changed.canvas) detachSurface()
      if (props.gpu) attachSurface(props.canvas) else detachSurface()
      surface?.surfaceTexture?.setDefaultBufferSize(max(pixelWidth, 1), max(pixelHeight, 1))
      placeSurface()
    }
    if (changed.direct) {
      isDirect = props.direct
      invalidate()
    }
    if (changed.canvas) show(props.canvas)
  }

  override fun close() {
    stop()
    detachSurface()
  }

  override fun presented() {
    val view = surface ?: return
    val isOpaque = view.isOpaque
    view.isOpaque = !isOpaque
    view.isOpaque = isOpaque
  }

  private fun attachSurface(id: Int) {
    if (surface != null) return
    windowCanvas = id
    val view = TextureView(context)
    view.isOpaque = false
    view.surfaceTextureListener = this
    addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    surface = view
  }

  private fun detachSurface() {
    val view = surface ?: return
    releaseWindow()
    view.surfaceTextureListener = null
    removeView(view)
    surface = null
  }

  private fun releaseWindow() {
    val current = window ?: return
    CanvasBridge.setWindow(windowCanvas, null)
    current.release()
    window = null
  }

  override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
    texture.setDefaultBufferSize(max(pixelWidth, 1), max(pixelHeight, 1))
    val next = Surface(texture)
    window = next
    CanvasBridge.setWindow(windowCanvas, next)
    placeSurface()
  }

  override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = placeSurface()

  override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
    releaseWindow()
    return true
  }

  override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    super.onLayout(changed, left, top, right, bottom)
    placeSurface()
  }

  private fun placeSurface() {
    val view = surface ?: return
    if (pixelWidth <= 0 || pixelHeight <= 0 || width <= 0 || height <= 0) return
    fitted(pixelWidth.toFloat(), pixelHeight.toFloat())
    transform.setScale(target.width() / width, target.height() / height)
    transform.postTranslate(target.left, target.top)
    view.setTransform(transform)
  }

  fun show(id: Int) {
    canvas = id
    version = 0
    draw()
  }

  fun stop() {
    if (isTicking) Choreographer.getInstance().removeFrameCallback(this)
    isTicking = false
    bitmap?.recycle()
    bitmap = null
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    updateTicks()
    draw()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    if (isTicking) Choreographer.getInstance().removeFrameCallback(this)
    isTicking = false
  }

  private fun updateTicks() {
    val shouldTick = isLive && isAttachedToWindow
    if (shouldTick == isTicking) return
    isTicking = shouldTick
    if (shouldTick) Choreographer.getInstance().postFrameCallback(this) else Choreographer.getInstance().removeFrameCallback(this)
  }

  override fun doFrame(frameTimeNanos: Long) {
    if (!isTicking) return
    draw()
    Choreographer.getInstance().postFrameCallback(this)
  }

  override fun draw() {
    if (canvas == 0 || !CanvasBridge.info(canvas, info) || info[2] == version) return
    val width = info[0].toInt()
    val height = info[1].toInt()
    if (width <= 0 || height <= 0) {
      bitmap = null
      version = info[2]
      invalidate()
      return
    }
    val length = width * height * 4
    val pixels = buffer?.takeIf { it.capacity() == length } ?: ByteBuffer.allocateDirect(length).also { buffer = it }
    val read = CanvasBridge.read(canvas, pixels)
    if (read == 0L) return
    version = read
    val image = bitmap?.takeIf { it.width == width && it.height == height }
      ?: Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also {
        bitmap?.recycle()
        bitmap = it
      }
    pixels.rewind()
    image.copyPixelsFromBuffer(pixels)
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    if (isDirect && surface != null) return
    val image = bitmap ?: return
    fitted(image.width.toFloat(), image.height.toFloat())
    canvas.save()
    canvas.clipRect(0f, 0f, width.toFloat(), height.toFloat())
    canvas.drawBitmap(image, null, target, paint)
    canvas.restore()
  }

  private fun fitted(sourceWidth: Float, sourceHeight: Float) {
    val boxWidth = width.toFloat()
    val boxHeight = height.toFloat()
    val contain = min(boxWidth / sourceWidth, boxHeight / sourceHeight)
    val scale = when (fit) {
      "contain" -> contain
      "cover" -> max(boxWidth / sourceWidth, boxHeight / sourceHeight)
      "none" -> resources.displayMetrics.density
      "scale-down" -> min(contain, resources.displayMetrics.density)
      else -> 0f
    }
    val drawnWidth = if (scale == 0f) boxWidth else sourceWidth * scale
    val drawnHeight = if (scale == 0f) boxHeight else sourceHeight * scale
    val left = (boxWidth - drawnWidth) * (position.getOrNull(0) ?: 0.5).toFloat()
    val top = (boxHeight - drawnHeight) * (position.getOrNull(1) ?: 0.5).toFloat()
    target.set(left, top, left + drawnWidth, top + drawnHeight)
  }
}

internal object CanvasBridge {
  private const val MOVE = 0f
  private const val LINE = 1f
  private const val QUAD = 2f
  private const val CUBIC = 3f
  private const val CLOSE = 4f

  @Volatile var typesetter: Typesetter? = null
  private val bounds = Rect()

  @JvmStatic external fun info(id: Int, out: LongArray): Boolean

  @JvmStatic external fun read(id: Int, target: ByteBuffer): Long

  @JvmStatic external fun setWindow(id: Int, surface: Surface?)

  @JvmStatic external fun install()

  @JvmStatic external fun putImage(id: Int, width: Int, height: Int, pixels: ByteBuffer): Int

  @JvmStatic
  fun decode(data: ByteArray, size: IntArray): ByteBuffer? {
    val decoded = try {
      ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(data))) { decoder, _, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
      }
    } catch (_: Exception) {
      return null
    }
    val bitmap = if (decoded.config == Bitmap.Config.ARGB_8888) decoded else decoded.copy(Bitmap.Config.ARGB_8888, false)
    if (bitmap == null || bitmap.rowBytes != bitmap.width * 4) return null
    val pixels = ByteBuffer.allocateDirect(bitmap.byteCount)
    bitmap.copyPixelsToBuffer(pixels)
    size[0] = bitmap.width
    size[1] = bitmap.height
    return pixels
  }

  @JvmStatic
  fun encode(pixels: ByteArray, width: Int, height: Int, kind: Int, quality: Float): ByteArray? {
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    bitmap.copyPixelsFromBuffer(ByteBuffer.wrap(pixels))
    val isLossless = kind == 2 && quality == 1f
    val format = when {
      kind == 1 -> Bitmap.CompressFormat.JPEG
      kind != 2 -> Bitmap.CompressFormat.PNG
      Build.VERSION.SDK_INT < 30 -> @Suppress("DEPRECATION") Bitmap.CompressFormat.WEBP
      isLossless -> Bitmap.CompressFormat.WEBP_LOSSLESS
      else -> Bitmap.CompressFormat.WEBP_LOSSY
    }
    val level = when {
      isLossless -> if (Build.VERSION.SDK_INT < 30) 100 else 75
      quality in 0f..1f -> (quality * 100).roundToInt()
      kind == 2 -> 80
      else -> 92
    }
    val output = ByteArrayOutputStream()
    val isWritten = bitmap.compress(format, level, output)
    bitmap.recycle()
    return if (isWritten) output.toByteArray() else null
  }

  @JvmStatic
  fun path(
    text: ByteArray,
    family: ByteArray,
    size: Float,
    weight: Int,
    italic: Boolean,
    letterSpacing: Float,
    features: ByteArray,
    metrics: FloatArray,
  ): FloatArray {
    val content = String(text, Charsets.UTF_8)
    val name = String(family, Charsets.UTF_8)
    val settings = String(features, Charsets.UTF_8)
    val paint = paint(name, size, weight, italic, letterSpacing, settings)
    val font = paint.fontMetrics
    paint.getTextBounds("x", 0, 1, bounds)
    metrics[0] = if (content.isEmpty()) 0f else paint.measureText(content)
    metrics[1] = -font.ascent
    metrics[2] = font.descent
    metrics[3] = font.descent - font.ascent
    metrics[4] = -bounds.top.toFloat()
    if (content.isEmpty()) return FloatArray(0)
    val path = Path()
    val shared = typesetter?.takeIf { Looper.myLooper() == Looper.getMainLooper() }
    if (shared == null) paint.getTextPath(content, 0, content.length, 0f, 0f, path)
    else metrics[0] = shared.outline(content, name, size, weight, italic, letterSpacing, settings, path)
    return if (Build.VERSION.SDK_INT >= 34) iterate(path) else approximate(path)
  }

  private fun paint(family: String, size: Float, weight: Int, italic: Boolean, letterSpacing: Float, features: String): TextPaint {
    val shared = typesetter?.takeIf { Looper.myLooper() == Looper.getMainLooper() }
    val base = shared?.paint(family, size, weight, italic, letterSpacing, 0, features)
    return TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
      if (base != null) set(base)
      if (base == null) {
        val name = family.split(',').firstOrNull()?.trim()?.trim('"', '\'').orEmpty()
        typeface = Typeface.create(Typeface.create(name.ifEmpty { "sans-serif" }, Typeface.NORMAL), weight, italic)
        this.letterSpacing = if (size > 0) letterSpacing / size else 0f
      }
      textSize = size
    }
  }

  private fun iterate(path: Path): FloatArray {
    val out = ArrayList<Float>()
    val points = FloatArray(8)
    val iterator = path.pathIterator
    while (iterator.hasNext()) {
      when (iterator.next(points, 0)) {
        PathIterator.VERB_MOVE -> out.addAll(listOf(MOVE, points[0], points[1]))
        PathIterator.VERB_LINE -> out.addAll(listOf(LINE, points[2], points[3]))
        PathIterator.VERB_QUAD, PathIterator.VERB_CONIC -> out.addAll(listOf(QUAD, points[2], points[3], points[4], points[5]))
        PathIterator.VERB_CUBIC -> out.addAll(listOf(CUBIC, points[2], points[3], points[4], points[5], points[6], points[7]))
        PathIterator.VERB_CLOSE -> out.add(CLOSE)
        else -> Unit
      }
    }
    return out.toFloatArray()
  }

  private fun approximate(path: Path): FloatArray {
    val samples = path.approximate(0.05f)
    val out = ArrayList<Float>()
    var previous = -1f
    var index = 0
    while (index + 2 < samples.size) {
      val fraction = samples[index]
      if (fraction == previous || index == 0) {
        if (index > 0) out.add(CLOSE)
        out.addAll(listOf(MOVE, samples[index + 1], samples[index + 2]))
      } else {
        out.addAll(listOf(LINE, samples[index + 1], samples[index + 2]))
      }
      previous = fraction
      index += 3
    }
    if (out.isNotEmpty()) out.add(CLOSE)
    return out.toFloatArray()
  }
}
