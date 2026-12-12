package dev.sveltenative

import android.content.Context
import android.graphics.Color
import android.graphics.Rect
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.BackgroundColorSpan
import android.text.style.StyleSpan
import android.text.style.UnderlineSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.widget.TextView
import dev.sveltenative.specs.MediaCue
import kotlin.math.ceil
import kotlin.math.min

internal class CueOverlay(context: Context) : ViewGroup(context) {
  var cues: List<MediaCue> = emptyList()
    set(value) {
      if (value == field) return
      field = value
      removeAllViews()
      for (cue in value) addView(label(cue))
      requestLayout()
    }

  init {
    isClickable = false
    isFocusable = false
    setWillNotDraw(true)
  }

  private fun label(cue: MediaCue): TextView {
    val text = SpannableStringBuilder()
    for (run in cue.runs) {
      val start = text.length
      text.append(run.text)
      val end = text.length
      text.setSpan(BackgroundColorSpan(Color.argb(204, 0, 0, 0)), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      val style = when {
        run.bold && run.italic -> Typeface.BOLD_ITALIC
        run.bold -> Typeface.BOLD
        run.italic -> Typeface.ITALIC
        else -> Typeface.NORMAL
      }
      if (style != Typeface.NORMAL) text.setSpan(StyleSpan(style), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      if (run.underline) text.setSpan(UnderlineSpan(), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    return TextView(context).apply {
      setText(text)
      setTextColor(Color.WHITE)
      typeface = Typeface.SANS_SERIF
      includeFontPadding = false
      gravity = when (cue.textAlign) {
        "start", "left" -> Gravity.START
        "end", "right" -> Gravity.END
        else -> Gravity.CENTER_HORIZONTAL
      }
    }
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    val width = right - left
    val height = bottom - top
    val size = min(width, height) * 0.05f
    if (size <= 0f) return
    val placed = mutableListOf<Rect>()
    for ((index, cue) in cues.withIndex()) {
      val label = getChildAt(index) as? TextView ?: continue
      label.setTextSize(TypedValue.COMPLEX_UNIT_PX, size)
      val lineHeight = label.paint.fontSpacing
      val boxWidth = (width * cue.width / 100).toInt()
      label.measure(MeasureSpec.makeMeasureSpec(boxWidth, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
      val boxHeight = label.measuredHeight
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
      label.layout(x, y, x + boxWidth, y + boxHeight)
      placed.add(Rect(x, y, x + boxWidth, y + boxHeight))
    }
  }
}
