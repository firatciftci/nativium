package dev.nativium.ui

import android.animation.ValueAnimator
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.Window
import android.view.WindowManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.PopupWindow
import androidx.activity.ComponentDialog
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.core.widget.NestedScrollView
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.bottomsheet.BottomSheetDragHandleView
import com.google.android.material.color.MaterialColors
import dev.nativium.NativeNode
import dev.nativium.NativeObject
import dev.nativium.NativeSurface
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import com.google.android.material.R as Material

internal class Detent(val height: Double?, val fraction: Double?)

internal class PresentationProps(
  val detents: List<Detent> = emptyList(),
  val selected: Int = -1,
  val fade: Int = 0,
  val grabber: Boolean = true,
  val modal: Boolean = true,
  val dismissible: Boolean = true,
  val backdrop: List<Double> = emptyList(),
  val haptic: Boolean = false,
  val anchor: NativeNode? = null,
  val side: String = "bottom",
  val align: String = "center",
  val sideOffset: Double = 0.0,
  val alignOffset: Double = 0.0,
)

internal abstract class Presentation(
  protected val pane: NativeSurface,
  var props: PresentationProps,
  protected val owner: NativeObject,
  private val onRequest: (String) -> Boolean,
  private val onDismissed: () -> Unit,
) {
  protected val root = pane.page
  private val handler = Handler(Looper.getMainLooper())
  private val themes = arrayOfNulls<Context>(2)
  var closing = false
  var destroyed = false
  private var waiting = true
  private var done = false
  private var placed = -1f
  private var fill = Color.TRANSPARENT
  private val laid = intArrayOf(0, 0)
  val isShown get() = !waiting && !done

  init {
    pane.onEscape = { userDismiss("escape") }
  }

  protected fun theme(dark: Boolean = root.isDark): Context {
    val slot = if (dark) 1 else 0
    return themes[slot]
      ?: ContextThemeWrapper(root.view.context, if (dark) Material.style.Theme_Material3_Dark_NoActionBar else Material.style.Theme_Material3_Light_NoActionBar)
        .also { themes[slot] = it }
  }

  protected fun color(attribute: Int, dark: Boolean = root.isDark): Int = MaterialColors.getColor(theme(dark), attribute, Color.WHITE)

  protected fun px(value: Float): Int = (value * root.density).roundToInt()

  protected fun rounded(radius: Float, color: Int) =
    GradientDrawable().apply {
      cornerRadius = radius * root.density
      setColor(color)
    }

  protected fun softInput(window: Window?) {
    val state =
      if (pane.findFocus() is EditText) {
        WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
      } else {
        WindowManager.LayoutParams.SOFT_INPUT_STATE_UNCHANGED
      }
    @Suppress("DEPRECATION")
    window?.setSoftInputMode(state or WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
  }

  fun userDismiss(reason: String): Boolean = isShown && ask(reason)

  fun ask(reason: String): Boolean {
    if (closing || destroyed) return false
    val allowed = onRequest(reason)
    if (allowed) close()
    return allowed
  }

  private fun dismissed() {
    handler.post { if (!destroyed) onDismissed() }
  }

  protected fun back() =
    object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        ask("escape")
      }
    }

  abstract fun width(): Float

  open fun insets(): FloatArray? = null

  abstract fun show()

  abstract fun hide()

  abstract fun remove()

  open fun resized() {}

  open fun painted(color: Int) {}

  open fun update(next: PresentationProps) {
    props = next
  }

  protected fun place() {
    placed = width()
    pane.layOut(placed, insets())
  }

  open fun relayout() = place()

  open fun frame() {
    if (destroyed) return
    if (width() != placed) relayout()
    if (pane.contentWidth == 0) return
    if (pane.contentWidth != laid[0] || pane.contentHeight != laid[1]) {
      laid[0] = pane.contentWidth
      laid[1] = pane.contentHeight
      resized()
    }
    val color = pane.canvasColor
    if (Color.alpha(color) > 0 && color != fill) {
      fill = color
      painted(fill)
    }
    if (!waiting || closing) return
    waiting = false
    show()
  }

  fun close() {
    if (closing || destroyed) return
    closing = true
    if (waiting) finished() else hide()
  }

  protected fun finished() {
    if (done) return
    done = true
    dismissed()
  }

  fun destroy() {
    if (destroyed) return
    destroyed = true
    pane.onEscape = null
    pane.detach()
    if (!waiting) remove()
    (pane.parent as? ViewGroup)?.removeView(pane)
  }

  companion object {
    const val NO_LIMIT = -1
    const val MAX_SHEET_WIDTH = 640f
    const val SHADE_DURATION = 300L
    const val MAX_CARD_WIDTH = 560f
    const val CARD_MARGIN = 24f
    const val CARD_RADIUS = 28f
    const val POPOVER_MARGIN = 16f
    const val POPOVER_RADIUS = 12f
    const val POPOVER_ELEVATION = 3f
    const val SCRIM = 0.32f
  }
}

