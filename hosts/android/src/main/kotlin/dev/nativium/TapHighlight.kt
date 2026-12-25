package dev.nativium

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.os.SystemClock
import android.view.View
import android.view.animation.PathInterpolator

internal class TapHighlight(context: Context) : View(context) {
  private val density get() = resources.displayMetrics.density
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val path = Path()
  private var shownAt = 0L
  var isFading = false
    private set

  init {
    isClickable = false
    isFocusable = false
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    visibility = INVISIBLE
  }

  fun show(values: FloatArray) {
    animate().cancel()
    isFading = false
    if (values.size < 17) {
      visibility = INVISIBLE
      return
    }
    paint.color = Color.argb(values[3], values[0], values[1], values[2])
    val radii = FloatArray(8) { values[5 + it] * density }
    path.reset()
    var index = 13
    while (index + 3 < values.size) {
      val (x, y) = values[index] * density to values[index + 1] * density
      path.op(roundedPath(x, y, x + values[index + 2] * density, y + values[index + 3] * density, radii), Path.Op.UNION)
      index += 4
    }
    shownAt = SystemClock.uptimeMillis()
    isFading = false
    alpha = 1f
    visibility = VISIBLE
    invalidate()
  }

  fun fade() {
    if (visibility != VISIBLE || isFading) return
    isFading = true
    val hold = (MIN_SHOWN - (SystemClock.uptimeMillis() - shownAt)).coerceAtLeast(0)
    animate().cancel()
    animate()
      .alpha(0f)
      .setStartDelay(hold)
      .setDuration(FADE)
      .setInterpolator(EASE)
      .withEndAction {
        isFading = false
        visibility = INVISIBLE
      }
      .start()
  }

  override fun onDraw(canvas: Canvas) {
    canvas.drawPath(path, paint)
  }

  private companion object {
    const val MIN_SHOWN = 100L
    const val FADE = 100L
    val EASE = PathInterpolator(0.25f, 0.1f, 0.25f, 1f)
  }
}
