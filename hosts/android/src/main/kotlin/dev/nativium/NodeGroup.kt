package dev.nativium

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RectF
import android.graphics.Shader
import android.view.View
import android.view.ViewGroup

internal fun View.isPresentedNatively(): Boolean {
  var current: View = this
  while (true) {
    val parent = current.parent as? View ?: return false
    if (parent is NodeView && (parent.field === current || parent.embedded === current)) return true
    current = parent
  }
}

internal abstract class NodeGroup(context: Context) : ViewGroup(context) {
  override fun notifySubtreeAccessibilityStateChanged(child: View, source: View, changeType: Int) {
    if (source.isPresentedNatively()) super.notifySubtreeAccessibilityStateChanged(child, source, changeType)
  }

  fun insert(view: NodeView) {
    var low = firstNode()
    var high = childCount
    while (low < high) {
      val middle = (low + high) ushr 1
      if (precedes(getChildAt(middle) as NodeView, view)) low = middle + 1 else high = middle
    }
    addViewInLayout(view, low, view.layoutParams ?: PARAMS, true)
    invalidate()
  }

  fun detach(view: NodeView) {
    removeViewInLayout(view)
    invalidate()
  }

  fun reorder() {
    val start = firstNode()
    var sorted = true
    for (position in start + 1 until childCount) {
      if (precedes(getChildAt(position) as NodeView, getChildAt(position - 1) as NodeView)) {
        sorted = false
        break
      }
    }
    if (sorted) return
    val nodes = (start until childCount).map { getChildAt(it) as NodeView }.sortedWith(compareBy<NodeView>({ it.paintOrder }, { it.index }))
    for (node in nodes) detachViewFromParent(node)
    for (node in nodes) attachViewToParent(node, -1, node.layoutParams ?: PARAMS)
    invalidate()
  }

  override fun drawChild(canvas: Canvas, child: View, drawingTime: Long): Boolean {
    val node = child as? NodeView ?: return super.drawChild(canvas, child, drawingTime)
    if (node.pieces == null) return drawNode(canvas, node, null, drawingTime)
    val start = indexOfChild(node)
    if (start > 0 && inRun(getChildAt(start - 1), node.pieceContext)) return false
    val run = ArrayList<Pair<NodeView, PlanePiece>>()
    var position = start
    while (position < childCount && inRun(getChildAt(position), node.pieceContext)) {
      val member = getChildAt(position) as NodeView
      for (piece in member.pieces.orEmpty()) run.add(member to piece)
      position++
    }
    run.sortBy { it.second.order }
    var more = false
    for ((member, piece) in run) more = drawNode(canvas, member, piece.path, drawingTime) or more
    return more
  }

  private fun inRun(view: View, context: Int) = view is NodeView && view.pieces != null && view.pieceContext == context

  private fun drawNode(canvas: Canvas, node: NodeView, clip: Path?, drawingTime: Long): Boolean {
    val matrix = node.placedTransform()
    val levels = node.clipPaths
    val mask = node.mask
    if (matrix == null && node.proxies == 0 && clip == null && levels == null && mask == null) return super.drawChild(canvas, node, drawingTime)
    val count = canvas.save()
    if (node.proxies > 0 && !node.clipProxies(canvas, this)) {
      canvas.restoreToCount(count)
      return false
    }
    matrix?.let(canvas::concat)
    val left = node.left.toFloat()
    val top = node.top.toFloat()
    if (clip != null || levels != null || mask != null) {
      canvas.translate(left, top)
      clip?.let(canvas::clipPath)
      levels?.forEach(canvas::clipPath)
      mask?.let { canvas.saveLayer(it.rect, null) }
      canvas.translate(-left, -top)
    }
    val more = super.drawChild(canvas, node, drawingTime)
    if (mask != null) {
      canvas.translate(left, top)
      canvas.drawRect(mask.cover, mask.paint)
    }
    canvas.restoreToCount(count)
    return more
  }

  fun nodes(): List<NodeView> = (firstNode() until childCount).map { getChildAt(it) as NodeView }

  private fun precedes(a: NodeView, b: NodeView) = if (a.paintOrder != b.paintOrder) a.paintOrder < b.paintOrder else a.index < b.index

  private fun firstNode(): Int {
    var position = 0
    while (position < childCount && getChildAt(position) !is NodeView) position++
    return position
  }

  private companion object {
    val PARAMS = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT)
  }
}

internal class PlanePiece(val order: Float, val path: Path?)

internal class NodeMask(bitmap: Bitmap, val rect: RectF) {
  val cover = RectF(rect).apply { inset(-1f, -1f) }
  val paint = Paint(Paint.FILTER_BITMAP_FLAG).apply {
    xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
    shader = BitmapShader(bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
      setLocalMatrix(
        Matrix().apply {
          setTranslate(-1f, -1f)
          postScale(rect.width() / (bitmap.width - 2), rect.height() / (bitmap.height - 2))
          postTranslate(rect.left, rect.top)
        },
      )
    }
  }
}
