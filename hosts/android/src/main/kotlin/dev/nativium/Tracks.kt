package dev.nativium

import android.view.Choreographer

internal class Tracks(private val root: NativiumView) : Choreographer.FrameCallback {
  private class Track(
    val node: Int,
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
    val end = if (repeat.isInfinite()) Double.POSITIVE_INFINITY else begin + period * repeat
  }

  private val tracks = HashMap<Long, Track>()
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
      at += 7
      val stride = if (isTransform) 9 else 1
      val key = (node.toLong() and 0xffffffffL) shl 1 or if (isTransform) 0L else 1L
      if (count == 0) {
        tracks.remove(key)
        val view = root.nodeView(node)
        if (isTransform) view?.playTransform(null) else view?.playOpacity(null)
        continue
      }
      val before = FloatArray(stride) { data[at + it].toFloat() }
      at += stride
      val after = if (hasAfter) FloatArray(stride) { data[at + it].toFloat() }.also { at += stride } else null
      val times = FloatArray(count) { data[at + it].toFloat() }
      at += count
      val values = FloatArray(count * stride) { data[at + it].toFloat() }
      at += count * stride
      tracks[key] = Track(node, isTransform, begin, period, repeat, before, after, times, values)
    }
    post()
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
  }

  override fun doFrame(frameTimeNanos: Long) {
    isPosted = false
    val now = frameTimeNanos / 1_000_000.0
    var isLive = false
    for (track in tracks.values) {
      val view = root.nodeView(track.node) ?: continue
      isLive = sample(track, now) || isLive
      if (track.isTransform) view.playTransform(track.out) else view.playOpacity(track.out[0])
    }
    if (isLive) post()
  }

  private fun sample(track: Track, now: Double): Boolean {
    val stride = track.stride
    if (now < track.begin) {
      track.before.copyInto(track.out)
      return true
    }
    if (now >= track.end) {
      val held = track.after
      if (held != null) held.copyInto(track.out) else track.values.copyInto(track.out, 0, track.values.size - stride)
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
      track.out[k] = a + (b - a) * progress
    }
    return true
  }
}
