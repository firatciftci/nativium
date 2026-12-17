package dev.nativium

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.view.MotionEvent
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeProvider
import kotlin.math.abs
import kotlin.math.max

@SuppressLint("ViewConstructor")
public class NativeSurface internal constructor(private val root: NativiumView, private val surface: Int) :
  ViewGroup(root.context) {
  internal val pane = Pane(root.context, surface, root)
  public val page: NativePage get() = root
  private var laidWidth = -1
  private var isLaidOut = false
  public var onResize: (() -> Unit)? = null
  public var onEscape: (() -> Boolean)? = null

  public val contentWidth: Int get() = pane.contentWidth

  public val contentHeight: Int get() = pane.contentHeight

  public val canvasColor: Int get() = root.nodeView(surface)?.fillColor ?: Color.TRANSPARENT

  init {
    clipChildren = false
    addView(pane)
  }

  public fun layOut(width: Float, insets: FloatArray? = null) {
    isLaidOut = true
    root.setSurface(surface, width, insets)
    root.requestFrame()
  }

  public fun detach() {
    isLaidOut = false
    laidWidth = -1
    root.setSurface(surface, -1f, null)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    if (isLaidOut) {
      pane.floor = minimumHeight
      pane.measure(
        MeasureSpec.makeMeasureSpec(pane.contentWidth, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED),
      )
      setMeasuredDimension(pane.measuredWidth, pane.measuredHeight)
      return
    }
    val width = MeasureSpec.getSize(widthMeasureSpec)
    if (MeasureSpec.getMode(widthMeasureSpec) != MeasureSpec.UNSPECIFIED && abs(width - laidWidth) > 0) {
      laidWidth = width
      root.setSurface(surface, width / root.density, null)
      root.requestFrame()
    }
    pane.measure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
    setMeasuredDimension(width, resolveSize(pane.contentHeight, heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    pane.layout(0, 0, pane.measuredWidth, pane.measuredHeight)
  }

  internal fun rendered() {
    val node = root.nodeView(surface) ?: return
    if (pane.resize(node.frameRight - node.frameLeft, node.frameBottom - node.frameTop)) onResize?.invoke()
  }
}

@SuppressLint("ViewConstructor")
internal class Pane(context: Context, private val surface: Int, private val root: NativiumView) : NodeGroup(context) {
  var contentWidth = 0
    private set
  var contentHeight = 0
    private set
  var floor = 0
    set(value) {
      if (field == value) return
      field = value
      requestLayout()
    }

  init {
    clipChildren = false
    isFocusable = true
    isFocusableInTouchMode = true
  }

  fun resize(width: Int, height: Int): Boolean {
    if (width == contentWidth && height == contentHeight) return false
    contentWidth = width
    contentHeight = height
    requestLayout()
    return true
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(contentWidth, max(contentHeight, floor))
    for (child in nodes()) child.measureFrame()
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    for (child in nodes()) child.layoutFrame()
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun dispatchTouchEvent(event: MotionEvent): Boolean =
    root.resized(event, surface) || root.track(this, event, surface) { super.dispatchTouchEvent(it) }

  override fun getAccessibilityNodeProvider(): AccessibilityNodeProvider? = root.accessibility.provider(surface, this)

  override fun dispatchHoverEvent(event: MotionEvent): Boolean =
    root.accessibility.hover(surface, this, event) || super.dispatchHoverEvent(event)

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    viewTreeObserver.addOnGlobalFocusChangeListener(root.focusListener)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnGlobalFocusChangeListener(root.focusListener)
    super.onDetachedFromWindow()
  }
}
