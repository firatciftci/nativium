package dev.nativium

import android.graphics.Bitmap
import android.graphics.BlendMode
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.PorterDuffXfermode
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.Shader
import android.graphics.SweepGradient
import android.os.Build
import android.view.View
import androidx.annotation.RequiresApi
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

internal class Shadow(val x: Float, val y: Float, val blur: Float, val spread: Float, val color: Int, val inset: Boolean) {
  constructor(reader: SvgDrawing.Reader) :
    this(reader.float(), reader.float(), reader.float(), reader.float(), reader.color(), reader.int() == 1)
}

internal class Layer(reader: SvgDrawing.Reader) {
  val kind = reader.int()
  val tile = FloatArray(4) { reader.float() }
  private val repeat = IntArray(2) { reader.int() }
  val clip = reader.int()
  val geometry = FloatArray(9) { reader.float() }
  private val count = reader.int()
  val colors = IntArray(count)
  val offsets = FloatArray(count)
  val step: FloatArray
  private val raw: FloatArray
  val url: String?
  val blend: Int
  val pixelated: Boolean
  val unoriented: Boolean
  var bitmap: Bitmap? = null
    private set

  init {
    for (index in 0 until count) {
      colors[index] = reader.color()
      offsets[index] = reader.float()
    }
    step = FloatArray(2) { reader.float() }
    raw = FloatArray(14)
    for (index in 0 until 11) raw[index] = reader.float()
    raw[11] = repeat[0].toFloat()
    raw[12] = repeat[1].toFloat()
    raw[13] = reader.float()
    blend = reader.int()
    pixelated = reader.int() == 1
    unoriented = reader.int() == 1
    val length = reader.int()
    val bytes = ByteArray(length) { reader.int().toByte() }
    url = if (kind == URL && length > 0) String(bytes, Charsets.UTF_8) else null
  }

  fun place(image: Bitmap?, tiles: (FloatArray, Float, Float, Float) -> FloatArray) {
    bitmap = image
    if (image == null) return
    fit(tiles(raw, image.width.toFloat(), image.height.toFloat(), image.width.toFloat() / image.height))
  }

  fun place(vector: Vector, tiles: (FloatArray, Float, Float, Float) -> FloatArray) {
    fit(tiles(raw, vector.intrinsic[0], vector.intrinsic[1], vector.intrinsic[2]))
  }

  fun show(image: Bitmap) {
    bitmap = image
  }

  private fun fit(out: FloatArray) {
    for (index in 0 until 4) tile[index] = out[index]
    step[0] = out[4]
    step[1] = out[5]
  }

  fun shader(density: Float): Shader? {
    if (colors.size < 2) return null
    val g = FloatArray(geometry.size) { geometry[it] * if (it == ANGLE) 1f else density }
    return when (kind) {
      LINEAR -> LinearGradient(g[0], g[1], g[2], g[3], colors, offsets, Shader.TileMode.CLAMP)
      RADIAL ->
        RadialGradient(g[4], g[5], max(g[6], 1e-3f), colors, offsets, Shader.TileMode.CLAMP).apply {
          setLocalMatrix(Matrix().apply { setScale(1f, g[7] / max(g[6], 1e-3f), g[4], g[5]) })
        }
      CONIC ->
        SweepGradient(g[4], g[5], colors, offsets).apply {
          setLocalMatrix(Matrix().apply { setRotate(g[ANGLE] - 90f, g[4], g[5]) })
        }
      else -> null
    }
  }

  private companion object {
    const val URL = 1
    const val LINEAR = 2
    const val RADIAL = 3
    const val CONIC = 4
    const val ANGLE = 8
  }
}

internal class BorderImage(val layer: Layer, val spec: FloatArray) {
  var natural: FloatArray? = null

  val isReady: Boolean get() = layer.kind >= 2 || layer.bitmap != null
}

