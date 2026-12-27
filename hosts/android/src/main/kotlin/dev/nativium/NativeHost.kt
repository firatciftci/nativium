package dev.nativium

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ComponentCallbacks2
import android.content.Intent
import android.content.res.Configuration
import android.content.res.AssetManager
import android.graphics.Bitmap
import android.icu.text.BreakIterator
import android.icu.util.ULocale
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.LocaleList
import android.os.Looper
import android.view.WindowManager
import android.view.autofill.AutofillManager
import android.widget.EditText
import com.facebook.soloader.nativeloader.NativeLoader
import com.facebook.soloader.nativeloader.SystemDelegate
import java.io.File
import java.lang.ref.PhantomReference
import java.lang.ref.Reference
import java.lang.ref.ReferenceQueue
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject

internal typealias FieldAnswer = (String?, Int, Int) -> Unit

internal class Hit(val target: Int = NodeView.NONE, val resizer: Int = NodeView.NONE, val touchAction: Int = TOUCH_AUTO)

internal class NativeHost(private val page: NativiumView, baseURL: String, url: String) : NativeSink, NetworkSink {
  private val view: NativiumView
    get() {
      Halves.requireUi()
      return page
    }
  private val handler = Handler(Looper.getMainLooper())
  private val timing = Handler(Halves.looper)
  private val timers = HashMap<Int, Runnable>()
  private val measured = FloatArray(16)
  private val cookies = Clients.cookies(page.context)
  val measuring: Typesetter get() = page.measuring

  init {
    nativeSetCacheDirectory(UnitCache.directory(page.context).path)
  }

  private val inspector = Any()
  private val droppedReplies = ConcurrentHashMap<Int, MutableSet<Int>>()
  @Volatile
  private var handle = nativeCreate(measured, DeviceName.of(page.windowId), baseURL, url, LocaleList.getDefault().toLanguageTags())
  private val isInspectable = nativeIsInspectable()

  init {
    if (playsTracks()) nativePlayTracks(handle)
  }

