package dev.nativium

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.text.Layout
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextPaint
import android.text.style.BackgroundColorSpan
import android.text.style.ForegroundColorSpan
import android.text.style.MaskFilterSpan
import android.text.style.RelativeSizeSpan
import android.text.style.StrikethroughSpan
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.text.style.UnderlineSpan
import android.view.View
import android.view.ViewGroup
import dev.nativium.specs.MediaCue
import dev.nativium.specs.MediaCueOutline
import dev.nativium.specs.MediaCueShadow
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.roundToInt

internal class CueOverlay(context: Context) : ViewGroup(context) {
  var cues: List<MediaCue> = emptyList()
    set(value) {
      if (value == field) return
      field = value
      removeAllViews()
      for (cue in value) addView(CueText(context, cue))
      requestLayout()
    }

  init {
    isClickable = false
    isFocusable = false
    setWillNotDraw(true)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    val width = right - left
    val height = bottom - top
    val fallback = min(width, height) * 0.05f
    if (fallback <= 0f) return
    val placed = mutableListOf<Rect>()
    for ((index, cue) in cues.withIndex()) {
      val label = getChildAt(index) as? CueText ?: continue
      val base = cue.runs.firstOrNull()?.size ?: 0.0
      val boxWidth = (width * cue.width / 100).toInt()
      label.prepare(if (base > 0) (base * resources.displayMetrics.density).toFloat() else fallback, boxWidth)
      val lineHeight = label.lineHeight
      val boxHeight = label.boxHeight
      val x = (width * cue.left / 100).toInt()
      var y: Int
      if (cue.snapToLines) {
        val line = cue.line.toLong().toDouble()
        y = if (line >= 0) (line * lineHeight).toInt() else ceil(height + (line + 1) * lineHeight - boxHeight).toInt()
        val step = if (line >= 0) lineHeight.toInt() else -lineHeight.toInt()
        var moves = 0
        while (moves < 100 && placed.any { Rect.intersects(it, Rect(x, y, x + boxWidth, y + boxHeight)) }) {
          y += step
          moves += 1
        }
      } else {
        val shift = when (cue.lineAlign) {
          "center" -> boxHeight / 2
          "end" -> boxHeight
          else -> 0
        }
        y = (height * cue.line / 100).toInt() - shift
      }
      label.measure(MeasureSpec.makeMeasureSpec(boxWidth, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(boxHeight, MeasureSpec.EXACTLY))
      label.layout(x, y, x + boxWidth, y + boxHeight)
      placed.add(Rect(x, y, x + boxWidth, y + boxHeight))
    }
  }
}

private class CueText(context: Context, private val cue: MediaCue) : View(context) {
  private val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { typeface = Typeface.SANS_SERIF }
  private val text = SpannableStringBuilder()
  private val shadows = mutableListOf<Triple<Int, Int, List<MediaCueShadow>>>()
  private var layout: StaticLayout? = null
  private var span = 0
  var lineHeight = 0f
    private set
  val boxHeight: Int
    get() = layout?.height ?: 0

  private val density get() = resources.displayMetrics.density

  fun prepare(size: Float, boxWidth: Int) {
    paint.textSize = size
    lineHeight = paint.fontSpacing
    if (text.isEmpty()) build(size)
    span = boxWidth
    layout = layout(text, boxWidth)
  }