internal fun Canvas.drawBorderImage(border: BorderImage, density: Float, pieces: (FloatArray, Float, Float) -> FloatArray) {
  val gradient = if (border.layer.kind >= 2) Paint().apply { shader = border.layer.shader(1f) ?: return } else null
  val bitmap = if (gradient == null) border.layer.bitmap ?: return else null
  pieceFill.isFilterBitmap = !border.layer.pixelated
  val natural =
    when {
      bitmap == null -> floatArrayOf(border.spec[2], border.spec[3])
      else -> border.natural ?: floatArrayOf(bitmap.width.toFloat(), bitmap.height.toFloat())
    }
  if (natural[0] <= 0f || natural[1] <= 0f) return
  val out = pieces(border.spec, natural[0], natural[1])
  val target = RectF()
  fun snap(value: Float): Float = (value * density).roundToInt().toFloat()
  for (at in 0 until out.size / 14) {
    val piece = out.copyOfRange(at * 14, at * 14 + 14)
    val part =
      bitmap?.let {
        val ratioX = it.width / natural[0]
        val ratioY = it.height / natural[1]
        val left = (piece[0] * ratioX).roundToInt().coerceIn(0, it.width)
        val top = (piece[1] * ratioY).roundToInt().coerceIn(0, it.height)
        val right = ((piece[0] + piece[2]) * ratioX).roundToInt().coerceIn(left, it.width)
        val bottom = ((piece[1] + piece[3]) * ratioY).roundToInt().coerceIn(top, it.height)
        if (right <= left || bottom <= top) null else Bitmap.createBitmap(it, left, top, right - left, bottom - top)
      }
    if (part == null && gradient == null) continue
    save()
    clipRect(snap(piece[4]), snap(piece[5]), snap(piece[4] + piece[6]), snap(piece[5] + piece[7]))
    var count = 0
    var y = piece[11]
    while (y < piece[5] + piece[7] && count < MAX_TILES) {
      var x = piece[10]
      while (x < piece[4] + piece[6] && count < MAX_TILES) {
        target.set(snap(x), snap(y), snap(x + piece[8]), snap(y + piece[9]))
        if (part != null) {
          drawBitmap(part, null, target, pieceFill)
        } else if (gradient != null) {
          save()
          clipRect(target)
          translate(target.left, target.top)
          scale(target.width() / piece[2], target.height() / piece[3])
          translate(-piece[0], -piece[1])
          drawRect(piece[0], piece[1], piece[0] + piece[2], piece[1] + piece[3], gradient)
          restore()
        }
        count += 1
        x += piece[12]
      }
      y += piece[13]
    }
    restore()
  }
}

private val pieceFill = Paint(Paint.FILTER_BITMAP_FLAG)

internal class Filter(reader: SvgDrawing.Reader) {
  val kind = reader.int()
  val amount = reader.float()
  val shadow = Shadow(reader)
  val matrix = FloatArray(20) { reader.float() }.also { for (row in 0 until 4) it[row * 5 + 4] *= 255f }

  val reach: Float
    get() =
      when (kind) {
        Effects.BLUR -> amount * 3
        Effects.DROP_SHADOW -> max(abs(shadow.x), abs(shadow.y)) + shadow.blur * 1.5f
        Effects.SVG -> amount
        else -> 0f
      }
}

internal class TableEdge(reader: SvgDrawing.Reader) {
  val kind = reader.int()
  val rect = FloatArray(4) { reader.float() }
  val width = reader.float()
  val intervals = FloatArray(2) { reader.float() }
  val color = reader.color()
}

internal class Effects(val key: Long, values: FloatArray) {
  val shadows: List<Shadow>
  val layers: List<Layer>
  val filters: List<Filter>
  val backdrop: List<Filter>
  val area: FloatArray
  val edges: List<TableEdge>
  val holes: List<FloatArray>
  val clips: List<FloatArray>
  val borderImage: BorderImage?

  init {
    val reader = SvgDrawing.Reader(values)
    shadows = List(reader.int()) { Shadow(reader) }
    layers = List(reader.int()) { Layer(reader) }
    filters = List(reader.int()) { Filter(reader) }
    backdrop = List(reader.int()) { Filter(reader) }
    area = FloatArray(4) { reader.float() }
    edges = List(reader.int()) { TableEdge(reader) }
    holes = List(reader.int()) { FloatArray(4) { reader.float() } }
    clips = List(reader.int()) { FloatArray(4) { reader.float() } }
    val layer = Layer(reader)
    val spec = FloatArray(20) { reader.float() }
    borderImage = if (layer.kind != 0) BorderImage(layer, spec) else null
  }

  val hasArea: Boolean get() = area[2] > 0f || area[3] > 0f

  val opacity: Float get() = filters.filter { it.kind == OPACITY }.fold(1f) { alpha, filter -> alpha * min(1f, filter.amount) }

  val needsSoftware: Boolean
    get() =
      filters.any { it.kind == SVG } ||
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S && filters.any { it.kind == BLUR || it.kind == DROP_SHADOW }

  fun reach(density: Float): Float = filters.sumOf { it.reach.toDouble() }.toFloat() * density

  fun shadowReach(density: Float): Float =
    shadows.filter { !it.inset }.maxOfOrNull { max(abs(it.x), abs(it.y)) + it.blur + max(0f, it.spread) }?.times(density) ?: 0f

  fun colorFilter(): ColorMatrixColorFilter? {
    val matrices = filters.filter { it.kind !in setOf(BLUR, OPACITY, DROP_SHADOW, SVG) }
    if (matrices.isEmpty()) return null
    val combined = ColorMatrix()
    for (filter in matrices) combined.postConcat(ColorMatrix(filter.matrix))
    return ColorMatrixColorFilter(combined)
  }

