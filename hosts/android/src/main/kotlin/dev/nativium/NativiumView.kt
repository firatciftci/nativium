package dev.nativium

import android.annotation.SuppressLint
import android.app.Activity
import android.app.UiModeManager
import android.content.Context
import android.content.ContextWrapper
import android.content.res.Configuration
import android.hardware.input.InputManager
import android.database.ContentObserver
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PointF
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.provider.Settings
import android.text.TextPaint
import android.util.Base64
import android.util.Log
import android.view.Choreographer
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.InputDevice
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.ViewConfiguration
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeProvider
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InputMethodManager
import android.view.inspector.WindowInspector
import android.widget.FrameLayout
import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedCallback
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.findViewTreeOnBackPressedDispatcherOwner
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.graphics.Insets
import androidx.core.view.WindowInsetsCompat
import dev.nativium.specs.Press
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URI
import java.util.concurrent.CountDownLatch
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Response
import org.json.JSONObject

@DevApi
public class NativiumView @JvmOverloads public constructor(
  context: Context,
  internal val origin: String = context.packageName,
  private val baseURL: String = "file:///android_asset/",
  url: String = baseURL,
  private val files: String? = null,
  internal val windowId: String = "main",
) : ViewGroup(context), NativePage {
  override val view: View get() = this
  @Volatile
  override var density: Float = resources.displayMetrics.density
    private set
  private val bundle = files?.let { BundleUpdates.launch(context, it) }
  internal val appFiles = AppFiles(bundle, baseURL)
  internal val http = Clients.http(context).let { if (files == null) it else it.newBuilder().addInterceptor(appFiles).build() }
  internal val images = Images(context, baseURL, appFiles::uri) { host }
  internal val fonts = Fonts(context, http, images::resolve) { host }
  internal val typesetter = Typesetter(density) { face -> Halves.toJs { fonts.load(face) } }
  internal val measuring = Typesetter(density) { face -> fonts.load(face) }
  internal val host = NativeHost(this, baseURL, url)
  internal val editor = ContentEditor(context, ::editorHost) { host.queue(it) }
  internal val selection = TextSelectionOverlay(context, ::editorHost, host::sync)
  private val tapHighlight = TapHighlight(context)
  private var isShowPressPending = false
  private val showPress = Runnable { showTapHighlight() }
  private val fadeTapHighlight = Runnable { endTapHighlight() }
  private var highlighted = 0
  private var isHighlightOver = false
  private val parking =
    FrameLayout(context).apply {
      visibility = INVISIBLE
      importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    }
  private var isHandleDrag = false
  private var downHit = Hit()
  private var resizing = NodeView.NONE
  private var resizeSurface = NodeView.NONE
  private var isResizeTap = false
  private var pressX = 0f
  private var pressY = 0f
  private val longPress = Runnable {
    val claimed = longPresses.claim()
    val result = editorHost()?.emitPress(Press((pressX / density).toDouble(), (pressY / density).toDouble(), claimed))
    host.sync()
    if (result == true) performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)
  }

  init {
    CrashMonitor.begin(context)
    CanvasBridge.install()
    LivePages.opened()
  }

  internal val longPresses = LongPresses(this)
  internal val transitions = Transitions(context, this)
  internal val tracks = Tracks(this)
  internal val compositor = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) Compositor(this) else null
  internal val activity: Activity?
    get() {
      var current: Context? = context
      while (current is ContextWrapper) {
        if (current is Activity) return current
        current = current.baseContext
      }
      return null
    }
  internal val accessibility = Accessibility(this, host::a11y, host::setReader, host::action, host::roleName, host::a11yFind, host::a11yFindKeys)
  private var refreshPosted = false
  internal val network = Network(http, Handler(Halves.looper)) { host }
  private val stores = listOf(Storage.of(context, origin), Storage.engine(context, origin))
  internal val data = DataStore.of(context, "$origin data")
  private val views = HashMap<Int, NodeView>()
  private val clipOffsets = HashMap<Int, PointF>()
  internal val proxied = LinkedHashSet<NodeView>()
  internal val sampling = LinkedHashSet<NodeView>()
  private val beforeDraw =
    ViewTreeObserver.OnPreDrawListener {
      transitions.refresh()
      compositor?.preDraw()
      for (view in proxied) {
        var id = view.chainId
        repeat(view.proxies) {
          val clipper = views[id] ?: return@repeat
          clipper.scroll?.advance()
          id = clipper.chainId
        }
      }
      for (view in sampling) view.sample()
      true
    }
  private val pools = HashMap<Int, ArrayDeque<NodeView>>()
  private val unordered = LinkedHashSet<NodeGroup>()
  private val pendingScrolls = LinkedHashSet<ScrollBox>()
  private val userScrolls = LinkedHashSet<ScrollBox>()
  private val viewport = createScroll(0)
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private val keyboard = context.getSystemService(InputMethodManager::class.java)
  private var pressed = NodeView.NONE
  private var stranded: View? = null
  private var downX = 0f
  private var downY = 0f
  private var touching = false
  internal var touchAction = TOUCH_AUTO
  private val panStart = FloatArray(2)
  private val panDecided = arrayOfNulls<Boolean>(2)

  internal fun allowsPan(event: MotionEvent, horizontal: Boolean): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      panStart[0] = event.rawX
      panStart[1] = event.rawY
      panDecided.fill(null)
    }
    val axis = if (horizontal) 0 else 1
    panDecided[axis]?.let { return it }
    val delta = if (horizontal) event.rawX - panStart[0] else event.rawY - panStart[1]
    if (abs(delta) <= ViewConfiguration.get(context).scaledTouchSlop) return touchAction and (if (horizontal) 3 else 12) != 0
    val needed =
      when {
        horizontal -> if (delta > 0) 1 else 2
        else -> if (delta > 0) 4 else 8
      }
    return (touchAction and needed != 0).also { panDecided[axis] = it }
  }
  private var isTap = false
  private var lastX = 0f
  private var lastY = 0f
  private var lastFling = 0L
  private var applying = false
  private var quiet = false
  private var programmatic = false
  private var pendingFocus = NodeView.NONE
  private var framePosted = false
  private var frameWanted = false
  private var keyboardInset = 0
  private var keyboardOverlap = 0
  private var keyboardMode = 0
  private var resizedByKeyboard = 0
  private var isCovered = true
  private var bars = Insets.NONE
  override var safeArea: FloatArray = FloatArray(4)
    private set
  private val chromeBars = arrayOfNulls<View>(2)
  private val chromeHeights = IntArray(2)
  private var isDestroyed = false
  override var reducedMotion: Boolean = false
    private set
  private var viewportWidth = -1
  private var systemSheet: String? = null
  private var viewportHeight = -1
  private var canvasColor = Color.WHITE
  private var themeColor = 0
  private var statusBarHeight = 0
  private val themePaint = Paint()
  private var hidden = false
  private var drawn = false
  private var backDispatcher: OnBackPressedDispatcher? = null
  public var url: String = url
    private set
  @Volatile
  public var onSend: ((String) -> Unit)? = null

  @Volatile
  public var onInspected: ((String) -> Unit)? = null
  public var onReload: (() -> Unit)? = null
  public var onPrerender: ((String) -> Unit)? = null
  public var onCancelPrerender: ((String) -> Unit)? = null
  public var isPrerendering: Boolean = false
    private set
  public var preferredDark: Boolean? = null
  public var preferredFontScale: Float? = null
  public var preferredReducedMotion: Boolean? = null

  private val motionObserver =
    object : ContentObserver(Handler(Looper.getMainLooper())) {
      override fun onChange(selfChange: Boolean) {
        refreshEnv()
      }
    }

  private val inputDevices =
    object : InputManager.InputDeviceListener {
      override fun onInputDeviceAdded(deviceId: Int) = motionObserver.onChange(false)

      override fun onInputDeviceRemoved(deviceId: Int) = motionObserver.onChange(false)

      override fun onInputDeviceChanged(deviceId: Int) = motionObserver.onChange(false)
    }

  private var contrastListener: Any? = null

  private val preview = BackPreview(this) { canvasColor }

  private val backCallback =
    object : OnBackPressedCallback(false) {
      override fun handleOnBackStarted(backEvent: BackEventCompat) {
        preview.start()
      }

      override fun handleOnBackProgressed(backEvent: BackEventCompat) {
        preview.progress(backEvent)
      }

      override fun handleOnBackCancelled() {
        preview.cancel()
      }

      override fun handleOnBackPressed() {
        if (preview.commit { host.back(true) } || host.back()) return
        isEnabled = false
        backDispatcher?.onBackPressed()
        isEnabled = preview.action != BackPreview.NONE
      }
    }

  internal fun historyChanged(step: Int, action: Int) {
    preview.report(step, action)
    backCallback.isEnabled = action != BackPreview.NONE
  }
  private val frameCallback = Choreographer.FrameCallback(::frame)
  private var probe: FrameProbe? = null
  internal val focusListener =
    ViewTreeObserver.OnGlobalFocusChangeListener { old, new ->
      if (new == null) post(::holdFocus)
      if (quiet || applying) return@OnGlobalFocusChangeListener
      when {
        new is TextField -> host.focused(new.nodeId)
        old is TextField -> host.focused(NodeView.NONE)
      }
    }

  init {
    fonts.onChange = measuring::show
    setBackgroundColor(Color.WHITE)
    clipChildren = false
    isMotionEventSplittingEnabled = false
    isFocusable = true
    isFocusableInTouchMode = true
    defaultFocusHighlightEnabled = false
    addView(viewport)
    addView(transitions.layer)
    addView(tapHighlight)
    addView(editor)
    addView(selection)
    addView(parking)
    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      applyInsets(insets)
      insets
    }
  }

  public fun run() {
    prepare()
    val started = sinceLaunch()
    when (bundle) {
      null -> host.run(context.assets, "main.hbc", MAIN_SCRIPT)
      is BundleSource.Assets -> host.run(context.assets, "${bundle.root}/main.hbc", MAIN_SCRIPT)
      is BundleSource.Folder -> bundle.open("main.hbc")?.let { host.evaluate(it, MAIN_SCRIPT) }
    }
    Halves.toJs { scriptSpan = started to sinceLaunch() }
  }

  @Volatile
  private var scriptSpan = -1L to -1L

  private fun sinceLaunch() = SystemClock.uptimeMillis() - Process.getStartUptimeMillis()

  public fun evaluate(source: String, url: String) {
    prepare()
    host.evaluate(source, url)
  }

  public fun inspect(text: String): Boolean = host.inspect(text)

  public fun receive(text: String) {
    host.receive(text)
  }

  internal fun leave(next: () -> Unit) = host.leave(next)

  public fun destroy() {
    if (isDestroyed) return
    isDestroyed = true
    Choreographer.getInstance().removeFrameCallback(frameCallback)
    removeCallbacks(dueWake)
    tracks.stop()
    compositor?.stop()
    probe?.stop()
    preview.close()
    Halves.toJs(network::leave)
    images.cancelAll()
    longPresses.clear()
    nativeViews.clear()
    presenters.clear()
    host.close {
      for (store in stores) store.flush()
      LivePages.closed(context)
    }
  }

  private fun prepare() {
    val (width, height) = windowSize()
    updateEnv(width, height)
  }

  internal fun workerScript(url: String, redirect: Array<String?>): ByteArray? {
    if (url == DEV_ENGINE) return runCatching { context.assets.open("nativium-engine.hbc").use { it.readBytes() } }.getOrNull()
    val script = url.substringBefore('?')
    val bytecode = if (script.endsWith(".js") || script.endsWith(".mjs")) appFiles.asset("${script.substringBeforeLast('.')}.hbc") else null
    if (bytecode != null) return appFiles.bytes(bytecode)
    val call = scriptCall(http, url) ?: return null
    val done = CountDownLatch(1)
    var body: ByteArray? = null
    call.enqueue(
      object : Callback {
        override fun onFailure(call: Call, e: IOException) = done.countDown()

        override fun onResponse(call: Call, response: Response) {
          body = runCatching { scriptOf(response, redirect) }.getOrNull()
          done.countDown()
        }
      },
    )
    done.await()
    return body
  }

  internal fun printPages(
    geometry: FloatArray,
    repeats: IntArray,
    root: FloatArray,
    title: String,
    margins: FloatArray,
    texts: Array<String>,
  ) {
    val repeated = ArrayList<View>()
    for (id in repeats) views[id]?.let(repeated::add)
    val target = if (root.size == 3) views[root[0].toInt()] ?: return else viewport.content
    fillPrintImages(target)
    val origin = if (root.size == 3) root[1] to root[2] else 0f to 0f
    val placed = margins.toList().chunked(12).mapIndexed { index, values ->
      val paint = TextPaint(
        typesetter.paint(
          texts[index * 3 + 1],
          values[3],
          values[4].toInt(),
          values[5] != 0f,
          values[6],
          values[7].toInt(),
          texts[index * 3 + 2],
        ),
      )
      paint.color = Color.argb(values[11], values[8], values[9], values[10])
      PrintMargin(values[0].toInt(), texts[index * 3], values[1], values[2], paint)
    }
    val pdf = printPdf(target, density, geometry, repeated, origin, placed)
    post { showPrintDialog(context, title, pdf) }
  }

  private fun fillPrintImages(view: View) {
    (view as? NodeView)?.fillPrintImage()
    if (view is ViewGroup) for (index in 0 until view.childCount) fillPrintImages(view.getChildAt(index))
  }

  internal fun screenshot(done: (String) -> Unit) {
    val window = (context as? Activity)?.window
    if (window == null || !isAttachedToWindow) {
      done(encode(Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also { draw(Canvas(it)) }))
      return
    }
    compositor?.suspend()
    invalidate()
    Choreographer.getInstance().postFrameCallback {
      post {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val origin = IntArray(2).also(::getLocationInWindow)
        val area = Rect(origin[0], origin[1], origin[0] + width, origin[1] + height)
        val finish = { copied: Boolean ->
          if (!copied) draw(Canvas(bitmap))
          composite(bitmap)
          compositor?.resume()
          done(encode(bitmap))
        }
        try {
          PixelCopy.request(window, area, bitmap, { result -> finish(result == PixelCopy.SUCCESS) }, handler)
        } catch (_: IllegalArgumentException) {
          finish(false)
        }
      }
    }
  }

  private fun composite(bitmap: Bitmap) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    val canvas = Canvas(bitmap)
    val origin = IntArray(2).also(::getLocationOnScreen)
    val at = IntArray(2)
    val scrim = Paint()
    for (view in WindowInspector.getGlobalWindowViews()) {
      if (view === rootView || !view.isAttachedToWindow || view.visibility != VISIBLE || view.width == 0) continue
      val params = view.layoutParams as? WindowManager.LayoutParams
      if (params != null && params.flags and WindowManager.LayoutParams.FLAG_DIM_BEHIND != 0) {
        scrim.color = Color.argb((params.dimAmount * 255).roundToInt(), 0, 0, 0)
        canvas.drawRect(0f, 0f, bitmap.width.toFloat(), bitmap.height.toFloat(), scrim)
      }
      view.getLocationOnScreen(at)
      canvas.save()
      canvas.translate((at[0] - origin[0]).toFloat(), (at[1] - origin[1]).toFloat())
      view.draw(canvas)
      canvas.restore()
    }
  }

  private fun encode(bitmap: Bitmap): String {
    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
    bitmap.recycle()
    return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
  }

  internal fun sweep(id: Int, dy: Float, duration: Double, completion: (String) -> Unit) {
    probe?.stop()
    val box = box(id)
    if (box == null) {
      completion("{}")
      return
    }
    val interval = 1000.0 / (display?.refreshRate ?: 60f)
    probe = FrameProbe(box, dy, density, duration, interval) { result ->
      probe = null
      val stats = accessibility.stats.entries.joinToString(",") { (key, value) -> "\"$key\":$value" }
      completion(result.dropLast(1) + "," + stats + "}")
    }
  }

  private fun touch(target: View, down: Long, action: Int, x: Float, y: Float, at: Long = SystemClock.uptimeMillis()) {
    val pointer = MotionEvent.PointerProperties().apply {
      id = 0
      toolType = MotionEvent.TOOL_TYPE_FINGER
    }
    val coords =
      MotionEvent.PointerCoords().apply {
        this.x = x * density
        this.y = y * density
        pressure = 1f
        size = 1f
      }
    val event =
      MotionEvent.obtain(
        down, at, action, 1, arrayOf(pointer), arrayOf(coords), 0, 0, 1f, 1f, 0, 0,
        InputDevice.SOURCE_TOUCHSCREEN, 0,
      )
    target.dispatchTouchEvent(event)
    event.recycle()
  }

  internal fun tap(x: Float, y: Float, surface: Int) {
    val target = if (surface == NodeView.NONE) this else surfaceContainer(surface) ?: return
    val down = SystemClock.uptimeMillis()
    touch(target, down, MotionEvent.ACTION_DOWN, x, y)
    touch(target, down, MotionEvent.ACTION_UP, x, y)
  }

  internal fun press(spec: String, isHeld: Boolean) {
    for (event in HardwareKeys.stroke(spec, isHeld)) if (!rootView.dispatchKeyEvent(event)) hardwareKey(event)
  }

  internal fun drag(x: Float, y: Float, toX: Float, toY: Float, duration: Double, surface: Int) {
    val target = if (surface == NodeView.NONE) this else surfaceContainer(surface) ?: return
    val steps = maxOf(2, (duration / 16).toInt())
    val down = SystemClock.uptimeMillis()
    fun due(step: Int) = (duration * step / steps).toLong()
    fun send(action: Int, step: Int) {
      val progress = step.toFloat() / steps
      touch(target, down, action, x + (toX - x) * progress, y + (toY - y) * progress, down + due(step))
    }
    send(MotionEvent.ACTION_DOWN, 0)
    for (step in 1..steps) {
      val action = if (step < steps) MotionEvent.ACTION_MOVE else MotionEvent.ACTION_UP
      postDelayed({ send(action, step) }, due(step))
    }
  }

  internal fun prefer(dark: Boolean?, fontScale: Float?, reducedMotion: Boolean?) {
    preferredDark = dark ?: preferredDark
    preferredFontScale = fontScale ?: preferredFontScale
    preferredReducedMotion = reducedMotion ?: preferredReducedMotion
    refreshEnv()
  }

  internal fun sameOrigin(next: String): String? {
    val base = URI(baseURL)
    val target = runCatching { base.resolve(next) }.getOrNull() ?: return null
    if (target.scheme != base.scheme || target.host != base.host || target.port != base.port) return null
    return target.toString()
  }

  internal fun navigate(next: String): Boolean {
    url = sameOrigin(next) ?: return false
    return true
  }

  public fun prerender() {
    isPrerendering = true
    host.markPrerendering()
  }

  public fun activate() {
    if (!isPrerendering) return
    isPrerendering = false
    host.activate()
  }

  internal fun click(id: Int): Boolean = host.dispatch(id, "click")

  internal fun svg(id: Int): FloatArray = host.svg(id)

  internal fun svgPixels(id: Int): ByteArray = host.svgPixels(id)

  internal fun svgImage(id: Int, width: Float, height: Float): FloatArray = host.svgImage(id, width, height)

  internal fun paint(id: Int): FloatArray = host.paint(id)

  internal fun textPaint(id: Int): FloatArray = host.textPaint(id)

  internal fun pieces(id: Int): FloatArray = host.pieces(id)

  internal fun staleCaptures(): IntArray = host.staleCaptures()

  internal fun clip(id: Int): FloatArray = host.clip(id)

  internal fun mask(id: Int): ByteArray = host.mask(id)

  internal fun svgFilter(id: Int, index: Int, area: FloatArray, image: Bitmap) = host.svgFilter(id, index, area, image)

  internal fun backgroundPainted(id: Int, url: String, width: Float, height: Float) =
    host.backgroundPainted(id, url, width, height)

  internal fun layerTile(raw: FloatArray, width: Float, height: Float, ratio: Float): FloatArray =
    host.layerTile(raw, width, height, ratio)

  internal fun borderImagePieces(raw: FloatArray, width: Float, height: Float): FloatArray =
    host.borderImagePieces(raw, width, height)

  internal fun attribute(id: Int, name: String): String? = host.attribute(id, name)

  internal fun key(id: Int, key: String): Boolean = host.key(id, key)

  internal fun paste(id: Int, value: String): Boolean = host.action(id, "paste", value)

  internal fun autofill(id: Int, value: String): Boolean = host.action(id, "autofill", value)

  internal fun nodeView(id: Int): NodeView? = views[id]

  internal val viewportView: View get() = viewport

  internal fun snapshot(request: String) = transitions.request(request)

  private val nativeViews = HashMap<Int, View>()
  private val nativeStyles = HashMap<Int, NativeStyle>()

  internal fun embed(id: Int) {
    val view = views[id] ?: return
    view.embed(embedded(id))
    styleNative(id, view.nativeStyle)
  }

  private fun styleNative(id: Int, style: NativeStyle) {
    val view = nativeViews[id] as? NativeStyled ?: return
    if (nativeStyles[id] == style) return
    nativeStyles[id] = style
    view.nativeStyle(style)
  }

  internal fun embedded(id: Int): View? = nativeViews[id]

  internal fun measureEmbedded(
    id: Int,
    knownWidth: Float,
    knownHeight: Float,
    availableWidth: Float,
    availableHeight: Float,
    fontSize: Float,
    out: FloatArray,
  ): Boolean {
    val view = nativeViews[id]?.also(::park)?.takeIf { it.isAttachedToWindow } ?: return false
    styleNative(id, (nativeStyles[id] ?: NativeStyle()).copy(fontScale = fontSize / 16f))
    fun spec(known: Float, available: Float): Int =
      when {
        known >= 0 -> View.MeasureSpec.makeMeasureSpec((known * density).roundToInt(), View.MeasureSpec.EXACTLY)
        available.isFinite() ->
          View.MeasureSpec.makeMeasureSpec((available * density).roundToInt(), View.MeasureSpec.AT_MOST)
        else -> View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
      }
    view.measureNative(spec(knownWidth, availableWidth), spec(knownHeight, availableHeight))
    out[0] = view.measuredWidth / density
    out[1] = view.measuredHeight / density
    return true
  }

  internal fun embedNative(id: Int, view: View?) {
    nativeStyles.remove(id)
    nativeViews[id]?.takeIf { it !== view && it.parent === parking }?.let(parking::removeView)
    if (view == null) nativeViews.remove(id) else nativeViews[id] = view
    embed(id)
    view?.let(::park)
  }

  private fun park(view: View) {
    if (view.parent == null) parking.addView(view)
  }

  override val isDark: Boolean get() = views[0]?.isDark == true
  override val isCanvasDark: Boolean get() = Color.luminance(canvasColor) <= 0.5f

  override fun screenWidth(): Float = (if (viewportWidth > 0) viewportWidth else windowSize().first) / density

  override fun screenHeight(): Int = if (viewportHeight > 0) viewportHeight else windowSize().second

  internal fun setSurface(id: Int, width: Float, insets: FloatArray?) = host.surface(id, width, insets)

  private val embeddedSurfaces = HashMap<Int, java.lang.ref.WeakReference<NativeSurface>>()

  internal fun surfaceContainer(id: Int): Pane? = embeddedSurfaces[id]?.get()?.pane

  internal fun surfaceView(id: Int): NativeSurface? = embeddedSurfaces[id]?.get()

  internal val presenters = LinkedHashSet<View>()

  private fun frameObservers() {
    for (view in nativeViews.values.toList() + presenters.toList()) (view as? NativeFrameObserver)?.nativeFrame()
  }

  internal fun surface(id: Int): NativeSurface =
    embeddedSurfaces[id]?.get() ?: NativeSurface(this, id).also { embeddedSurfaces[id] = java.lang.ref.WeakReference(it) }


  internal fun storageLoad(scope: Int): String = stored { stores[scope].load() }

  internal fun storageSet(key: String, value: String?, scope: Int) = stores[scope].set(key, value)

  internal fun storageSwap(key: String, from: String?, to: String?, scope: Int): Boolean = stored { stores[scope].swap(key, from, to) }

  internal fun storageClear(scope: Int) = stores[scope].clear()

  internal fun storageVersion(scope: Int): Double = stores[scope].version

  internal fun createScroll(id: Int) = ScrollBox(context, id, ::scrolled)

  internal fun forgetScroll(box: ScrollBox) {
    pendingScrolls.remove(box)
  }

  internal fun showFonts(faces: Map<String, List<ShownFace>>) {
    typesetter.show(faces)
    for (view in views.values) view.refreshField()
  }

  internal fun apply(
    frame: IntArray,
    count: Int,
    strings: Array<String?>,
    removed: IntArray,
    loads: IntArray,
    sources: Array<String?>,
    cancels: IntArray,
  ) {
    if (isDestroyed) return
    transitions.damage(frame, count, removed.size)
    applying = true
    try {
      for (id in removed) {
        views[id]?.let(::unrealize)
        clipOffsets.remove(id)
      }
      place(frame, count, strings)
    } finally {
      applying = false
    }
    transitions.damage(frame, count, removed.size)
    for (id in cancels) images.cancel(id)
    for ((position, id) in loads.withIndex()) sources[position]?.let { images.load(id, it, views.containsKey(id)) }
    if (pendingFocus != NodeView.NONE) focus(pendingFocus)
    embeddedSurfaces.values.removeAll { it.get() == null }
    for (surface in embeddedSurfaces.values) surface.get()?.rendered()
    frameObservers()
    if (!drawn && views.size > 3) {
      drawn = true
      Choreographer.getInstance().postFrameCallback {
        Handler(Looper.getMainLooper()).postAtFrontOfQueue {
          Log.i(TAG, "first frame ${sinceLaunch()} ms, script ${scriptSpan.first} to ${scriptSpan.second} ms")
        }
      }
    }
    if (accessibility.isActive && !refreshPosted) {
      refreshPosted = true
      post {
        refreshPosted = false
        accessibility.refresh()
      }
    }
  }

  override fun requestLayout() {
    Halves.requireUi()
    super.requestLayout()
  }

  override fun onDescendantInvalidated(child: View, target: View) {
    Halves.requireUi()
    super.onDescendantInvalidated(child, target)
    compositor?.invalidated(target)
  }

  override fun getAccessibilityNodeProvider(): AccessibilityNodeProvider? = accessibility.provider(NodeView.NONE, this)

  override fun notifySubtreeAccessibilityStateChanged(child: View, source: View, changeType: Int) {
    if (source.isPresentedNatively()) super.notifySubtreeAccessibilityStateChanged(child, source, changeType)
  }

  override fun dispatchHoverEvent(event: MotionEvent): Boolean =
    accessibility.hover(NodeView.NONE, this, event) || super.dispatchHoverEvent(event)

  private val keyListener = OnUnhandledKeyEventListener { _, event -> hardwareKey(event) }

  private var lastKey: KeyEvent? = null
  private var isLastHandled = false

  @Suppress("DEPRECATION")
  private fun hardwareKey(event: KeyEvent): Boolean {
    if (event === lastKey) return isLastHandled
    if (event.action == KeyEvent.ACTION_MULTIPLE || event.isSystem || event.flags and KeyEvent.FLAG_SOFT_KEYBOARD != 0) return false
    lastKey = event
    if (event.action == KeyEvent.ACTION_DOWN) downFocus[event.keyCode] = findFocus()
    isLastHandled =
      host.hardwareKey(
        HardwareKeys.code(event),
        HardwareKeys.key(event),
        event.action == KeyEvent.ACTION_DOWN,
        HardwareKeys.modifiers(event),
        event.repeatCount > 0,
      )
    return isLastHandled
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean = Gamepads.dispatchKeyEvent(event) || hardwareKey(event) || super.dispatchKeyEvent(event)

  override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean = Gamepads.dispatchMotionEvent(event) || super.dispatchGenericMotionEvent(event)

  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    Gamepads.focusChanged(hasWindowFocus)
  }

  private val downFocus = HashMap<Int, View?>()

  override fun dispatchKeyEventPreIme(event: KeyEvent): Boolean {
    val isMoved = event.action == KeyEvent.ACTION_UP && downFocus.containsKey(event.keyCode) && downFocus.remove(event.keyCode) !== findFocus()
    if (!isMoved) return super.dispatchKeyEventPreIme(event)
    hardwareKey(event)
    return true
  }

  internal fun reader(): String = accessibility.readerJSON()

  private fun place(frame: IntArray, count: Int, strings: Array<String?>) {
    for (record in 0 until count) {
      val at = record * NodeView.STRIDE
      val id = frame[at]
      val parentId = frame[at + 1]
      val parentView = views[parentId]
      val container =
        when {
          frame[at + 38] > 0 -> views[frame[at + 91]]?.container
          parentView != null -> parentView.container
          parentId != NodeView.NONE -> null
          id == 0 -> viewport.content
          strings[record * NodeView.SLOTS + 2] == TRANSITION_ROOT -> transitions.layer
          else -> surfaceContainer(id)
        } ?: continue
      val text = strings[record * NodeView.SLOTS]
      val image = strings[record * NodeView.SLOTS + 3]
      val isNew = id !in views
      val view =
        views[id] ?: obtain(NodeView.kindOf(id, frame[at + 31], frame[at + 35], text, image, frame[at + 51] or frame[at + 52] != 0), id).also {
          views[id] = it
          if (image != null) images.promote(id)
        }
      val index = view.index
      val order = view.paintOrder
      view.update(
        frame,
        at,
        text,
        strings[record * NodeView.SLOTS + 1],
        image,
        strings[record * NodeView.SLOTS + 4],
        strings[record * NodeView.SLOTS + 5],
        parentView,
      )
      view.embed(embedded(id))
      styleNative(id, view.nativeStyle)
      view.clipOffset(clipOffsets[id])
      if (view.proxies > 0) proxied.add(view) else proxied.remove(view)
      if (view.parent !== container) {
        (view.parent as? NodeGroup)?.detach(view)
        container.insert(view)
        if (view.blend != 0) parentView?.refreshLayer()
      } else if (index != view.index || order != view.paintOrder) {
        unordered.add(container)
      }
      if (isNew) tracks.resume(id)
    }
    for (container in unordered) container.reorder()
    unordered.clear()
    placeViewport()
    updateBars()
    preview.didApply()
  }

  private fun obtain(kind: Int, id: Int): NodeView =
    pools[kind]?.removeLastOrNull()?.also { it.bind(id) } ?: NodeView(context, id, this)

  private fun unrealize(view: NodeView) {
    (view.parent as? NodeGroup)?.detach(view)
    release(view)
  }

  private fun release(view: NodeView) {
    val container = view.container
    for (child in container.nodes()) {
      container.removeViewInLayout(child)
      release(child)
    }
    proxied.remove(view)
    for (child in proxied.filter { it.parentId == view.nodeId }) unrealize(child)
    if (views[view.nodeId] === view) views.remove(view.nodeId)
    view.scroll?.let(::forgetScroll)
    val pool = pools.getOrPut(view.kind) { ArrayDeque() }
    view.recycle()
    if (pool.size < POOL_LIMIT) pool.addLast(view)
  }

  private fun placeViewport() {
    if (viewportWidth < 0) return
    val html = views[0]
    val axes = html?.scrollAxes ?: 0
    val overscroll = html?.overscroll ?: 0
    viewport.overscroll(overscroll and 0xff, overscroll shr 8)
    viewport.scrollbars(axes)
    viewport.isLocked = axes and (NodeView.HORIZONTAL or NodeView.VERTICAL) == 0
    fun extent(viewport: Int, frameEnd: Int, origin: Float, content: Float, axis: Int) =
      if (html == null || (axes and axis == 0 && !this.viewport.isLocked)) viewport else max(viewport, max(frameEnd, ceil((origin + content) * density).toInt()))
    viewport.place(
      0,
      0,
      viewportWidth,
      viewportHeight,
      extent(viewportWidth, html?.frameRight ?: 0, html?.absoluteX ?: 0f, html?.contentWidth ?: 0f, NodeView.HORIZONTAL),
      extent(viewportHeight, html?.frameBottom ?: 0, html?.absoluteY ?: 0f, html?.contentHeight ?: 0f, NodeView.VERTICAL),
      ((html?.scrollOriginX ?: 0f) * density).roundToInt(),
      ((html?.scrollOriginY ?: 0f) * density).roundToInt(),
    )
    viewport.returnToKept(density)
  }

  private fun updateBars() {
    val base = if (views[0]?.isDark == true) DARK_CANVAS else Color.WHITE
    val propagated =
      listOf(views[0], views[host.body()]).firstNotNullOfOrNull { view -> view?.fillColor?.takeIf { it ushr 24 != 0 } }
    val canvas = propagated?.let { ColorUtils.compositeColors(it, base) } ?: base
    if (canvasColor != canvas) {
      canvasColor = canvas
      setBackgroundColor(canvas)
      if (!isCovered) (parent as? View)?.setBackgroundColor(canvas)
    }
    val mode = host.viewportMode()
    if (((mode and 0xf) == 2) != isCovered) {
      isCovered = !isCovered
      applyStage()
    }
    if (keyboardOverlap > 0 && (mode shr 4) != keyboardMode) {
      keyboardMode = mode shr 4
      post(::applyKeyboard)
    }
    val theme = host.themeColor()
    if (themeColor != theme) {
      themeColor = theme
      themePaint.color = theme
      invalidate()
    }
    val window = (context as? Activity)?.window ?: return
    val isLight = Color.luminance(canvas) > 0.5f
    val isStatusLight = if (theme == 0) isLight else Color.luminance(theme) > 0.5f
    val controller = WindowCompat.getInsetsController(window, this)
    if (controller.isAppearanceLightStatusBars != isStatusLight) controller.isAppearanceLightStatusBars = isStatusLight
    if (controller.isAppearanceLightNavigationBars != isLight) controller.isAppearanceLightNavigationBars = isLight
  }

  override fun draw(canvas: Canvas) {
    if (preview.isActive) preview.draw(canvas) { super.draw(it) } else super.draw(canvas)
  }

  override fun dispatchDraw(canvas: Canvas) {
    super.dispatchDraw(canvas)
    if (themeColor != 0 && statusBarHeight > 0) canvas.drawRect(0f, 0f, width.toFloat(), statusBarHeight.toFloat(), themePaint)
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) isHandleDrag = selection.handleAt(event.x, event.y) != null
    if (isHandleDrag) return selection.onTouchEvent(event)
    if (resized(event, NodeView.NONE)) return true
    watchLongPress(event)
    return track(this, event, NodeView.NONE) { super.dispatchTouchEvent(it) }
  }

  internal fun resized(event: MotionEvent, surface: Int): Boolean {
    val x = event.x / density
    val y = event.y / density
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      downHit = host.hit(surface, x, y)
      resizing = downHit.resizer
      if (resizing == NodeView.NONE) return false
      host.resizeBegin(resizing, x, y)
      resizeSurface = surface
      downX = event.x
      downY = event.y
      isResizeTap = true
      return true
    }
    if (resizing == NodeView.NONE || surface != resizeSurface) return false
    val target = resizing
    when (event.actionMasked) {
      MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP -> {
        if (hypot(event.x - downX, event.y - downY) > touchSlop) isResizeTap = false
        if (event.actionMasked == MotionEvent.ACTION_UP) resizing = NodeView.NONE
        if (event.actionMasked == MotionEvent.ACTION_UP && isResizeTap) {
          val hit = host.hit(surface, downX / density, downY / density).target
          if (hit != NodeView.NONE) activate(hit, downX / density, downY / density)
          host.sync()
        } else {
          host.resizeMove(target, x, y)
        }
      }
      MotionEvent.ACTION_CANCEL -> resizing = NodeView.NONE
    }
    return true
  }

  private fun watchLongPress(event: MotionEvent) {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        pressX = event.x
        pressY = event.y
        postDelayed(longPress, ViewConfiguration.getLongPressTimeout().toLong())
      }
      MotionEvent.ACTION_MOVE ->
        if (hypot(event.x - pressX, event.y - pressY) > touchSlop) removeCallbacks(longPress)
      else -> removeCallbacks(longPress)
    }
  }

  internal fun track(view: ViewGroup, event: MotionEvent, surface: Int, deliver: (MotionEvent) -> Unit): Boolean {
    val x = event.x / density
    val y = event.y / density
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        touching = true
        downX = event.x
        downY = event.y
        val hit = downHit.target
        touchAction = downHit.touchAction
        val isFlingStop = SystemClock.uptimeMillis() - lastFling < FLING_GRACE
        isTap = true
        lastX = x
        lastY = y
        pressed = if (isFlingStop) NodeView.NONE else hit
        if (pressed != NodeView.NONE) {
          host.press(pressed)
          host.send(pressed, "pointerdown", x, y)
          host.sync()
          isShowPressPending = true
          postDelayed(showPress, ViewConfiguration.getTapTimeout().toLong())
          postDelayed(fadeTapHighlight, ViewConfiguration.getLongPressTimeout().toLong())
        }
        longPresses.arm(view, hit, event)
        stranded = touchTarget(view, hit)?.takeUnless { reaches(view, it, event) }
      }
      MotionEvent.ACTION_MOVE -> {
        if (isTap && hypot(event.x - downX, event.y - downY) > touchSlop) {
          isTap = false
          endTapHighlight(isCanceled = true)
        }
        if (pressed != NodeView.NONE && (x != lastX || y != lastY)) {
          lastX = x
          lastY = y
          host.send(pressed, "pointermove", x, y)
          host.sync()
        }
        if (!isTap) longPresses.disarm()
      }
      MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_CANCEL -> {
        endTapHighlight(isCanceled = true)
        longPresses.disarm()
        if (pressed != NodeView.NONE) release()
      }
    }
    val target = stranded
    if (target == null) deliver(event) else forward(view, target, event)
    val action = event.actionMasked
    if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
      touching = false
      stranded = null
    }
    if (action == MotionEvent.ACTION_UP) longPresses.disarm()
    if (action == MotionEvent.ACTION_UP && pressed != NodeView.NONE) {
      val target = pressed
      lastX = x
      lastY = y
      if (isTap && isShowPressPending) showTapHighlight()
      endTapHighlight()
      release("pointerup")
      if (isTap && contains(target, host.hit(surface, x, y).target)) activate(target, x, y)
    }
    return true
  }

  private fun touchTarget(view: ViewGroup, hit: Int): View? {
    val node = views[hit] ?: return null
    node.embedded?.takeIf { it.isShown }?.let { return it }
    node.scroll?.let { return it }
    var current = node.geometricParent
    while (current != null && current !== view) {
      if (current is ScrollBox) return current
      current = (current as? NodeView)?.geometricParent ?: current.parent
    }
    return null
  }

  private fun reaches(view: ViewGroup, target: View, event: MotionEvent): Boolean {
    val at = IntArray(2)
    view.getLocationInWindow(at)
    val x = at[0] + event.x
    val y = at[1] + event.y
    var current: View = target
    while (current !== view) {
      current.getLocationInWindow(at)
      if (x < at[0] || y < at[1] || x >= at[0] + current.width || y >= at[1] + current.height) return false
      current = current.parent as? View ?: return false
    }
    return true
  }

  private fun forward(view: ViewGroup, target: View, event: MotionEvent) {
    val from = IntArray(2)
    val to = IntArray(2)
    view.getLocationInWindow(from)
    target.getLocationInWindow(to)
    val moved = MotionEvent.obtain(event)
    moved.offsetLocation((from[0] - to[0]).toFloat(), (from[1] - to[1]).toFloat())
    target.dispatchTouchEvent(moved)
    moved.recycle()
  }

  private fun showTapHighlight() {
    if (!isShowPressPending || pressed == NodeView.NONE) return
    isShowPressPending = false
    isHighlightOver = false
    host.tapHighlight(pressed, ++highlighted)
  }

  internal fun tapHighlighted(press: Int, values: FloatArray) {
    if (press != highlighted) return
    tapHighlight.show(values)
    if (isHighlightOver) tapHighlight.fade()
  }

  private fun endTapHighlight(isCanceled: Boolean = false) {
    if (isCanceled) highlighted++
    isHighlightOver = true
    isShowPressPending = false
    removeCallbacks(showPress)
    removeCallbacks(fadeTapHighlight)
    tapHighlight.fade()
  }

  private fun lateHighlights(): String =
    listOf(true, false).joinToString(" ") { isCanceled ->
      val press = ++highlighted
      isHighlightOver = false
      endTapHighlight(isCanceled)
      tapHighlighted(press, FloatArray(17) { 1f })
      if (tapHighlight.isFading) "fading" else if (tapHighlight.visibility == VISIBLE) "shown" else "hidden"
    }

  private fun touchMoving(): String {
    val view = views.values.firstOrNull { it.played != null } ?: return "no track"
    val rest = floatArrayOf(view.width / 2f, view.height / 2f)
    val origin = Rect().also { offsetDescendantRectToMyCoords(view, it) }
    fun touches(): String {
      val track = tracks.track(view.nodeId, true)
      val moved = rest.copyOf()
      if (view.composited && track != null) {
        Tracks.sample(track, System.nanoTime() / 1_000_000.0, track.out)
        moved[0] += track.out[6] * density
        moved[1] += track.out[7] * density
      } else {
        view.trackMatrix?.mapPoints(moved)
      }
      return listOf(moved, rest).joinToString(" ") { (x, y) ->
        val hit = host.hit(NodeView.NONE, (origin.left + x) / density, (origin.top + y) / density)
        if (hit.target == view.nodeId) "hit" else "missed"
      }
    }
    SystemClock.sleep(1000)
    val before = touches()
    val drawn = view.trackMatrix.toString()
    tracks.scrolled(viewport.nodeId, 0f, 500f)
    val change = if (view.trackMatrix.toString() == drawn) "held" else "scrolled"
    return "${if (view.composited) "surface" else "window"}: $before, $change, ${touches()}"
  }

  internal fun cancelPress() {
    if (pressed != NodeView.NONE) release()
  }

  private fun activate(target: Int, x: Float, y: Float) {
    val field = views[target]?.field
    if (field != null && !field.isFocused && field.isEnabled) {
      field.requestFocus()
      showKeyboard(field)
    }
    host.send(target, "click", x, y)
  }

  private fun release(type: String = "pointercancel") {
    val target = pressed
    pressed = NodeView.NONE
    host.press(NodeView.NONE)
    host.send(target, type, lastX, lastY)
    host.sync()
  }

  private fun contains(ancestor: Int, id: Int): Boolean =
    generateSequence(views[id]) { views[it.parentId] }.any { it.nodeId == ancestor }

  private fun holdFocus() {
    if (isAttachedToWindow && rootView.findFocus() == null) requestFocus()
  }

  internal fun field(id: Int): TextField? = views[id]?.field

  private fun editorHost(): EditorHost? = host.nativeModuleOf("sn.editor") as? EditorHost

  internal fun focus(id: Int) {
    val field = views[id]?.field
    if (field == null) {
      pendingFocus = id
      return
    }
    pendingFocus = NodeView.NONE
    if (!field.isFocused) silently { field.requestFocus() }
    showKeyboard(field)
  }

  internal fun blur(id: Int) {
    if (pendingFocus == id) pendingFocus = NodeView.NONE
    val field = views[id]?.field ?: return
    if (!field.isFocused) return
    silently { field.clearFocus() }
    keyboard.hideSoftInputFromWindow(field.windowToken, 0)
  }

  internal fun keys(steps: Array<String>, gap: Long) {
    for ((index, step) in steps.withIndex()) postDelayed({ press(step.substringBefore(':'), step.substringAfter(':')) }, index * gap)
  }

  private fun probeText(value: String) {
    val (fault, runs) = value.split('\u0001', limit = 2)
    val found = TextProbe(this, host, fault, runs.split('\u0002').map { it.substringBefore('\u0003') to it.substringAfter('\u0003') }).run()
    host.evaluate("globalThis.__textProbe = ${JSONObject.quote(found)}", "text-probe.js")
  }

  internal fun textWidths(text: String): Pair<Float, Float>? = views.values.firstOrNull { it.text == text }?.textWidths()

  internal fun field(): String? {
    val connection = rootView.findFocus()?.onCreateInputConnection(EditorInfo()) ?: return null
    val text = connection.getExtractedText(ExtractedTextRequest(), 0)
    if (text != null) return "${text.selectionStart},${text.selectionEnd},${text.text}"
    val before = connection.getTextBeforeCursor(1 shl 20, 0) ?: ""
    val selected = connection.getSelectedText(0) ?: ""
    return "${before.length},${before.length + selected.length},$before$selected${connection.getTextAfterCursor(1 shl 20, 0) ?: ""}"
  }

  private fun press(kind: String, value: String) {
    if (kind == "text-probe") return probeText(value)
    if (kind == "halves-probe") return host.evaluate("globalThis.__halvesProbe = ${JSONObject.quote(host.breakHalves())}", "halves-probe.js")
    if (kind == "font-probe") return FontProbe(this, value).run { host.evaluate("globalThis.__fontProbe = ${JSONObject.quote(it)}", "font-probe.js") }
    if (kind == "highlight-probe") return host.evaluate("globalThis.__highlightProbe = ${JSONObject.quote(lateHighlights())}", "highlight-probe.js")
    if (kind == "touch-probe") {
      postDelayed({ host.evaluate("globalThis.__touchProbe = ${JSONObject.quote(touchMoving())}", "touch-probe.js") }, 1000)
      return
    }
    if (kind == "scroll-probe") return host.evaluate("globalThis.__scrollProbe = ${host.scrollDuringDraw()}", "scroll-probe.js")
    if (kind == "busy") return SystemClock.sleep(value.toLong())
    if (kind == "late") {
      host.lateness = value.toLong()
      return
    }
    if (kind == "stale") {
      host.takesStaleAnswers = value == "true"
      return
    }
    val target = rootView.findFocus() ?: return
    val connection = target.onCreateInputConnection(EditorInfo()) ?: return
    fun stroke(code: Int, modifiers: Int = 0) {
      val now = SystemClock.uptimeMillis()
      for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP))
        rootView.dispatchKeyEvent(KeyEvent(now, now, action, code, 0, modifiers))
    }
    fun soft(code: Int, scan: Int) {
      val now = SystemClock.uptimeMillis()
      for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP))
        connection.sendKeyEvent(
          KeyEvent(now, now, action, code, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, scan, KeyEvent.FLAG_SOFT_KEYBOARD)
        )
    }
    when (kind) {
      "insert" -> connection.commitText(value, 1)
      "delete" -> connection.deleteSurroundingText(1, 0)
      "enter" -> if (target is TextField) stroke(KeyEvent.KEYCODE_ENTER) else soft(KeyEvent.KEYCODE_ENTER, 28)
      "backspace" -> soft(KeyEvent.KEYCODE_DEL, 14)
      "press" -> press(value, false)
      "paste" -> connection.performContextMenuAction(android.R.id.paste)
      "undo" -> if (target is TextField) target.onTextContextMenuItem(android.R.id.undo) else stroke(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON)
      "mark" -> connection.setComposingText(value, 1)
      "unmark" -> connection.finishComposingText()
      "caret" -> connection.setSelection(value.toInt(), value.toInt())
      "correct" -> {
        val caret = connection.getTextBeforeCursor(1 shl 20, 0)?.length ?: return
        connection.beginBatchEdit()
        connection.setComposingRegion(caret - value.length, caret)
        connection.commitText(value, 1)
        connection.endBatchEdit()
      }
      "hardware" ->
        for (event in KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD).getEvents(value.toCharArray()).orEmpty())
          rootView.dispatchKeyEvent(event)
    }
  }

  internal fun type(id: Int, text: String, marked: Array<String>) {
    (nativeViews[id] as? SnFrameView)?.let {
      it.insert(text)
      return
    }
    val field = views[id]?.field ?: return
    if (!field.isFocused) {
      field.requestFocus()
      showKeyboard(field)
    }
    if (marked.isEmpty()) field.type(text) else field.compose(text, marked)
  }

  internal fun scrollTo(id: Int, x: Float, y: Float) {
    val box = box(id) ?: run {
      if (x == 0f && y == 0f) clipOffsets.remove(id) else clipOffsets[id] = PointF(x * density, y * density)
      views[id]?.clipOffset(clipOffsets[id])
      transitions.scrolled()
      return host.scroll(id, x, y)
    }
    scripted { box.scrollToExact(x, y, density) }
  }

  internal fun scrollBy(id: Int, dx: Float, dy: Float) {
    val box = box(id) ?: return
    scripted { box.scrollToExact(box.cssX(density) + dx, box.cssY(density) + dy, density) }
    pendingScrolls.remove(box)
    report(box)
  }

  internal fun snap(box: ScrollBox, dx: Int, dy: Int): IntArray? {
    val target = host.snap(box.nodeId, box.cssX(density), box.cssY(density), dx / density, dy / density) ?: return null
    return intArrayOf((target[0] * density).roundToInt(), (target[1] * density).roundToInt())
  }

  private fun box(id: Int): ScrollBox? = if (id == 0) viewport else views[id]?.scroll

  private fun silently(body: () -> Unit) {
    quiet = true
    try {
      body()
    } finally {
      quiet = false
    }
  }

  private fun scripted(body: () -> Unit) {
    programmatic = true
    try {
      body()
    } finally {
      programmatic = false
    }
  }

  private fun showKeyboard(field: TextField) {
    if (!field.showSoftInputOnFocus) return
    if (!keyboard.showSoftInput(field, 0)) field.post { if (field.isFocused) keyboard.showSoftInput(field, 0) }
  }

  private fun scrolled(box: ScrollBox) {
    transitions.scrolled()
    for (view in proxied) (view.parent as? View)?.invalidate()
    host.scroll(box.nodeId, box.cssX(density), box.cssY(density))
    tracks.scrolled(box.nodeId, box.cssX(density), box.cssY(density))
    accessibility.scrolled(box.nodeId)
    frameObservers()
    if (touching && !programmatic && pressed != NodeView.NONE) release()
    if (!touching && !programmatic) lastFling = SystemClock.uptimeMillis()
    if (!programmatic) userScrolls.add(box)
    pendingScrolls.add(box)
    postFrame()
  }

  private fun report(box: ScrollBox) {
    val x = box.cssX(density)
    val y = box.cssY(density)
    if (x == box.reportedX && y == box.reportedY) return
    box.reportedX = x
    box.reportedY = y
    host.scrolled(box.nodeId, x, y)
  }

  internal fun requestFrame() {
    frameWanted = true
    postFrame()
  }

  private val dueWake = Runnable { requestFrame() }

  internal fun wakeAt(delay: Long) {
    removeCallbacks(dueWake)
    postDelayed(dueWake, delay)
  }

  private fun postFrame() {
    if (framePosted || isDestroyed) return
    framePosted = true
    Choreographer.getInstance().postFrameCallback(frameCallback)
  }

  private fun frame(nanos: Long) {
    framePosted = false
    val boxes = pendingScrolls.toList()
    pendingScrolls.clear()
    for (box in boxes) report(box)
    for (box in userScrolls.toList()) {
      if (box in boxes || !box.isSettled) continue
      userScrolls.remove(box)
      host.scrollEnded(box.nodeId)
    }
    if (userScrolls.isNotEmpty()) postFrame()
    if (frameWanted) {
      frameWanted = false
      host.frame(nanos)
    }
  }

  private fun applyInsets(insets: WindowInsetsCompat) {
    val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
    if (bars != this.bars) {
      this.bars = bars
      if (!isCovered) applyStage()
    }
    padBars()
    val next = cssInsets()
    if (!next.contentEquals(safeArea)) {
      safeArea = next
      refreshEnv()
    }
    val status = insets.getInsets(WindowInsetsCompat.Type.statusBars()).top
    if (status != statusBarHeight) {
      statusBarHeight = status
      invalidate()
    }
    val ime = max(0, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom - if (isCovered) 0 else bars.bottom)
    if (ime == keyboardOverlap) return
    keyboardOverlap = ime
    applyKeyboard()
  }

  private fun applyKeyboard() {
    val mode = host.viewportMode() shr 4
    keyboardMode = mode
    val resized = if (mode == 1) keyboardOverlap else 0
    if (resized != resizedByKeyboard && width > 0) {
      resizedByKeyboard = resized
      if (resources.displayMetrics.density != density) requestLayout() else updateEnv(width, height - resized)
    }
    host.keyboard(keyboardOverlap / density)
    val inset = if (mode == 0) keyboardOverlap else 0
    if (inset != keyboardInset) {
      keyboardInset = inset
      viewport.setPadding(0, 0, 0, inset)
    }
    if (keyboardOverlap > 0 && mode != 2) post(::revealFocused)
  }

  private fun applyStage() {
    val params = layoutParams as? ViewGroup.MarginLayoutParams ?: return
    val margins = if (isCovered) Insets.NONE else bars
    if (params.leftMargin != margins.left || params.topMargin != margins.top || params.rightMargin != margins.right ||
      params.bottomMargin != margins.bottom
    ) {
      params.setMargins(margins.left, margins.top, margins.right, margins.bottom)
      layoutParams = params
    }
    (parent as? View)?.setBackgroundColor(canvasColor)
    padBars()
    ViewCompat.requestApplyInsets(this)
  }

  private fun revealFocused() {
    val node = (findFocus() as? TextField)?.parent as? NodeView ?: return
    isRevealing = true
    try {
      scripted { node.requestRectangleOnScreen(Rect(0, 0, node.width, node.height), true) }
    } finally {
      isRevealing = false
    }
  }

  @Suppress("DEPRECATION")
  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    viewTreeObserver.addOnGlobalFocusChangeListener(focusListener)
    viewTreeObserver.addOnPreDrawListener(beforeDraw)
    holdFocus()
    accessibility.attach()
    addOnUnhandledKeyEventListener(keyListener)
    context.contentResolver.registerContentObserver(
      Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE),
      false,
      motionObserver,
    )
    context.contentResolver.registerContentObserver(Settings.Secure.getUriFor(HIGH_TEXT_CONTRAST), false, motionObserver)
    context.getSystemService(InputManager::class.java)?.registerInputDeviceListener(inputDevices, Handler(Looper.getMainLooper()))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val listener = UiModeManager.ContrastChangeListener { motionObserver.onChange(false) }
      context.getSystemService(UiModeManager::class.java)?.addContrastChangeListener(context.mainExecutor, listener)
      contrastListener = listener
    }
    backDispatcher = findViewTreeOnBackPressedDispatcherOwner()?.onBackPressedDispatcher?.also { it.addCallback(backCallback) }
    val window = (context as? Activity)?.window ?: return
    WindowCompat.setDecorFitsSystemWindows(window, false)
    @Suppress("DEPRECATION")
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    @Suppress("DEPRECATION")
    window.statusBarColor = Color.TRANSPARENT
    @Suppress("DEPRECATION")
    window.navigationBarColor = Color.TRANSPARENT
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isStatusBarContrastEnforced = false
      window.isNavigationBarContrastEnforced = false
    }
    window.attributes =
      window.attributes.apply {
        layoutInDisplayCutoutMode =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
          } else {
            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
          }
      }
    ViewCompat.requestApplyInsets(this)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnGlobalFocusChangeListener(focusListener)
    viewTreeObserver.removeOnPreDrawListener(beforeDraw)
    accessibility.detach()
    removeOnUnhandledKeyEventListener(keyListener)
    context.contentResolver.unregisterContentObserver(motionObserver)
    context.getSystemService(InputManager::class.java)?.unregisterInputDeviceListener(inputDevices)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      (contrastListener as? UiModeManager.ContrastChangeListener)?.let {
        context.getSystemService(UiModeManager::class.java)?.removeContrastChangeListener(it)
      }
    }
    contrastListener = null
    backCallback.remove()
    backDispatcher = null
    super.onDetachedFromWindow()
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (visibility != VISIBLE) for (store in stores) store.flush()
    if (hidden == (visibility != VISIBLE)) return
    hidden = !hidden
    CrashMonitor.visible(!hidden)
    host.visibility(hidden)
    if (!hidden) return
    Restoration.save(context)
    Halves.toJs { Launches.main.post { if (hidden) Restoration.save(context) } }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (w == viewportWidth && h - resizedByKeyboard == viewportHeight) return
    updateEnv(w, h - resizedByKeyboard)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    (host.nativeModuleOf("sn.system") as? SystemHost)?.languagesChanged()
    systemSheet = null
    refreshEnv()
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val width = MeasureSpec.getSize(widthMeasureSpec)
    val height = MeasureSpec.getSize(heightMeasureSpec)
    setMeasuredDimension(width, height)
    for (child in listOf(viewport, transitions.layer, tapHighlight, editor, selection)) {
      child.measure(
        MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
      )
    }
    for (bar in chromeBars) {
      bar?.measure(
        MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(height, MeasureSpec.AT_MOST),
      )
    }
  }

  internal fun setBar(edge: Int, view: View?) {
    val old = chromeBars[edge]
    if (old === view) return
    if (old != null) removeView(old)
    chromeBars[edge] = view
    if (view != null) {
      (view.parent as? ViewGroup)?.removeView(view)
      addView(view)
    }
    padBars()
    requestLayout()
    if (view == null) resizeBars()
  }

  internal fun bar(edge: Int): View? = chromeBars[edge]

  private fun padBars() {
    val inset = if (isCovered) bars else Insets.NONE
    chromeBars[0]?.setPadding(inset.left, inset.top, inset.right, 0)
    chromeBars[1]?.setPadding(inset.left, 0, inset.right, inset.bottom)
  }

  private fun resizeBars() {
    var isChanged = false
    for ((edge, bar) in chromeBars.withIndex()) {
      val height = bar?.measuredHeight ?: 0
      if (height == chromeHeights[edge]) continue
      chromeHeights[edge] = height
      isChanged = true
    }
    if (isChanged) post { if (!isDestroyed) refreshEnv() }
  }

  private fun cssInsets() = floatArrayOf(bars.top / density, bars.right / density, bars.bottom / density, bars.left / density)

  private fun pageSafeArea(): FloatArray =
    floatArrayOf(
      max(safeArea[0], chromeHeights[0] / density),
      safeArea[1],
      max(safeArea[2], chromeHeights[1] / density),
      safeArea[3],
    )

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    if (viewportWidth >= 0 && resources.displayMetrics.density != density) updateEnv(r - l, b - t - resizedByKeyboard)
    viewport.layout(0, 0, r - l, b - t)
    transitions.layer.layout(0, 0, r - l, b - t)
    tapHighlight.layout(0, 0, r - l, b - t)
    selection.layout(0, 0, r - l, b - t)
    editor.layout(0, 0, r - l, b - t)
    chromeBars[0]?.let { it.layout(0, 0, r - l, it.measuredHeight) }
    chromeBars[1]?.let { it.layout(0, b - t - it.measuredHeight, r - l, b - t) }
    resizeBars()
  }

  private fun rescale(scale: Float) {
    viewport.keep(density)
    for (view in views.values) view.scroll?.keep(density)
    for (offset in clipOffsets.values) offset.set(offset.x / density * scale, offset.y / density * scale)
    density = scale
    typesetter.density = scale
    Halves.toJs { measuring.density = scale }
    safeArea = cssInsets()
  }

  private fun refreshEnv() {
    if (viewportWidth < 0) return
    if (resources.displayMetrics.density != density) requestLayout() else updateEnv(viewportWidth, viewportHeight)
  }

  private fun updateEnv(width: Int, height: Int) {
    val scale = resources.displayMetrics.density
    val isRescaled = scale != density
    if (isRescaled) rescale(scale)
    viewportWidth = width
    viewportHeight = height
    if (systemSheet == null) {
      val sheet = MaterialTokens.sheet(context)
      systemSheet = sheet
      host.setSystemSheet(sheet)
    }
    val configuration = resources.configuration
    val dark =
      preferredDark ?: (configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES)
    val reducedMotion =
      preferredReducedMotion
        ?: (Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f)
    this.reducedMotion = reducedMotion
    val highContrast =
      Settings.Secure.getInt(context.contentResolver, HIGH_TEXT_CONTRAST, 0) == 1 ||
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
        context.getSystemService(UiModeManager::class.java)?.contrast == 1f
    val params = layoutParams as? ViewGroup.MarginLayoutParams
    host.setScreen(
      (this.width + (params?.leftMargin ?: 0) + (params?.rightMargin ?: 0)) / density,
      (this.height + (params?.topMargin ?: 0) + (params?.bottomMargin ?: 0)) / density,
    )
    val isResized = host.setEnv(
      width / density,
      height / density,
      preferredFontScale ?: configuration.fontScale,
      dark,
      reducedMotion,
      highContrast,
      display?.isHdr == true,
      Pointers.of(configuration),
      pageSafeArea(),
      scale,
    )
    if (isRescaled) (host.nativeModuleOf("sn.system") as? SystemHost)?.emitScaled(scale.toDouble())
    if (isRescaled) {
      selection.rescale()
      if (keyboardOverlap > 0) host.keyboard(keyboardOverlap / density)
    }
    host.environmentChanged(isResized)
    frameObservers()
  }

  private fun windowSize(): Pair<Int, Int> {
    if (width > 0 && height > 0) return width to height
    val activity = context as? Activity
    if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val bounds = activity.windowManager.currentWindowMetrics.bounds
      return bounds.width() to bounds.height()
    }
    val metrics = resources.displayMetrics
    return metrics.widthPixels to metrics.heightPixels
  }

  private companion object {
    private const val TAG = "Nativium"
    private const val DEV_ENGINE = "nativium-dev:engine"
    private const val MAIN_SCRIPT = "main.js"
    private const val HIGH_TEXT_CONTRAST = "high_text_contrast_enabled"
    private const val FLING_GRACE = 100L
    private const val POOL_LIMIT = 256
    private const val DARK_CANVAS = 0xFF121212.toInt()
  }
}
