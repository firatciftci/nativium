package dev.nativium

import android.annotation.SuppressLint
import android.view.ViewGroup
import kotlin.math.abs

@SuppressLint("ViewConstructor")
public class NativeSurface internal constructor(private val root: NativiumView, private val surface: Int) :
  ViewGroup(root.context) {
  internal val pane = Pane(root.context, surface, root)
  private var laidWidth = -1
  public var onResize: (() -> Unit)? = null

  init {
    clipChildren = false
    addView(pane)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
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