  @RequiresApi(Build.VERSION_CODES.S)
  fun renderEffect(chain: List<Filter>, density: Float): RenderEffect? {
    var effect: RenderEffect? = null
    fun blurred(sigma: Float, input: RenderEffect?): RenderEffect? {
      if (sigma <= 0.5f) return input
      val radius = (sigma - 0.5f) / 0.57735f
      return if (input == null) {
        RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.DECAL)
      } else {
        RenderEffect.createBlurEffect(radius, radius, input, Shader.TileMode.DECAL)
      }
    }
    fun colored(filter: android.graphics.ColorFilter, input: RenderEffect?): RenderEffect =
      if (input == null) RenderEffect.createColorFilterEffect(filter) else RenderEffect.createColorFilterEffect(filter, input)
    for (filter in chain) {
      effect =
        when (filter.kind) {
          OPACITY -> effect
          BLUR -> blurred(filter.amount * density, effect)
          DROP_SHADOW -> {
            val shadow = filter.shadow
            val base = effect ?: RenderEffect.createOffsetEffect(0f, 0f)
            val tinted = colored(PorterDuffColorFilter(shadow.color, PorterDuff.Mode.SRC_IN), base)
            val moved =
              RenderEffect.createOffsetEffect(shadow.x * density, shadow.y * density, blurred(shadow.blur / 2f * density, tinted) ?: tinted)
            RenderEffect.createBlendModeEffect(moved, base, BlendMode.SRC_OVER)
          }
          else -> colored(ColorMatrixColorFilter(filter.matrix), effect)
        }
    }
    return effect
  }

  companion object {
    val NONE = Effects(0L, FloatArray(4))
    const val BLUR = 0
    const val OPACITY = 6
    const val DROP_SHADOW = 9
    const val SVG = 10
  }
}

internal object Software {
  fun apply(source: Bitmap, filters: List<Filter>, density: Float, svg: (Int, Bitmap) -> Unit = { _, _ -> }): Bitmap {
    var image = source
    var index = 0
    for (filter in filters) {
      image =
        when (filter.kind) {
          Effects.SVG -> image.also { svg(index++, it) }
          Effects.BLUR -> image.also { blur(it, filter.amount * density) }
          Effects.DROP_SHADOW -> dropShadow(image, filter.shadow, density)
          Effects.OPACITY -> image
          else -> redraw(image, Paint(Paint.FILTER_BITMAP_FLAG).apply { colorFilter = ColorMatrixColorFilter(filter.matrix) })
        }
    }
    return image
  }

  private fun redraw(image: Bitmap, paint: Paint): Bitmap {
    val out = Bitmap.createBitmap(image.width, image.height, Bitmap.Config.ARGB_8888)
    Canvas(out).drawBitmap(image, 0f, 0f, paint)
    return out
  }

  private fun dropShadow(image: Bitmap, shadow: Shadow, density: Float): Bitmap {
    val cast = redraw(image, Paint().apply { colorFilter = PorterDuffColorFilter(shadow.color, PorterDuff.Mode.SRC_IN) })
    blur(cast, shadow.blur / 2f * density)
    val out = Bitmap.createBitmap(image.width, image.height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(out)
    canvas.drawBitmap(cast, shadow.x * density, shadow.y * density, null)
    canvas.drawBitmap(image, 0f, 0f, null)
    return out
  }

  fun blur(image: Bitmap, sigma: Float) {
    if (sigma < 0.5f) return
    val width = image.width
    val height = image.height
    val pixels = IntArray(width * height)
    image.getPixels(pixels, 0, width, 0, 0, width, height)
    val channels = Array(4) { IntArray(pixels.size) }
    for (index in pixels.indices) {
      val color = pixels[index]
      val alpha = color ushr 24
      channels[0][index] = alpha
      channels[1][index] = (color shr 16 and 0xff) * alpha / 255
      channels[2][index] = (color shr 8 and 0xff) * alpha / 255
      channels[3][index] = (color and 0xff) * alpha / 255
    }
    val scratch = IntArray(pixels.size)
    for (size in boxes(sigma)) {
      val radius = (size - 1) / 2
      for (channel in channels) {
        pass(channel, scratch, width, height, radius, true)
        pass(scratch, channel, width, height, radius, false)
      }
    }
    for (index in pixels.indices) {
      val alpha = channels[0][index].coerceIn(0, 255)
      if (alpha == 0) {
        pixels[index] = 0
        continue
      }
      fun channel(value: Int) = (value * 255 / alpha).coerceIn(0, 255)
      pixels[index] =
        (alpha shl 24) or (channel(channels[1][index]) shl 16) or (channel(channels[2][index]) shl 8) or channel(channels[3][index])
    }
    image.setPixels(pixels, 0, width, 0, 0, width, height)
  }

  private fun boxes(sigma: Float): IntArray {
    val ideal = sqrt(12.0 * sigma * sigma / 3 + 1)
    var low = floor(ideal).toInt()
    if (low % 2 == 0) low--
    val high = low + 2
    val split = ((12.0 * sigma * sigma - 3 * low * low - 12 * low - 9) / (-4 * low - 4)).roundToInt()
    return IntArray(3) { if (it < split) low else high }
  }

  private fun pass(source: IntArray, target: IntArray, width: Int, height: Int, radius: Int, horizontal: Boolean) {
    val lines = if (horizontal) height else width
    val length = if (horizontal) width else height
    val stride = if (horizontal) 1 else width
    val span = radius * 2 + 1
    for (line in 0 until lines) {
      val start = if (horizontal) line * width else line
      var sum = 0
      for (offset in -radius..radius) {
        if (offset in 0 until length) sum += source[start + offset * stride]
      }
      for (position in 0 until length) {
        target[start + position * stride] = sum / span
        val leaving = position - radius
        val entering = position + radius + 1
        if (leaving >= 0) sum -= source[start + leaving * stride]
        if (entering < length) sum += source[start + entering * stride]
      }
    }
  }
}

internal object Backdrop {
  private var capturer: View? = null
  private var passed = false