  private val pressure = object : ComponentCallbacks2 {
    @Suppress("DEPRECATION")
    override fun onTrimMemory(level: Int) {
      when {
        level >= ComponentCallbacks2.TRIM_MEMORY_COMPLETE || level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL -> purge(true)
        level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND -> purge(Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
      }
    }

    @Deprecated("Deprecated in Java")
    override fun onLowMemory() = purge(true)

    override fun onConfigurationChanged(newConfig: Configuration) = Unit
  }

  init {
    view.context.applicationContext.registerComponentCallbacks(pressure)
  }

  private fun purge(isCritical: Boolean) {
    if (handle == 0L) return
    Clients.relieve(isCritical)
    nativePurge(handle)
    Thread({
      val queue = ReferenceQueue<Any>()
      val sentinel = PhantomReference(Any(), queue)
      Runtime.getRuntime().gc()
      queue.remove(COLLECTED_WAIT_MS)
      Reference.reachabilityFence(sentinel)
      nativeReturnFreed()
    }, "nativium-purge").start()
  }
  private val modules = NativeModules(page, this)

  fun nativeBind(name: String, hash: String): Int = modules.bind(name, hash)

  fun nativeModuleOf(name: String): NativeModule? = modules.moduleOf(name)

  fun nativeSignaturesOf(name: String): Array<String> = modules.moduleOf(name)?.nativeSignatures ?: emptyArray()

  fun nativeRunsAnywhere(name: String): Boolean = modules.runsAnywhere(name)

  fun nativeScratch(buffer: java.nio.ByteBuffer) {
    modules.scratch = buffer
  }

  fun nativeErrorName(error: Throwable): String? =
    if (modules.isLeaving && error is NativeViewClosed) null else DOMException.nameOf(error)

  fun nativeErrorMessage(error: Throwable): String = DOMException.messageOf(error)

  fun nativeControl(target: Double, op: Int): Double = modules.control(target, op)

  override fun settleSpec(call: Double, ok: Boolean, result: NativeResult?, name: String, message: String) =
    deliverSpec(call, if (ok) 0 else 2, result, name, message, false)

  override fun streamSpec(stream: Double, state: Int, result: NativeResult?, name: String, message: String) =
    deliverSpec(stream, state, result, name, message, true)

  private fun deliverSpec(target: Double, state: Int, result: NativeResult?, name: String, message: String, isStream: Boolean) {
    if (handle == 0L) return
    when (result) {
      null, NativeResult.Void -> nativeDeliverSpec(handle, isStream, target, state, 0, 0.0, name, message, null)
      is NativeResult.Number -> nativeDeliverSpec(handle, isStream, target, state, 1, result.value, null, null, null)
      is NativeResult.Bool -> nativeDeliverSpec(handle, isStream, target, state, 2, if (result.value) 1.0 else 0.0, null, null, null)
      is NativeResult.Text -> nativeDeliverSpec(handle, isStream, target, state, 3, 0.0, result.value, null, null)
      is NativeResult.Bytes -> nativeDeliverSpec(handle, isStream, target, state, 4, 0.0, null, null, result.value)
    }
  }

  override fun emitSpec(base: Int, slot: Int, data: ByteArray?, target: Double): ByteArray? =
    if (handle == 0L || isClosing) null else nativeEmitSpec(handle, base + slot, base, data, target)

  override fun postSpec(base: Int, slot: Int, data: ByteArray?, target: Double, latest: String?) {
    if (handle != 0L && !isClosing) nativePostSpec(handle, base + slot, base, data, target, latest)
  }

  override fun delivered(body: () -> Unit) = Halves.afterEvents(body)

  override fun invokeSpec(id: Double, data: ByteArray?): ByteArray? = if (handle == 0L) null else nativeInvokeSpec(handle, id, data)

  override fun releaseSpec(id: Double) {
    if (handle != 0L) nativeReleaseSpec(handle, id)
  }

  fun setEnv(
    width: Float,
    height: Float,
    fontScale: Float,
    dark: Boolean,
    reducedMotion: Boolean,
    highContrast: Boolean,
    highDynamicRange: Boolean,
    pointers: Pointers,
    safeArea: FloatArray,
    scale: Float,
  ) = nativeSetEnv(
    handle,
    width,
    height,
    fontScale,
    dark,
    reducedMotion,
    highContrast,
    highDynamicRange,
    pointers.hover,
    pointers.coarse,
    pointers.anyHover,
    pointers.anyFine,
    safeArea[0],
    safeArea[1],
    safeArea[2],
    safeArea[3],
    scale,
  )

  fun environmentChanged(isResized: Boolean) { if (handle != 0L) nativeEnvironmentChanged(handle, isResized) }

  fun setSystemSheet(css: String) = nativeSetSystemSheet(handle, css)

  fun run(assets: AssetManager, path: String, url: String) = nativeRun(handle, assets, path, url)

  fun workerScript(url: String, redirect: Array<String?>): ByteArray? = page.workerScript(url, redirect)

  fun workerNatives(link: Long): WorkerNatives = WorkerNatives(page, link)

  fun subtle(op: String, args: Array<ByteArray>): Array<ByteArray> = Subtle.run(page.context, op, args)

  fun evaluate(source: String, url: String) = nativeEvaluate(handle, source.toByteArray(), url)

  fun evaluate(source: ByteArray, url: String) = nativeEvaluate(handle, source, url)

  fun receive(text: String) {
    if (text.contains("\"op\":\"answer\"")) answerDialog(JSONObject(text)) else nativeReceive(handle, text)
  }

  private fun answerDialog(message: JSONObject) {
    val args = message.optJSONArray("args")
    val reply = JSONObject().put("channel", "result").put("id", message.getInt("id"))
    val open = openDialog
    if (open == null) {
      reply.put("error", "no dialog is open")
    } else {
      val (shown, field) = open
      val isAccepted = args?.optString(0) == "accept"
      if (isAccepted && args.length() > 1) field?.setText(args.getString(1))
      val button = shown.getButton(if (isAccepted) AlertDialog.BUTTON_POSITIVE else AlertDialog.BUTTON_NEGATIVE)
      if (button != null) button.performClick() else shown.cancel()
      reply.put("value", JSONObject().put("answered", args?.optString(0) ?: ""))
    }
    send(reply.toString())
  }

  fun sync() { if (handle != 0L) nativeSync(handle) }

  fun svg(id: Int): FloatArray = if (handle == 0L) FloatArray(1) else nativeSvg(handle, id)

  fun svgPixels(id: Int): ByteArray = if (handle == 0L) ByteArray(0) else nativeSvgPixels(handle, id)


  fun themeColor(): Int = if (handle == 0L) 0 else nativeThemeColor(handle)

  fun body(): Int = if (handle == 0L) NodeView.NONE else nativeBody(handle)

  fun viewportMode(): Int = if (handle == 0L) 0 else nativeViewportMode(handle)

  fun pieces(id: Int): FloatArray = if (handle == 0L) FloatArray(0) else nativePieces(handle, id)

  fun staleCaptures(): IntArray = if (handle == 0L) IntArray(0) else nativeStaleCaptures(handle)

  fun clip(id: Int): FloatArray = if (handle == 0L) FloatArray(1) else nativeClip(handle, id)

  fun mask(id: Int): ByteArray = if (handle == 0L) ByteArray(24) else nativeMask(handle, id)

  fun svgFilter(id: Int, index: Int, area: FloatArray, image: Bitmap) {
    if (handle == 0L) return
    val buffer = ByteBuffer.allocate(image.width * image.height * 4)
    image.copyPixelsToBuffer(buffer)
    if (nativeSvgFilter(handle, id, index, area[0], area[1], area[2], area[3], image.width, image.height, buffer.array())) {
      buffer.rewind()
      image.copyPixelsFromBuffer(buffer)
    }
  }

  fun svgImage(id: Int, width: Float, height: Float): FloatArray =
    if (handle == 0L) FloatArray(1) else nativeSvgImage(handle, id, width, height)

  fun paint(id: Int): FloatArray = if (handle == 0L) FloatArray(4) else nativePaint(handle, id)

  fun textPaint(id: Int): FloatArray = if (handle == 0L) FloatArray(0) else nativeTextPaint(handle, id)

  fun layerTile(raw: FloatArray, width: Float, height: Float, ratio: Float): FloatArray =
    nativeLayerTile(raw, width, height, ratio)

  fun borderImagePieces(raw: FloatArray, width: Float, height: Float): FloatArray =
    nativeBorderImagePieces(raw, width, height)

  fun decodeFont(data: ByteArray): ByteArray = if (handle == 0L) ByteArray(0) else nativeDecodeFont(handle, data)

  fun scriptFont(url: String): ByteArray? = nativeScriptFont(url)

  fun localFont(name: String): Pair<File, Int>? {
    val found = nativeLocalFont(name) ?: return null
    return File(found.substringAfter(':')) to found.substringBefore(':').toInt()
  }

  fun fontCoverage(data: ByteArray): IntArray? = if (handle == 0L) null else nativeFontCoverage(handle, data)

  fun fontPalette(program: String, table: ByteArray): IntArray? = nativeFontPalette(program, table)

  fun fontsMoved(invalidates: Boolean) { if (handle != 0L) nativeFontsMoved(handle, invalidates) }

  fun fontsLoaded() { if (handle != 0L) nativeFontsLoaded(handle) }

  fun fontFaces(faces: Array<String>) = page.fonts.show(faces.map(WebFace::parse))

  fun takeFonts(): Map<String, List<ShownFace>> = page.fonts.shown

  fun showFonts(faces: Map<String, List<ShownFace>>) = view.showFonts(faces)

  fun loadFont(index: Int) = page.fonts.load(index)

  fun fontStatus(index: Int, status: Int) { if (handle != 0L) nativeFontStatus(handle, index, status) }

  fun fontsChanged() { if (handle != 0L) nativeFontsChanged(handle) }

  fun tapHighlight(id: Int, press: Int) { if (handle != 0L) nativeTapHighlight(handle, id, press) }

  fun tapHighlighted(press: Int, values: FloatArray) = view.tapHighlighted(press, values)

  fun hit(surface: Int, x: Float, y: Float): Hit {
    if (handle == 0L) return Hit()
    val (played, transforms) = view.tracks.transforms()
    val (target, resizer, touchAction) = nativeHit(handle, surface, x, y, played, transforms)
    return if (target == NodeView.NONE) Hit() else Hit(target, resizer, touchAction)
  }

  fun resizeBegin(id: Int, x: Float, y: Float) { if (handle != 0L) nativeResizeBegin(handle, id, x, y) }

  fun resizeMove(id: Int, x: Float, y: Float) { if (handle != 0L) nativeResizeMove(handle, id, x, y) }

  fun surface(id: Int, width: Float, insets: FloatArray?) { if (handle != 0L) nativeSurface(handle, id, width, insets) }


  fun press(id: Int) { if (handle != 0L) nativePress(handle, id) }

  fun dispatch(id: Int, type: String, x: Float = Float.NaN, y: Float = Float.NaN): Boolean =
    handle != 0L && nativeDispatch(handle, id, type, x, y, true)

  fun send(id: Int, type: String, x: Float, y: Float) { if (handle != 0L) nativeDispatch(handle, id, type, x, y, false) }

  fun attribute(id: Int, name: String): String? = if (handle == 0L) null else nativeAttribute(handle, id, name)

  private val inputs = ArrayDeque<() -> Unit>()
  private val answers = HashMap<Int, FieldAnswer>()
  private var asked = 0
  private var isTakingInputs = false
  var lateness = 0L
  var takesStaleAnswers = false

  fun queue(input: () -> Unit) {
    inputs += { if (handle != 0L) input() }
    if (lateness > 0) handler.postDelayed({ takeInputs(1) }, lateness) else takeInputs()
  }

  private fun queue(answer: FieldAnswer, input: (Int) -> Unit) {
    val token = ++asked
    answers[token] = answer
    queue { input(token) }
  }

  private fun takeInputs(limit: Int = Int.MAX_VALUE) {
    if (isTakingInputs) return
    isTakingInputs = true
    try {
      var left = limit
      while (inputs.isNotEmpty() && left-- > 0) inputs.removeFirst()()
    } finally {
      isTakingInputs = false
    }
  }

  fun edit(id: Int, base: TextField.Shown, next: TextField.Shown, isFocused: Boolean, answer: FieldAnswer) = queue(answer) { token ->
    nativeEdit(
      handle, token, id, base.text, base.start, base.end, base.markedStart, base.markedEnd,
      next.text, next.start, next.end, next.markedStart, next.markedEnd, isFocused,
    )
  }

  fun selected(id: Int, anchor: Int, focus: Int, length: Int, answer: FieldAnswer) =
    queue(answer) { token -> nativeSelected(handle, token, id, anchor, focus, length) }

  fun returned(id: Int, answer: FieldAnswer) = queue(answer) { token -> nativeReturned(handle, token, id) }

  fun fieldAnswered(token: Int, text: String?, start: Int, end: Int) {
    Halves.requireUi()
    answers.remove(token)?.invoke(text, start, end)
  }

  fun key(id: Int, key: String): Boolean {
    takeInputs()
    return handle != 0L && nativeKey(handle, id, key)
  }

  fun focused(id: Int) { if (handle != 0L) nativeFocused(handle, id) }

  fun a11y(): Array<ByteArray> = if (handle == 0L) emptyArray() else nativeA11y(handle)

  fun setReader(on: Boolean) { if (handle != 0L) nativeSetReader(handle, on) }

  fun roleName(code: Int): String = nativeRoleName(code)

  fun a11yFind(start: Int, key: String, forwards: Boolean): Int =
    if (handle == 0L) 0 else nativeA11yFind(handle, start, key, forwards)

  fun a11yFindKeys(): String = nativeA11yFindKeys()

  fun brokenImage(): String = nativeBrokenImage()

  fun action(id: Int, name: String, value: String = ""): Boolean {
    takeInputs()
    return handle != 0L && nativeAction(handle, id, name, value)
  }

  fun hardwareKey(code: String, key: String, down: Boolean, modifiers: Int, repeat: Boolean): Boolean {
    takeInputs()
    return handle != 0L && nativeHardwareKey(handle, code, key, down, modifiers, repeat)
  }

  fun reader(): String = view.accessibility.readerJSON()

  fun dateFormats(): String = DateFormats.json(page.context)

  fun intlData(kind: String, tag: String, request: String): String =
    synchronized(IntlData) {
      if (kind == "gap") IntlData.gap(page.appFiles, tag)
      else IntlCollation.data(kind, tag, request) ?: IntlData.data(page.context, kind, tag, request)
    }

  fun back(animated: Boolean = false): Boolean = handle != 0L && nativeBack(handle, animated)

  fun allowsLoad(directive: String, url: String): Boolean {
    if (handle == 0L) return true
    val flags = nativeCheckLoad(handle, directive, url)
    if (flags and VIOLATED != 0) handler.post { if (handle != 0L) nativeReportLoad(handle, directive, url) }
    return flags and BLOCKED == 0
  }

  fun visibility(hidden: Boolean) { if (handle != 0L) nativeVisibility(handle, hidden) }

  fun markPrerendering() { if (handle != 0L) nativeMarkPrerendering(handle) }

  fun activate() { if (handle != 0L) nativeActivate(handle) }

  fun keyboard(inset: Float) { if (handle != 0L) nativeKeyboard(handle, inset) }

  fun scroll(id: Int, x: Float, y: Float) { if (handle != 0L) nativeScroll(handle, id, x, y) }

  fun scrolled(id: Int, x: Float, y: Float) { if (handle != 0L) nativeScrolled(handle, id, x, y) }

  fun scrollEnded(id: Int) { if (handle != 0L) nativeScrollEnded(handle, id) }

  fun snap(id: Int, x: Float, y: Float, dx: Float, dy: Float): FloatArray? =
    if (handle == 0L) null else nativeSnap(handle, id, x, y, dx, dy)

  fun frame(nanos: Long) { if (handle != 0L) nativeFrame(handle, nanos) }

  fun loaded(id: Int, width: Int, height: Int, intrinsic: FloatArray = NO_INTRINSIC, orientation: Int = 1) {
    if (handle != 0L) nativeLoaded(handle, id, width, height, intrinsic[0], intrinsic[1], intrinsic[2], orientation)
  }

  fun failed(id: Int) { if (handle != 0L) nativeFailed(handle, id) }

  override fun responded(id: Int, status: Int, statusText: String, url: String, headers: Array<String>) {
    if (handle != 0L) nativeResponded(handle, id, status, statusText, url, headers)
  }

  override fun received(id: Int, chunk: ByteArray) { if (handle != 0L) nativeReceived(handle, id, chunk) }

  override fun completed(id: Int, error: String?) { if (handle != 0L) nativeCompleted(handle, id, error) }

  fun close(freed: () -> Unit) {
    isClosing = true
    onFreed = freed
    view.context.applicationContext.unregisterComponentCallbacks(pressure)
    nativeClose(handle)
    modules.leave()
    openDialog?.first?.dismiss()
    free()
  }

  @SuppressLint("NewApi")
  private fun playsTracks() = try {
    page.setAnimationMatrix(null)
    true
  } catch (_: NoSuchMethodError) {
    false
  }

  private fun free() {
    if (openDialog != null || handle == 0L) return
    synchronized(inspector) {
      if (nativeDestroy(handle)) handle = 0
    }
    if (handle != 0L) handler.post(::free)
  }

  fun freed() {
    for (runnable in timers.values) timing.removeCallbacks(runnable)
    timers.clear()
    modules.close()
    onFreed()
  }

  fun inspect(text: String): Boolean {
    if (!isInspectable || !text.contains("\"channel\":\"inspect\"")) return false
    val envelope = JSONObject(text)
    val session = envelope.getInt("session")
    val message = if (envelope.has("message")) envelope.getString("message") else null
    nativeAwaitReady(handle)
    synchronized(inspector) {
      if (handle == 0L) return false
      if (message == null) {
        nativeCloseInspector(handle, session)
        droppedReplies.remove(session)
        return false
      }
      val command = JSONObject(message)
      val method = command.optString("method")
      if (method == "Runtime.enable") droppedReplies.getOrPut(session) { ConcurrentHashMap.newKeySet() }.add(command.getInt("id"))
      else if (!isAgentMethod(method, command.optJSONObject("params"))) return false
      nativeInspect(handle, session, message.toByteArray())
      return method != "Runtime.enable"
    }
  }

  @Suppress("unused")
  fun inspected(session: Int, bytes: ByteArray) {
    val message = String(bytes, Charsets.UTF_8)
    val reply = JSONObject(message)
    if (reply.has("id") && droppedReplies[session]?.remove(reply.getInt("id")) == true) return
    if (reply.optString("method") == "Runtime.executionContextCreated") return
    page.onInspected?.invoke(JSONObject().put("channel", "inspect").put("session", session).put("message", message).toString())
  }

  private fun isAgentMethod(method: String, params: JSONObject?): Boolean {
    if (AGENT_DOMAINS.any(method::startsWith)) return true
    val objectId = params?.opt("objectId")
    return objectId is String && !objectId.startsWith("js:")
  }

  fun measure(
    text: String,
    family: String,
    size: Float,
    weight: Int,
    italic: Boolean,
    letterSpacing: Float,
    numeric: Int,
    features: String,
    out: FloatArray,
  ) = page.fonts.whileMeasuring { measuring.measure(text, family, size, weight, italic, letterSpacing, numeric, features, out) }

  fun carets(
    text: String,
    family: String,
    size: Float,
    weight: Int,
    italic: Boolean,
    letterSpacing: Float,
    numeric: Int,
    features: String,
    rtl: Boolean,
    out: FloatArray,
  ) = page.fonts.whileMeasuring { measuring.carets(text, family, size, weight, italic, letterSpacing, numeric, features, rtl, out) }

  fun render(
    frame: IntArray,
    count: Int,
    strings: Array<String?>,
    removed: IntArray,
    loads: IntArray,
    sources: Array<String?>,
    cancels: IntArray,
  ) = view.apply(frame, count, strings, removed, loads, sources, cancels)

  fun request(
    id: Int,
    method: String,
    url: String,
    headers: Array<String>,
    body: ByteArray?,
    credentials: Boolean,
    keepalive: String?,
  ) = page.network.request(id, method, url, headers, body, credentials, keepalive)

  fun requestSync(
    method: String,
    url: String,
    headers: Array<String>,
    body: ByteArray?,
    timeout: Double,
    credentials: Boolean,
  ): Array<Any?> = page.network.requestSync(method, url, headers, body, timeout, credentials)

  fun cancelRequest(id: Int) = page.network.cancel(id)

  fun scheduleTimer(id: Int, delay: Long) {
    val runnable = Runnable {
      timers.remove(id)
      nativeFireTimer(handle, id)
    }
    timers[id] = runnable
    timing.postDelayed(runnable, delay)
  }

  fun cancelTimer(id: Int) {
    timers.remove(id)?.let(timing::removeCallbacks)
  }

  fun printPaper(): FloatArray = dev.nativium.printPaper()

  fun measureView(
    node: Int,
    knownWidth: Float,
    knownHeight: Float,
    availableWidth: Float,
    availableHeight: Float,
    fontSize: Float,
    out: FloatArray,
  ): Boolean = view.measureEmbedded(node, knownWidth, knownHeight, availableWidth, availableHeight, fontSize, out)

  fun snapshot(request: String) = view.snapshot(request)

  fun printPages(
    geometry: FloatArray,
    repeats: IntArray,
    root: FloatArray,
    title: String,
    margins: FloatArray,
    texts: Array<String>,
  ) = view.printPages(geometry, repeats, root, title, margins, texts)

  fun screenshot() = view.screenshot { png -> if (handle != 0L) nativeShot(handle, png) }

  fun tap(x: Float, y: Float, surface: Int) = view.tap(x, y, surface)

  fun press(spec: String, isHeld: Boolean) = view.press(spec, isHeld)

  fun drag(x: Float, y: Float, toX: Float, toY: Float, duration: Double, surface: Int) =
    view.drag(x, y, toX, toY, duration, surface)

  fun sweep(id: Int, dy: Float, duration: Double) =
    view.sweep(id, dy, duration) { result -> if (handle != 0L) nativeSwept(handle, result) }

  fun prefer(dark: Int, fontScale: Float, reducedMotion: Int) =
    view.prefer(
      if (dark < 0) null else dark == 1,
      fontScale.takeUnless { it.isNaN() },
      if (reducedMotion < 0) null else reducedMotion == 1,
    )

  fun send(text: String) {
    if (!isClosing) page.onSend?.invoke(text)
  }

  fun reload(url: String?) {
    if (url != null && !view.navigate(url)) return
    val reload = view.onReload ?: return
    handler.post {
      navigation = reload
      if (openDialog == null) proceed()
    }
  }

  fun prerender(url: String) {
    val target = page.sameOrigin(url) ?: return
    handler.post { view.onPrerender?.invoke(target) }
  }

  fun cancelPrerender(url: String) {
    val target = page.sameOrigin(url) ?: return
    handler.post { view.onCancelPrerender?.invoke(target) }
  }

  fun cookie(url: String): String = cookies.header(url)

  fun cookieList(url: String): String = cookies.list(url)

  fun setCookie(url: String, cookie: String) = cookies.set(url, cookie)

  fun wantImages(urls: String) {
    for (url in urls.split('\n')) {
      view.images.picture(
        url,
        onError = {},
        onVector = { vector -> if (handle != 0L) nativeSetImageData(handle, url, vector.data) },
      ) { bitmap ->
        if (handle == 0L) return@picture
        val pixels = if (bitmap.config == Bitmap.Config.ARGB_8888) bitmap else bitmap.copy(Bitmap.Config.ARGB_8888, false)
        val buffer = ByteBuffer.allocate(pixels.width * pixels.height * 4)
        pixels.copyPixelsToBuffer(buffer)
        nativeSetImage(handle, url, pixels.width, pixels.height, buffer.array())
      }
    }
  }

  fun backgroundPainted(id: Int, url: String, width: Float, height: Float) {
    if (handle != 0L) nativeBackground(handle, id, url, width, height)
  }

  private var openDialog: Pair<AlertDialog, EditText?>? = null

  @Volatile
  private var isClosing = false
  private var onFreed: () -> Unit = {}
  private var link: (() -> Unit)? = null
  private var navigation: (() -> Unit)? = null

  fun dialog(kind: Int, message: String, value: String, title: String): String? {
    if (isClosing) return null
    var answer: String? = null
    val loop = DialogLoop(handler)
    val field = if (kind == 2) EditText(view.context).apply {
      setText(value)
      setSingleLine()
      selectAll()
    } else null
    val builder = AlertDialog.Builder(view.context)
      .setMessage(message)
      .setPositiveButton(android.R.string.ok) { _, _ -> answer = field?.text?.toString() ?: "" }
      .setOnDismissListener { loop.exit() }
    if (title.isNotEmpty()) builder.setTitle(title)
    if (kind != 0) builder.setNegativeButton(android.R.string.cancel, null)
    if (field != null) builder.setView(field)
    try {
      val shown = builder.show()
      openDialog = shown to field
      if (field != null) {
        field.requestFocus()
        shown.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE)
      }
    } catch (_: WindowManager.BadTokenException) {
    }
    if (openDialog != null) loop.run()
    openDialog = null
    handler.post(::resumeAfterDialog)
    return answer
  }

