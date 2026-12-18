package dev.nativium

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Picture
import android.graphics.PorterDuff
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.RenderNode
import android.os.Build
import android.view.View
import androidx.annotation.RequiresApi
import org.json.JSONObject
import java.lang.ref.WeakReference
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

internal const val TRANSITION_ROOT = "::view-transition"

internal class Transitions(context: Context, private val root: NativiumView) {
  private class Shot(val id: Int, val image: String, val exclude: List<Int>, val viewport: Boolean, val opacity: Float) {
    var node: RenderNode? = null
  }

  inner class Layer(context: Context) : NodeGroup(context) {
    init {
      clipChildren = false
      isClickable = false
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
      setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
      for (child in nodes()) child.measureFrame()
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
      for (child in nodes()) child.layoutFrame()
    }

    override fun dispatchTouchEvent(event: android.view.MotionEvent): Boolean = false
  }

  val layer = Layer(context)
  private val images = HashMap<String, Bitmap>()
  private val viewers = HashMap<String, WeakReference<NodeView>>()
  private val live = ArrayList<Shot>()
  private val damage = HashMap<String, RectF>()
  private val lagging = HashMap<String, RectF>()
  private var isChanged = false

  fun show(url: String, view: NodeView) {
    viewers[url] = WeakReference(view)
    val shot = live.find { it.image == url && it.node != null }
    if (shot == null) view.showSnapshot(images[url]) else view.showLive(drawer(shot))
  }

  fun request(text: String) {
    val request = JSONObject(text)
    when (request.optString("op")) {
      "capture" -> {
        val excluded = request.optJSONArray("exclude")
        val shot =
          Shot(
            request.getInt("id"),
            request.getString("image"),
            List(excluded?.length() ?: 0) { excluded?.getInt(it) ?: 0 },
            request.optBoolean("viewport"),
            request.optDouble("opacity", 1.0).toFloat(),
          )
        if (request.optBoolean("live")) {
          live.add(shot)
          isChanged = true
        } else {
          capture(shot, null)
        }
      }
      "release" -> {
        val prefix = request.optString("image")
        images.keys.removeAll { it.startsWith(prefix) }
        viewers.keys.removeAll { it.startsWith(prefix) }
        damage.keys.removeAll { it.startsWith(prefix) }
        lagging.keys.removeAll { it.startsWith(prefix) }
        live.removeAll { shot ->
          shot.image.startsWith(prefix).also { if (it && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) shot.node?.discardDisplayList() }
        }
      }
    }
  }

  fun contentChanged() {
    isChanged = live.isNotEmpty()
  }

  fun scrolled() {
    for (shot in live) damage[shot.image] = FULL
  }

  fun damage(frame: IntArray, count: Int, removed: Int) {
    if (live.isEmpty() || count == 0 && removed == 0) return
    val isBounded = removed == 0 && count <= DAMAGE_LIMIT
    for (shot in live) {
      if (damage[shot.image] === FULL) continue
      val source = source(shot)
      if (!isBounded || source == null) {
        damage[shot.image] = FULL
        continue
      }
      val rect = damage.getOrPut(shot.image) { RectF() }
      for (record in 0 until count) {
        val view = root.nodeView(frame[record * NodeView.STRIDE]) ?: continue
        if (view === source) {
          damage[shot.image] = FULL
          break
        }
        mapped(outermostRedraw(view, source), source)?.let { rect.union(it) }
      }
    }
  }