  fun capture(view: View, draw: () -> Unit) {
    capturer = view
    passed = false
    try {
      draw()
    } finally {
      capturer = null
      passed = false
    }
  }

  fun skips(view: View): Boolean {
    val target = capturer ?: return false
    if (view === target) passed = true
    return passed
  }
}

internal val ROUND_SHAPES = floatArrayOf(1f, 1f, 1f, 1f)

internal external fun contour(rect: FloatArray, radii: FloatArray, shapes: FloatArray, insets: FloatArray): FloatArray

internal fun shapedPath(l: Float, t: Float, r: Float, b: Float, radii: FloatArray, shapes: FloatArray, insets: FloatArray): Path? {
  if (shapes.all { it == 1f }) return null
  val data = contour(floatArrayOf(l, t, r - l, b - t), radii, shapes, insets)
  val count = data[0].toInt()
  var at = 1 + count
  return Path().apply {
    for (index in 1..count) {
      when (data[index].toInt()) {
        0 -> moveTo(data[at], data[at + 1]).also { at += 2 }
        1 -> lineTo(data[at], data[at + 1]).also { at += 2 }
        3 -> cubicTo(data[at], data[at + 1], data[at + 2], data[at + 3], data[at + 4], data[at + 5]).also { at += 6 }
        else -> close()
      }
    }
  }
}

internal fun roundedPath(l: Float, t: Float, r: Float, b: Float, radii: FloatArray) =
  Path().apply { addRoundRect(l, t, max(l, r), max(t, b), radii, Path.Direction.CW) }

internal fun grow(radii: FloatArray, amount: Float): FloatArray {
  val out = FloatArray(radii.size)
  for (corner in 0 until radii.size / 2) {
    if (radii[corner * 2] <= 0f || radii[corner * 2 + 1] <= 0f) continue
    out[corner * 2] = max(0f, radii[corner * 2] + amount)
    out[corner * 2 + 1] = max(0f, radii[corner * 2 + 1] + amount)
  }
  return out
}

internal fun insetRadii(outer: FloatArray, edges: FloatArray): FloatArray =
  floatArrayOf(
    max(0f, outer[0] - edges[3]),
    max(0f, outer[1] - edges[0]),
    max(0f, outer[2] - edges[1]),
    max(0f, outer[3] - edges[0]),
    max(0f, outer[4] - edges[1]),
    max(0f, outer[5] - edges[2]),
    max(0f, outer[6] - edges[3]),
    max(0f, outer[7] - edges[2]),
  )

internal fun blur(sigma: Float): BlurMaskFilter? =
  if (sigma <= 0.5f) null else BlurMaskFilter((sigma - 0.5f) / 0.57735f, BlurMaskFilter.Blur.NORMAL)

internal fun Canvas.drawOuterShadows(
  shadows: List<Shadow>,
  w: Float,
  h: Float,
  radii: FloatArray,
  density: Float,
  paint: Paint,
  shapes: FloatArray = ROUND_SHAPES,
) {
  val box = shapedPath(0f, 0f, w, h, radii, shapes, FloatArray(4)) ?: roundedPath(0f, 0f, w, h, radii)
  for (shadow in shadows.asReversed()) {
    if (shadow.inset || shadow.color ushr 24 == 0) continue
    val spread = shadow.spread * density
    val x = shadow.x * density
    val y = shadow.y * density
    save()
    clipOutPath(box)
    paint.color = shadow.color
    paint.maskFilter = blur(shadow.blur * density / 2f)
    drawPath(
      shapedPath(x, y, x + w, y + h, radii, shapes, FloatArray(4) { -spread })
        ?: roundedPath(x - spread, y - spread, x + w + spread, y + h + spread, grow(radii, spread)),
      paint,
    )
    restore()
  }
  paint.maskFilter = null
}

internal class Shape(val box: RectF, val radii: FloatArray, val shapes: FloatArray, val edges: FloatArray) {
  fun path(grow: Float = 0f, dx: Float = 0f, dy: Float = 0f) =
    shapedPath(box.left + dx, box.top + dy, box.right + dx, box.bottom + dy, radii, shapes, FloatArray(4) { edges[it] + grow })
}

internal fun Canvas.drawInsetShadows(
  shadows: List<Shadow>,
  padding: RectF,
  radii: FloatArray,
  density: Float,
  paint: Paint,
  shape: Shape? = null,
) {
  if (shadows.none { it.inset }) return
  save()
  clipPath(shape?.path() ?: roundedPath(padding.left, padding.top, padding.right, padding.bottom, radii))
  for (shadow in shadows.asReversed()) {
    if (!shadow.inset || shadow.color ushr 24 == 0) continue
    val spread = shadow.spread * density
    val x = shadow.x * density
    val y = shadow.y * density
    val margin = shadow.blur * density * 2 + abs(x) + abs(y) + abs(spread) + 1
    val shape =
      Path().apply {
        fillType = Path.FillType.EVEN_ODD
        addRect(padding.left - margin, padding.top - margin, padding.right + margin, padding.bottom + margin, Path.Direction.CW)
        addPath(
          shape?.path(spread, x, y)
            ?: roundedPath(padding.left + spread + x, padding.top + spread + y, padding.right - spread + x, padding.bottom - spread + y, grow(radii, -spread)),
        )
      }
    paint.color = shadow.color
    paint.maskFilter = blur(shadow.blur * density / 2f)
    drawPath(shape, paint)
  }
  paint.maskFilter = null
  restore()
}

private val tiles = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
private val pixelTiles = Paint().apply { isFilterBitmap = false }

internal fun Canvas.drawLayer(layer: Layer, clip: Path, area: RectF, density: Float, paint: Paint) {
  val image = layer.bitmap
  val shader = if (image == null) layer.shader(density) ?: return else null
  val tileX = layer.tile[0] * density
  val tileY = layer.tile[1] * density
  val tileW = layer.tile[2] * density
  val tileH = layer.tile[3] * density
  if (tileW <= 0f || tileH <= 0f) return
  fun starts(origin: Float, step: Float, low: Float, high: Float): List<Float> {
    if (step <= 0f) return listOf(origin)
    val first = origin - ceil((origin - low) / step) * step
    val count = min(MAX_TILES, floor((high - first) / step).toInt() + 1)
    return List(max(0, count)) { first + it * step }
  }
  val count = save()
  clipPath(clip)
  if (layer.blend != 0) saveLayer(null, blendPaint(layer.blend))
  paint.shader = shader
  paint.color = Color.BLACK
  val bounds = RectF()
  for (y in starts(tileY, layer.step[1] * density, area.top, area.bottom)) {
    for (x in starts(tileX, layer.step[0] * density, area.left, area.right)) {
      if (image != null) {
        if (layer.pixelated) {
          bounds.set(x, y, x + tileW, y + tileH)
          drawBitmap(image, null, bounds, pixelTiles)
          continue
        }
        bounds.set(x.roundToInt().toFloat(), y.roundToInt().toFloat(), (x + tileW).roundToInt().toFloat(), (y + tileH).roundToInt().toFloat())
        drawBitmap(image, null, bounds, tiles)
        continue
      }
      save()
      translate(x, y)
      drawRect(0f, 0f, tileW, tileH, paint)
      restore()
    }
  }
  paint.shader = null
  restoreToCount(count)
}

internal external fun roundedDashes(dotted: Boolean, thickness: Float, rect: FloatArray, radii: FloatArray): FloatArray

internal external fun contouredDashes(dotted: Boolean, thickness: Float, rect: FloatArray, radii: FloatArray, shapes: FloatArray, insets: FloatArray): FloatArray

internal external fun borderLine(dotted: Boolean, rect: FloatArray, horizontal: Boolean, out: FloatArray): Boolean

internal external fun dashedSideClips(side: Int, widths: FloatArray, styles: IntArray, colors: IntArray): Boolean

internal class Edges(val widths: FloatArray, val colors: IntArray, val inner: IntArray, val styles: IntArray)

internal fun Canvas.drawTableEdges(edges: List<TableEdge>, holes: List<FloatArray>, density: Float, fill: Paint) {
  if (edges.isEmpty()) return
  val count = save()
  for (hole in holes) clipOutRect(hole[0] * density, hole[1] * density, (hole[0] + hole[2]) * density, (hole[1] + hole[3]) * density)
  for (edge in edges) {
    val r = edge.rect.map { it * density }
    if (edge.kind == 0) {
      fill.color = edge.color
      drawRect(r[0], r[1], r[0] + r[2], r[1] + r[3], fill)
      continue
    }
    val pen =
      Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = edge.width * density
        color = edge.color
        strokeCap = if (edge.kind == 2) Paint.Cap.ROUND else Paint.Cap.BUTT
        pathEffect = DashPathEffect(floatArrayOf(edge.intervals[0] * density, edge.intervals[1] * density), 0f)
      }
    drawLine(r[0], r[1], r[2], r[3], pen)
  }
  restoreToCount(count)
}