  private fun resumeAfterDialog() {
    if (openDialog != null) return
    proceed()
    if (isClosing) free() else nativeResumeDialog(handle)
  }

  private fun proceed() {
    val next = link ?: navigation
    link = null
    navigation = null
    if (!isClosing) next?.invoke()
  }

  fun leave(next: () -> Unit) {
    link = next
    openDialog?.first?.dismiss() ?: proceed()
  }

  fun setHistory(step: Int, action: Int) {
    view.historyChanged(step, action)
  }

  fun commitAutofill() {
    view.context.getSystemService(AutofillManager::class.java)?.commit()
  }

  fun openURL(url: String) {
    val _ = runCatching {
      view.context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }

  fun wordBreaks(text: String): IntArray {
    if (text.isEmpty()) return IntArray(0)
    val words = BreakIterator.getWordInstance(ULocale.getDefault())
    words.setText(text)
    val breaks = ArrayList<Int>()
    var at = words.first()
    while (at != BreakIterator.DONE) {
      breaks.add(at)
      at = words.next()
    }
    return breaks.toIntArray()
  }

  fun focus(id: Int) = view.focus(id)

  fun blur(id: Int) = view.blur(id)

  fun scrollTo(id: Int, x: Float, y: Float) = view.scrollTo(id, x, y)

  fun scrollBy(id: Int, dx: Float, dy: Float) = view.scrollBy(id, dx, dy)

  fun type(id: Int, text: String, marked: Array<String>) = view.type(id, text, marked)

  fun keys(steps: Array<String>, gap: Long) = view.keys(steps, gap)

  fun field(): String? = view.field()

  fun requestFrame() = view.requestFrame()

  fun breakHalves(): String = nativeBreakHalves(handle)

  fun scrollDuringDraw(): Float = nativeScrollDuringDraw(handle)

  fun playTracks(data: DoubleArray) { if (!isClosing) view.tracks.update(data) }

  fun wakeAt(delay: Long) = view.wakeAt(delay)

  fun storageLoad(scope: Int): String = page.storageLoad(scope)

  fun storageSet(key: String, value: String?, scope: Int) = page.storageSet(key, value, scope)

  fun storageSwap(key: String, from: String?, to: String?, scope: Int): Boolean = page.storageSwap(key, from, to, scope)

  fun storageClear(scope: Int) = page.storageClear(scope)

  fun storageVersion(scope: Int): Double = page.storageVersion(scope)

  private external fun nativeSetCacheDirectory(path: String)
  private external fun nativeCreate(measured: FloatArray, name: String, baseURL: String, url: String, languages: String): Long
  private external fun nativeSetSystemSheet(handle: Long, css: String)

  fun setScreen(width: Float, height: Float) {
    if (handle != 0L) nativeSetScreen(handle, width, height)
  }

  private external fun nativeSetScreen(handle: Long, width: Float, height: Float)

  private external fun nativeSetEnv(
    handle: Long,
    width: Float,
    height: Float,
    fontScale: Float,
    dark: Boolean,
    reducedMotion: Boolean,
    highContrast: Boolean,
    highDynamicRange: Boolean,
    hover: Boolean,
    coarse: Boolean,
    anyHover: Boolean,
    anyFine: Boolean,
    top: Float,
    right: Float,
    bottom: Float,
    left: Float,
    scale: Float,
  ): Boolean

  private external fun nativeEnvironmentChanged(handle: Long, isResized: Boolean)
  private external fun nativeRun(handle: Long, assets: AssetManager, path: String, url: String)
  private external fun nativeEvaluate(handle: Long, source: ByteArray, url: String)
  private external fun nativeReceive(handle: Long, text: String)
  private external fun nativeSync(handle: Long)
  private external fun nativePurge(handle: Long)
  private external fun nativeReturnFreed()
  private external fun nativeSetImage(handle: Long, url: String, width: Int, height: Int, pixels: ByteArray?)
  private external fun nativeBackground(handle: Long, id: Int, url: String, width: Float, height: Float)

  private external fun nativeSetImageData(handle: Long, url: String, data: ByteArray)
  private external fun nativeSvg(handle: Long, id: Int): FloatArray

  private external fun nativeSvgPixels(handle: Long, id: Int): ByteArray

  private external fun nativeThemeColor(handle: Long): Int

  private external fun nativeBody(handle: Long): Int

  private external fun nativeViewportMode(handle: Long): Int
  private external fun nativePieces(handle: Long, id: Int): FloatArray
  private external fun nativeStaleCaptures(handle: Long): IntArray
  private external fun nativePlayTracks(handle: Long)

  private external fun nativeClip(handle: Long, id: Int): FloatArray

  private external fun nativeMask(handle: Long, id: Int): ByteArray

  private external fun nativeSvgFilter(
    handle: Long,
    id: Int,
    index: Int,
    x: Float,
    y: Float,
    width: Float,
    height: Float,
    pixelWidth: Int,
    pixelHeight: Int,
    pixels: ByteArray,
  ): Boolean
  private external fun nativeSvgImage(handle: Long, id: Int, width: Float, height: Float): FloatArray
  private external fun nativePaint(handle: Long, id: Int): FloatArray

  private external fun nativeTextPaint(handle: Long, id: Int): FloatArray

  private external fun nativeLayerTile(raw: FloatArray, width: Float, height: Float, ratio: Float): FloatArray

  private external fun nativeBorderImagePieces(raw: FloatArray, width: Float, height: Float): FloatArray
  private external fun nativeDecodeFont(handle: Long, data: ByteArray): ByteArray

  private external fun nativeScriptFont(url: String): ByteArray?

  private external fun nativeLocalFont(name: String): String?

  private external fun nativeFontCoverage(handle: Long, data: ByteArray): IntArray?

  private external fun nativeFontPalette(program: String, table: ByteArray): IntArray?
  private external fun nativeFontsMoved(handle: Long, invalidates: Boolean)
  private external fun nativeFontsLoaded(handle: Long)
  private external fun nativeFontStatus(handle: Long, index: Int, status: Int)
  private external fun nativeFontsChanged(handle: Long)
  private external fun nativeHit(handle: Long, surface: Int, x: Float, y: Float, played: IntArray, transforms: FloatArray): IntArray

  private external fun nativeTapHighlight(handle: Long, id: Int, press: Int)
  private external fun nativeResizeBegin(handle: Long, id: Int, x: Float, y: Float)
  private external fun nativeResizeMove(handle: Long, id: Int, x: Float, y: Float)
  private external fun nativeSnap(handle: Long, id: Int, x: Float, y: Float, dx: Float, dy: Float): FloatArray?
  private external fun nativeSurface(handle: Long, id: Int, width: Float, insets: FloatArray?)
  private external fun nativeDeliverSpec(
    handle: Long,
    isStream: Boolean,
    target: Double,
    state: Int,
    kind: Int,
    number: Double,
    text: String?,
    message: String?,
    data: ByteArray?,
  )
  private external fun nativeEmitSpec(handle: Long, id: Int, source: Int, data: ByteArray?, target: Double): ByteArray?
  private external fun nativePostSpec(handle: Long, id: Int, source: Int, data: ByteArray?, target: Double, latest: String?)
  private external fun nativeInvokeSpec(handle: Long, id: Double, data: ByteArray?): ByteArray?
  private external fun nativeReleaseSpec(handle: Long, id: Double)
  private external fun nativePress(handle: Long, id: Int)
  private external fun nativeDispatch(handle: Long, id: Int, type: String, x: Float, y: Float, waits: Boolean): Boolean
  private external fun nativeAttribute(handle: Long, id: Int, name: String): String?
  private external fun nativeEdit(
    handle: Long, token: Int, id: Int,
    baseText: String, baseStart: Int, baseEnd: Int, baseMarkedStart: Int, baseMarkedEnd: Int,
    text: String, start: Int, end: Int, markedStart: Int, markedEnd: Int,
    isFocused: Boolean,
  )

  private external fun nativeSelected(handle: Long, token: Int, id: Int, anchor: Int, focus: Int, length: Int)

  private external fun nativeReturned(handle: Long, token: Int, id: Int)

  private external fun nativeBrokenImage(): String

  private external fun nativeKey(handle: Long, id: Int, key: String): Boolean
  private external fun nativeFocused(handle: Long, id: Int)
  private external fun nativeA11y(handle: Long): Array<ByteArray>
  private external fun nativeSetReader(handle: Long, on: Boolean)
  private external fun nativeRoleName(code: Int): String
  private external fun nativeA11yFind(handle: Long, start: Int, key: String, forwards: Boolean): Int
  private external fun nativeA11yFindKeys(): String
  private external fun nativeAction(handle: Long, id: Int, name: String, value: String): Boolean
  private external fun nativeHardwareKey(handle: Long, code: String, key: String, down: Boolean, modifiers: Int, repeat: Boolean): Boolean
  private external fun nativeBack(handle: Long, animated: Boolean): Boolean

  private external fun nativeCheckLoad(handle: Long, directive: String, url: String): Int

  private external fun nativeReportLoad(handle: Long, directive: String, url: String)
  private external fun nativeVisibility(handle: Long, hidden: Boolean)

  private external fun nativeMarkPrerendering(handle: Long)

  private external fun nativeActivate(handle: Long)

  private external fun nativeKeyboard(handle: Long, inset: Float)
  private external fun nativeSwept(handle: Long, result: String)
  private external fun nativeShot(handle: Long, png: String)
  private external fun nativeScroll(handle: Long, id: Int, x: Float, y: Float)
  private external fun nativeScrolled(handle: Long, id: Int, x: Float, y: Float)
  private external fun nativeScrollEnded(handle: Long, id: Int)
  private external fun nativeFrame(handle: Long, nanos: Long)
  private external fun nativeFireTimer(handle: Long, id: Int)
  private external fun nativeResumeDialog(handle: Long)
  private external fun nativeLoaded(
    handle: Long,
    id: Int,
    width: Int,
    height: Int,
    intrinsicWidth: Float,
    intrinsicHeight: Float,
    ratio: Float,
    orientation: Int,
  )
  private external fun nativeFailed(handle: Long, id: Int)
  private external fun nativeResponded(
    handle: Long,
    id: Int,
    status: Int,
    statusText: String,
    url: String,
    headers: Array<String>,
  )
  private external fun nativeReceived(handle: Long, id: Int, chunk: ByteArray)
  private external fun nativeCompleted(handle: Long, id: Int, error: String?)
  private external fun nativeClose(handle: Long)
  private external fun nativeDestroy(handle: Long): Boolean

  private external fun nativeIsInspectable(): Boolean

  private external fun nativeBreakHalves(handle: Long): String
  private external fun nativeScrollDuringDraw(handle: Long): Float
  private external fun nativeAwaitReady(handle: Long)

  private external fun nativeInspect(handle: Long, session: Int, message: ByteArray)

  private external fun nativeCloseInspector(handle: Long, session: Int)

  companion object {
    private val NO_INTRINSIC = floatArrayOf(-1f, -1f, -1f)
    private val AGENT_DOMAINS = listOf("Debugger.", "Profiler.", "HeapProfiler.")
    private const val BLOCKED = 1
    private const val VIOLATED = 2
    private const val COLLECTED_WAIT_MS = 1000L

    init {
      if (!NativeLoader.isInitialized()) NativeLoader.init(SystemDelegate())
      System.loadLibrary("hermesvm")
      System.loadLibrary("nativium")
    }

    fun load() = Unit

    @JvmStatic
    private external fun nativeWithin(body: Long)
  }
}

private class DialogExit : RuntimeException()

private class DialogLoop(private val handler: Handler) {
  private var isDone = false

  fun run() {
    running.addLast(this)
    try {
      Looper.loop()
    } catch (_: DialogExit) {
    }
    running.removeLast()
    running.lastOrNull()?.wake()
  }

  fun exit() {
    isDone = true
    wake()
  }

  private fun wake() {
    handler.post { if (running.lastOrNull()?.isDone == true) throw DialogExit() }
  }

  private companion object {
    val running = ArrayDeque<DialogLoop>()
  }
}
