package dev.nativium

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Shader
import android.os.SystemClock
import android.view.Choreographer
import android.view.PixelCopy
import android.view.View
import androidx.activity.BackEventCompat
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min

internal class BackPreview(private val view: View, private val canvasColor: () -> Int) {
  var step = -1
    private set
  var action = NONE
    private set
  var offset = 0f
    private set
  val isActive get() = isShowing

  private val snapshots = LinkedHashMap<Int, Bitmap>()
  private var below: Bitmap? = null
  private var isShowing = false
  private var isClosed = false
  private var target = -1
  private var isCommitted = false
  private var destination: Float? = null
  private var velocity = 0f
  private var sampled = 0L
  private var lastFrame = 0L
  private val scrim = Paint()
  private val edge = Paint()
  private val fill = Paint()
  private val watchdog = Runnable { finish() }
  private val tick = Choreographer.FrameCallback(::advance)

  fun report(next: Int, kind: Int) {
    action = kind
    if (next == step) return
    if (step >= 0 && !isShowing) capture(step)
    step = next
    if (next == target) isCommitted = true
  }

  fun start(): Boolean {
    if (action != HISTORY || isShowing || step <= 0 || view.width == 0) return false
    below = snapshots[step - 1]
    isShowing = true
    target = step - 1
    isCommitted = false
    destination = null
    offset = 0f
    velocity = 0f
    sampled = SystemClock.uptimeMillis()
    view.invalidate()
    return true
  }

  fun progress(event: BackEventCompat) {
    if (!isShowing || destination != null) return
    val next = event.progress * view.width
    val now = SystemClock.uptimeMillis()
    if (now > sampled) velocity = (next - offset) * 1000f / (now - sampled)
    sampled = now
    offset = next
    view.invalidate()
  }

  fun cancel() {
    if (!isShowing || destination != null) return
    settle(0f)
  }

  fun commit(back: () -> Boolean): Boolean {
    if (!isShowing || destination != null) return false
    if (!back()) {
      finish()
      return false
    }
    settle(view.width.toFloat())
    return true
  }

  fun didApply() {
    if (isShowing && destination == null && lastFrame == 0L && offset >= view.width && isCommitted) finish()
  }

  fun draw(canvas: Canvas, content: (Canvas) -> Unit) {
    val width = view.width.toFloat()
    val progress = if (width > 0) min(max(offset / width, 0f), 1f) else 0f
    val shift = -PARALLAX * width * (1 - progress)
    val image = below
    if (image != null && !image.isRecycled) {
      canvas.drawBitmap(image, shift, 0f, null)
    } else {
      fill.color = canvasColor()
      canvas.drawRect(0f, 0f, width, view.height.toFloat(), fill)
    }
    scrim.color = Color.argb((DIMMING * (1 - progress) * 255).toInt(), 0, 0, 0)
    canvas.drawRect(0f, 0f, width, view.height.toFloat(), scrim)
    val shadow = SHADOW * view.resources.displayMetrics.density
    edge.shader = LinearGradient(offset - shadow, 0f, offset, 0f, Color.TRANSPARENT, Color.argb(48, 0, 0, 0), Shader.TileMode.CLAMP)
    canvas.drawRect(offset - shadow, 0f, offset, view.height.toFloat(), edge)
    val saved = canvas.save()
    canvas.translate(offset, 0f)
    content(canvas)
    canvas.restoreToCount(saved)
  }

  fun close() {
    isClosed = true
    finish()
    for (bitmap in snapshots.values) bitmap.recycle()
    snapshots.clear()
  }

  private fun settle(to: Float) {
    destination = to
    lastFrame = 0L
    Choreographer.getInstance().postFrameCallback(tick)
  }

  private fun advance(nanos: Long) {
    val goal = destination ?: return
    val dt = if (lastFrame == 0L) 1f / 60f else min((nanos - lastFrame) / 1e9f, 1f / 20f)
    lastFrame = nanos
    val omega = (2 * Math.PI / RESPONSE).toFloat()
    val displacement = offset - goal
    val decay = exp(-omega * dt)
    val next = (displacement + (velocity + omega * displacement) * dt) * decay
    velocity = (velocity - omega * (velocity + omega * displacement) * dt) * decay
    offset = goal + next
    if (goal > 0f) offset = min(offset, goal) else offset = max(offset, 0f)
    view.invalidate()
    if (abs(offset - goal) > 0.5f) {
      Choreographer.getInstance().postFrameCallback(tick)
      return
    }
    offset = goal
    destination = null
    lastFrame = 0L
    if (goal == 0f || isCommitted) {
      finish()
      return
    }
    view.postDelayed(watchdog, WATCHDOG)
  }

  private fun finish() {
    Choreographer.getInstance().removeFrameCallback(tick)
    view.removeCallbacks(watchdog)
    isShowing = false
    below = null
    target = -1
    isCommitted = false
    destination = null
    offset = 0f
    velocity = 0f
    lastFrame = 0L
    view.invalidate()
  }

  private fun capture(key: Int) {
    val window = (view.context as? Activity)?.window ?: return
    if (view.width == 0 || view.height == 0 || !view.isAttachedToWindow) return
    val origin = IntArray(2)
    view.getLocationInWindow(origin)
    val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
    val area = Rect(origin[0], origin[1], origin[0] + view.width, origin[1] + view.height)
    PixelCopy.request(
      window,
      area,
      bitmap,
      { result ->
        if (result == PixelCopy.SUCCESS && !isClosed) remember(key, bitmap) else bitmap.recycle()
      },
      view.handler,
    )
  }

  private fun remember(key: Int, bitmap: Bitmap) {
    snapshots.remove(key)?.takeIf { it !== below }?.recycle()
    snapshots[key] = bitmap
    while (snapshots.size > KEPT) {
      val oldest = snapshots.keys.first()
      snapshots.remove(oldest)?.takeIf { it !== below }?.recycle()
    }
  }

  companion object {
    const val NONE = 0
    const val CLOSE = 1
    const val HISTORY = 2
    private const val PARALLAX = 0.25f
    private const val DIMMING = 0.1f
    private const val SHADOW = 12f
    private const val RESPONSE = 0.5
    private const val KEPT = 3
    private const val WATCHDOG = 3000L
  }
}
