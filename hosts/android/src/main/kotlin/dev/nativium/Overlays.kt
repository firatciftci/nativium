package dev.nativium

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.animation.ValueAnimator
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.TabStopSpan
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MenuItem
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeProvider
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.Window
import android.view.WindowManager
import android.view.accessibility.AccessibilityManager
import android.widget.ArrayAdapter
import android.widget.CheckedTextView
import android.widget.FrameLayout
import android.widget.ListPopupWindow
import android.widget.ListView
import android.widget.TextView
import android.widget.LinearLayout
import android.widget.PopupWindow
import androidx.activity.ComponentDialog
import androidx.appcompat.widget.PopupMenu
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.widget.NestedScrollView
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.bottomsheet.BottomSheetDragHandleView
import com.google.android.material.color.MaterialColors
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import com.google.android.material.R as Material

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

internal class Overlays(private val root: NativiumView) {
  private val handler = Handler(Looper.getMainLooper())
  private val overlays = LinkedHashMap<Int, Overlay>()
  private val panes = HashMap<Int, Pane>()
  private val contexts = HashMap<Int, Menu>()
  private val themes = arrayOfNulls<Context>(2)
  private var armed: Menu? = null
  private val point = IntArray(2)
  private val longPress = Runnable { longPressed() }

  val isEmpty get() = overlays.isEmpty()

  fun pane(surface: Int): Pane? = panes[surface]

  fun dismiss(surface: Int): Boolean =
    overlays.values.firstOrNull { (it as? Surfaced)?.surface == surface }?.userDismiss("escape") ?: false

  fun call(handle: Int, name: String, method: String, json: String): String {
    if (method == "has") return (name in KINDS).toString()
    val props = if (json.isEmpty()) JSONObject() else JSONObject(json)
    if (method == "create") {
      overlays.remove(handle)?.destroy()
      val created =
        when (name) {
          "sheet" -> Sheet(handle, props)
          "dialog", "alert" -> Card(handle, props)
          "popover" -> Popover(handle, props)
          "menu" -> if (text(props, "mode") == "picker") Picker(handle, props) else Menu(handle, props)
          else -> return ""
        }
      overlays[handle] = created
      handler.post(created::rendered)
      return ""
    }
    val overlay = overlays[handle] ?: return ""
    when (method) {
      "update" -> overlay.update(props)
      "present" -> overlay.present(props)
      "dismiss" -> overlay.close()
      "destroy" -> {
        overlays.remove(handle)
        overlay.destroy()
      }
      "user-dismiss" -> return overlay.userDismiss(text(props, "reason") ?: "outside").toString()
      "user-select" -> (overlay as? Menu)?.pick(props) ?: (overlay as? Picker)?.pick(props)
      "user-open" -> (overlay as? Menu)?.open(null)
    }
    return ""
  }

  fun rendered() {
    for (overlay in overlays.values.toList()) overlay.rendered()
  }

  fun relayout() {
    for (overlay in overlays.values.toList()) overlay.relayout()
  }

  fun destroy() {
    disarm()
    val all = overlays.values.toList()
    overlays.clear()
    for (overlay in all) overlay.destroy()
  }

  fun arm(view: View, hit: Int, event: MotionEvent) {
    if (contexts.isEmpty() || hit == NodeView.NONE) return
    var id = hit
    var menu: Menu? = null
    while (id != NodeView.NONE && menu == null) {
      menu = contexts[id]
      id = root.nodeView(id)?.parentId ?: NodeView.NONE
    }
    if (menu == null) return
    view.getLocationInWindow(point)
    point[0] += event.x.roundToInt()
    point[1] += event.y.roundToInt()
    armed = menu
    if (view !== root) handler.postDelayed(longPress, ViewConfiguration.getLongPressTimeout().toLong())
  }

  fun disarm() {
    if (armed == null) return
    armed = null
    handler.removeCallbacks(longPress)
  }

  fun longPressed(): Boolean {
    val menu = armed ?: return false
    armed = null
    handler.removeCallbacks(longPress)
    root.cancelPress()
    menu.open(point.copyOf())
    return true
  }

  private fun send(handle: Int, type: String, detail: JSONObject? = null): String =
    root.nativeEvent(handle, type, detail?.toString() ?: "")

