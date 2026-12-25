package dev.nativium

import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.icu.lang.UCharacter
import android.icu.lang.UProperty
import android.os.Build
import android.os.LocaleList
import android.text.TextPaint
import java.text.BreakIterator
import kotlin.math.min
import kotlin.math.roundToInt

internal class Typesetter(density: Float, private val want: (WebFace) -> Unit) {
  var thread: Thread = Halves.looper.thread

  var density = density
    set(value) {
      field = value
      reset()
    }

  private data class Font(
    val family: String,
    val size: Float,
    val weight: Int,
    val italic: Boolean,
    val letterSpacing: Float,
    val numeric: Int,
    val features: String,
  )

  private class Segment(val start: Int, val end: Int, val paint: TextPaint, var source: String = "", val mapped: String? = null)

  private class CapsRun(val upper: Boolean, val lower: Boolean, val synthetic: Boolean, val caps: Int)

  private val paints = HashMap<Font, TextPaint>()
  private val keys = java.util.IdentityHashMap<TextPaint, Font>()
  private val variants = HashMap<Pair<TextPaint, Typeface>, TextPaint>()
  private val precise = java.util.IdentityHashMap<TextPaint, TextPaint>()
  private val unspaced = java.util.IdentityHashMap<TextPaint, TextPaint>()
  private val unitsPerEm = HashMap<String, Int>()
  private val usedMetrics = Paint.FontMetrics()
  private val standards = HashMap<Int, Typeface>()
  private val fontMetrics = java.util.IdentityHashMap<TextPaint, HashMap<Long, Paint.FontMetrics>>()
  var webFaces: Map<String, List<ShownFace>> = emptyMap()
    private set
  private var isWanting = false
  private val faces = HashMap<String, Typeface?>()
  private val families = HashMap<String, List<String>>()
  private val capsSupport = HashMap<Typeface, Int>()

  private val metrics = Paint.FontMetrics()
  private val bounds = Rect()
  private val capPath = Path()
  private val capBounds = RectF()

  fun show(faces: Map<String, List<ShownFace>>) {
    webFaces = faces
    if (!isWanting) reset()
  }

  private fun reset() {
    paints.clear()
    keys.clear()
    variants.clear()
    precise.clear()
    unspaced.clear()
    fontMetrics.clear()
  }

  private fun precise(paint: TextPaint): TextPaint =
    precise.getOrPut(paint) {
      val size = chromeSize(paint.textSize)
      TextPaint(paint).apply {
        textSize = size * if (paint.isFakeBoldText) 1f else PRECISION
        if (size > 0f) letterSpacing = paint.letterSpacing * paint.textSize / size
      }
    }