internal class Sheet(
  pane: NativeSurface,
  props: PresentationProps,
  owner: NativeObject,
  onRequest: (String) -> Boolean,
  onDismissed: () -> Unit,
  private val onDetent: (Int) -> Unit,
) : Presentation(pane, props, owner, onRequest, onDismissed) {
  override fun painted(color: Int) {
    dialog.findViewById<View>(Material.id.design_bottom_sheet)?.backgroundTintList = ColorStateList.valueOf(color)
  }

  private val dialog =
    object : BottomSheetDialog(root.view.context, sheetTheme(root.view.context, root.isCanvasDark)) {
      override fun cancel() {
        if (closing || ask("outside")) super.cancel() else behavior.state = state(current)
      }
    }
  private val content = LinearLayout(dialog.context).apply { orientation = LinearLayout.VERTICAL }
  private var current = 0
  private val count get() = props.detents.size
  private val isModal get() = props.modal
  private val outside get() = dialog.findViewById<View>(Material.id.touch_outside)
  private var shade: ValueAnimator? = null
  private var grabber: BottomSheetDragHandleView? = null
  private var isDark = root.isCanvasDark

  private fun grab() {
    val view = grabber
    if (props.grabber == (view != null)) return
    if (view != null) {
      content.removeView(view)
      grabber = null
      return
    }
    val made = BottomSheetDragHandleView(dialog.context)
    made.imageTintList = ColorStateList.valueOf(color(Material.attr.colorOnSurfaceVariant, isDark))
    content.addView(made, 0, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    grabber = made
  }

  private fun retheme() {
    if (root.isCanvasDark == isDark) return
    isDark = root.isCanvasDark
    grabber?.imageTintList = ColorStateList.valueOf(color(Material.attr.colorOnSurfaceVariant, isDark))
    val window = dialog.window ?: return
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = !isDark
      isAppearanceLightNavigationBars = !isDark
    }
    ViewCompat.requestApplyInsets(window.decorView)
  }

  private fun shadeColor(): Int {
    if (!isModal) return Color.TRANSPARENT
    val channels = props.backdrop
    val color =
      if (channels.size < 3) {
        Color.TRANSPARENT
      } else {
        Color.argb(
          ((if (channels.size > 3) channels[3] else 1.0) * 255).toInt(),
          channels[0].toInt(),
          channels[1].toInt(),
          channels[2].toInt(),
        )
      }
    return if (count == 0 || current >= props.fade) color else Color.TRANSPARENT
  }

  private fun shade(animated: Boolean) {
    val view = outside ?: return
    val from = (view.background as? ColorDrawable)?.color ?: Color.TRANSPARENT
    val to = shadeColor()
    shade?.cancel()
    if (!animated || root.reducedMotion || from == to) {
      view.setBackgroundColor(to)
      return
    }
    shade =
      ValueAnimator.ofArgb(from, to).apply {
        duration = SHADE_DURATION
        addUpdateListener { view.setBackgroundColor(it.animatedValue as Int) }
        start()
      }
  }

  init {
    grab()
    content.addView(pane, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    dialog.setContentView(content)
    dialog.setCancelable(false)
    pane.requestFocus()
    outside?.apply {
      setOnClickListener { if (isModal) ask("outside") }
      setOnTouchListener { view, event -> !isModal && forward(view, event) }
    }
    dialog.findViewById<View>(Material.id.design_bottom_sheet)?.let { sheet ->
      ViewCompat.replaceAccessibilityAction(sheet, AccessibilityNodeInfoCompat.AccessibilityActionCompat.ACTION_DISMISS, null) { _, _ ->
        props.dismissible && ask("escape")
      }
    }
    dialog.onBackPressedDispatcher.addCallback(back())
    dialog.setOnDismissListener { finished() }
    dialog.behavior.addBottomSheetCallback(
      object : BottomSheetBehavior.BottomSheetCallback() {
        override fun onStateChanged(bottomSheet: View, newState: Int) = settled(newState)

        override fun onSlide(bottomSheet: View, slideOffset: Float) {}
      },
    )
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom
      view.setPadding(0, 0, 0, max(0, ime - bars))
      insets
    }
    current = selected()
    configure()
    place()
  }

  override fun width() = min(root.screenWidth(), MAX_SHEET_WIDTH)

  private fun forward(view: View, event: MotionEvent): Boolean {
    val target = root.view.rootView
    val from = IntArray(2).also(view::getLocationOnScreen)
    val to = IntArray(2).also(target::getLocationOnScreen)
    val copy = MotionEvent.obtain(event)
    copy.offsetLocation((from[0] - to[0]).toFloat(), (from[1] - to[1]).toFloat())
    target.dispatchTouchEvent(copy)
    copy.recycle()
    return true
  }

  override fun insets() = floatArrayOf(0f, 0f, root.safeArea[2], 0f)

  private fun selected(): Int = props.selected.coerceIn(0, max(0, count - 1))

  private fun heights(): List<Int> {
    val screen = root.screenHeight()
    return props.detents.map { detent ->
      val height = detent.height
      when {
        height != null -> px(height.toFloat())
        else -> ((detent.fraction ?: 1.0) * screen).roundToInt()
      }.coerceIn(1, screen)
    }
  }

  private fun configure() {
    val behavior = dialog.behavior
    val heights = heights()
    val screen = root.screenHeight()
    behavior.isHideable = props.dismissible
    behavior.isFitToContents = heights.size < 3
    behavior.skipCollapsed = heights.size < 2
    behavior.maxHeight = if (heights.size in 1..2) heights.last() else NO_LIMIT
    if (heights.size >= 2) behavior.peekHeight = heights.first()
    if (heights.size >= 3) {
      behavior.halfExpandedRatio = (heights[heights.size / 2].toFloat() / screen).coerceIn(0.01f, 0.99f)
      behavior.expandedOffset = max(0, screen - heights.last())
    }
    pane.minimumHeight = heights.lastOrNull() ?: 0
  }

  private fun state(index: Int): Int =
    when {
      count < 2 || index == count - 1 -> BottomSheetBehavior.STATE_EXPANDED
      count >= 3 && index > 0 -> BottomSheetBehavior.STATE_HALF_EXPANDED
      else -> BottomSheetBehavior.STATE_COLLAPSED
    }

  private fun settled(state: Int) {
    if (closing || destroyed || count < 2 || state == state(current)) return
    current =
      when (state) {
        BottomSheetBehavior.STATE_COLLAPSED -> 0
        BottomSheetBehavior.STATE_HALF_EXPANDED -> count / 2
        BottomSheetBehavior.STATE_EXPANDED -> count - 1
        else -> return
      }
    shade(true)
    onDetent(current)
  }

  override fun frame() {
    super.frame()
    retheme()
  }

  override fun update(next: PresentationProps) {
    val isMoved = next.selected != props.selected || next.detents.size != props.detents.size
    super.update(next)
    grab()
    configure()
    if (isMoved) {
      current = selected()
      if (isShown && !closing) dialog.behavior.state = state(current)
    }
    shade(isShown)
  }

  override fun relayout() {
    super.relayout()
    configure()
  }

  override fun show() {
    retheme()
    val window = dialog.window
    window?.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
    shade(false)
    if (root.reducedMotion) window?.setWindowAnimations(0)
    softInput(window)
    dialog.behavior.state = state(current)
    dialog.show()
  }

  override fun hide() {
    val behavior = dialog.behavior
    if (root.reducedMotion || !dialog.isShowing || !pane.isLaidOut || behavior.state == BottomSheetBehavior.STATE_HIDDEN) {
      dialog.dismiss()
      return
    }
    behavior.isHideable = true
    behavior.state = BottomSheetBehavior.STATE_HIDDEN
  }

  override fun remove() {
    dialog.setOnDismissListener(null)
    dialog.window?.setWindowAnimations(0)
    dialog.dismiss()
  }
}

