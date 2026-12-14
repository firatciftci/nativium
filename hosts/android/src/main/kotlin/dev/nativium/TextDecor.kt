package dev.nativium

import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.text.TextPaint
import kotlin.math.max
import kotlin.math.min

internal class TextLine(reader: SvgDrawing.Reader) {
  val kind = reader.int()
  val overText = reader.int() == 1
  val skip = reader.int()
  val round = reader.int() == 1
  val color = reader.color()
  val rect = FloatArray(4) { reader.float() }
  val dash = FloatArray(2) { reader.float() }
  val phase = reader.float()
  val center = reader.float()
  val band = FloatArray(2) { reader.float() }
  val dilation = reader.float()
  val thickness = reader.float()
}

internal class TextDecor(val key: Long, values: FloatArray) {
  val lines: List<TextLine>
  val shadows: List<Shadow>
  val markColor: Int
  val markSize: Float
  val markY: Float
  val mark: String
  val gaps: IntArray
  val gapSizes: FloatArray
  val strokeWidth: Float
  val strokeColor: Int
  val highlights: List<TextSpan>

  init {
    val reader = SvgDrawing.Reader(values)
    lines = List(reader.int()) { TextLine(reader) }
    shadows = List(reader.int()) { Shadow(reader) }
    markColor = reader.color()
    markSize = reader.float()
    markY = reader.float()
    mark = String(ByteArray(reader.int()) { reader.int().toByte() }, Charsets.UTF_8)
    val count = reader.int()
    gaps = IntArray(count)
    gapSizes = FloatArray(count)
    for (index in 0 until count) {
      gaps[index] = reader.int()
      gapSizes[index] = reader.float()
    }
    strokeWidth = reader.float()
    strokeColor = reader.color()
    highlights = List(reader.int()) {
      TextSpan(reader.int() == 1, reader.float(), reader.float(), reader.float(), reader.float(), reader.color())
    }
  }
}

internal class TextSpan(val isText: Boolean, val x: Float, val y: Float, val width: Float, val height: Float, val color: Int)

internal class InkLine(val path: Path, val color: Int, val overText: Boolean)

internal class TextInk(
  val decor: TextDecor,
  val lines: List<InkLine>,
  val marks: FloatArray,
  val markPaint: TextPaint?,
  val markWidth: Float,
  val markBaseline: Float,
  val reach: Float,
)