  fun refresh() {
    val stale = root.staleCaptures()
    for (shot in live) {
      if (!isChanged && shot.id !in stale) continue
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && shot.exclude.isEmpty()) {
        record(shot)
        continue
      }
      val dirty = damage[shot.image]
      capture(shot, if (isChanged || dirty == null || dirty.isEmpty) FULL else dirty)
    }
    damage.clear()
    isChanged = false
  }

  private fun source(shot: Shot): View? = if (shot.viewport) root.viewportView else root.nodeView(shot.id)

  private fun outermostRedraw(view: NodeView, source: View): NodeView {
    var found = view
    var cursor = view.parent
    while (cursor != null && cursor !== source) {
      if (cursor is NodeView && cursor.redrawsWhole) found = cursor
      cursor = cursor.parent
    }
    return found
  }

  private fun extent(view: NodeView): RectF {
    val reach = view.reach
    val rect = RectF(-reach, -reach, view.width + reach, view.height + reach)
    if (view.scroll == null) {
      for (child in view.container.nodes()) {
        val inner = extent(child)
        child.matrix.mapRect(inner)
        inner.offset(child.left.toFloat(), child.top.toFloat())
        rect.union(inner)
      }
    }
    return rect
  }

  private fun mapped(view: NodeView, source: View): RectF? {
    val rect = extent(view)
    var current: View = view
    while (true) {
      current.matrix.mapRect(rect)
      rect.offset(current.left.toFloat(), current.top.toFloat())
      val parent = current.parent as? View ?: return null
      if (parent === source) return rect
      rect.offset(-parent.scrollX.toFloat(), -parent.scrollY.toFloat())
      current = parent
    }
  }

  private fun isWithin(view: View, source: View): Boolean {
    var cursor: View? = view
    while (cursor != null) {
      if (cursor === source) return true
      cursor = cursor.parent as? View
    }
    return false
  }

  private fun samplers(touching: RectF?, source: View): RectF {
    val rect = RectF()
    for (view in NodeView.sampling.toList()) {
      if (!view.isAttachedToWindow || view === source || !isWithin(view, source)) continue
      val sampled = mapped(view, source) ?: continue
      val area = RectF(sampled).apply { inset(-view.sampledReach, -view.sampledReach) }
      if (touching == null || RectF.intersects(area, touching)) rect.union(sampled)
    }
    return rect
  }

  @RequiresApi(Build.VERSION_CODES.Q)
  private fun record(shot: Shot) {
    val source = source(shot) ?: return
    if (source.width <= 0 || source.height <= 0) return
    val isNew = shot.node == null
    val node = shot.node ?: RenderNode(shot.image).also { shot.node = it }
    node.setPosition(0, 0, source.width, source.height)
    node.setAlpha(shot.opacity)
    val canvas = node.beginRecording(source.width, source.height)
    try {
      source.draw(canvas)
    } finally {
      node.endRecording()
    }
    if (isNew) viewers[shot.image]?.get()?.showLive(drawer(shot))
  }

  private fun drawer(shot: Shot): (Canvas, RectF) -> Unit = { canvas, target ->
    val node = shot.node
    val source = source(shot)
    if (node != null && source != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node.width > 0 && node.height > 0) {
      val count = canvas.save()
      canvas.clipRect(target)
      canvas.translate(target.left, target.top)
      canvas.scale(target.width() / node.width, target.height() / node.height)
      if (canvas.isHardwareAccelerated) canvas.drawRenderNode(node) else draw(shot, source, canvas)
      canvas.restoreToCount(count)
    }
  }

  private fun capture(shot: Shot, dirty: RectF?) {
    val source: View = source(shot) ?: return
    if (source.width <= 0 || source.height <= 0) return
    if (dirty == null) {
      val picture = Picture()
      draw(shot, source, picture.beginRecording(source.width, source.height))
      picture.endRecording()
      show(shot, Bitmap.createBitmap(picture))
      return
    }
    val reused = images[shot.image]?.takeIf { it.isMutable && it.width == source.width && it.height == source.height }
    val bitmap = reused ?: Bitmap.createBitmap(source.width, source.height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val partial = reused != null && dirty !== FULL
    val touched = if (partial) RectF(dirty).apply { lagging[shot.image]?.let { union(it) } } else null
    val behind = samplers(touched, source)
    if (behind.isEmpty) lagging.remove(shot.image) else lagging[shot.image] = behind
    if (partial && touched != null) {
      touched.union(behind)
      val area = Rect(floor(touched.left).toInt() - 1, floor(touched.top).toInt() - 1, ceil(touched.right).toInt() + 1, ceil(touched.bottom).toInt() + 1)
      if (!area.intersect(0, 0, bitmap.width, bitmap.height)) return
      canvas.clipRect(area)
      canvas.drawColor(0, PorterDuff.Mode.CLEAR)
    } else if (reused != null) {
      bitmap.eraseColor(0)
    }
    draw(shot, source, canvas)
    show(shot, bitmap)
  }

  private fun draw(shot: Shot, source: View, canvas: Canvas) {
    val hidden = shot.exclude.mapNotNull { id -> root.nodeView(id)?.let { it to it.alpha } }
    for ((view, _) in hidden) view.alpha = 0f
    if (shot.opacity < 1f) {
      canvas.saveLayerAlpha(0f, 0f, source.width.toFloat(), source.height.toFloat(), (shot.opacity * 255).roundToInt())
    }
    source.draw(canvas)
    for ((view, saved) in hidden) view.alpha = saved
  }

  private fun show(shot: Shot, bitmap: Bitmap) {
    images[shot.image] = bitmap
    viewers[shot.image]?.get()?.showSnapshot(bitmap)
  }

  private companion object {
    const val DAMAGE_LIMIT = 32
    val FULL = RectF(-1e9f, -1e9f, 1e9f, 1e9f)
  }
}
