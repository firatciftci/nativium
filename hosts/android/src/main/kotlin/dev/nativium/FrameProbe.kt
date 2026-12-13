package dev.nativium

import android.os.SystemClock
import android.view.Choreographer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal class FrameProbe(
  private val box: ScrollBox,
  private val dy: Float,
  private val density: Float,
  duration: Double,
  private val interval: Double,
  private val completion: (String) -> Unit,
) : Choreographer.FrameCallback {
  private val start = box.offsetY
  private val duration = max(duration, 100.0)
  private var began = -1L
  private var previous = -1L
  private var stopped = false
  private val deltas = ArrayList<Double>()
  private val work = ArrayList<Double>()

  init {
    Choreographer.getInstance().postFrameCallback(this)
  }

  fun stop() {
    stopped = true
    Choreographer.getInstance().removeFrameCallback(this)
  }

  override fun doFrame(frameTimeNanos: Long) {
    if (stopped) return
    val entered = SystemClock.elapsedRealtimeNanos()
    if (previous >= 0) deltas.add((frameTimeNanos - previous) / 1e6)
    previous = frameTimeNanos
    if (began < 0) began = frameTimeNanos
    val progress = min(1.0, (frameTimeNanos - began) / 1e6 / duration)
    box.scrollToOffset(box.offsetX, start + (dy * density * progress).roundToInt())
    work.add((SystemClock.elapsedRealtimeNanos() - entered) / 1e6)
    if (progress < 1) {
      Choreographer.getInstance().postFrameCallback(this)
      return
    }
    stopped = true
    completion(summary())
  }

  private fun summary(): String {
    var long = 0
    var dropped = 0
    for (delta in deltas) {
      if (delta > interval * 1.5) {
        long += 1
        dropped += (delta / interval).roundToInt() - 1
      }
    }
    val sorted = deltas.sorted()
    val p50 = if (sorted.isEmpty()) 0.0 else sorted[sorted.size / 2]
    val p95 = if (sorted.isEmpty()) 0.0 else sorted[min(sorted.size - 1, (sorted.size * 0.95).toInt())]
    val values = mapOf(
      "frames" to deltas.size.toDouble(),
      "frameBudgetMilliseconds" to interval,
      "longFrames" to long.toDouble(),
      "droppedFrames" to dropped.toDouble(),
      "longestFrameMilliseconds" to (sorted.lastOrNull() ?: 0.0),
      "p50FrameMilliseconds" to p50,
      "p95FrameMilliseconds" to p95,
      "maxScrollWorkMilliseconds" to (work.maxOrNull() ?: 0.0),
      "meanScrollWorkMilliseconds" to if (work.isEmpty()) 0.0 else work.sum() / work.size,
      "scrolled" to ((box.offsetY - start) / density).toDouble(),
    )
    return values.entries.joinToString(",", "{", "}") { (key, value) -> "\"$key\":$value" }
  }
}
