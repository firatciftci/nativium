package dev.nativium

import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.os.Build
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

internal class SvgDrawing(values: FloatArray, pixels: ByteArray? = null) {
  private sealed interface Command

  private class Draw(val path: Path, val transform: Matrix, val paint: Paint) : Command

  private class Push(val opacity: Float, val clip: Path?) : Command

  private data object Pop : Command

  private class Picture(val bitmap: Bitmap, val rect: RectF) : Command

  private class Href(val href: String, val rect: RectF, val transform: Matrix, val align: Int, val slice: Boolean, val pixelated: Boolean) :
    Command

  private class Text(
    val text: String,
    val family: String,
    val x: Float,
    val y: Float,
    val transform: Matrix,
    val size: Float,
    val weight: Int,
    val italic: Boolean,
    val letterSpacing: Float,
    val features: String,
    val fill: Paint?,
    val stroke: Paint?,
    val width: Float,
  ) : Command

  val pictures = HashMap<String, Bitmap>()

  val broken = HashSet<String>()

  private val vectors = HashMap<Href, Bitmap>()

  val hrefs get() = commands.filterIsInstance<Href>().map { it.href }.toSet()

  private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val pixelPaint = Paint().apply { isFilterBitmap = false }

  private val commands = ArrayList<Command>()

  val isEmpty get() = commands.isEmpty()

  init {
    val reader = Reader(values, pixels)
    repeat(reader.int()) {
      when (val kind = reader.int()) {
        FILL, STROKE -> {
          val (path, transform, aliased) = reader.path()
          val paint = Paint(if (aliased) 0 else Paint.ANTI_ALIAS_FLAG)
          reader.paint(paint)
          if (kind == STROKE) {
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = reader.float()
            paint.strokeCap = arrayOf(Paint.Cap.BUTT, Paint.Cap.ROUND, Paint.Cap.SQUARE)[reader.int().coerceIn(0, 2)]
            paint.strokeJoin = arrayOf(Paint.Join.MITER, Paint.Join.ROUND, Paint.Join.BEVEL)[reader.int().coerceIn(0, 2)]
            paint.strokeMiter = reader.float()
            val dashes = FloatArray(reader.int()) { reader.float() }
            val offset = reader.float()
            if (dashes.isNotEmpty()) paint.pathEffect = DashPathEffect(dashes, offset)
          }
          commands.add(Draw(path, transform, paint))
        }
        PUSH -> {
          val opacity = reader.float()
          var clip: Path? = null
          repeat(reader.int()) {
            val (path, transform) = reader.path()
            path.transform(transform)
            clip = clip?.apply { op(path, Path.Op.UNION) } ?: path
          }
          commands.add(Push(opacity, clip))
        }
        IMAGE -> {
          val x = reader.float()
          val y = reader.float()
          val rect = RectF(x, y, x + reader.float(), y + reader.float())
          reader.bitmap()?.let { commands.add(Picture(it, rect)) }
        }
        PICTURE -> {
          val x = reader.float()
          val y = reader.float()
          val rect = RectF(x, y, x + reader.float(), y + reader.float())
          val transform = reader.matrix()
          val align = reader.int()
          val flags = reader.int()
          val href = reader.string()
          commands.add(Href(href, rect, transform, align, (flags and 1) == 1, (flags and 2) == 2))
        }
        TEXT -> {
          val x = reader.float()
          val y = reader.float()
          val transform = reader.matrix()
          val size = reader.float()
          val weight = reader.int()
          val italic = reader.int() == 1
          val letterSpacing = reader.float()
          val fill = reader.textPaint()
          val stroke = reader.textPaint()
          val width = reader.float()
          val family = reader.string()
          val text = reader.string()
          val features = reader.string()
          commands.add(Text(text, family, x, y, transform, size, weight, italic, letterSpacing, features, fill, stroke, width))
        }
        else -> commands.add(Pop)
      }
    }
  }