  private fun build(size: Float) {
    val base = cue.runs.firstOrNull()?.size ?: 0.0
    val typesetter = generateSequence(parent) { it.parent }.filterIsInstance<NativiumView>().firstOrNull()?.typesetter
    for (run in cue.runs) {
      val start = text.length
      text.append(run.text)
      val end = text.length
      if (start == end) continue
      text.setSpan(BackgroundColorSpan(color(run.background)), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      text.setSpan(ForegroundColorSpan(color(run.color)), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      if (base > 0 && run.size != base) {
        text.setSpan(RelativeSizeSpan((run.size / base).toFloat()), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
      if (run.through) text.setSpan(StrikethroughSpan(), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      val face = typesetter?.paint(run.family, size, if (run.bold) 700 else 400, run.italic, 0f)?.typeface
      if (face != null) {
        text.setSpan(TypefaceSpan(face), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      } else {
        val style = when {
          run.bold && run.italic -> Typeface.BOLD_ITALIC
          run.bold -> Typeface.BOLD
          run.italic -> Typeface.ITALIC
          else -> Typeface.NORMAL
        }
        if (style != Typeface.NORMAL) text.setSpan(StyleSpan(style), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
      if (run.underline) text.setSpan(UnderlineSpan(), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      if (run.shadows.isNotEmpty()) shadows.add(Triple(start, end, run.shadows))
    }
  }

  private fun layout(source: CharSequence, boxWidth: Int): StaticLayout =
    StaticLayout.Builder.obtain(source, 0, source.length, paint, boxWidth.coerceAtLeast(1))
      .setAlignment(
        when (cue.textAlign) {
          "start", "left" -> Layout.Alignment.ALIGN_NORMAL
          "end", "right" -> Layout.Alignment.ALIGN_OPPOSITE
          else -> Layout.Alignment.ALIGN_CENTER
        },
      )
      .setIncludePad(false)
      .build()

  private fun without(kind: Class<*>): SpannableStringBuilder {
    val copy = SpannableStringBuilder(text)
    for (span in copy.getSpans(0, copy.length, kind)) copy.removeSpan(span)
    return copy
  }

  override fun onDraw(canvas: Canvas) {
    val main = layout ?: return
    val backdrop = SpannableStringBuilder(text)
    for (span in backdrop.getSpans(0, backdrop.length, ForegroundColorSpan::class.java)) backdrop.removeSpan(span)
    backdrop.setSpan(ForegroundColorSpan(Color.TRANSPARENT), 0, backdrop.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
    layout(backdrop, span).draw(canvas)
    val depth = shadows.maxOfOrNull { it.third.size } ?: 0
    for (index in depth - 1 downTo 0) {
      for ((start, end, list) in shadows) {
        val shadow = list.getOrNull(index) ?: continue
        val copy = without(BackgroundColorSpan::class.java)
        for (span in copy.getSpans(0, copy.length, ForegroundColorSpan::class.java)) copy.removeSpan(span)
        copy.setSpan(ForegroundColorSpan(Color.TRANSPARENT), 0, copy.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        copy.setSpan(ForegroundColorSpan(color(shadow.color)), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        blur((shadow.blur / 2 * density).toFloat())?.let { copy.setSpan(MaskFilterSpan(it), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
        canvas.save()
        canvas.translate((shadow.x * density).toFloat(), (shadow.y * density).toFloat())
        layout(copy, span).draw(canvas)
        canvas.restore()
      }
    }
    layout(without(BackgroundColorSpan::class.java), span).draw(canvas)
    for (outline in cue.outlines) stroke(canvas, main, outline)
  }

  private fun stroke(canvas: Canvas, layout: StaticLayout, outline: MediaCueOutline) {
    val start = outline.start.toInt().coerceIn(0, text.length)
    val end = outline.end.toInt().coerceIn(start, text.length)
    if (start == end) return
    val width = (outline.width * density).toFloat()
    val offset = (outline.offset * density).toFloat()
    val tint = color(outline.color)
    val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      color = tint
    }
    for (line in layout.getLineForOffset(start)..layout.getLineForOffset(end)) {
      val from = maxOf(start, layout.getLineStart(line))
      val to = min(end, layout.getLineEnd(line))
      if (from >= to) continue
      val a = layout.getPrimaryHorizontal(from)
      val b = if (to == layout.getLineEnd(line)) layout.getLineRight(line) else layout.getPrimaryHorizontal(to)
      val box = RectF(min(a, b), layout.getLineTop(line).toFloat(), maxOf(a, b), layout.getLineBottom(line).toFloat())
      when (outline.style) {
        "double" -> {
          val third = width / 3
          stroke.strokeWidth = third
          canvas.drawRect(grow(box, offset + third / 2), stroke)
          canvas.drawRect(grow(box, offset + width - third / 2), stroke)
        }
        else -> {
          stroke.strokeWidth = width
          if (outline.style == "dashed") stroke.pathEffect = DashPathEffect(floatArrayOf(width * 3, width * 3), 0f)
          if (outline.style == "dotted") {
            stroke.strokeCap = Paint.Cap.ROUND
            stroke.pathEffect = DashPathEffect(floatArrayOf(0f, width * 2), 0f)
          }
          canvas.drawRect(grow(box, offset + width / 2), stroke)
        }
      }
    }
  }

  private fun grow(box: RectF, by: Float) = RectF(box.left - by, box.top - by, box.right + by, box.bottom + by)

  private fun color(channels: List<Double>): Int {
    val channel = { index: Int -> ((channels.getOrNull(index) ?: 0.0).coerceIn(0.0, 1.0) * 255).roundToInt() }
    return Color.argb(channel(3), channel(0), channel(1), channel(2))
  }
}
