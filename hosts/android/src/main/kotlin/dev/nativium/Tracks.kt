package dev.nativium

import android.view.Choreographer
import kotlin.math.abs

internal class Tracks(private val root: NativiumView) : Choreographer.FrameCallback {
  class Track(
    val node: Int,
    val scroller: Int,
    val isVertical: Boolean,
    val isTransform: Boolean,
    val begin: Double,
    val period: Double,
    val repeat: Double,
    val before: FloatArray,
    val after: FloatArray?,
    val times: FloatArray,
    val values: FloatArray,
  ) {
    val stride = if (isTransform) 9 else 1
    val out = FloatArray(stride)
    var position = 0.0
    val end = if (repeat.isInfinite()) Double.POSITIVE_INFINITY else begin + period * repeat
    val translates = isTransform && sequenceOf(before, after ?: before, values).all(::isTranslation)
    val spread: FloatArray by lazy {
      var minX = Float.POSITIVE_INFINITY
      var minY = Float.POSITIVE_INFINITY
      var maxX = Float.NEGATIVE_INFINITY
      var maxY = Float.NEGATIVE_INFINITY
      for (set in listOf(before, after ?: before, values)) {
        for (at in 0 until set.size step 9) {
          minX = minOf(minX, set[at + 6])
          maxX = maxOf(maxX, set[at + 6])
          minY = minOf(minY, set[at + 7])
          maxY = maxOf(maxY, set[at + 7])
        }
      }
      floatArrayOf(minX, minY, maxX, maxY)
    }

    private fun isTranslation(set: FloatArray): Boolean {
      for (at in 0 until set.size step 9) {
        if (set[at] != 1f || set[at + 1] != 0f || set[at + 2] != 0f || set[at + 3] != 0f || set[at + 4] != 1f || set[at + 5] != 0f || set[at + 8] != 1f) return false
      }
      return true
    }
  }

  private val tracks = HashMap<Long, Track>()
  private val scrolled = HashMap<Long, Track>()

  val nodes: Set<Int> get() = tracks.keys.mapTo(HashSet()) { (it ushr 1).toInt() }

  fun track(node: Int, isTransform: Boolean): Track? = tracks[key(node, isTransform)]
  private var isPosted = false

  fun update(data: DoubleArray) {
    var at = 0
    while (at < data.size) {
      val node = data[at].toLong().toInt()
      val isTransform = data[at + 1] == 0.0
      val count = data[at + 2].toInt()
      val begin = data[at + 3]
      val period = data[at + 4]
      val repeat = data[at + 5]
      val hasAfter = data[at + 6] != 0.0
      val scroller = data[at + 7].toInt()
      val isVertical = data[at + 8] != 0.0
      val position = data[at + 9]
      at += 10
      val stride = if (isTransform) 9 else 1
      val key = key(node, isTransform)
      if (count == 0) {
        tracks.remove(key)
        scrolled.remove(key)
        root.nodeView(node)?.play(isTransform, null)
        continue
      }
      val before = FloatArray(stride) { data[at + it].toFloat() }
      at += stride
      val after = if (hasAfter) FloatArray(stride) { data[at + it].toFloat() }.also { at += stride } else null
      val times = FloatArray(count) { data[at + it].toFloat() }
      at += count
      val values = FloatArray(count * stride) { data[at + it].toFloat() }
      at += count * stride
      val track = Track(node, scroller, isVertical, isTransform, begin, period, repeat, before, after, times, values)
      if (scroller < 0) {
        scrolled.remove(key)
        tracks[key] = track
      } else {
        tracks.remove(key)
        scrolled[key] = track
        track.position = position
        play(track, position)
      }
    }
    root.compositor?.changed()
    post()
  }

  fun scrolled(id: Int, x: Float, y: Float) {
    for (track in scrolled.values) {
      if (track.scroller != id) continue
      track.position = abs(if (track.isVertical) y else x).toDouble()
      play(track, track.position)
    }
  }

  fun resume(node: Int) {
    if (tracks.isEmpty() && scrolled.isEmpty()) return
    for (isTransform in PLAYED) {
      track(node, isTransform)?.let { play(it, System.nanoTime() / 1_000_000.0) }
      scrolled[key(node, isTransform)]?.let { play(it, it.position) }
    }
    post()
  }

  private fun key(node: Int, isTransform: Boolean) = (node.toLong() and 0xffffffffL) shl 1 or if (isTransform) 0L else 1L

  fun transforms(): Pair<IntArray, FloatArray> {
    val now = System.nanoTime() / 1_000_000.0
    val shown = (tracks.values + scrolled.values).mapNotNull { track -> if (track.isTransform) shown(track, now)?.let { track.node to it } else null }
    val values = FloatArray(shown.size * 9)
    for ((at, entry) in shown.withIndex()) entry.second.copyInto(values, at * 9)
    return IntArray(shown.size) { shown[it].first } to values
  }

  private fun shown(track: Track, now: Double): FloatArray? {
    val view = root.nodeView(track.node) ?: return null
    if (track.scroller >= 0 || !view.composited) return view.played
    return FloatArray(track.stride).also { sample(track, now, it) }
  }

  private fun play(track: Track, position: Double) {
    val view = root.nodeView(track.node) ?: return
    sample(track, position, track.out)
    view.play(track.isTransform, track.out)
  }

  private fun post() {
    if (isPosted || tracks.isEmpty()) return
    isPosted = true
    Choreographer.getInstance().postFrameCallback(this)
  }

  fun stop() {
    if (isPosted) Choreographer.getInstance().removeFrameCallback(this)
    isPosted = false
    tracks.clear()
    scrolled.clear()
  }

  override fun doFrame(frameTimeNanos: Long) {
    isPosted = false
    val now = frameTimeNanos / 1_000_000.0
    var isLive = false
    for (track in tracks.values) {
      val view = root.nodeView(track.node) ?: continue
      isLive = sample(track, now, track.out) || isLive
      view.play(track.isTransform, track.out)
    }
    if (isLive) post()
  }

  companion object {
    val PLAYED = booleanArrayOf(true, false)

    fun sample(track: Track, now: Double, out: FloatArray): Boolean {
      val stride = track.stride
      if (now < track.begin) {
        track.before.copyInto(out)
        return true
      }
      if (now >= track.end) {
        val held = track.after
        if (held != null) held.copyInto(out) else track.values.copyInto(out, 0, track.values.size - stride)
        return false
      }
      val phase = (((now - track.begin) / track.period) % 1.0).toFloat()
      val times = track.times
      var index = 0
      while (index < times.size - 2 && times[index + 1] <= phase) index++
      val from = times[index]
      val to = times[index + 1]
      val progress = if (to > from) ((phase - from) / (to - from)).coerceIn(0f, 1f) else 1f
      for (k in 0 until stride) {
        val a = track.values[index * stride + k]
        val b = track.values[(index + 1) * stride + k]
        out[k] = a + (b - a) * progress
      }
      return true
    }
  }
}