  fun draw(canvas: Canvas, typesetter: Typesetter? = null, density: Float = 1f) {
    val stack = ArrayList<Int>()
    for (command in commands) {
      when (command) {
        is Draw -> {
          val count = canvas.save()
          canvas.concat(command.transform)
          canvas.drawPath(command.path, command.paint)
          canvas.restoreToCount(count)
        }
        is Push -> {
          val count = canvas.save()
          command.clip?.let(canvas::clipPath)
          if (command.opacity < 1f) canvas.saveLayerAlpha(null, (command.opacity * 255f).toInt().coerceIn(0, 255))
          stack.add(count)
        }
        Pop -> stack.removeLastOrNull()?.let(canvas::restoreToCount)
        is Picture -> canvas.drawBitmap(command.bitmap, null, command.rect, bitmapPaint)
        is Href -> {
          val vector = vectors[command]
          if (vector != null) {
            drawVector(canvas, command, vector)
          } else if (command.align != 0 || command.href !in broken) {
            pictures[command.href]?.let { drawHref(canvas, command, it) }
          }
        }
        is Text -> if (typesetter != null) drawText(canvas, command, typesetter, density)
      }
    }
  }

  private fun drawText(canvas: Canvas, command: Text, typesetter: Typesetter, density: Float) {
    val paint =
      typesetter.paint(command.family, command.size, command.weight, command.italic, command.letterSpacing, features = command.features)
    val count = canvas.save()
    canvas.concat(command.transform)
    canvas.translate(command.x, 0f)
    canvas.scale(1f / density, 1f / density)
    val baseline = command.y * density
    val passes = listOfNotNull(command.fill?.let { it to Paint.Style.FILL }, command.stroke?.let { it to Paint.Style.STROKE })
    for ((source, style) in passes) {
      if (style == Paint.Style.STROKE && command.width <= 0f) continue
      val shader = source.shader
      val base = Matrix().also { shader?.getLocalMatrix(it) }
      shader?.setLocalMatrix(Matrix(base).apply { postTranslate(-command.x, 0f); postScale(density, density) })
      paint.color = source.color
      paint.shader = shader
      paint.style = style
      paint.strokeWidth = command.width * density
      typesetter.draw(canvas, command.text, paint, command.family, command.weight, command.italic, 0f, baseline, false, 0f)
      shader?.setLocalMatrix(base)
    }
    paint.shader = null
    paint.style = Paint.Style.FILL
    paint.strokeWidth = 0f
    canvas.restoreToCount(count)
  }

  fun place(href: String, vector: Vector, density: Float) {
    val values = FloatArray(9)
    for (command in commands) {
      if (command !is Href || command.href != href) continue
      command.transform.getValues(values)
      val rect = command.rect
      val pixel = { length: Float, x: Float, y: Float -> ceil(length * hypot(x, y) * density).toInt().coerceIn(1, MAX_PIXELS) }
      val width = pixel(rect.width(), values[Matrix.MSCALE_X], values[Matrix.MSKEW_Y])
      val height = pixel(rect.height(), values[Matrix.MSKEW_X], values[Matrix.MSCALE_Y])
      val size = if (command.align == 0) vector.concrete(rect.width(), rect.height()) else floatArrayOf(rect.width(), rect.height())
      vector.render(size[0], size[1], width, height)?.let { vectors[command] = it }
    }
  }

  private fun drawVector(canvas: Canvas, command: Href, bitmap: Bitmap) {
    val count = canvas.save()
    canvas.concat(command.transform)
    canvas.drawBitmap(bitmap, null, command.rect, if (command.pixelated) pixelPaint else bitmapPaint)
    canvas.restoreToCount(count)
  }

  private fun drawHref(canvas: Canvas, command: Href, bitmap: Bitmap) {
    if (bitmap.width <= 0 || bitmap.height <= 0) return
    val count = canvas.save()
    canvas.concat(command.transform)
    val rect = command.rect
    var target = rect
    if (command.align != 0) {
      val width = bitmap.width.toFloat()
      val height = bitmap.height.toFloat()
      val scale =
        if (command.slice) max(rect.width() / width, rect.height() / height) else min(rect.width() / width, rect.height() / height)
      val column = (command.align - 1) % 3
      val row = (command.align - 1) / 3
      val left = rect.left + (rect.width() - width * scale) * column / 2f
      val top = rect.top + (rect.height() - height * scale) * row / 2f
      target = RectF(left, top, left + width * scale, top + height * scale)
      if (command.slice) canvas.clipRect(rect)
    }
    canvas.drawBitmap(bitmap, null, target, if (command.pixelated) pixelPaint else bitmapPaint)
    canvas.restoreToCount(count)
  }

