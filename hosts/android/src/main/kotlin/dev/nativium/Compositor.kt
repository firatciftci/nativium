package dev.nativium

import android.graphics.PixelFormat
import android.graphics.PorterDuff
import android.graphics.Rect
import android.graphics.RectF
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.Process
import android.util.Log
import android.view.AttachedSurfaceControl
import android.view.Choreographer
import android.view.Surface
import android.view.SurfaceControl
import android.view.View
import android.view.ViewGroup
import androidx.annotation.RequiresApi
import kotlin.math.ceil
import kotlin.math.floor

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal class Compositor(private val root: NativiumView) : Choreographer.FrameCallback {
  private class Layer(val view: NodeView, val bounds: RectF, val z: Int) {
    val width = ceil(bounds.width()).toInt()
    val height = ceil(bounds.height()).toInt()
    val control: SurfaceControl =
      SurfaceControl.Builder().setName("nativium-composited").setBufferSize(width, height).setFormat(PixelFormat.TRANSLUCENT).setOpaque(false).build()
    val surface = Surface(control)
    var isReady = false
    var isStale = false
    var isShown = false
    var isRecorded = false

    @Volatile var transform: Tracks.Track? = null

    @Volatile var opacity: Tracks.Track? = null

    @Volatile var x = 0f

    @Volatile var y = 0f

    @Volatile var alpha = 1f

    @Volatile var factor = 1f

    @Volatile var crop = Rect()
    val moved = FloatArray(9)
    val faded = FloatArray(1)

    fun release() {
      surface.release()
      SurfaceControl.Transaction().reparent(control, null).apply()
      control.release()
    }
  }

  private val thread = HandlerThread("nativium-compositor", Process.THREAD_PRIORITY_DISPLAY).apply { start() }
  private val handler = Handler(thread.looper)
  private val main = Handler(Looper.getMainLooper())
  private val layers = HashMap<Int, Layer>()

  @Volatile private var playing: List<Layer> = emptyList()
  private var choreographer: Choreographer? = null
  private var isPosted = false
  private val transaction = SurfaceControl.Transaction()
  private var suspensions = 0
  private var isHanding = false
  private val at = IntArray(2)
  private val moved = FloatArray(9)
  private val faded = FloatArray(1)

  init {
    handler.post { choreographer = Choreographer.getInstance() }
  }

  fun changed() {
    if (root.tracks.nodes.isNotEmpty() || layers.isNotEmpty()) root.invalidate()
  }

  fun invalidated(target: View) {
    if (layers.isEmpty() || isHanding) return
    var view: View? = target
    while (view != null && view !== root) {
      val layer = if (view is NodeView) layers[view.nodeId] else null
      if (layer != null && layer.view === view) {
        if (!(view === target && view.isQuiet)) {
          layer.isStale = true
          root.invalidate()
        }
        return
      }
      view = view.parent as? View
    }
  }

  fun suspend() {
    suspensions++
    root.invalidate()
  }

  fun resume() {
    suspensions--
    root.invalidate()
  }

  fun preDraw() {
    val attached = root.rootSurfaceControl ?: return
    isHanding = true
    try {
      hand(attached)
    } finally {
      isHanding = false
    }
  }

  private fun hand(attached: AttachedSurfaceControl) {
    val wanted = wanted()
    val shown = SurfaceControl.Transaction()
    var isChanged = false
    for ((node, layer) in layers.entries.toList()) {
      val next = wanted[node]
      if (next != null && next.first === layer.view && next.second == layer.bounds && next.third == layer.z && !layer.isStale && !(layer.isShown && hasMoved(layer))) continue
      layers.remove(node)
      if (layer.isShown) {
        Log.i(TAG, "compositor: node $node back on the window")
        shown.setVisibility(layer.control, false)
        layer.view.composited = false
        layer.view.invalidate()
      }
      isChanged = true
      main.postDelayed({ layer.release() }, RELEASE_DELAY)
    }
    for ((node, wish) in wanted) {
      val (view, bounds, z) = wish
      val layer =
        layers[node] ?: Layer(view, bounds, z).also {
          layers[node] = it
          attached.buildReparentTransaction(it.control)?.apply {
            setLayer(it.control, Z_BASE + z)
            setAlpha(it.control, 0f)
            apply()
          }
        }
      layer.transform = root.tracks.track(node, true)
      layer.opacity = root.tracks.track(node, false)
      view.getLocationInWindow(at)
      layer.x = at[0] + bounds.left
      layer.y = at[1] + bounds.top
      layer.alpha = view.compositedAlpha(null)
      layer.factor = view.compositedAlpha(1f)
      layer.crop = clip(view)
      if (!layer.isRecorded) record(layer)
      if (layer.isReady && !layer.isShown) {
        layer.isShown = true
        Log.i(TAG, "compositor: node $node on its own surface")
        view.composited = true
        view.invalidate()
        place(shown, layer, System.nanoTime() / 1_000_000.0, moved, faded)
        shown.setVisibility(layer.control, true)
        isChanged = true
      }
    }
    if (!isChanged) return
    playing = layers.values.filter { it.isShown }
    attached.applyTransactionOnDraw(shown)
    handler.post(::post)
  }

  fun stop() {
    for (layer in layers.values) {
      layer.view.composited = false
      layer.release()
    }
    layers.clear()
    playing = emptyList()
    thread.quitSafely()
  }

  private fun hasMoved(layer: Layer): Boolean {
    layer.view.getLocationInWindow(at)
    return at[0] + layer.bounds.left != layer.x || at[1] + layer.bounds.top != layer.y || clip(layer.view) != layer.crop
  }

  private fun record(layer: Layer) {
    layer.isRecorded = true
    val canvas = layer.surface.lockHardwareCanvas()
    try {
      canvas.drawColor(0, PorterDuff.Mode.CLEAR)
      layer.view.recordComposited(canvas, -layer.bounds.left, -layer.bounds.top)
    } finally {
      layer.surface.unlockCanvasAndPost(canvas)
    }
    if (layer.isReady) return
    main.postDelayed({
      layer.isReady = true
      root.invalidate()
    }, LATCH)
  }

  private fun post() {
    if (isPosted || playing.isEmpty()) return
    isPosted = true
    choreographer?.postFrameCallback(this)
  }

  override fun doFrame(frameTimeNanos: Long) {
    isPosted = false
    val now = frameTimeNanos / 1_000_000.0
    var isLive = false
    for (layer in playing) isLive = place(transaction, layer, now, layer.moved, layer.faded) || isLive
    transaction.apply()
    if (isLive) post()
  }

  private fun place(t: SurfaceControl.Transaction, layer: Layer, now: Double, moved: FloatArray, faded: FloatArray): Boolean {
    var isLive = false
    var x = layer.x
    var y = layer.y
    val transform = layer.transform
    if (transform != null) {
      isLive = Tracks.sample(transform, now, moved)
      x += moved[6] * root.density
      y += moved[7] * root.density
    }
    var alpha = layer.alpha
    val opacity = layer.opacity
    if (opacity != null) {
      isLive = Tracks.sample(opacity, now, faded) || isLive
      alpha = faded[0] * layer.factor
    }
    val crop = layer.crop
    t.setPosition(layer.control, x, y)
    t.setAlpha(layer.control, alpha.coerceIn(0f, 1f))
    t.setCrop(layer.control, Rect(floor(crop.left - x).toInt(), floor(crop.top - y).toInt(), ceil(crop.right - x).toInt(), ceil(crop.bottom - y).toInt()))
    return isLive
  }

  private fun wanted(): Map<Int, Triple<NodeView, RectF, Int>> {
    val nodes = root.tracks.nodes
    if (suspensions > 0 || nodes.isEmpty() || root.accessibility.isActive) return emptyMap()
    val out = HashMap<Int, Triple<NodeView, RectF, Int>>()
    for (node in nodes) {
      val transform = root.tracks.track(node, true)
      if (transform != null && !transform.translates) continue
      val view = root.nodeView(node) ?: continue
      val bounds = bounds(view) ?: continue
      if (bounds.width() * bounds.height() > root.width.toFloat() * root.height * 2) continue
      val swept = RectF(bounds)
      if (transform != null) {
        val spread = transform.spread
        swept.left += spread[0] * root.density
        swept.top += spread[1] * root.density
        swept.right += spread[2] * root.density
        swept.bottom += spread[3] * root.density
      }
      view.getLocationInWindow(at)
      swept.offset(at[0].toFloat(), at[1].toFloat())
      val z = above(view, swept, nodes) ?: continue
      out[node] = Triple(view, bounds, z)
    }
    return out
  }

  private fun bounds(view: NodeView): RectF? {
    if (!view.isComposable() || view.width == 0 || view.height == 0) return null
    val reach = view.reach
    val out = RectF(-reach, -reach, view.width + reach, view.height + reach)
    if (view.scroll != null) return out
    for (child in view.container.nodes()) {
      if (child.animationMatrix != null) return null
      val inner = bounds(child) ?: return null
      inner.offset(child.left.toFloat(), child.top.toFloat())
      out.union(inner)
    }
    return out
  }

  private fun above(view: NodeView, swept: RectF, candidates: Set<Int>): Int? {
    var child: View = view
    var z = 0
    var isFirst = true
    while (true) {
      val parent = child.parent as? ViewGroup ?: return z
      if (child !== view && !hasIdentityMatrix(child)) return null
      if (parent is NodeView && !parent.passesThrough()) return null
      if (parent is ScrollBox && (parent !== root.viewportView || parent.overlaysContent())) return null
      if (parent === root && child !== root.viewportView) return null
      val index = parent.indexOfChild(child)
      if (isFirst) z = index
      for (position in index + 1 until parent.childCount) {
        val later = parent.getChildAt(position)
        if (later.visibility != View.VISIBLE || later.width == 0 || later.height == 0) continue
        if (later is NodeView) {
          if (isFirst && later.nodeId in candidates) continue
          return null
        }
        if (drawsNothing(later)) continue
        later.getLocationInWindow(at)
        if (RectF.intersects(swept, RectF(at[0].toFloat(), at[1].toFloat(), (at[0] + later.width).toFloat(), (at[1] + later.height).toFloat()))) return null
      }
      isFirst = false
      child = parent
    }
  }

  private fun hasIdentityMatrix(view: View) = view.matrix.isIdentity && view.animationMatrix == null && view.alpha == 1f

  private fun drawsNothing(view: View): Boolean =
    view === root.editor || (view === root.selection && root.selection.isClear) || (view === root.transitions.layer && root.transitions.layer.childCount == 0)

  private fun clip(view: NodeView): Rect {
    val out = Rect(Int.MIN_VALUE / 2, Int.MIN_VALUE / 2, Int.MAX_VALUE / 2, Int.MAX_VALUE / 2)
    var parent = view.parent as? ViewGroup
    while (parent != null) {
      if (parent.clipChildren || parent is ScrollBox) {
        parent.getLocationInWindow(at)
        out.intersect(at[0], at[1], at[0] + parent.width, at[1] + parent.height)
      }
      parent = parent.parent as? ViewGroup
    }
    return out
  }

  private companion object {
    const val RELEASE_DELAY = 250L
    const val LATCH = 50L
    const val Z_BASE = 1000
    const val TAG = "Nativium"
  }
}