  private fun advance(segment: Segment, rtl: Boolean = false): Float {
    val source = segment.mapped ?: segment.source
    val start = if (segment.mapped == null) segment.start else 0
    val end = segment.mapped?.length ?: segment.end
    val measuring = precise(segment.paint)
    val size = chromeSize(segment.paint.textSize)
    val scale = size / measuring.textSize
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || end <= start || segment.paint.isFakeBoldText || segment.paint.letterSpacing != 0f) {
      return measuring.getRunAdvance(source, start, end, start, end, rtl, end) * scale
    }
    val count = end - start
    val glyphs = android.graphics.text.TextRunShaper.shapeTextRun(source, start, count, start, count, 0f, 0f, rtl, measuring)
    val plain = unspaced(measuring)?.let { android.graphics.text.TextRunShaper.shapeTextRun(source, start, count, start, count, 0f, 0f, rtl, it) }?.takeIf { it.glyphCount() == glyphs.glyphCount() }
    val scaled = (size * 64f).toLong()
    val linear = Math.round(size.toDouble() * 65536)
    var width = 0f
    var fixedWidth = 0L
    var from = 0f
    var first = 0
    for (index in 1..glyphs.glyphCount()) {
      if (index < glyphs.glyphCount() && glyphs.getFont(index) === glyphs.getFont(first)) continue
      val to = if (index < glyphs.glyphCount()) glyphs.getGlyphX(index) else glyphs.advance
      val upem = units(glyphs.getFont(first))
      if (upem <= 0 || scaled <= 0) {
        width += (to - from) * scale
      } else {
        val fixed = (scaled * 65536 + upem / 2) / upem
        var left = Math.round((to - from).toDouble() * upem / measuring.textSize)
        for (glyph in first until index) {
          val design = if (glyph + 1 == index) left else Math.round((glyphs.getGlyphX(glyph + 1) - glyphs.getGlyphX(glyph)).toDouble() * upem / measuring.textSize)
          left -= design
          val base = plain?.let { Math.round(((if (glyph + 1 < it.glyphCount()) it.getGlyphX(glyph + 1) else it.advance) - it.getGlyphX(glyph)).toDouble() * upem / measuring.textSize) } ?: design
          val product = base * fixed
          fixedWidth += (if (product >= 0) product + 32 else product - 32) / 64
          if (base != design) fixedWidth += Math.round((design - base).toDouble() * linear / upem)
        }
      }
      from = to
      first = index
    }
    return (width + fixedWidth / 65536.0).toFloat()
  }

  private fun unspaced(paint: TextPaint): TextPaint? {
    val settings = paint.fontFeatureSettings ?: return null
    if (SPACING.none { "'$it'" in settings }) return null
    return unspaced.getOrPut(paint) {
      TextPaint(paint).apply {
        fontFeatureSettings = settings.split(',').filter { entry -> SPACING.none { "'$it'" in entry } }.joinToString(",")
      }
    }
  }

  private fun units(font: android.graphics.fonts.Font): Int =
    unitsPerEm.getOrPut(font.file?.path?.let { "$it#${font.ttcIndex}" } ?: "${System.identityHashCode(font.buffer)}#${font.ttcIndex}") {
      val buffer = font.buffer.duplicate().order(java.nio.ByteOrder.BIG_ENDIAN)
      runCatching {
        var table = 0
        if (buffer.getInt(0) == 0x74746366) table = buffer.getInt(12 + 4 * font.ttcIndex)
        val count = buffer.getShort(table + 4).toInt() and 0xFFFF
        var upem = 0
        for (index in 0 until count) {
          val record = table + 12 + 16 * index
          if (buffer.getInt(record) == 0x68656164) upem = buffer.getShort(buffer.getInt(record + 8) + 18).toInt() and 0xFFFF
        }
        upem
      }.getOrDefault(0)
    }

  fun paint(
    family: String,
    size: Float,
    weight: Int,
    italic: Boolean,
    letterSpacing: Float,
    numeric: Int = 0,
    features: String = "",
  ): TextPaint =
    Font(family, size, weight, italic, letterSpacing, numeric, features).let { font ->
      paints.getOrPut(font) {
        TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply {
          hinting = Paint.HINTING_OFF
          val (resolved, matched) = primary(family, weight, italic, font)
          typeface = resolved
          textSize = size * this@Typesetter.density
          this.letterSpacing = if (size > 0) letterSpacing / size else 0f
          fontFeatureSettings = settings(numeric, features, matched)
          locales(features)?.let { textLocales = it }
          adjust(this, size, letterSpacing, features)
          val synthesis = synthesis(features)
          face(family, weight, italic, font)?.let { face ->
            isFakeBoldText = weight >= 600 && face.weight.endInclusive < 600 && synthesis and 1 == 0
            textSkewX = if (italic && face.style == 0 && synthesis and 2 == 0) -0.25f else 0f
          }
          val axes = axes(font)
          if (axes.isNotEmpty() && names(family).none { webFaces.containsKey(it) }) {
            fontVariationSettings = axes.joinToString { "'${it.first}' ${it.second}" }
          }
          keys[this] = font
        }
      }
    }

  private fun used(segment: Segment, rtl: Boolean, out: FloatArray, primary: () -> Float?) {
    val source = segment.mapped ?: segment.source
    val start = if (segment.mapped == null) segment.start else 0
    val end = segment.mapped?.length ?: segment.end
    if (end <= start) return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      segment.paint.getFontMetrics(usedMetrics)
      extend(usedMetrics, out)
      typo(usedMetrics, segment.paint.textSize, primary(), out)
      return
    }
    val count = end - start
    val glyphs = android.graphics.text.TextRunShaper.shapeTextRun(source, start, count, start, count, 0f, 0f, rtl, segment.paint)
    var last: android.graphics.fonts.Font? = null
    for (index in 0 until glyphs.glyphCount()) {
      val font = glyphs.getFont(index)
      if (font === last) continue
      last = font
      val key = (font.sourceIdentifier.toLong() shl 32) or ((font.ttcIndex * 31 + (font.axes?.contentHashCode() ?: 0)).toLong() and 0xffffffffL)
      val known = fontMetrics.getOrPut(segment.paint) { HashMap() }.getOrPut(key) { Paint.FontMetrics().also { font.getMetrics(segment.paint, it) } }
      extend(known, out)
      typo(known, segment.paint.textSize, font.file?.let { FontTables.read(it, font.ttcIndex) }?.getOrNull(4), out)
    }
  }

  private fun extend(metrics: Paint.FontMetrics, out: FloatArray) {
    var ascent = (-metrics.ascent).roundToInt()
    var descent = metrics.descent.roundToInt()
    if (descent < metrics.descent && ascent >= 1) {
      descent += 1
      ascent -= 1
    }
    val gap = metrics.leading.roundToInt()
    val above = ascent + Math.floorDiv(gap, 2)
    out[12] = maxOf(out[12], above / density)
    out[13] = maxOf(out[13], (ascent + descent + gap - above) / density)
  }

  private fun typo(metrics: Paint.FontMetrics, size: Float, ratio: Float?, out: FloatArray) {
    if (out.size < 16) return
    val share = ratio?.takeIf { it > 0f } ?: (-metrics.ascent / (metrics.descent - metrics.ascent))
    val em = (size * 64).roundToInt() / 64f
    val ascent = (share * size * 64).roundToInt() / 64f
    out[14] = maxOf(out[14], ascent / density)
    out[15] = maxOf(out[15], (em - ascent) / density)
  }

  private fun outlineHeight(paint: TextPaint, glyph: String): Float {
    capPath.reset()
    paint.getTextPath(glyph, 0, 1, 0f, 0f, capPath)
    capPath.computeBounds(capBounds, true)
    return -capBounds.top
  }

  fun carets(
    text: String,
    family: String,
    size: Float,
    weight: Int,
    italic: Boolean,
    letterSpacing: Float,
    numeric: Int,
    features: String,
    rtl: Boolean,
    out: FloatArray,
  ) {
    val paint = paint(family, size, weight, italic, letterSpacing, numeric, features)
    var base = 0f
    for (segment in segments(text, paint, family, weight, italic)) {
      val width = advance(segment, rtl)
      val count = segment.end - segment.start
      val measuring = precise(segment.paint)
      val raw = if (segment.mapped == null && count > 0) measuring.getRunAdvance(segment.source, segment.start, segment.end, segment.start, segment.end, rtl, segment.end) else 0f
      for (offset in segment.start..segment.end) {
        val part = when {
          raw > 0f -> measuring.getRunAdvance(segment.source, segment.start, segment.end, segment.start, segment.end, rtl, offset) / raw * width
          count > 0 -> width * (offset - segment.start) / count
          else -> 0f
        }
        if (offset < out.size) out[offset] = (base + part) / density
      }
      base += width
    }
  }

  fun measure(
    text: String,
    family: String,
    size: Float,
    weight: Int,
    italic: Boolean,
    letterSpacing: Float,
    numeric: Int,
    features: String,
    out: FloatArray,
  ) {
    val paint = paint(family, size, weight, italic, letterSpacing, numeric, features)
    if (text.isNotEmpty()) {
      var width = 0f
      val extents = out.size > 13
      if (extents) out.fill(0f, 12, minOf(out.size, 16))
      val primary by lazy { widths(family, weight, italic, keys[paint])?.getOrNull(4) }
      val rtl = java.text.Bidi(text, java.text.Bidi.DIRECTION_DEFAULT_LEFT_TO_RIGHT).isRightToLeft
      for (segment in segments(text, paint, family, weight, italic)) {
        width += advance(segment, rtl)
        if (extents) used(segment, rtl, out) { primary }
      }
      out[0] = width / density
      if (out.size > 11) {
        out[11] = 0f
        if (features.split(',').contains("vert=1")) {
          val cell = cell(paint) / density
          val breaker = BreakIterator.getCharacterInstance()
          breaker.setText(text)
          var start = breaker.first()
          var end = breaker.next()
          while (end != BreakIterator.DONE) {
            out[11] += if (wide(text, start)) size else cell
            start = end
            end = breaker.next()
          }
        }
      }
      return
    }
    paint.getFontMetrics(metrics)
    var ascentPixels = (-metrics.ascent).roundToInt()
    var descentPixels = metrics.descent.roundToInt()
    if (descentPixels < metrics.descent && ascentPixels >= 1) {
      descentPixels += 1
      ascentPixels -= 1
    }
    val ascent = ascentPixels / density
    val descent = descentPixels / density
    out[0] = 0f
    out[1] = ascent
    out[2] = descent
    out[3] = ascent + descent + metrics.leading.roundToInt() / density
    val widths = widths(family, weight, italic, keys[paint])
    out[4] = widths?.getOrNull(2)?.takeIf { it > 0f }?.let { it * size } ?: (outlineHeight(paint, "x") / density)
    out[5] = (widths?.get(0) ?: 0f).let { (it * paint.textSize).roundToInt() / density }
    out[6] = (widths?.get(1) ?: 0f).let { (it * paint.textSize).roundToInt() / density }
    out[7] = -metrics.ascent / density
    val modern = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
    out[8] = if (modern) paint.underlinePosition / density else 0f
    out[9] = if (modern) paint.underlineThickness / density else 0f
    out[10] = widths?.getOrNull(3)?.takeIf { it > 0f }?.let { it * size } ?: (outlineHeight(paint, "H") / density)
    if (out.size > 15) {
      out[14] = 0f
      out[15] = 0f
      typo(metrics, paint.textSize, widths?.getOrNull(4), out)
    }
  }

  fun draw(
    canvas: Canvas,
    text: String,
    paint: TextPaint,
    family: String,
    weight: Int,
    italic: Boolean,
    width: Float,
    baseline: Float,
    rtl: Boolean,
    wordSpacing: Float,
    gaps: IntArray = IntArray(0),
    gapSizes: FloatArray = FloatArray(0),
  ) =
    pieces(text, paint, family, weight, italic, width, rtl, wordSpacing, gaps, gapSizes) { piece, source, start, end, _, left, _, _ ->
      if (piece !== paint) {
        piece.color = paint.color
        piece.shader = paint.shader
        piece.style = paint.style
        piece.strokeWidth = paint.strokeWidth
        piece.maskFilter = paint.maskFilter
      }
      val half = piece.letterSpacing * piece.textSize / 2f
      canvas.drawTextRun(source, start, end, 0, source.length, if (rtl) left + half else left - half, baseline, rtl, piece)
    }

  fun outline(
    text: String,
    family: String,
    size: Float,
    weight: Int,
    italic: Boolean,
    letterSpacing: Float,
    features: String,
    path: Path,
  ): Float {
    val paint = paint(family, size, weight, italic, letterSpacing, 0, features)
    var width = 0f
    for (segment in segments(text, paint, family, weight, italic)) width += advance(segment)
    pieces(text, paint, family, weight, italic, width, false, 0f, IntArray(0), FloatArray(0)) { piece, source, start, end, _, left, _, _ ->
      val part = Path()
      piece.getTextPath(source, start, end, left - piece.letterSpacing * piece.textSize / 2f, 0f, part)
      path.addPath(part)
    }
    path.transform(Matrix().apply { setScale(1f / density, 1f / density) })
    return width / density
  }

  fun drawVertical(
    canvas: Canvas,
    text: String,
    paint: TextPaint,
    family: String,
    weight: Int,
    italic: Boolean,
    baseline: Float,
    mixed: Boolean,
  ) {
    paint.getFontMetrics(metrics)
    val descent = metrics.descent.roundToInt().toFloat()
    val ascent = (-metrics.ascent).roundToInt().toFloat()
    val narrow = cell(paint)
    val spacing = paint.letterSpacing * paint.textSize
    val breaker = BreakIterator.getCharacterInstance()
    breaker.setText(text)
    var pen = 0f
    var start = breaker.first()
    var end = breaker.next()
    while (end != BreakIterator.DONE) {
      val cluster = text.substring(start, end)
      var advance = 0f
      for (segment in segments(cluster, paint, family, weight, italic)) advance += advance(segment)
      canvas.save()
      if (!mixed || Vertical.upright(cluster.codePointAt(0))) {
        val cell = if (wide(cluster, 0)) paint.textSize else narrow
        canvas.translate(pen, baseline + descent)
        canvas.rotate(-90f)
        canvas.translate((ascent + descent - advance + spacing) / 2f, 0f)
        draw(canvas, cluster, paint, family, weight, italic, advance, ascent + (cell - ascent - descent) / 2f, false, 0f)
        pen += cell + spacing
      } else {
        canvas.translate(pen, 0f)
        draw(canvas, cluster, paint, family, weight, italic, advance, baseline, false, 0f)
        pen += advance
      }
      canvas.restore()
      start = end
      end = breaker.next()
    }
  }

  private fun cell(paint: TextPaint): Float {
    paint.getFontMetrics(metrics)
    var ascent = (-metrics.ascent).roundToInt()
    var descent = metrics.descent.roundToInt()
    if (descent < metrics.descent && ascent >= 1) {
      descent += 1
      ascent -= 1
    }
    return (ascent + descent).toFloat()
  }

  private fun wide(text: String, at: Int): Boolean {
    val width = UCharacter.getIntPropertyValue(text.codePointAt(at), UProperty.EAST_ASIAN_WIDTH)
    return width == UCharacter.EastAsianWidth.WIDE || width == UCharacter.EastAsianWidth.FULLWIDTH
  }

  fun characters(
    text: String,
    paint: TextPaint,
    family: String,
    weight: Int,
    italic: Boolean,
    width: Float,
    rtl: Boolean,
    wordSpacing: Float,
    gaps: IntArray,
    gapSizes: FloatArray,
    visit: (Int, Int, Float, Float, Float, TextPaint) -> Unit,
  ) =
    pieces(text, paint, family, weight, italic, width, rtl, wordSpacing, gaps, gapSizes) { piece, source, start, end, mapped, left, advance, extra ->
      if (mapped >= 0) {
        visit(mapped, mapped + Character.charCount(text.codePointAt(mapped)), left, advance, extra, piece)
        return@pieces
      }
      val widths = FloatArray(end - start)
      piece.getTextWidths(source, start, end, widths)
      var offset = 0f
      var index = start
      while (index < end) {
        val next = min(end, index + Character.charCount(text.codePointAt(index)))
        var size = 0f
        for (at in index until next) size += widths[at - start]
        visit(index, next, if (rtl) left + advance - offset - size else left + offset, size, if (next == end) extra else 0f, piece)
        offset += size
        index = next
      }
    }

  private inline fun pieces(
    text: String,
    paint: TextPaint,
    family: String,
    weight: Int,
    italic: Boolean,
    width: Float,
    rtl: Boolean,
    wordSpacing: Float,
    gaps: IntArray,
    gapSizes: FloatArray,
    action: (TextPaint, String, Int, Int, Int, Float, Float, Float) -> Unit,
  ) {
    val lead = gaps.indexOf(0).let { if (it >= 0) gapSizes[it] else 0f }
    var cursor = if (rtl) width - lead else lead
    for (segment in segments(text, paint, family, weight, italic)) {
      var start = segment.start
      while (start < segment.end) {
        var end = if (wordSpacing == 0f) segment.end else start
        if (wordSpacing != 0f) {
          while (end < segment.end && !isSpace(text[end])) end++
          while (end < segment.end && isSpace(text[end])) end++
        }
        if (gaps.isNotEmpty()) end = gaps.firstOrNull { it in start + 1 until end } ?: end
        val spaced = gaps.indexOf(end)
        val extra = wordSpacing * (start until end).count { isSpace(text[it]) } + if (spaced >= 0) gapSizes[spaced] else 0f
        val mapped = segment.mapped
        val source = mapped ?: segment.source
        val from = if (mapped == null) start else 0
        val to = mapped?.length ?: end
        val advance = segment.paint.getRunAdvance(source, from, to, from, to, rtl, to)
        if (rtl) cursor -= advance + extra
        action(segment.paint, source, from, to, if (mapped == null) -1 else start, if (rtl) cursor + extra else cursor, advance, extra)
        if (!rtl) cursor += advance + extra
        start = end
      }
    }
  }

  private fun names(family: String): List<String> =
    families.getOrPut(family) { family.split(',').map { it.trim().trim('"', '\'').lowercase() }.filter { it.isNotEmpty() } }

  private fun axes(font: Font?): List<Pair<String, Float>> {
    val axes = ArrayList<Pair<String, Float>>()
    for (setting in font?.features?.split(',') ?: return axes) {
      val parts = setting.split(':').takeIf { it.size == 2 && it[0].length == 4 } ?: continue
      axes += parts[0] to (parts[1].toFloatOrNull() ?: continue)
    }
    return axes
  }

  private fun webAxes(font: Font?): List<Pair<String, Float>> {
    font ?: return emptyList()
    val axes = axes(font)
    return if (axes.any { it.first == "opsz" } || "opsz:none" in font.features.split(',')) axes else axes + ("opsz" to font.size)
  }

  private fun matching(name: String, weight: Int, italic: Boolean, font: Font?): List<ShownFace>? {
    val candidates = webFaces[name] ?: return null
    val usable = candidates.filter { it.state != WebFace.State.Failed }
    val width = axes(font).firstOrNull { it.first == "wdth" }?.second ?: 100f
    val best =
      usable.minWithOrNull(
        compareBy<ShownFace>({ it.rank(weight, italic, width).first }, { it.rank(weight, italic, width).second }, { it.rank(weight, italic, width).third }),
      ) ?: return emptyList()
    return usable.filter { it.weight == best.weight && it.stretch == best.stretch && it.style == best.style }.asReversed()
  }

  private fun web(name: String, weight: Int, italic: Boolean, point: Int, font: Font?): Typeface? {
    for (face in matching(name, weight, italic, font) ?: return null) {
      if (!face.covers(point)) continue
      val loaded = if (face.loaded != null) face else wanted(name, face)?.takeIf { it.covers(point) }
      loaded?.typeface(weight, webAxes(font), palette(name, font))?.let { return it }
    }
    return null
  }

  private fun wanted(name: String, face: ShownFace): ShownFace? {
    isWanting = true
    try {
      want(face.face)
    } finally {
      isWanting = false
    }
    return webFaces[name]?.firstOrNull { it.face === face.face }
  }

  private fun palette(family: String, font: Font?): String {
    val entries = font?.features?.split(',') ?: return ""
    val entry = entries.firstOrNull { it.startsWith("*$family:") } ?: entries.firstOrNull { it.startsWith("*:") } ?: return ""
    return entry.substringAfter(':')
  }

  private fun primary(family: String, weight: Int, italic: Boolean, font: Font): Pair<Typeface, String> {
    val synthesis = synthesis(font.features)
    for (name in names(family)) {
      if (webFaces.containsKey(name)) {
        web(name, weight, italic, 0x20, font)?.let { return it to name }
        continue
      }
      val base = resolve(name) ?: continue
      val system = system(name)
      val bold = weight >= 600 && synthesis and 1 != 0 && !FontTables.has(system, bold = true, italic = false)
      val slant = italic && (synthesis and 2 == 0 || FontTables.has(system, bold = false, italic = true))
      return Typeface.create(base, (if (bold) 599 else weight).coerceIn(1, 1000), slant) to name
    }
    return Typeface.create(Typeface.SERIF, weight.coerceIn(1, 1000), italic) to ""
  }

  private fun face(family: String, weight: Int, italic: Boolean, font: Font): ShownFace? {
    for (name in names(family)) {
      if (!webFaces.containsKey(name)) return null
      matching(name, weight, italic, font)?.firstOrNull { it.covers(0x20) && it.loaded != null }?.let { return it }
    }
    return null
  }

  private fun synthesis(features: String): Int = features.split(',').firstOrNull { it.startsWith('~') }?.substring(1)?.toIntOrNull() ?: 0

  private fun widths(family: String, weight: Int, italic: Boolean, font: Font?): FloatArray? {
    for (name in names(family)) {
      if (webFaces.containsKey(name)) {
        val face = matching(name, weight, italic, font)?.firstOrNull { it.covers(0x20) } ?: continue
        val file = face.loaded?.file ?: return null
        return FontTables.read(file)
      }
      if (resolve(name) == null) continue
      return FontTables.system(system(name), weight, italic)
    }
    return FontTables.system("serif", weight, italic)
  }

  private fun system(name: String): String =
    when (name) {
      "system-ui", "ui-sans-serif", "-apple-system", "blinkmacsystemfont" -> "sans-serif"
      "ui-serif" -> "serif"
      "ui-monospace" -> "monospace"
      else -> name
    }

  private fun segments(text: String, paint: TextPaint, family: String, weight: Int, italic: Boolean): List<Segment> {
    val fonts = faceSegments(text, paint, family, weight, italic)
    val font = keys[paint]
    val directive = font?.features?.split(',')?.firstOrNull { it.startsWith('^') }
    val caps = directive?.trimEnd('!')?.substring(1)?.toIntOrNull() ?: 0
    if (font == null || caps == 0) return fonts.onEach { it.source = text }
    val allowed = !directive!!.endsWith('!')
    val locale = locales(font.features)?.get(0) ?: java.util.Locale.ROOT
    val shown = StringBuilder(text)
    val out = ArrayList<Segment>()
    for (segment in fonts) {
      val primary = plan(caps, allowed, support(segment.paint.typeface))
      if (primary == null) {
        out += segment
        continue
      }
      var index = segment.start
      var same: Boolean? = null
      while (index < segment.end) {
        val point = text.codePointAt(index)
        val next = index + Character.charCount(point)
        if (same == null || UCharacter.getCombiningClass(point) == 0) same = !UCharacter.hasBinaryProperty(point, UProperty.CHANGES_WHEN_UPPERCASED)
        val character = String(Character.toChars(point))
        var face = segment.paint.typeface
        var run = if (same) primary.second else primary.first
        var mapped = if (run.upper) character.uppercase(locale) else if (run.lower) character.lowercase(locale) else character
        if (mapped != character) {
          val covering = faceSegments(mapped, paint, family, weight, italic).first().paint.typeface
          if (covering !== face) {
            face = covering
            val own = plan(caps, allowed, support(covering)) ?: (CapsRun(false, false, false, caps) to CapsRun(false, false, false, caps))
            run = if (same) own.second else own.first
            mapped = if (run.upper) character.uppercase(locale) else if (run.lower) character.lowercase(locale) else character
          }
        }
        val isSameLength = mapped.length == next - index
        if (isSameLength) shown.replace(index, next, mapped)
        val size = if (run.synthetic) (font.size * density * 0.7f).roundToInt() / density else font.size
        val base = paint(font.family, size, font.weight, font.italic, font.letterSpacing, font.numeric, font.features.replace(directive, "^${run.caps}!"))
        val piece = if ((segment.paint === paint && face === paint.typeface) || face === base.typeface) base else variants.getOrPut(base to face) { TextPaint(base).apply { typeface = face } }
        val last = out.lastOrNull()
        if (!isSameLength) {
          out.add(Segment(index, next, piece, mapped = mapped))
        } else if (last != null && last.paint === piece && last.end == index && last.mapped == null) {
          out[out.size - 1] = Segment(last.start, next, piece)
        } else {
          out.add(Segment(index, next, piece))
        }
        index = next
      }
    }
    val source = shown.toString()
    return out.onEach { it.source = source }
  }

  private fun support(typeface: Typeface): Int =
    capsSupport.getOrPut(typeface) {
      var bits = 0
      for ((index, probe) in CAPS_PROBES.withIndex()) if (changes(typeface, probe.first, probe.second)) bits = bits or (1 shl index)
      bits
    }

  private fun changes(typeface: Typeface, tag: String, all: String): Boolean {
    val face = webFaces.values.flatten().firstOrNull { it.owns(typeface) }
    val sample = if (face == null) all else all.filter { face.covers(it.code) }
    if (sample.isEmpty()) return false
    val plain = TextPaint().apply {
      this.typeface = typeface
      textSize = 100f
    }
    val featured = TextPaint(plain).apply { fontFeatureSettings = "'$tag' 1" }
    val before = RectF().also { Path().apply { plain.getTextPath(sample, 0, sample.length, 0f, 0f, this) }.computeBounds(it, true) }
    val after = RectF().also { Path().apply { featured.getTextPath(sample, 0, sample.length, 0f, 0f, this) }.computeBounds(it, true) }
    return before != after || plain.measureText(sample) != featured.measureText(sample)
  }

  private fun plan(caps: Int, allowed: Boolean, support: Int): Pair<CapsRun, CapsRun>? {
    fun has(bits: Int) = support and bits == bits
    val (full, fallback, lowerTo, upperTo) =
      when (caps) {
        1 -> listOf(has(1), false, true, false)
        2 -> listOf(has(3), false, true, true)
        3 -> listOf(has(4), has(1), true, false)
        4 -> listOf(has(12), has(3), true, true)
        5 -> listOf(has(16), has(1), false, true)
        else -> return null
      }
    if (full) return null
    fun run(same: Boolean) =
      CapsRun(
        allowed && !same && !fallback && lowerTo,
        allowed && same && fallback && caps == 5,
        allowed && !fallback && if (same) upperTo else lowerTo,
        if (!fallback) 0 else if (caps == 4) 2 else if (caps == 3 || (caps == 5 && same)) 1 else 0,
      )
    return run(false) to run(true)
  }

  private fun adjust(paint: TextPaint, size: Float, letterSpacing: Float, features: String) {
    val (metric, number) = features.split(',').firstOrNull { it.startsWith('@') }?.substring(1)?.split(':')?.takeIf { it.size == 2 } ?: return
    val ratio = number.toFloatOrNull() ?: return
    val measure =
      when (metric) {
        "0" -> paint.getTextBounds("x", 0, 1, bounds).let { -bounds.top.toFloat() }
        "1" -> paint.getTextBounds("H", 0, 1, bounds).let { -bounds.top.toFloat() }
        "2" -> if (paint.hasGlyph("0")) paint.measureText("0") else paint.textSize / 2
        "3" -> if (paint.hasGlyph("\u6C34")) paint.measureText("\u6C34") else paint.textSize
        else -> paint.textSize
      }
    if (measure <= 0f) return
    paint.textSize = paint.textSize * ratio * paint.textSize / measure
    val adjusted = paint.textSize / density
    paint.letterSpacing = if (adjusted > 0) letterSpacing / adjusted else 0f
  }

  private fun faceSegments(text: String, paint: TextPaint, family: String, weight: Int, italic: Boolean): List<Segment> {
    val names = names(family)
    if (names.none { webFaces.containsKey(it) }) return standard(text, paint, names, weight, italic)
    val out = ArrayList<Segment>()
    var index = 0
    while (index < text.length) {
      val point = text.codePointAt(index)
      val next = index + Character.charCount(point)
      var chosen: Typeface? = null
      for (name in names) {
        chosen = if (webFaces.containsKey(name)) web(name, weight, italic, point, keys[paint]) else resolve(name)?.let { Typeface.create(it, weight.coerceIn(1, 1000), italic) }
        if (chosen != null) break
      }
      val variant = if (chosen == null || chosen === paint.typeface) paint else variants.getOrPut(paint to chosen) { TextPaint(paint).apply { typeface = chosen } }
      val last = out.lastOrNull()
      val joins = last != null && (last.paint === variant || Character.getType(point) == Character.NON_SPACING_MARK.toInt())
      if (last != null && joins) out[out.size - 1] = Segment(last.start, next, last.paint) else out.add(Segment(index, next, variant))
      index = next
    }
    return out
  }

  private fun standard(text: String, paint: TextPaint, names: List<String>, weight: Int, italic: Boolean): List<Segment> {
    val whole = listOf(Segment(0, text.length, paint))
    val listed = names.filter { resolve(it) != null }.map(::system)
    if (listed.isEmpty() || listed.first() == "serif" || text.all { it.code < 0x80 }) return whole
    val serif = variants.getOrPut(paint to standardFace(weight, italic)) { TextPaint(paint).apply { typeface = standardFace(weight, italic) } }
    val out = ArrayList<Segment>()
    var index = 0
    while (index < text.length) {
      val point = text.codePointAt(index)
      val next = index + Character.charCount(point)
      val covered = point < 0x80 || listed.any { FontTables.covers(it, weight, italic, point) != false } || FontTables.covers("serif", weight, italic, point) != true
      val chosen = if (covered) paint else serif
      val last = out.lastOrNull()
      if (last != null && (last.paint === chosen || Character.getType(point) == Character.NON_SPACING_MARK.toInt())) out[out.size - 1] = Segment(last.start, next, last.paint) else out.add(Segment(index, next, chosen))
      index = next
    }
    return if (out.size == 1 && out[0].paint === paint) whole else out
  }

  private fun standardFace(weight: Int, italic: Boolean): Typeface = standards.getOrPut(weight * 2 + if (italic) 1 else 0) { Typeface.create(Typeface.SERIF, weight.coerceIn(1, 1000), italic) }

  private fun isSpace(char: Char) = char == ' ' || char == '\u00A0'

  private fun locales(features: String): LocaleList? {
    val parts = features.split(',')
    val language = (parts.firstOrNull { it.startsWith('&') } ?: parts.firstOrNull { it.startsWith('#') })?.substring(1)
    val emoji = parts.firstOrNull { it.startsWith('%') }?.substring(1)
    if (language == null && emoji == null) return null
    val base = language?.let { LocaleList.forLanguageTags(it) } ?: LocaleList.getDefault()
    if (emoji == null) return base
    val tagged = (0 until base.size()).map { java.util.Locale.Builder().setLocale(base[it]).setUnicodeLocaleKeyword("em", emoji).build() }
    return LocaleList(*tagged.toTypedArray())
  }

  private fun settings(numeric: Int, features: String, family: String): String? {
    val parts = ArrayList<String>()
    for ((bit, tag) in NUMERIC) if (numeric and bit != 0) parts += "'$tag' 1"
    val caps = features.split(',').firstOrNull { it.startsWith('^') }?.trimEnd('!')?.substring(1)?.toIntOrNull() ?: 0
    for (tag in CAPS[caps] ?: emptyList()) parts += "'$tag' 1"
    for (feature in features.split(',')) {
      if (feature.startsWith('$') || feature.startsWith('*')) continue
      val (tag, value) = feature.split('=').takeIf { it.size == 2 } ?: continue
      parts += "'$tag' $value"
    }
    val prefix = "\$$family:"
    for (entry in features.split(',')) {
      if (!entry.startsWith(prefix)) continue
      for (feature in entry.substring(prefix.length).split(';')) {
        val (tag, value) = feature.split('=').takeIf { it.size == 2 } ?: continue
        parts += "'$tag' $value"
      }
    }
    return parts.takeIf { it.isNotEmpty() }?.joinToString(", ")
  }

  private fun resolve(name: String): Typeface? {
    if (faces.containsKey(name)) return faces[name]
    val found =
      when (name) {
        "system-ui", "ui-sans-serif", "-apple-system", "blinkmacsystemfont", "sans-serif" -> Typeface.SANS_SERIF
        "serif", "ui-serif" -> Typeface.SERIF
        "monospace", "ui-monospace" -> Typeface.MONOSPACE
        else -> Typeface.create(name, Typeface.NORMAL).takeIf { it !== Typeface.DEFAULT }
      }
    faces[name] = found
    return found
  }

  private companion object {
    val CAPS = mapOf(1 to listOf("smcp"), 2 to listOf("c2sc", "smcp"), 3 to listOf("pcap"), 4 to listOf("c2pc", "pcap"), 5 to listOf("unic"), 6 to listOf("titl"))
    const val PRECISION = 16f
    val SPACING = listOf("halt", "chws", "palt", "vhal", "vchw", "vpal")

    fun chromeSize(size: Float): Float {
      val cents = (size * 100f).toInt() / 100f
      return (cents * 64f).toInt() / 64f
    }
    const val LOWER = "abcdefghijklmnopqrstuvwxyz"
    const val UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    val CAPS_PROBES = listOf("smcp" to LOWER, "c2sc" to UPPER, "pcap" to LOWER, "c2pc" to UPPER, "unic" to UPPER, "titl" to UPPER)
    val NUMERIC = listOf(1 to "lnum", 2 to "onum", 4 to "pnum", 8 to "tnum", 16 to "zero", 32 to "frac", 64 to "afrc", 128 to "ordn")
  }
}

internal object Vertical {
  @JvmStatic external fun upright(ch: Int): Boolean
}