internal fun Canvas.drawBorders(
  l: Float,
  t: Float,
  r: Float,
  b: Float,
  outer: FloatArray,
  edges: Edges,
  fill: Paint,
  shapes: FloatArray = ROUND_SHAPES,
) {
  val border = edges.widths
  if (border.all { it <= 0f }) return
  val (top, right, bottom, left) = border.toList()
  fun inset(amounts: FloatArray) =
    shapedPath(l, t, r, b, outer, shapes, amounts)
      ?: roundedPath(l + amounts[3], t + amounts[0], r - amounts[1], b - amounts[2], insetRadii(outer, amounts))
  val ring = inset(FloatArray(4))
  ring.op(inset(border), Path.Op.DIFFERENCE)
  if (edges.colors.all { it == edges.colors[0] } && edges.styles.all { it == 0 }) {
    if (edges.colors[0] ushr 24 == 0) return
    fill.color = edges.colors[0]
    drawPath(ring, fill)
    return
  }
  val reach =
    min(
      if (top + bottom > 0f) (b - t) / (top + bottom) else Float.MAX_VALUE,
      if (left + right > 0f) (r - l) / (left + right) else Float.MAX_VALUE,
    )
  val y0 = t + top * reach
  val x1 = r - right * reach
  val y1 = b - bottom * reach
  val x0 = l + left * reach
  val sides =
    arrayOf(
      floatArrayOf(l, t, r, t, x1, y0, x0, y0),
      floatArrayOf(r, t, r, b, x1, y1, x1, y0),
      floatArrayOf(r, b, l, b, x0, y1, x1, y1),
      floatArrayOf(l, b, l, t, x0, y0, x0, y1),
    )
  for (side in 0 until 4) {
    if (border[side] == 0f || edges.colors[side] ushr 24 == 0) continue
    val points = sides[side]
    val trapezoid =
      Path().apply {
        moveTo(points[0], points[1])
        lineTo(points[2], points[3])
        lineTo(points[4], points[5])
        lineTo(points[6], points[7])
        close()
      }
    trapezoid.op(ring, Path.Op.INTERSECT)
    when (edges.styles[side]) {
      1, 2 -> {
        val width = border[side]
        val isDotted = edges.styles[side] == 2
        val isCurved = (0 until 4).any { outer[it * 2] > 0f && outer[it * 2 + 1] > 0f }
        save()
        if (isCurved || dashedSideClips(side, border, edges.styles, edges.colors)) clipPath(trapezoid)
        if (isCurved) {
          val half = FloatArray(4) { floor(border[it] / 2f) }
          val frame = floatArrayOf(l + half[3], t + half[0], r - l - half[1] - half[3], b - t - half[0] - half[2])
          val radii = insetRadii(outer, half)
          val pieces =
            if (shapes.all { it == 1f }) roundedDashes(isDotted, width, frame, radii)
            else contouredDashes(isDotted, width, floatArrayOf(l, t, r - l, b - t), outer, shapes, half)
          val kind = if (pieces.isEmpty()) 0 else pieces[0].toInt()
          val path = if (kind == 0) inset(half) else Path()
          var index = 1
          while (index < pieces.size) {
            val count = pieces[index].toInt()
            if (kind == 2) {
              path.addCircle(pieces[index + 1], pieces[index + 2], width / 2f, Path.Direction.CW)
            } else {
              path.moveTo(pieces[index + 1], pieces[index + 2])
              for (point in 1 until count) path.lineTo(pieces[index + 1 + point * 2], pieces[index + 2 + point * 2])
            }
            index += 1 + count * 2
          }
          val pen =
            Paint(Paint.ANTI_ALIAS_FLAG).apply {
              style = if (kind == 2) Paint.Style.FILL else Paint.Style.STROKE
              strokeWidth = maxOf(width, border[(side + 1) % 4], border[(side + 3) % 4]) * 2.2f
              color = edges.colors[side]
            }
          drawPath(path, pen)
        } else {
          val strip = arrayOf(floatArrayOf(l, t, r, t + top), floatArrayOf(r - right, t, r, b), floatArrayOf(l, b - bottom, r, b), floatArrayOf(l, t, l + left, b))[side]
          val line = FloatArray(17)
          if (borderLine(isDotted, strip, side % 2 == 0, line)) {
            fill.color = edges.colors[side]
            for (dot in 0 until line[8].toInt()) {
              val at = 9 + dot * 4
              drawRect(line[at], line[at + 1], line[at] + line[at + 2], line[at + 1] + line[at + 3], fill)
            }
            val kind = line[7].toInt()
            val pen =
              Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeWidth = line[4]
                color = edges.colors[side]
                strokeCap = if (kind == 2) Paint.Cap.ROUND else Paint.Cap.BUTT
                if (kind != 0) pathEffect = DashPathEffect(floatArrayOf(line[5], line[6]), 0f)
              }
            drawLine(line[0], line[1], line[2], line[3], pen)
          }
        }
        restore()
      }
      3 -> {
        val lines = inset(FloatArray(4))
        lines.op(inset(FloatArray(4) { (border[it] / 3f).roundToInt().toFloat() }), Path.Op.DIFFERENCE)
        val inner = inset(FloatArray(4) { (border[it] * 2f / 3f).roundToInt().toFloat() })
        inner.op(inset(border), Path.Op.DIFFERENCE)
        lines.op(inner, Path.Op.UNION)
        lines.op(trapezoid, Path.Op.INTERSECT)
        fill.color = edges.colors[side]
        drawPath(lines, fill)
      }
      4 -> {
        fill.color = edges.colors[side]
        drawPath(trapezoid, fill)
        val half = inset(FloatArray(4) { ceil(border[it] / 2f) })
        half.op(trapezoid, Path.Op.INTERSECT)
        fill.color = edges.inner[side]
        drawPath(half, fill)
      }
      else -> {
        fill.color = edges.colors[side]
        drawPath(trapezoid, fill)
      }
    }
  }
}

