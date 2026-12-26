package dev.nativium

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.PointF
import android.graphics.Rect
import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.accessibility.AccessibilityEvent
import android.widget.HorizontalScrollView
import android.widget.OverScroller
import android.widget.ScrollView
import androidx.core.graphics.component1
import androidx.core.graphics.component2
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sign

internal const val TOUCH_AUTO = 63
internal var isRevealing = false

private fun View.allowsPan(event: MotionEvent, horizontal: Boolean): Boolean {
  var current = parent
  while (current != null) {
    if (current is NativiumView) return current.allowsPan(event, horizontal)
    current = current.parent
  }
  return true
}

private fun View.flingDistance(start: Int, velocity: Int): Int {
  val scroller = OverScroller(context)
  scroller.fling(0, start, 0, velocity, 0, 0, Int.MIN_VALUE / 2, Int.MAX_VALUE / 2)
  return scroller.finalY - start
}

private class Horizontal(context: Context) : HorizontalScrollView(context) {
  var barsUntil = 0L
  var stretchedUntil = 0L
  private val isLocked get() = (parent as? ScrollBox)?.isLocked == true

  override fun onGenericMotionEvent(event: MotionEvent): Boolean = !isLocked && super.onGenericMotionEvent(event)

  override fun executeKeyEvent(event: KeyEvent): Boolean = !isLocked && super.executeKeyEvent(event)

  override fun sendAccessibilityEventUnchecked(event: AccessibilityEvent) = Unit

  override fun onOverScrolled(scrollX: Int, scrollY: Int, clampedX: Boolean, clampedY: Boolean) {
    if (clampedX) stretchedUntil = SystemClock.uptimeMillis() + 1000L
    super.onOverScrolled(scrollX, scrollY, clampedX, clampedY)
  }

  override fun awakenScrollBars(startDelay: Int, invalidate: Boolean): Boolean =
    super.awakenScrollBars(startDelay, invalidate).also { if (it) barsUntil = SystemClock.uptimeMillis() + startDelay + scrollBarFadeDuration }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean =
    !isLocked && allowsPan(event, true) && (canScrollHorizontally(1) || canScrollHorizontally(-1)) && super.onInterceptTouchEvent(event)

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean = isLocked || !allowsPan(event, true) || super.onTouchEvent(event)

  override fun computeScrollDeltaToGetChildRectOnScreen(rect: Rect): Int =
    if (isRevealing) super.computeScrollDeltaToGetChildRectOnScreen(rect) else 0

  override fun fling(velocityX: Int) {
    val box = parent as? ScrollBox
    val distance = flingDistance(scrollX, velocityX)
    if (box?.snap(distance, 0) == true) return
    box?.flung(distance, 0)
    val focusability = descendantFocusability
    descendantFocusability = FOCUS_BLOCK_DESCENDANTS
    super.fling(velocityX)
    descendantFocusability = focusability
  }
}