  private fun theme(dark: Boolean = root.isDark): Context {
    val slot = if (dark) 1 else 0
    return themes[slot]
      ?: ContextThemeWrapper(root.context, if (dark) Material.style.Theme_Material3_Dark_NoActionBar else Material.style.Theme_Material3_Light_NoActionBar)
        .also { themes[slot] = it }
  }

  private fun color(attribute: Int, dark: Boolean = root.isDark): Int = MaterialColors.getColor(theme(dark), attribute, Color.WHITE)

  private fun px(value: Float): Int = (value * root.density).roundToInt()

  private fun rounded(radius: Float, color: Int) =
    GradientDrawable().apply {
      cornerRadius = radius * root.density
      setColor(color)
    }

  private fun softInput(window: Window?, pane: Pane) {
    val state =
      if (pane.findFocus() is TextField) {
        WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
      } else {
        WindowManager.LayoutParams.SOFT_INPUT_STATE_UNCHANGED
      }
    @Suppress("DEPRECATION")
    window?.setSoftInputMode(state or WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
  }

  private abstract inner class Overlay(val handle: Int, val props: JSONObject) {
    var closing = false
    var destroyed = false
    abstract val isShown: Boolean

    open fun update(changes: JSONObject) = merge(changes)

    open fun present(changes: JSONObject) {}

    open fun rendered() {}

    open fun relayout() {}

    abstract fun close()

    open fun destroy() {
      destroyed = true
    }

    fun userDismiss(reason: String): Boolean = isShown && ask(reason)

    fun ask(reason: String): Boolean {
      if (closing || destroyed) return false
      val allowed = send(handle, "dismiss-request", JSONObject().put("reason", reason)) != "false"
      if (allowed) close()
      return allowed
    }

    fun dismissed() {
      handler.post { if (!destroyed) send(handle, "dismissed") }
    }

    fun merge(changes: JSONObject) {
      for (key in changes.keys()) props.put(key, changes.get(key))
    }

    fun back() =
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          ask("escape")
        }
      }
  }

  private abstract inner class Surfaced(handle: Int, props: JSONObject) : Overlay(handle, props) {
    val surface = props.optInt("surface", NodeView.NONE)
    val pane = Pane(root.context, surface, root)
    private var waiting = true
    private var done = false
    override val isShown get() = !waiting && !done

    init {
      panes[surface] = pane
    }

    abstract fun width(): Float

    open fun insets(): FloatArray? = null

    abstract fun show()

    abstract fun hide()

    abstract fun remove()

    open fun resized() {}

    open fun painted(color: Int) {}

    private var fill = Color.TRANSPARENT

    fun place() = root.setSurface(surface, width(), insets())

    override fun relayout() = place()

    override fun rendered() {
      if (destroyed) return
      val node = root.nodeView(surface) ?: return
      if (pane.resize(node.frameRight - node.frameLeft, node.frameBottom - node.frameTop)) resized()
      if (Color.alpha(node.fillColor) > 0 && node.fillColor != fill) {
        fill = node.fillColor
        painted(fill)
      }
      if (!waiting || closing) return
      waiting = false
      show()
    }

    override fun close() {
      if (closing || destroyed) return
      closing = true
      if (waiting) finished() else hide()
    }

    fun finished() {
      if (done) return
      done = true
      dismissed()
    }

    override fun destroy() {
      if (destroyed) return
      destroyed = true
      root.setSurface(surface, -1f, null)
      if (!waiting) remove()
      if (panes[surface] === pane) panes.remove(surface)
    }
  }

  private inner class Sheet(handle: Int, props: JSONObject) : Surfaced(handle, props) {
    override fun painted(color: Int) {
      dialog.findViewById<View>(Material.id.design_bottom_sheet)?.backgroundTintList = ColorStateList.valueOf(color)
    }

    private val dialog =
      object : BottomSheetDialog(root.context, if (root.isCanvasDark) R.style.Nativium_Sheet_Dark else R.style.Nativium_Sheet) {
        override fun cancel() {
          if (closing || ask("outside")) super.cancel() else behavior.state = state(current)
        }
      }
    private val content = LinearLayout(dialog.context).apply { orientation = LinearLayout.VERTICAL }
    private var current = 0
    private val count get() = props.optJSONArray("detents")?.length() ?: 0
    private val isModal get() = props.optBoolean("modal", true)
    private val outside get() = dialog.findViewById<View>(Material.id.touch_outside)
    private var shade: ValueAnimator? = null
    private var grabber: BottomSheetDragHandleView? = null
    private var isDark = root.isCanvasDark

    private fun grab() {
      val view = grabber
      if (props.optBoolean("grabber", true) == (view != null)) return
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
      val channels = props.optJSONArray("backdrop")
      val color =
        if (channels == null || channels.length() < 3) {
          Color.TRANSPARENT
        } else {
          Color.argb(
            ((if (channels.length() > 3) channels.optDouble(3, 1.0) else 1.0) * 255).toInt(),
            channels.optInt(0),
            channels.optInt(1),
            channels.optInt(2),
          )
        }
      return if (count == 0 || current >= props.optInt("fade", 0)) color else Color.TRANSPARENT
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
          props.optBoolean("dismissible", true) && ask("escape")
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
      val target = root.rootView
      val from = IntArray(2).also(view::getLocationOnScreen)
      val to = IntArray(2).also(target::getLocationOnScreen)
      val copy = MotionEvent.obtain(event)
      copy.offsetLocation((from[0] - to[0]).toFloat(), (from[1] - to[1]).toFloat())
      target.dispatchTouchEvent(copy)
      copy.recycle()
      return true
    }

    override fun insets() = floatArrayOf(0f, 0f, root.safeArea[2], 0f)

    private fun selected(): Int = props.optInt("selected", -1).coerceIn(0, max(0, count - 1))

    private fun heights(): List<Int> {
      val detents = props.optJSONArray("detents") ?: return emptyList()
      val screen = root.screenHeight()
      return (0 until detents.length()).map { index ->
        val detent = detents.optJSONObject(index)
        when {
          detent == null -> screen
          detent.has("height") -> px(detent.optDouble("height").toFloat())
          else -> (detent.optDouble("fraction", 1.0) * screen).roundToInt()
        }.coerceIn(1, screen)
      }
    }

    private fun configure() {
      val behavior = dialog.behavior
      val heights = heights()
      val screen = root.screenHeight()
      behavior.isHideable = props.optBoolean("dismissible", true)
      behavior.isFitToContents = heights.size < 3
      behavior.skipCollapsed = heights.size < 2
      behavior.maxHeight = if (heights.size in 1..2) heights.last() else NO_LIMIT
      if (heights.size >= 2) behavior.peekHeight = heights.first()
      if (heights.size >= 3) {
        behavior.halfExpandedRatio = (heights[heights.size / 2].toFloat() / screen).coerceIn(0.01f, 0.99f)
        behavior.expandedOffset = max(0, screen - heights.last())
      }
      pane.floor = heights.lastOrNull() ?: 0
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
      send(handle, "detent", JSONObject().put("index", current))
    }

    override fun rendered() {
      super.rendered()
      retheme()
    }

    override fun update(changes: JSONObject) {
      super.update(changes)
      grab()
      configure()
      if (changes.has("selected") || changes.has("detents")) {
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
      softInput(window, pane)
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

  private inner class Card(handle: Int, props: JSONObject) : Surfaced(handle, props) {
    private val dialog =
      object : ComponentDialog(root.context, android.R.style.Theme_DeviceDefault_Dialog_NoActionBar) {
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
      FrameLayout(root.context).apply {
        background = rounded(CARD_RADIUS, color(Material.attr.colorSurfaceContainerHigh))
        clipToOutline = true
        val scroller =
          NestedScrollView(root.context).apply {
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
      softInput(dialog.window, pane)
      dialog.show()
    }

    override fun hide() = dialog.dismiss()

    override fun remove() {
      dialog.setOnDismissListener(null)
      dialog.window?.setWindowAnimations(0)
      dialog.dismiss()
    }
  }

  private inner class Popover(handle: Int, props: JSONObject) : Surfaced(handle, props) {
    private val surfaceColor = color(Material.attr.colorSurfaceContainer)
    private val frame =
      FrameLayout(root.context).apply {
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
    private val follow = ViewTreeObserver.OnPreDrawListener {
      resized()
      true
    }

    override fun painted(color: Int) {
      (frame.background as? GradientDrawable)?.setColor(color)
      (popup.background as? GradientDrawable)?.setColor(color)
    }
    private val target = Rect()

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
        root.viewTreeObserver.removeOnPreDrawListener(follow)
        finished()
      }
      place()
    }

    override fun width() = root.screenWidth() - 2 * POPOVER_MARGIN

    private fun anchor(): View? = root.nodeView(props.optInt("anchor", NodeView.NONE))

    override fun show() {
      val anchor = anchor()
      val parent = anchor ?: root
      if (root.reducedMotion) popup.animationStyle = 0
      popup.width = pane.contentWidth
      popup.height = pane.contentHeight
      val (x, y) = position(anchor, parent)
      placed = x to y
      popup.showAtLocation(parent, Gravity.TOP or Gravity.START, x, y)
      root.viewTreeObserver.addOnPreDrawListener(follow)
      if (props.optBoolean("haptic")) parent.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
    }

    override fun resized() {
      if (!popup.isShowing) return
      val position = position(anchor(), anchor() ?: root)
      if (position == placed && popup.width == pane.contentWidth && popup.height == pane.contentHeight) return
      placed = position
      popup.update(position.first, position.second, pane.contentWidth, pane.contentHeight)
    }

    override fun update(changes: JSONObject) {
      super.update(changes)
      resized()
    }

    override fun relayout() {
      super.relayout()
      resized()
    }

    private fun position(anchor: View?, parent: View): Pair<Int, Int> {
      val decor = root.rootView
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
      val gap = px(props.optDouble("sideOffset", 0.0).toFloat())
      val shift = px(props.optDouble("alignOffset", 0.0).toFloat())
      val align = text(props, "align") ?: "center"
      fun along(start: Int, length: Int, size: Int) =
        when (align) {
          "start" -> start + shift
          "end" -> start + length - size - shift
          else -> start + (length - size) / 2 + shift
        }
      val side =
        when (val wanted = text(props, "side") ?: "bottom") {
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
      root.viewTreeObserver.removeOnPreDrawListener(follow)
      popup.setOnDismissListener(null)
      popup.dismiss()
    }
  }

  private class Run(var group: Int, var radio: Int = android.view.Menu.NONE)

  private inner class Menu(handle: Int, props: JSONObject) : Overlay(handle, props) {
    private val anchor = props.optInt("anchor", NodeView.NONE)
    private var popup: PopupMenu? = null
    private var ghost: View? = null
    private var entries = JSONArray()
    private val ids = HashMap<Int, String>()
    private var nextId = 1
    private var nextGroup = 1
    private var shortcutStop = 0f
    override val isShown get() = popup != null

    init {
      if (text(props, "mode") == "context") contexts[anchor] = this
    }

    override fun present(changes: JSONObject) {
      changes.optJSONArray("items")?.let { entries = it }
      if (popup == null) show(null)
    }

    fun open(at: IntArray?) {
      if (popup != null || destroyed) return
      val result = send(handle, "menu-request")
      if (destroyed) return
      entries = if (result.isEmpty()) JSONArray() else JSONArray(result)
      show(at)
    }

    private fun show(at: IntArray?) {
      val view = root.nodeView(anchor)
      if (view == null) {
        dismissed()
        return
      }
      val target = at?.let { ghost(view, it) } ?: view
      val menu = PopupMenu(theme(), target)
      ids.clear()
      nextId = 1
      nextGroup = 1
      shortcutStop = stop(entries)
      menu.menu.setGroupDividerEnabled(true)
      fill(menu.menu, entries)
      menu.setForceShowIcon(true)
      menu.setOnDismissListener {
        if (popup !== menu) return@setOnDismissListener
        popup = null
        closing = false
        unghost()
        dismissed()
      }
      popup = menu
      menu.show()
      if (at != null) target.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
    }

    private fun ghost(view: View, at: IntArray): View {
      val decor = view.rootView as? FrameLayout ?: return view
      val ghost = View(view.context)
      decor.addView(ghost, FrameLayout.LayoutParams(1, 1).apply {
        leftMargin = at[0]
        topMargin = at[1]
      })
      ghost.layout(at[0], at[1], at[0] + 1, at[1] + 1)
      this.ghost = ghost
      return ghost
    }

    private fun unghost() {
      val ghost = ghost ?: return
      this.ghost = null
      (ghost.parent as? ViewGroup)?.removeView(ghost)
    }

    private fun fill(menu: android.view.Menu, list: JSONArray?) {
      val run = Run(nextGroup++)
      for (entry in objects(list)) {
        if (entry.optString("kind") != "section") {
          add(menu, entry, run)
          continue
        }
        run.group = nextGroup++
        run.radio = android.view.Menu.NONE
        text(entry, "title")?.let { menu.add(run.group, android.view.Menu.NONE, android.view.Menu.NONE, it).isEnabled = false }
        for (child in objects(entry.optJSONArray("children"))) add(menu, child, run)
        run.group = nextGroup++
        run.radio = android.view.Menu.NONE
      }
    }

    private fun add(menu: android.view.Menu, entry: JSONObject, run: Run) {
      val kind = entry.optString("kind")
      val id = nextId++
      text(entry, "id")?.let { ids[id] = it }
      val title = title(entry)
      val item =
        when (kind) {
          "submenu" -> {
            run.radio = android.view.Menu.NONE
            val sub = menu.addSubMenu(run.group, id, android.view.Menu.NONE, title)
            sub.setGroupDividerEnabled(true)
            fill(sub, entry.optJSONArray("children"))
            sub.item
          }
          "radio" -> {
            if (run.radio == android.view.Menu.NONE) run.radio = nextGroup++
            menu.add(run.radio, id, android.view.Menu.NONE, title).also { menu.setGroupCheckable(run.radio, true, true) }
          }
          else -> {
            run.radio = android.view.Menu.NONE
            menu.add(run.group, id, android.view.Menu.NONE, title).also { it.isCheckable = kind == "checkbox" }
          }
        }
      icon(entry)?.let { item.icon = it }
      if (kind != "submenu") keepOpen(item, menu)
      refresh(item, entry)
    }

    private fun keepOpen(item: MenuItem, menu: android.view.Menu) {
      item.setShowAsAction(MenuItem.SHOW_AS_ACTION_COLLAPSE_ACTION_VIEW)
      item.actionView = View(root.context)
      item.setOnActionExpandListener(
        object : MenuItem.OnActionExpandListener {
          override fun onMenuItemActionExpand(item: MenuItem) = false

          override fun onMenuItemActionCollapse(item: MenuItem) = false
        },
      )
      item.setOnMenuItemClickListener {
        ids[it.itemId]?.let { id -> select(id, menu) }
        false
      }
    }

    private fun refresh(item: MenuItem, entry: JSONObject) {
      val kind = entry.optString("kind")
      item.isEnabled = !entry.optBoolean("disabled")
      item.title = title(entry)
      val checked = entry.optBoolean("checked")
      if (kind == "checkbox" || (kind == "radio" && checked)) item.isChecked = checked
    }

    private fun select(id: String, from: android.view.Menu) {
      val reply = send(handle, "select", JSONObject().put("id", id))
      val selected = runCatching { JSONObject(reply) }.getOrNull()
      val fresh = selected?.optJSONArray("items")
      if (selected?.optBoolean("keep") != true || fresh == null) {
        from.close()
        popup?.dismiss()
        return
      }
      entries = fresh
      val menu = popup?.menu ?: return
      shortcutStop = stop(fresh)
      update(menu, fresh)
    }

    private fun update(menu: android.view.Menu, list: JSONArray?) {
      for (entry in objects(list)) {
        if (entry.optString("kind") == "section") {
          update(menu, entry.optJSONArray("children"))
          continue
        }
        val id = text(entry, "id")
        val item = ids.entries.firstOrNull { it.value == id }?.key?.let(menu::findItem) ?: continue
        refresh(item, entry)
        if (entry.optString("kind") == "submenu") update(menu, entry.optJSONArray("children"))
      }
    }

    private fun stop(list: JSONArray?): Float {
      val size = android.util.TypedValue.applyDimension(android.util.TypedValue.COMPLEX_UNIT_SP, MENU_TEXT_SIZE, root.resources.displayMetrics)
      val paint = android.text.TextPaint().apply { textSize = size }
      var widest = 0f
      fun measure(list: JSONArray?) {
        for (entry in objects(list)) {
          if (text(entry, "shortcut") != null) widest = max(widest, paint.measureText(text(entry, "title") ?: ""))
          measure(entry.optJSONArray("children"))
        }
      }
      measure(list)
      return widest + px(SHORTCUT_GAP)
    }

    private fun icon(entry: JSONObject): Drawable? {
      if (!entry.has("icon")) return null
      val size = px(ICON_SIZE)
      val drawing = SvgDrawing(root.svgImage(entry.optInt("icon"), size.toFloat(), size.toFloat()))
      if (drawing.isEmpty) return null
      val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
      drawing.draw(Canvas(bitmap))
      val tint = theme().obtainStyledAttributes(intArrayOf(android.R.attr.textColorSecondary))
      val color = tint.getColorStateList(0)
      tint.recycle()
      return BitmapDrawable(root.resources, bitmap).apply { setTintList(color) }
    }

    private fun title(entry: JSONObject): CharSequence {
      val title = text(entry, "title") ?: ""
      val shortcut = text(entry, "shortcut")
      val out = SpannableString(if (shortcut == null) title else "$title\t$shortcut")
      if (entry.optBoolean("destructive")) {
        out.setSpan(ForegroundColorSpan(MaterialColors.getColor(theme(), androidx.appcompat.R.attr.colorError, Color.RED)), 0, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
      if (shortcut != null) {
        out.setSpan(TabStopSpan.Standard(shortcutStop.roundToInt()), 0, out.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        out.setSpan(ForegroundColorSpan(MaterialColors.getColor(theme(), android.R.attr.textColorSecondary, Color.GRAY)), title.length + 1, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
      return out
    }

    fun pick(choice: JSONObject) {
      val id = text(choice, "id") ?: find(entries, text(choice, "title") ?: "") ?: return
      val item = ids.entries.firstOrNull { it.value == id }?.key
      val menu = popup
      if (menu != null && item != null) {
        menu.menu.performIdentifierAction(item, 0)
        return
      }
      send(handle, "select", JSONObject().put("id", id))
      dismissed()
    }

    private fun find(list: JSONArray?, title: String): String? {
      for (entry in objects(list)) {
        if (text(entry, "title") == title && entry.optString("kind") != "section") text(entry, "id")?.let { return it }
        find(entry.optJSONArray("children"), title)?.let { return it }
      }
      return null
    }

    override fun close() {
      if (destroyed) return
      closing = true
      popup?.dismiss()
    }

    override fun destroy() {
      super.destroy()
      if (armed === this) disarm()
      if (contexts[anchor] === this) contexts.remove(anchor)
      val menu = popup ?: return
      popup = null
      menu.setOnDismissListener(null)
      menu.dismiss()
      unghost()
    }
  }

  private class Row(val title: String, val id: String?, val enabled: Boolean, val group: Boolean, val checked: Boolean)

  private inner class Picker(handle: Int, props: JSONObject) : Overlay(handle, props) {
    private val anchor = props.optInt("anchor", NodeView.NONE)
    private var dialog: AlertDialog? = null
    private var dropdown: ListPopupWindow? = null
    private var rows = emptyList<Row>()
    private var isNotified = false
    override val isShown get() = dialog != null || dropdown != null

    override fun present(changes: JSONObject) {
      if (isShown) return
      val entries = changes.optJSONArray("items") ?: JSONArray()
      rows = flatten(entries)
      isNotified = false
      val view = root.nodeView(anchor)
      if (view == null) {
        dismissed()
        return
      }
      val accessibility = root.context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
      val isTablet = root.resources.configuration.smallestScreenWidthDp >= TABLET_WIDTH
      if (isTablet && accessibility?.isTouchExplorationEnabled != true) showDropdown(view) else showDialog()
    }

    private fun flatten(entries: JSONArray): List<Row> {
      val out = ArrayList<Row>()
      fun add(entry: JSONObject, prefix: String) {
        out.add(Row(prefix + (text(entry, "title") ?: ""), text(entry, "id"), !entry.optBoolean("disabled"), false, entry.optBoolean("checked")))
      }
      for (entry in objects(entries)) {
        if (entry.optString("kind") != "section") {
          add(entry, "")
          continue
        }
        out.add(Row(text(entry, "title") ?: "", null, true, true, false))
        for (child in objects(entry.optJSONArray("children"))) add(child, GROUP_INDENT)
      }
      return out
    }

    private fun adapter(context: Context, layout: Int) =
      object : ArrayAdapter<Row>(context, layout, rows) {
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
          val view = super.getView(position, convertView, parent) as TextView
          val row = rows[position]
          view.text = row.title
          if (view is CheckedTextView) {
            if (row.group && view.checkMarkDrawable != null) {
              view.tag = view.checkMarkDrawable
              view.checkMarkDrawable = null
            } else if (!row.group && view.checkMarkDrawable == null) {
              view.checkMarkDrawable = view.tag as? Drawable
            }
          }
          view.isEnabled = row.group || row.enabled
          return view
        }

        override fun areAllItemsEnabled() = rows.all { it.enabled && !it.group }

        override fun isEnabled(position: Int) = rows.getOrNull(position)?.let { it.enabled && !it.group } ?: false
      }

    private fun showDialog() {
      val builder = AlertDialog.Builder(root.context).setCancelable(true)
      val context = builder.context
      val list = ListView(context)
      list.cacheColorHint = 0
      list.isFocusableInTouchMode = true
      list.adapter = adapter(context, android.R.layout.select_dialog_singlechoice)
      list.choiceMode = ListView.CHOICE_MODE_SINGLE
      list.setOnItemClickListener { _, _, position, _ ->
        rows[position].id?.let(::choose)
        dialog?.dismiss()
      }
      val checked = rows.indexOfFirst { it.checked }
      if (checked >= 0) {
        list.setSelection(checked)
        list.setItemChecked(checked, true)
      }
      builder.setView(list)
      val shown = builder.create()
      shown.setOnDismissListener {
        if (dialog !== shown) return@setOnDismissListener
        dialog = null
        closing = false
        dismissed()
      }
      dialog = shown
      shown.show()
    }

    private fun showDropdown(anchorView: View) {
      val context = root.context
      val popup = ListPopupWindow(context)
      popup.anchorView = anchorView
      popup.isModal = true
      popup.setAdapter(adapter(context, android.R.layout.select_dialog_singlechoice))
      popup.setOnItemClickListener { _, _, position, _ ->
        rows[position].id?.let(::choose)
        popup.dismiss()
      }
      popup.setOnDismissListener {
        if (dropdown !== popup) return@setOnDismissListener
        dropdown = null
        closing = false
        dismissed()
      }
      dropdown = popup
      popup.show()
      val index = rows.indexOfFirst { it.checked }
      if (index >= 0) {
        popup.listView?.choiceMode = ListView.CHOICE_MODE_SINGLE
        popup.listView?.setItemChecked(index, true)
        popup.setSelection(index)
      }
    }

    private fun choose(id: String) {
      if (isNotified) return
      isNotified = true
      send(handle, "select", JSONObject().put("id", id))
    }

    fun pick(choice: JSONObject) {
      val id = text(choice, "id") ?: rows.firstOrNull { it.title.trim() == text(choice, "title") && !it.group }?.id ?: return
      choose(id)
      close()
    }

    override fun close() {
      if (destroyed) return
      closing = true
      dialog?.dismiss()
      dropdown?.dismiss()
    }

    override fun destroy() {
      super.destroy()
      dialog?.let {
        dialog = null
        it.setOnDismissListener(null)
        it.dismiss()
      }
      dropdown?.let {
        dropdown = null
        it.setOnDismissListener(null)
        it.dismiss()
      }
    }
  }

  companion object {
    const val TABLET_WIDTH = 600
    const val GROUP_INDENT = "    "
    val KINDS = setOf("sheet", "dialog", "alert", "popover", "menu")
    const val NO_LIMIT = -1
    const val MAX_SHEET_WIDTH = 640f
    const val ICON_SIZE = 24f
    const val SHADE_DURATION = 300L
    const val SHORTCUT_GAP = 32f
    const val MENU_TEXT_SIZE = 16f
    const val MAX_CARD_WIDTH = 560f
    const val CARD_MARGIN = 24f
    const val CARD_RADIUS = 28f
    const val POPOVER_MARGIN = 16f
    const val POPOVER_RADIUS = 12f
    const val POPOVER_ELEVATION = 3f
    const val SCRIM = 0.32f

    fun text(json: JSONObject, key: String): String? = if (json.isNull(key)) null else json.optString(key)

    fun objects(list: JSONArray?): List<JSONObject> =
      if (list == null) emptyList() else (0 until list.length()).mapNotNull { list.optJSONObject(it) }
  }
}