internal fun Canvas.drawOutline(
  width: Float,
  style: Int,
  color: Int,
  shades: IntArray,
  offset: Float,
  w: Float,
  h: Float,
  radii: FloatArray,
  density: Float,
  fill: Paint,
) {
  val auto = style == AUTO
  val ring = (if (auto) max(2f, width) else width) * density
  val gap = offset * density
  val reach = gap + ring
  val outer = grow(radii, reach)
  val (dark, light) = shades.toList()
  fun corners(first: Int, second: Int) = intArrayOf(first, second, second, first)
  val solid = IntArray(4) { color }
  val (colors, inner, code) =
    when (style) {
      DASHED -> Triple(solid, solid, 1)
      DOTTED -> Triple(solid, solid, 2)
      DOUBLE -> Triple(solid, solid, 3)
      GROOVE -> Triple(corners(dark, light), corners(light, dark), 4)
      RIDGE -> Triple(corners(light, dark), corners(dark, light), 4)
      INSET -> Triple(corners(dark, light), corners(dark, light), 0)
      OUTSET -> Triple(corners(light, dark), corners(light, dark), 0)
      else -> Triple(solid, solid, 0)
    }
  drawBorders(-reach, -reach, w + reach, h + reach, outer, Edges(FloatArray(4) { ring }, colors, inner, IntArray(4) { code }), fill)
  if (!auto) return
  val inside = insetRadii(outer, FloatArray(4) { ring })
  val band =
    Path().apply {
      fillType = Path.FillType.EVEN_ODD
      addPath(roundedPath(-gap, -gap, w + gap, h + gap, inside))
      addPath(roundedPath(-gap + density, -gap + density, w + gap - density, h + gap - density, insetRadii(inside, FloatArray(4) { density })))
    }
  fill.color = Color.WHITE
  drawPath(band, fill)
}