internal class TextLayout(
  val text: String,
  val typesetter: Typesetter,
  val paint: TextPaint,
  val family: String,
  val weight: Int,
  val italic: Boolean,
  val width: Float,
  val height: Float,
  val baseline: Float,
  val rtl: Boolean,
  val wordSpacing: Float,
  val density: Float,
) {
  private var gaps = IntArray(0)
  private var gapSizes = FloatArray(0)

  private fun characters(visit: (Int, Int, Float, Float, Float, TextPaint) -> Unit) =
    typesetter.characters(text, paint, family, weight, italic, width, rtl, wordSpacing, gaps, gapSizes, visit)

  fun ink(decor: TextDecor): TextInk {
    val d = density
    gaps = decor.gaps
    gapSizes = FloatArray(decor.gapSizes.size) { decor.gapSizes[it] * d }
    val lines = decor.lines.map { InkLine(linePath(it), it.color, it.overText) }
    var marks = FloatArray(0)
    var markPaint: TextPaint? = null
    var markWidth = 0f
    val markBaseline = (baseline + decor.markY) * d
    val bounds = RectF(0f, 0f, width, height)
    val shape = RectF()
    for (line in lines) {
      line.path.computeBounds(shape, true)
      if (!shape.isEmpty) bounds.union(shape)
    }
    if (decor.mark.isNotEmpty() && decor.markSize > 0f) {
      val chosen = typesetter.paint(family, decor.markSize, weight, italic, 0f)
      val measured = FloatArray(11)
      typesetter.measure(decor.mark, family, decor.markSize, weight, italic, 0f, 0, "", measured)
      markWidth = measured[0] * d
      val centers = ArrayList<Float>()
      characters { start, _, x, advance, gap, piece ->
        val point = text.codePointAt(start)
        if (!marked(point)) return@characters
        val left = if (rtl) x - gap else x
        centers += left + (advance + gap - piece.letterSpacing * piece.textSize - markWidth) / 2f
      }
      marks = centers.toFloatArray()
      markPaint = chosen
      val metrics = chosen.fontMetrics
      for (x in marks) bounds.union(x, markBaseline + metrics.ascent, x + markWidth, markBaseline + metrics.descent)
    }
    for (span in decor.highlights) {
      if (!span.isText) bounds.union(span.x * d, span.y * d, (span.x + span.width) * d, (span.y + span.height) * d)
    }
    if (decor.strokeWidth > 0f) bounds.inset(-decor.strokeWidth * d / 2f, -decor.strokeWidth * d / 2f)
    var reach = edge(bounds)
    for (shadow in decor.shadows) {
      if (shadow.color ushr 24 == 0) continue
      val spread = shadow.blur * 1.5f * d
      shape.set(bounds)
      shape.offset(shadow.x * d, shadow.y * d)
      shape.inset(-spread, -spread)
      reach = max(reach, edge(shape))
    }
    return TextInk(decor, lines, marks, markPaint, markWidth, markBaseline, reach)
  }

  private fun edge(rect: RectF): Float = max(max(0f, max(-rect.left, -rect.top)), max(rect.right - width, rect.bottom - height))

  private fun linePath(line: TextLine): Path {
    val d = density
    val (x, y, w, h) = line.rect
    val path =
      when (line.kind) {
        STROKE -> {
          val stroke =
            Paint(Paint.ANTI_ALIAS_FLAG).apply {
              style = Paint.Style.STROKE
              strokeWidth = h * d
              strokeCap = if (line.round) Paint.Cap.ROUND else Paint.Cap.BUTT
              if (line.dash[0] + line.dash[1] > 0f) pathEffect = DashPathEffect(floatArrayOf(line.dash[0] * d, line.dash[1] * d), 0f)
            }
          Path().also { stroke.getFillPath(Path().apply { moveTo(x * d, y * d); lineTo(w * d, y * d) }, it) }
        }
        WAVE -> {
          val wavelength = line.dash[0]
          val distance = line.dash[1]
          val wave = Path()
          var at = x + line.phase
          wave.moveTo(at * d, line.center * d)
          if (wavelength > 0f) {
            while (at < x + w + wavelength) {
              wave.cubicTo(
                (at + wavelength / 2f) * d, (line.center + distance) * d,
                (at + wavelength / 2f) * d, (line.center - distance) * d,
                (at + wavelength) * d, line.center * d,
              )
              at += wavelength
            }
          }
          val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = line.thickness * d
          }
          Path().also {
            stroke.getFillPath(wave, it)
            it.op(Path().apply { addRect(x * d, y * d, (x + w) * d, (y + h) * d, Path.Direction.CW) }, Path.Op.INTERSECT)
          }
        }
        else -> Path().apply { addRect(x * d, y * d, (x + w) * d, (y + h) * d, Path.Direction.CW) }
      }
    if (line.skip == 0) return path
    val holes = Path()
    for ((start, end) in intercepts(line.band, line.skip == SKIP_ALL)) {
      holes.addRect((start - line.dilation) * d, (line.band[0] - 1f) * d, (end + line.dilation) * d, (line.band[1] + 1f) * d, Path.Direction.CW)
    }
    if (!holes.isEmpty) path.op(holes, Path.Op.DIFFERENCE)
    return path
  }

  private fun intercepts(band: FloatArray, all: Boolean): List<Pair<Float, Float>> {
    val d = density
    val top = band[0] * d
    val bottom = band[1] * d
    val out = ArrayList<Pair<Float, Float>>()
    val glyph = Path()
    val bounds = RectF()
    val area = Path()
    characters { start, end, x, _, _, piece ->
      val point = text.codePointAt(start)
      if (Character.isWhitespace(point) || Character.isISOControl(point)) return@characters
      if (!all && Character.isIdeographic(point)) return@characters
      glyph.reset()
      piece.getTextPath(text, start, end, x - piece.letterSpacing * piece.textSize / 2f, baseline * d, glyph)
      glyph.computeBounds(bounds, true)
      if (bounds.isEmpty || bounds.bottom < top || bounds.top > bottom) return@characters
      area.reset()
      area.addRect(bounds.left - 1f, top, bounds.right + 1f, bottom, Path.Direction.CW)
      if (!glyph.op(area, Path.Op.INTERSECT) || glyph.isEmpty) return@characters
      val points = glyph.approximate(0.25f)
      var left = Float.POSITIVE_INFINITY
      var right = Float.NEGATIVE_INFINITY
      for (index in 1 until points.size step 3) {
        left = min(left, points[index])
        right = max(right, points[index])
      }
      if (left < right) out += left / d to right / d
    }
    return out
  }

  private companion object {
    const val STROKE = 1
    const val WAVE = 2
    const val SKIP_ALL = 2

    fun marked(point: Int): Boolean =
      !(Character.isWhitespace(point) || Character.isSpaceChar(point) || Character.isISOControl(point) || punctuation(point))

    fun punctuation(point: Int): Boolean =
      point < 0x80 && point.toChar().let { it in '!'..'/' || it in ':'..'@' || it in '['..'`' || it in '{'..'~' } ||
        point in 0x2000..0x206F || point in 0x3000..0x303F || point in 0xFF01..0xFF0F
  }
}
