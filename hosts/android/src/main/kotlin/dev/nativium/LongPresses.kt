package dev.nativium

import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import kotlin.math.roundToInt

internal class LongPresses(private val root: NativiumView) {
  private val handler = Handler(Looper.getMainLooper())
  private val targets = HashMap<Int, (IntArray) -> Unit>()
  private var armed: ((IntArray) -> Unit)? = null
  private val point = IntArray(2)
  private val fire = Runnable { claim() }

  operator fun set(node: Int, target: ((IntArray) -> Unit)?) {
    if (target == null) targets.remove(node) else targets[node] = target
  }

  fun arm(view: View, hit: Int, event: MotionEvent) {
    if (targets.isEmpty() || hit == NodeView.NONE) return
    var id = hit
    var target: ((IntArray) -> Unit)? = null
    while (id != NodeView.NONE && target == null) {
      target = targets[id]
      id = root.nodeView(id)?.parentId ?: NodeView.NONE
    }
    if (target == null) return
    view.getLocationInWindow(point)
    point[0] += event.x.roundToInt()
    point[1] += event.y.roundToInt()
    armed = target
    if (view !== root) handler.postDelayed(fire, ViewConfiguration.getLongPressTimeout().toLong())
  }

  fun disarm() {
    if (armed == null) return
    armed = null
    handler.removeCallbacks(fire)
  }

  fun claim(): Boolean {
    val target = armed ?: return false
    armed = null
    handler.removeCallbacks(fire)
    root.cancelPress()
    target(point.copyOf())
    return true
  }

  fun clear() {
    disarm()
    targets.clear()
  }
}