internal class Card(
  pane: NativeSurface,
  props: PresentationProps,
  owner: NativeObject,
  onRequest: (String) -> Boolean,
  onDismissed: () -> Unit,
) : Presentation(pane, props, owner, onRequest, onDismissed) {
  private val dialog =
    object : ComponentDialog(root.view.context, android.R.style.Theme_DeviceDefault_Dialog_NoActionBar) {
      override fun onTouchEvent(event: MotionEvent): Boolean {
        val decor = window?.decorView ?: return super.onTouchEvent(event)
        val action = event.actionMasked
        val isOutside =
          action == MotionEvent.ACTION_OUTSIDE ||
            (action == MotionEvent.ACTION_DOWN && (event.x < 0 || event.y < 0 || event.x > decor.width || event.y > decor.height))
        if (!isOutside) return super.onTouchEvent(event)
        ask("outside")
        return true
      }
    }
  private val card =
    FrameLayout(root.view.context).apply {
      background = rounded(CARD_RADIUS, color(Material.attr.colorSurfaceContainerHigh))
      clipToOutline = true
      val scroller =
        NestedScrollView(root.view.context).apply {
          isFillViewport = true
          addView(pane, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT))
        }
      addView(scroller, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT))
    }

  init {
    dialog.setContentView(card)
    dialog.setCancelable(false)
    dialog.setCanceledOnTouchOutside(false)
    pane.requestFocus()
    dialog.onBackPressedDispatcher.addCallback(back())
    dialog.setOnDismissListener { finished() }
    dialog.window?.apply {
      setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
      setDimAmount(SCRIM)
    }
    place()
  }

  override fun width() = min(root.screenWidth() - 2 * CARD_MARGIN, MAX_CARD_WIDTH)

  override fun painted(color: Int) {
    (card.background as? GradientDrawable)?.setColor(color)
  }

  private fun fit() = dialog.window?.setLayout(px(width()), ViewGroup.LayoutParams.WRAP_CONTENT)

  override fun relayout() {
    super.relayout()
    fit()
  }

  override fun show() {
    fit()
    if (root.reducedMotion) dialog.window?.setWindowAnimations(0)
    softInput(dialog.window)
    dialog.show()
  }

  override fun hide() = dialog.dismiss()

  override fun remove() {
    dialog.setOnDismissListener(null)
    dialog.window?.setWindowAnimations(0)
    dialog.dismiss()
  }
}