  class Reader(private val values: FloatArray, private val pixels: ByteArray? = null) {
    private var position = 0
    private var offset = 0

    fun bitmap(): Bitmap? {
      val width = int()
      val height = int()
      val size = width * height * 4
      val start = offset
      offset += size
      if (pixels == null || width <= 0 || height <= 0 || start + size > pixels.size) return null
      return Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).apply {
        copyPixelsFromBuffer(ByteBuffer.wrap(pixels, start, size))
      }
    }

    fun float(): Float = values.getOrElse(position++) { 0f }

    fun int(): Int = float().toInt()

    fun string(): String = String(CharArray(int()) { int().toChar() })

    fun matrix(): Matrix {
      val a = FloatArray(6) { float() }
      return Matrix().apply { setValues(floatArrayOf(a[0], a[2], a[4], a[1], a[3], a[5], 0f, 0f, 1f)) }
    }

    fun color(): Int {
      val (r, g, b, a) = FloatArray(4) { float() }
      fun channel(value: Float) = (value.coerceIn(0f, 1f) * 255f).roundToInt()
      return Color.argb(channel(a), channel(r), channel(g), channel(b))
    }

    fun path(): Triple<Path, Matrix, Boolean> {
      val transform = matrix()
      val path = Path()
      val rule = int()
      path.fillType = if ((rule and 1) == 1) Path.FillType.EVEN_ODD else Path.FillType.WINDING
      val verbs = IntArray(int()) { int() }
      val points = FloatArray(int() * 2) { float() }
      var point = 0
      fun next(): Float = points.getOrElse(point++) { 0f }
      for (verb in verbs) {
        when (verb) {
          0 -> path.moveTo(next(), next())
          1 -> path.lineTo(next(), next())
          2 -> path.quadTo(next(), next(), next(), next())
          3 -> path.cubicTo(next(), next(), next(), next(), next(), next())
          else -> path.close()
        }
      }
      return Triple(path, transform, (rule and 2) == 2)
    }

    fun textPaint(): Paint? = Paint().also(::paint).takeIf { it.shader != null || Color.alpha(it.color) > 0 }

    fun paint(paint: Paint) {
      when (val kind = int()) {
        COLOR -> paint.color = color()
        LINEAR, RADIAL -> {
          val radial = kind == RADIAL
          val start = floatArrayOf(float(), float())
          val end = floatArrayOf(float(), float())
          val radius = float()
          val startRadius = float()
          val transform = matrix()
          val tile = arrayOf(Shader.TileMode.CLAMP, Shader.TileMode.MIRROR, Shader.TileMode.REPEAT)[int().coerceIn(0, 2)]
          val count = int()
          val colors = IntArray(count)
          val offsets = FloatArray(count)
          for (index in 0 until count) {
            colors[index] = color()
            offsets[index] = float()
          }
          if (count == 1) {
            paint.color = colors[0]
            return
          }
          val shader =
            when {
              !radial -> LinearGradient(start[0], start[1], end[0], end[1], colors, offsets, tile)
              Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ->
                RadialGradient(
                  start[0], start[1], startRadius, end[0], end[1], radius,
                  LongArray(count) { Color.pack(colors[it]) }, offsets, tile,
                )
              start[0] == end[0] && start[1] == end[1] && startRadius <= 0f ->
                RadialGradient(end[0], end[1], radius.coerceAtLeast(1e-3f), colors, offsets, tile)
              else -> FocalGradient(start, end, startRadius, radius, colors, offsets, tile).shader()
            }
          shader.setLocalMatrix(Matrix().also { shader.getLocalMatrix(it) }.apply { postConcat(transform) })
          paint.shader = shader
        }
        PATTERN -> {
          val transform = matrix()
          val tile =
            bitmap() ?: run {
              paint.color = Color.TRANSPARENT
              return
            }
          paint.isFilterBitmap = true
          paint.shader = BitmapShader(tile, Shader.TileMode.REPEAT, Shader.TileMode.REPEAT).apply { setLocalMatrix(transform) }
        }
        else -> paint.color = Color.TRANSPARENT
      }
    }
  }

  private companion object {
    const val FILL = 0
    const val STROKE = 1
    const val PUSH = 2
    const val IMAGE = 4
    const val PICTURE = 5
    const val TEXT = 6
    const val MAX_PIXELS = 4096
    const val COLOR = 1
    const val LINEAR = 2
    const val RADIAL = 3
    const val PATTERN = 4
  }
}