@SuppressLint("ViewConstructor")
internal class ScrollBox(context: Context, var nodeId: Int, private val onScroll: (ScrollBox) -> Unit) :
  ScrollView(context) {
  inner class Content(context: Context) : NodeGroup(context) {
    var contentWidth = 0
    var contentHeight = 0

    init {
      clipChildren = false
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
      setMeasuredDimension(contentWidth, contentHeight)
      for (index in 0 until childCount) (getChildAt(index) as? NodeView)?.measureFrame()
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
      for (index in 0 until childCount) (getChildAt(index) as? NodeView)?.layoutFrame()
    }
  }

  override fun sendAccessibilityEventUnchecked(event: AccessibilityEvent) = Unit

  private var barsUntil = 0L

  override fun awakenScrollBars(startDelay: Int, invalidate: Boolean): Boolean =
    super.awakenScrollBars(startDelay, invalidate).also { if (it) barsUntil = SystemClock.uptimeMillis() + startDelay + scrollBarFadeDuration }

  private var stretchedUntil = 0L

  override fun onOverScrolled(scrollX: Int, scrollY: Int, clampedX: Boolean, clampedY: Boolean) {
    if (clampedY) stretchedUntil = SystemClock.uptimeMillis() + RELEASE_STRETCH
    super.onOverScrolled(scrollX, scrollY, clampedX, clampedY)
  }

  fun overlaysContent(): Boolean {
    val now = SystemClock.uptimeMillis()
    return now < barsUntil || now < stretchedUntil || now < horizontal.barsUntil || now < horizontal.stretchedUntil
  }

  private val horizontal = Horizontal(context)
  val content = Content(context)
  var reportedX = 0f
  var reportedY = 0f
  private var exactX = Float.NaN
  private var exactY = Float.NaN
  var isTouchable = true
  var isLocked = false
  private var silent = false

  init {
    isFillViewport = false
    isNestedScrollingEnabled = true
    horizontal.isNestedScrollingEnabled = true
    horizontal.clipChildren = false
    horizontal.addView(content, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
    addView(horizontal, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    setOnScrollChangeListener { _, _, _, _, _ -> if (!silent) onScroll(this) }
    horizontal.setOnScrollChangeListener { _, _, _, _, _ -> if (!silent) onScroll(this) }
  }

  fun scrollbars(axes: Int) {
    val shown = axes and NO_SCROLLBARS == 0
    isVerticalScrollBarEnabled = shown
    horizontal.isHorizontalScrollBarEnabled = shown
  }

  fun overscroll(x: Int, y: Int) {
    overScrollMode = if (y == NONE) OVER_SCROLL_NEVER else OVER_SCROLL_IF_CONTENT_SCROLLS
    horizontal.overScrollMode = if (x == NONE) OVER_SCROLL_NEVER else OVER_SCROLL_IF_CONTENT_SCROLLS
    isNestedScrollingEnabled = y == AUTO
    horizontal.isNestedScrollingEnabled = x == AUTO
  }

  private var originX = 0
  private var originY = 0
  val offsetX get() = horizontal.scrollX - originX
  val offsetY get() = scrollY - originY

  fun place(
    left: Int,
    top: Int,
    right: Int,
    bottom: Int,
    contentWidth: Int,
    contentHeight: Int,
    originX: Int,
    originY: Int,
  ) {
    if (content.contentWidth != contentWidth || content.contentHeight != contentHeight) {
      content.contentWidth = contentWidth
      content.contentHeight = contentHeight
      content.requestLayout()
    }
    measure(
      MeasureSpec.makeMeasureSpec(right - left, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(bottom - top, MeasureSpec.EXACTLY),
    )
    layout(left, top, right, bottom)
    if (originX == this.originX && originY == this.originY) return
    val x = offsetX
    val y = offsetY
    this.originX = originX
    this.originY = originY
    content.scrollTo(-originX, -originY)
    restore(x, y)
  }

  fun scrollToExact(x: Float, y: Float, density: Float) {
    exactX = x
    exactY = y
    scrollToOffset((x * density).roundToInt(), (y * density).roundToInt())
  }

  fun cssX(density: Float): Float =
    if (!exactX.isNaN() && (exactX * density).roundToInt() == offsetX) exactX else offsetX / density

  fun cssY(density: Float): Float =
    if (!exactY.isNaN() && (exactY * density).roundToInt() == offsetY) exactY else offsetY / density

  fun scrollToOffset(x: Int, y: Int) {
    horizontal.scrollTo(x + originX, 0)
    scrollTo(0, y + originY)
  }

  fun restore(x: Int, y: Int) {
    silent = true
    try {
      scrollToOffset(x, y)
    } finally {
      silent = false
    }
  }

  fun advance() {
    computeScroll()
    horizontal.computeScroll()
  }

  fun restoreExact(x: Float, y: Float, density: Float) {
    exactX = x
    exactY = y
    restore((x * density).roundToInt(), (y * density).roundToInt())
  }

  private var kept: PointF? = null

  fun keep(density: Float) {
    kept = PointF(cssX(density), cssY(density))
    silent = true
    repeat(2) {
      horizontal.smoothScrollBy(0, 0)
      smoothScrollBy(0, 0)
    }
  }

  fun returnToKept(density: Float) {
    val (x, y) = kept ?: return
    kept = null
    restoreExact(x, y, density)
    settleX = offsetX
    settleY = offsetY
    slack = 1
  }

  private var dragX = 0
  private var dragY = 0
  private var isFlung = false
  private var isDragging = false
  var settleX = 0
  var settleY = 0
  private var slack = 1

  val isSettled: Boolean
    get() =
      !isDragging &&
        (abs(offsetX - settleX) <= slack || !horizontal.canScrollHorizontally((settleX - offsetX).sign)) &&
        (abs(offsetY - settleY) <= slack || !canScrollVertically((settleY - offsetY).sign))

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      dragX = offsetX
      dragY = offsetY
      isFlung = false
      isDragging = true
    }
    val isEnd = event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL
    if (isEnd) {
      isDragging = false
      slack = 1
      settleX = offsetX
      settleY = offsetY
    }
    val isHandled = isTouchable && super.dispatchTouchEvent(event)
    if (isEnd && !isFlung && (offsetX != dragX || offsetY != dragY)) snap(0, 0)
    return isHandled
  }

  override fun fling(velocityY: Int) {
    val distance = flingDistance(scrollY, velocityY)
    if (snap(0, distance)) return
    flung(0, distance)
    super.fling(velocityY)
  }

  fun flung(dx: Int, dy: Int) {
    isFlung = true
    settleX += dx
    settleY += dy
  }

  fun snap(dx: Int, dy: Int): Boolean {
    isFlung = true
    var current = parent
    while (current != null && current !is NativiumView) current = current.parent
    val target = current?.snap(this, dx, dy) ?: return false
    settleX = target[0]
    settleY = target[1]
    slack = 0
    horizontal.smoothScrollTo(target[0] + originX, 0)
    smoothScrollTo(0, target[1] + originY)
    return true
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean = !isLocked && allowsPan(event, false) && super.onInterceptTouchEvent(event)

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean = isLocked || !allowsPan(event, false) || super.onTouchEvent(event)

  override fun onStartNestedScroll(child: View, target: View, axes: Int): Boolean = !isLocked && super.onStartNestedScroll(child, target, axes)

  override fun onGenericMotionEvent(event: MotionEvent): Boolean = !isLocked && super.onGenericMotionEvent(event)

  override fun executeKeyEvent(event: KeyEvent): Boolean = !isLocked && super.executeKeyEvent(event)

  override fun dispatchDraw(canvas: Canvas) {
    canvas.save()
    canvas.clipRect(scrollX, scrollY, scrollX + width, scrollY + height)
    super.dispatchDraw(canvas)
    canvas.restore()
  }

  override fun computeScrollDeltaToGetChildRectOnScreen(rect: Rect): Int {
    if (!isRevealing || childCount == 0) return 0
    val visibleTop = scrollY
    val visibleBottom = scrollY + height - paddingBottom
    val delta =
      when {
        rect.bottom > visibleBottom && rect.top > visibleTop -> min(rect.bottom - visibleBottom, rect.top - visibleTop)
        rect.top < visibleTop && rect.bottom < visibleBottom -> -min(visibleTop - rect.top, visibleBottom - rect.bottom)
        else -> 0
      }
    val range = max(0, getChildAt(0).height - (height - paddingTop - paddingBottom))
    return delta.coerceIn(-scrollY, max(0, range - scrollY))
  }

  private companion object {
    const val AUTO = 0
    const val NONE = 2
    const val NO_SCROLLBARS = 4
    const val RELEASE_STRETCH = 1000L
  }
}
