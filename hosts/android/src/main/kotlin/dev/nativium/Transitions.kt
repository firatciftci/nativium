package dev.nativium

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import org.json.JSONObject
import java.lang.ref.WeakReference
import kotlin.math.roundToInt

internal const val TRANSITION_ROOT = "::view-transition"

internal class Transitions(context: Context, private val root: NativiumView) {
  private class Shot(val id: Int, val image: String, val exclude: List<Int>, val viewport: Boolean, val opacity: Float)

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
  private var isChanged = false

  fun show(url: String, view: NodeView) {
    viewers[url] = WeakReference(view)
    view.showSnapshot(images[url])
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
          capture(shot)
        }
      }
      "release" -> {
        val prefix = request.optString("image")
        images.keys.removeAll { it.startsWith(prefix) }
        viewers.keys.removeAll { it.startsWith(prefix) }
        live.removeAll { it.image.startsWith(prefix) }
      }
    }
  }

  fun contentChanged() {
    isChanged = live.isNotEmpty()
  }

  fun refresh() {
    val stale = root.staleCaptures()
    for (shot in live) if (isChanged || shot.id in stale) capture(shot)
    isChanged = false
  }

  private fun capture(shot: Shot) {
    val source: View = (if (shot.viewport) root.viewportView else root.nodeView(shot.id)) ?: return
    if (source.width <= 0 || source.height <= 0) return
    val reused = images[shot.image]?.takeIf { it.width == source.width && it.height == source.height }
    reused?.eraseColor(0)
    val bitmap = reused ?: Bitmap.createBitmap(source.width, source.height, Bitmap.Config.ARGB_8888)
    val hidden = shot.exclude.mapNotNull { id -> root.nodeView(id)?.let { it to it.alpha } }
    for ((view, _) in hidden) view.alpha = 0f
    val canvas = Canvas(bitmap)
    if (shot.opacity < 1f) {
      canvas.saveLayerAlpha(0f, 0f, bitmap.width.toFloat(), bitmap.height.toFloat(), (shot.opacity * 255).roundToInt())
    }
    source.draw(canvas)
    for ((view, saved) in hidden) view.alpha = saved
    images[shot.image] = bitmap
    viewers[shot.image]?.get()?.showSnapshot(bitmap)
  }
}