internal fun blendPaint(mode: Int): Paint? {
  if (mode == 0) return null
  return Paint().apply {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      blendMode = BLEND_MODES.getOrNull(mode - 1) ?: return null
    } else {
      xfermode = PorterDuffXfermode(LEGACY_BLEND_MODES.getOrNull(mode - 1) ?: return null)
    }
  }
}

private val BLEND_MODES =
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
    listOf(
      BlendMode.MULTIPLY, BlendMode.SCREEN, BlendMode.OVERLAY, BlendMode.DARKEN, BlendMode.LIGHTEN, BlendMode.COLOR_DODGE,
      BlendMode.COLOR_BURN, BlendMode.HARD_LIGHT, BlendMode.SOFT_LIGHT, BlendMode.DIFFERENCE, BlendMode.EXCLUSION, BlendMode.HUE,
      BlendMode.SATURATION, BlendMode.COLOR, BlendMode.LUMINOSITY, BlendMode.PLUS, null,
    )
  } else {
    emptyList()
  }

private val LEGACY_BLEND_MODES =
  listOf(
    PorterDuff.Mode.MULTIPLY, PorterDuff.Mode.SCREEN, PorterDuff.Mode.OVERLAY, PorterDuff.Mode.DARKEN, PorterDuff.Mode.LIGHTEN, null, null,
    null, null, null, null, null, null, null, null, PorterDuff.Mode.ADD, null,
  )