internal class FocalGradient(
  private val focal: FloatArray,
  private val center: FloatArray,
  private val focalRadius: Float,
  private val radius: Float,
  private val colors: IntArray,
  private val offsets: FloatArray,
  private val tile: Shader.TileMode,
) {
  fun shader(): Shader {
    val reach = if (tile == Shader.TileMode.CLAMP) 1f else 4f
    val extent = max(radius, focalRadius).coerceAtLeast(1e-3f) * reach
    val left = min(focal[0], center[0]) - extent
    val top = min(focal[1], center[1]) - extent
    val width = max(focal[0], center[0]) + extent - left
    val height = max(focal[1], center[1]) + extent - top
    val pixels = IntArray(SIZE * SIZE)
    val dx = center[0] - focal[0]
    val dy = center[1] - focal[1]
    val dr = radius - focalRadius
    val a = dx * dx + dy * dy - dr * dr
    for (row in 0 until SIZE) {
      for (column in 0 until SIZE) {
        val px = left + (column + 0.5f) / SIZE * width - focal[0]
        val py = top + (row + 0.5f) / SIZE * height - focal[1]
        val b = px * dx + py * dy + focalRadius * dr
        val c = px * px + py * py - focalRadius * focalRadius
        val t =
          if (abs(a) < 1e-6f) {
            if (abs(b) < 1e-6f) Float.NaN else c / (2 * b)
          } else {
            val discriminant = b * b - a * c
            if (discriminant < 0) {
              Float.NaN
            } else {
              val root = sqrt(discriminant)
              val high = max((b + root) / a, (b - root) / a)
              val low = min((b + root) / a, (b - root) / a)
              if (focalRadius + high * dr >= 0) high else if (focalRadius + low * dr >= 0) low else Float.NaN
            }
          }
        pixels[row * SIZE + column] = if (t.isNaN()) Color.TRANSPARENT else color(spread(t))
      }
    }
    val bitmap = Bitmap.createBitmap(pixels, SIZE, SIZE, Bitmap.Config.ARGB_8888)
    return BitmapShader(bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
      setLocalMatrix(Matrix().apply {
        setScale(width / SIZE, height / SIZE)
        postTranslate(left, top)
      })
    }
  }

  private fun spread(t: Float): Float =
    when (tile) {
      Shader.TileMode.REPEAT -> t - floor(t)
      Shader.TileMode.MIRROR -> {
        val period = t - 2 * floor(t / 2)
        if (period > 1) 2 - period else period
      }
      else -> t.coerceIn(0f, 1f)
    }

  private fun color(t: Float): Int {
    if (t <= offsets.first()) return colors.first()
    for (index in 1 until offsets.size) {
      if (t <= offsets[index]) {
        val span = offsets[index] - offsets[index - 1]
        val mix = if (span <= 0f) 1f else (t - offsets[index - 1]) / span
        val from = colors[index - 1]
        val to = colors[index]
        fun lerp(shift: Int) = ((from shr shift and 0xff) * (1 - mix) + (to shr shift and 0xff) * mix).toInt()
        return (lerp(24) shl 24) or (lerp(16) shl 16) or (lerp(8) shl 8) or lerp(0)
      }
    }
    return colors.last()
  }

  private companion object {
    const val SIZE = 256
  }
}