internal class Popover(
  pane: NativeSurface,
  props: PresentationProps,
  owner: NativeObject,
  onRequest: (String) -> Boolean,
  onDismissed: () -> Unit,
) : Presentation(pane, props, owner, onRequest, onDismissed) {
  private val surfaceColor = color(Material.attr.colorSurfaceContainer)
  private val frame =
    FrameLayout(root.view.context).apply {
      background = rounded(POPOVER_RADIUS, surfaceColor)
      clipToOutline = true
      addView(pane, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT))
    }
  private val popup =
    object : PopupWindow(frame, ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, true) {
      override fun dismiss() {
        if (closing || destroyed) super.dismiss() else ask("escape")
      }
    }
  private val screen = IntArray(2)
  private val bounds = Rect()
  private var placed = 0 to 0
  private val follow =
    ViewTreeObserver.OnPreDrawListener {
      resized()
      true
    }
  private val target = Rect()

  override fun painted(color: Int) {
    (frame.background as? GradientDrawable)?.setColor(color)
    (popup.background as? GradientDrawable)?.setColor(color)
  }

  init {
    popup.setBackgroundDrawable(rounded(POPOVER_RADIUS, surfaceColor))
    popup.elevation = POPOVER_ELEVATION * root.density
    popup.isOutsideTouchable = true
    popup.isClippingEnabled = false
    popup.setTouchInterceptor { view, event ->
      val action = event.actionMasked
      val isOutside =
        action == MotionEvent.ACTION_OUTSIDE ||
          (action == MotionEvent.ACTION_DOWN && (event.x < 0 || event.y < 0 || event.x >= view.width || event.y >= view.height))
      if (isOutside) ask("outside")
      isOutside
    }
    popup.setOnDismissListener {
      root.view.viewTreeObserver.removeOnPreDrawListener(follow)
      finished()
    }
    place()
  }

  override fun width() = root.screenWidth() - 2 * POPOVER_MARGIN

  private fun anchor(): View? = props.anchor?.let { owner.nativeAnchor(it)?.second }

  override fun show() {
    val anchor = anchor()
    val parent = anchor ?: root.view
    if (root.reducedMotion) popup.animationStyle = 0
    popup.width = pane.contentWidth
    popup.height = pane.contentHeight
    val (x, y) = position(anchor, parent)
    placed = x to y
    popup.showAtLocation(parent, Gravity.TOP or Gravity.START, x, y)
    root.view.viewTreeObserver.addOnPreDrawListener(follow)
    if (props.haptic) parent.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
  }

  override fun resized() {
    if (!popup.isShowing) return
    val position = position(anchor(), anchor() ?: root.view)
    if (position == placed && popup.width == pane.contentWidth && popup.height == pane.contentHeight) return
    placed = position
    popup.update(position.first, position.second, pane.contentWidth, pane.contentHeight)
  }

  override fun update(next: PresentationProps) {
    super.update(next)
    resized()
  }

  override fun relayout() {
    super.relayout()
    resized()
  }

  private fun position(anchor: View?, parent: View): Pair<Int, Int> {
    val decor = root.view.rootView
    decor.getLocationOnScreen(screen)
    val insets = root.safeArea
    val margin = px(POPOVER_MARGIN)
    bounds.set(
      screen[0] + px(insets[3]) + margin,
      screen[1] + px(insets[0]) + margin,
      screen[0] + decor.width - px(insets[1]) - margin,
      screen[1] + decor.height - px(insets[2]) - margin,
    )
    if (anchor == null) {
      target.set(bounds.centerX(), bounds.centerY(), bounds.centerX(), bounds.centerY())
    } else {
      anchor.getLocationOnScreen(screen)
      target.set(screen[0], screen[1], screen[0] + anchor.width, screen[1] + anchor.height)
    }
    val width = pane.contentWidth
    val height = pane.contentHeight
    val gap = px(props.sideOffset.toFloat())
    val shift = px(props.alignOffset.toFloat())
    fun along(start: Int, length: Int, size: Int) =
      when (props.align) {
        "start" -> start + shift
        "end" -> start + length - size - shift
        else -> start + (length - size) / 2 + shift
      }
    val side =
      when (val wanted = props.side) {
        "top" -> if (target.top - gap - height < bounds.top && target.bottom + gap + height <= bounds.bottom) "bottom" else wanted
        "left" -> if (target.left - gap - width < bounds.left && target.right + gap + width <= bounds.right) "right" else wanted
        "right" -> if (target.right + gap + width > bounds.right && target.left - gap - width >= bounds.left) "left" else wanted
        else -> if (target.bottom + gap + height > bounds.bottom && target.top - gap - height >= bounds.top) "top" else "bottom"
      }
    val x =
      when (side) {
        "left" -> target.left - gap - width
        "right" -> target.right + gap
        else -> along(target.left, target.width(), width)
      }
    val y =
      when (side) {
        "top" -> target.top - gap - height
        "bottom" -> target.bottom + gap
        else -> along(target.top, target.height(), height)
      }
    parent.rootView.getLocationOnScreen(screen)
    return (x.coerceAtMost(bounds.right - width).coerceAtLeast(bounds.left) - screen[0]) to
      (y.coerceAtMost(bounds.bottom - height).coerceAtLeast(bounds.top) - screen[1])
  }

  override fun hide() = popup.dismiss()

  override fun remove() {
    root.view.viewTreeObserver.removeOnPreDrawListener(follow)
    popup.setOnDismissListener(null)
    popup.dismiss()
  }
}

private fun sheetTheme(context: Context, isDark: Boolean): Int =
  context.resources.getIdentifier(if (isDark) "Nativium.Sheet.Dark" else "Nativium.Sheet", "style", context.packageName)