private const val MAX_TILES = 1024
private const val AUTO = 1
private const val DASHED = 3
private const val DOTTED = 4
private const val DOUBLE = 5
private const val GROOVE = 6
private const val RIDGE = 7
private const val INSET = 8
private const val OUTSET = 9

internal object SoftBlend {
  val MODES = 6..15

  fun apply(mode: Int, source: IntArray, backdrop: IntArray) {
    val cs = FloatArray(3)
    val cb = FloatArray(3)
    val out = FloatArray(3)
    for (index in source.indices) {
      val s = source[index]
      val alpha = s ushr 24
      val b = backdrop[index]
      val under = (b ushr 24) / 255f
      if (alpha == 0 || under == 0f) continue
      unpack(s, cs)
      unpack(b, cb)
      blend(mode, cs, cb, out)
      var packed = alpha shl 24
      for (channel in 0..2) {
        val value = (1 - under) * cs[channel] + under * out[channel]
        packed = packed or ((value.coerceIn(0f, 1f) * 255f + 0.5f).toInt() shl (16 - channel * 8))
      }
      source[index] = packed
    }
  }

  private fun unpack(color: Int, into: FloatArray) {
    into[0] = (color shr 16 and 0xff) / 255f
    into[1] = (color shr 8 and 0xff) / 255f
    into[2] = (color and 0xff) / 255f
  }

  private fun blend(mode: Int, cs: FloatArray, cb: FloatArray, out: FloatArray) {
    when (mode) {
      12 -> setLum(setSat(cs, sat(cb), out), lum(cb))
      13 -> setLum(setSat(cb, sat(cs), out), lum(cb))
      14 -> setLum(cs.copyInto(out), lum(cb))
      15 -> setLum(cb.copyInto(out), lum(cs))
      else -> for (channel in 0..2) out[channel] = separable(mode, cs[channel], cb[channel])
    }
  }

  private fun separable(mode: Int, s: Float, b: Float): Float =
    when (mode) {
      6 -> if (b == 0f) 0f else if (s >= 1f) 1f else min(1f, b / (1 - s))
      7 -> if (b >= 1f) 1f else if (s == 0f) 0f else 1 - min(1f, (1 - b) / s)
      8 -> if (s <= 0.5f) b * 2 * s else screen(b, 2 * s - 1)
      9 ->
        if (s <= 0.5f) {
          b - (1 - 2 * s) * b * (1 - b)
        } else {
          val d = if (b <= 0.25f) ((16 * b - 12) * b + 4) * b else sqrt(b)
          b + (2 * s - 1) * (d - b)
        }
      10 -> abs(b - s)
      else -> b + s - 2 * b * s
    }

  private fun screen(b: Float, s: Float): Float = b + s - b * s

  private fun lum(c: FloatArray): Float = 0.3f * c[0] + 0.59f * c[1] + 0.11f * c[2]

  private fun sat(c: FloatArray): Float = max(c[0], max(c[1], c[2])) - min(c[0], min(c[1], c[2]))

  private fun setLum(c: FloatArray, l: Float) {
    val d = l - lum(c)
    for (channel in 0..2) c[channel] += d
    val lightness = lum(c)
    val low = min(c[0], min(c[1], c[2]))
    val high = max(c[0], max(c[1], c[2]))
    for (channel in 0..2) {
      if (low < 0f) c[channel] = lightness + (c[channel] - lightness) * lightness / (lightness - low)
      if (high > 1f) c[channel] = lightness + (c[channel] - lightness) * (1 - lightness) / (high - lightness)
    }
  }

  private fun setSat(c: FloatArray, s: Float, into: FloatArray): FloatArray {
    val order = (0..2).sortedBy { c[it] }
    val (low, mid, high) = order
    if (c[high] > c[low]) {
      into[mid] = (c[mid] - c[low]) * s / (c[high] - c[low])
      into[high] = s
    } else {
      into[mid] = 0f
      into[high] = 0f
    }
    into[low] = 0f
    return into
  }
}
