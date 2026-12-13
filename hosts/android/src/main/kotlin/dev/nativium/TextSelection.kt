package dev.nativium

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.MotionEvent
import android.view.View
import dev.nativium.specs.HandleDrag
import dev.nativium.specs.SelectionCaret
import dev.nativium.specs.SelectionView
import kotlin.math.roundToInt

private const val DEFAULT_HIGHLIGHT = 0x6633B5E5
private const val BLINK = 500L

private fun cssColor(css: String?): Int? {
  if (css == null) return null
  val parts = Regex("[0-9.]+").findAll(css).map { it.value.toDouble() }.toList()
  if (parts.size < 3) return null
  val alpha = ((if (parts.size > 3) parts[3] else 1.0) * 255).roundToInt()
  return (alpha shl 24) or (parts[0].roundToInt() shl 16) or (parts[1].roundToInt() shl 8) or parts[2].roundToInt()
}

private class Piece(val bounds: RectF, val background: Int, val color: Int, val fragment: Int, val left: Float, val top: Float)

@SuppressLint("ViewConstructor")
internal class TextSelectionOverlay(
  context: Context,
  private val fragment: (Int) -> NodeView?,
  private val module: () -> EditorHost?,
  private val sync: () -> Unit,
) : View(context) {
  private val density = resources.displayMetrics.density
  private val paint = Paint()
  private val drawables: List<Drawable?> =
    context.obtainStyledAttributes(intArrayOf(android.R.attr.textSelectHandleLeft, android.R.attr.textSelectHandleRight))
      .let { attributes -> listOf(attributes.getDrawable(0), attributes.getDrawable(1)).also { attributes.recycle() } }
  private var pieces: List<Piece> = emptyList()
  private var handles: List<Rect> = emptyList()
  private var area = RectF()
  private var text = ""
  private var items: List<String> = emptyList()
  private var mode: ActionMode? = null
  private var isClosing = false
  private var dragging: String? = null
  private var caret: RectF? = null
  private var caretColor = Color.BLACK
  private var isCaretShown = true
  private val blink =
    object : Runnable {
      override fun run() {
        isCaretShown = !isCaretShown
        invalidate()
        postDelayed(this, BLINK)
      }
    }

  init {
    setWillNotDraw(false)
  }

  fun handleAt(x: Float, y: Float): String? {
    for ((index, bounds) in handles.withIndex().reversed()) {
      if (bounds.contains(x.toInt(), y.toInt())) return if (index == 0) "start" else "end"
    }
    return null
  }

  fun update(state: SelectionView?) {
    area = RectF()
    pieces = (state?.pieces ?: emptyList()).map { piece ->
      val x = piece.x.toFloat()
      val y = piece.y.toFloat()
      val bounds = RectF(x * density, y * density, (x + piece.width.toFloat()) * density, (y + piece.height.toFloat()) * density)
      area.union(bounds)
      Piece(
        bounds,
        cssColor(piece.background) ?: DEFAULT_HIGHLIGHT,
        cssColor(piece.color) ?: Color.BLACK,
        piece.fragment.toInt(),
        piece.left.toFloat() * density,
        piece.top.toFloat() * density,
      )
    }
    handles = (state?.handles ?: emptyList()).withIndex().mapNotNull { (index, point) ->
      if (point.size < 3) return@mapNotNull null
      val drawable = drawables.getOrNull(index) ?: return@mapNotNull null
      val x = point[0].toFloat() * density
      val bottom = (point[1] + point[2]).toFloat() * density
      val width = drawable.intrinsicWidth
      val left = (x - if (index == 0) width * 3 / 4f else width / 4f).toInt()
      Rect(left, bottom.toInt(), left + width, bottom.toInt() + drawable.intrinsicHeight)
    }
    for (handle in handles) area.bottom = maxOf(area.bottom, handle.bottom.toFloat())
    placeCaret(state?.caret)
    text = state?.text ?: ""
    val next = state?.menu ?: emptyList()
    when {
      next.isEmpty() -> close()
      mode == null || next != items -> {
        items = next
        close()
        mode = startActionMode(callback, ActionMode.TYPE_FLOATING)
      }
      else -> mode?.invalidateContentRect()
    }
    items = next
    invalidate()
  }

  private fun placeCaret(shown: SelectionCaret?) {
    val values = shown?.rect
    val next =
      if (values == null || values.size < 4) null
      else {
        val x = values[0].toFloat() * density
        val y = values[1].toFloat() * density
        RectF(x - density, y, x + density, y + values[3].toFloat() * density)
      }
    caretColor = cssColor(shown?.color) ?: Color.BLACK
    if (next == caret) return
    caret = next
    removeCallbacks(blink)
    isCaretShown = true
    if (next != null) postDelayed(blink, BLINK)
  }

  override fun onDetachedFromWindow() {
    removeCallbacks(blink)
    super.onDetachedFromWindow()
  }

  private fun close() {
    isClosing = true
    mode?.finish()
    mode = null
    isClosing = false
  }

  override fun onDraw(canvas: Canvas) {
    for (piece in pieces) {
      paint.color = piece.background
      canvas.drawRect(piece.bounds, paint)
      val node = fragment(piece.fragment) ?: continue
      val saved = canvas.save()
      canvas.clipRect(piece.bounds)
      canvas.translate(piece.left, piece.top)
      node.drawSelectedText(canvas, piece.color)
      canvas.restoreToCount(saved)
    }
    caret?.takeIf { isCaretShown }?.let { bounds ->
      paint.color = caretColor
      canvas.drawRect(bounds, paint)
    }
    for ((index, bounds) in handles.withIndex()) {
      val drawable = drawables[index] ?: continue
      drawable.bounds = bounds
      drawable.draw(canvas)
    }
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    val handle = if (event.actionMasked == MotionEvent.ACTION_DOWN) handleAt(event.x, event.y) else dragging
    handle ?: return false
    val phase = when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> "begin"
      MotionEvent.ACTION_MOVE -> "move"
      else -> "end"
    }
    dragging = if (phase == "end") null else handle
    module()?.emitDrag(HandleDrag(handle, (event.x / density).toDouble(), (event.y / density).toDouble(), phase))
    sync()
    return true
  }

  private val callback = object : ActionMode.Callback2() {
    override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean {
      for ((order, item) in items.withIndex()) {
        when (item) {
          "copy" -> menu.add(Menu.NONE, android.R.id.copy, order, android.R.string.copy)
          "share" -> menu.add(Menu.NONE, android.R.id.shareText, order, shareTitle())
          "selectAll" -> menu.add(Menu.NONE, android.R.id.selectAll, order, android.R.string.selectAll)
        }
      }
      return true
    }

    override fun onPrepareActionMode(mode: ActionMode, menu: Menu): Boolean = false

    override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean {
      when (item.itemId) {
        android.R.id.copy -> action("copy")
        android.R.id.selectAll -> action("selectAll")
        android.R.id.shareText -> share()
        else -> return false
      }
      return true
    }

    override fun onDestroyActionMode(mode: ActionMode) {
      if (isClosing) return
      this@TextSelectionOverlay.mode = null
      module()?.emitDismiss()
      sync()
    }

    override fun onGetContentRect(mode: ActionMode, view: View, outRect: Rect) {
      area.roundOut(outRect)
    }
  }

  private fun action(name: String) {
    module()?.emitAction(name)
    sync()
  }

  private fun shareTitle(): CharSequence {
    val id = resources.getIdentifier("share", "string", "android")
    return if (id == 0) "Share" else resources.getText(id)
  }

  private fun share() {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
    context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }
}
