package dev.nativium

import android.app.Activity
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import androidx.annotation.Keep
import dev.nativium.specs.SnCanvasViewModule
import dev.nativium.specs.SnFrameViewModule
import dev.nativium.specs.SnMediaViewModule
import dev.nativium.specs.SnMenuViewModule
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.cancellation.CancellationException
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val TAG = "Nativium"

public data class NativeStyle(
  public val accent: Int? = null,
  public val isDark: Boolean = false,
  public val fontScale: Float = 1f,
)

public interface NativePage {
  public val view: View
  public val density: Float
  public val isDark: Boolean
  public val isCanvasDark: Boolean
  public val reducedMotion: Boolean
  public val safeArea: FloatArray

  public fun screenWidth(): Float

  public fun screenHeight(): Int
}

public interface NativeStyled {
  public fun nativeStyle(style: NativeStyle)
}

public interface NativeSizing {
  public fun nativeMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int)
}

internal fun View.measureNative(widthMeasureSpec: Int, heightMeasureSpec: Int) {
  if (this is NativeSizing) nativeMeasure(widthMeasureSpec, heightMeasureSpec) else measure(widthMeasureSpec, heightMeasureSpec)
}

public open class DOMException(public val name: String, message: String) : Exception(message) {
  public companion object {
    public fun notAllowed(message: String): DOMException = DOMException("NotAllowedError", message)
    public fun notFound(message: String): DOMException = DOMException("NotFoundError", message)
    public fun notSupported(message: String): DOMException = DOMException("NotSupportedError", message)
    public fun invalidState(message: String): DOMException = DOMException("InvalidStateError", message)
    public fun abort(message: String): DOMException = DOMException("AbortError", message)
    public fun network(message: String): DOMException = DOMException("NetworkError", message)
    public fun timeout(message: String): DOMException = DOMException("TimeoutError", message)
    public fun data(message: String): DOMException = DOMException("DataError", message)
    public fun security(message: String): DOMException = DOMException("SecurityError", message)
    public fun operation(message: String): DOMException = DOMException("OperationError", message)
    public fun quotaExceeded(message: String): DOMException = DOMException("QuotaExceededError", message)
    public fun unknown(message: String): DOMException = DOMException("UnknownError", message)

    internal fun nameOf(error: Throwable): String =
      when (error) {
        is DOMException -> error.name
        is CancellationException -> "AbortError"
        is SecurityException -> "NotAllowedError"
        else -> "OperationError"
      }

    internal fun messageOf(error: Throwable): String = error.message ?: error.toString()
  }
}

public class NativeViewClosed(view: String) : DOMException("InvalidStateError", "the $view view isn't mounted")

public sealed interface JSONValue {
  public data object Null : JSONValue
  public data class Bool(val value: Boolean) : JSONValue
  public data class Number(val value: Double) : JSONValue
  public data class Text(val value: String) : JSONValue
  public data class List(val value: kotlin.collections.List<JSONValue>) : JSONValue
  public data class Object(val value: Map<String, JSONValue>) : JSONValue
}

public sealed interface NativeResult {
  public data object Void : NativeResult
  public data class Number(val value: Double) : NativeResult
  public data class Bool(val value: Boolean) : NativeResult
  public data class Text(val value: String) : NativeResult
  public class Bytes(public val value: ByteArray) : NativeResult
}

public interface NativeRecord {
  public fun write(w: NativeWriter)
}

public class NativeReader internal constructor(private val buffer: ByteBuffer, private val owner: NativeModules?) {
  public constructor(buffer: ByteBuffer) : this(buffer, null)

  init {
    buffer.order(ByteOrder.LITTLE_ENDIAN)
    buffer.position(0)
  }

  @PublishedApi
  internal fun objectAt(): NativeObject {
    val handle = f64()
    val modules = owner ?: throw DOMException.invalidState("a native object can only cross during a module call")
    return modules.objectOf(handle) ?: throw DOMException.invalidState("the native object was released")
  }

  public fun surface(): NativeSurface {
    val modules = owner ?: throw DOMException.invalidState("an element can only cross during a module call")
    return modules.view.surface(nodeId())
  }

  public fun node(): NativeNode {
    return NativeNode(nodeId())
  }

  private fun nodeId(): Int {
    val value = f64()
    val id = value.toInt()
    if (id < 0 || id.toDouble() != value) throw DOMException.data("the element isn't in this document")
    return id
  }

  public inline fun <reified T : NativeObject> obj(): T =
    objectAt() as? T ?: throw DOMException.data("expected a ${T::class.java.simpleName}")

  private fun need(size: Int) {
    if (buffer.remaining() < size) throw DOMException.data("the arguments ended early")
  }

  public fun u8(): Int {
    need(1)
    return buffer.get().toInt() and 0xff
  }

  public fun bool(): Boolean = u8() != 0

  private fun u32(): Int {
    need(4)
    return buffer.getInt()
  }

  public fun int(): Int = u32()

  public fun i64(): Long {
    need(8)
    return buffer.getLong()
  }

  public fun f64(): Double {
    need(8)
    return buffer.getDouble()
  }

  public fun string(): String {
    val count = u32()
    need(count * 2)
    val chars = CharArray(count)
    for (index in 0 until count) chars[index] = buffer.getChar()
    return String(chars)
  }

  public fun buffer(): ByteArray {
    val count = u32()
    need(count)
    val out = ByteArray(count)
    buffer.get(out)
    return out
  }

  public fun date(): java.util.Date = java.util.Date(f64().toLong())

  public fun blob(): BlobRef = BlobRef(string(), buffer())

  public fun file(): BlobRef = blob().copy(name = string(), lastModified = date())

  public fun url(): java.net.URI = java.net.URI(string())

  public fun <T> array(item: NativeReader.() -> T): List<T> = List(u32()) { item() }

  public fun <T> map(item: NativeReader.() -> T): Map<String, T> {
    val count = u32()
    val out = LinkedHashMap<String, T>(count)
    repeat(count) {
      val key = string()
      out[key] = item()
    }
    return out
  }

  public fun <T> optional(item: NativeReader.() -> T): T? = if (u8() == 0) null else item()

  public fun json(): JSONValue =
    when (u8()) {
      0 -> JSONValue.Null
      1 -> JSONValue.Bool(false)
      2 -> JSONValue.Bool(true)
      3 -> JSONValue.Number(f64())
      4 -> JSONValue.Text(string())
      5 -> JSONValue.List(array { json() })
      6 -> JSONValue.Object(map { json() })
      else -> throw DOMException.data("unknown JSON tag")
    }

  public fun unsupported(): Nothing = throw DOMException.notSupported("this release can't pass that type")
}

public class NativeWriter internal constructor(private val owner: NativeModules?) {
  public constructor() : this(null)

  public fun obj(value: NativeObject) {
    val modules = owner ?: throw DOMException.invalidState("a native object can only cross during a module call")
    f64(modules.send(value))
  }

  private var buffer: ByteBuffer = ByteBuffer.allocate(256).order(ByteOrder.LITTLE_ENDIAN)

  private fun room(size: Int) {
    if (buffer.remaining() >= size) return
    val next = ByteBuffer.allocate(maxOf(buffer.capacity() * 2, buffer.position() + size)).order(ByteOrder.LITTLE_ENDIAN)
    buffer.flip()
    next.put(buffer)
    buffer = next
  }

  public fun bytes(): ByteArray = buffer.array().copyOf(buffer.position())

  public fun u8(value: Int) {
    room(1)
    buffer.put(value.toByte())
  }

  public fun bool(value: Boolean): Unit = u8(if (value) 1 else 0)

  private fun u32(value: Int) {
    room(4)
    buffer.putInt(value)
  }

  public fun int(value: Int): Unit = u32(value)

  public fun i64(value: Long) {
    room(8)
    buffer.putLong(value)
  }

  public fun f64(value: Double) {
    room(8)
    buffer.putDouble(value)
  }

  public fun string(value: String) {
    u32(value.length)
    room(value.length * 2)
    for (char in value) buffer.putChar(char)
  }

  public fun buffer(value: ByteArray) {
    u32(value.size)
    room(value.size)
    buffer.put(value)
  }

  public fun date(value: java.util.Date): Unit = f64(value.time.toDouble())

  public fun blob(value: BlobRef) {
    string(value.type)
    buffer(value.data)
  }

  public fun file(value: BlobRef) {
    blob(value)
    string(value.name ?: "")
    date(value.lastModified ?: java.util.Date())
  }

  public fun url(value: java.net.URI): Unit = string(value.toString())

  public fun <T> array(values: List<T>, item: NativeWriter.(T) -> Unit) {
    u32(values.size)
    for (value in values) item(value)
  }

  public fun <T> map(values: Map<String, T>, item: NativeWriter.(T) -> Unit) {
    u32(values.size)
    for ((key, value) in values) {
      string(key)
      item(value)
    }
  }

  public fun <T : Any> optional(value: T?, item: NativeWriter.(T) -> Unit) {
    if (value == null) {
      u8(0)
      return
    }
    u8(1)
    item(value)
  }

  public fun json(value: JSONValue) {
    when (value) {
      JSONValue.Null -> u8(0)
      is JSONValue.Bool -> u8(if (value.value) 2 else 1)
      is JSONValue.Number -> {
        u8(3)
        f64(value.value)
      }
      is JSONValue.Text -> {
        u8(4)
        string(value.value)
      }
      is JSONValue.List -> {
        u8(5)
        array(value.value) { json(it) }
      }
      is JSONValue.Object -> {
        u8(6)
        map(value.value) { json(it) }
      }
    }
  }

  public fun unsupported(): Nothing = throw DOMException.notSupported("this release can't pass that type")
}

public class JSFunction<A, R> internal constructor(
  private val id: Double,
  private val modules: NativeModules,
  private val generation: Int,
  private val encode: NativeWriter.(A) -> Unit,
  private val decode: NativeReader.() -> R,
) {
  public fun callSync(argument: A): R {
    if (Looper.myLooper() != Looper.getMainLooper()) throw DOMException.invalidState("callSync runs only on the main thread")
    if (modules.generation != generation) throw DOMException.invalidState("the app reloaded, so this callback is gone")
    val writer = NativeWriter()
    writer.encode(argument)
    val bytes = writer.bytes()
    val answer = modules.invoke(id, if (bytes.isEmpty()) null else bytes) ?: throw DOMException.invalidState("the callback didn't run")
    val reader = NativeReader(ByteBuffer.wrap(answer))
    if (reader.u8() != 0) throw DOMException(reader.string(), reader.string())
    return reader.decode()
  }

  public suspend operator fun invoke(argument: A): R = withContext(Dispatchers.Main.immediate) { callSync(argument) }

  protected fun finalize() {
    modules.release(id, generation)
  }
}

public suspend operator fun <R> JSFunction<Unit, R>.invoke(): R = invoke(Unit)

public class BlobRef(
  public val type: String,
  public val data: ByteArray,
  public val name: String? = null,
  public val lastModified: java.util.Date? = null,
) {
  public fun copy(name: String? = this.name, lastModified: java.util.Date? = this.lastModified): BlobRef =
    BlobRef(type, data, name, lastModified)
}

public data class NativeNode(val id: Int)

public interface NativeViewInstance {
  public fun close()
}

public interface NativeFrameObserver {
  public fun nativeFrame()
}

public interface NativePresentingView

public abstract class NativeObject {
  internal var nativeHandle = 0.0
  internal var nativeBase = 0
  internal var nativeOwner: NativeModules? = null
  private var presenting: View? = null

  internal val nativeView: NativiumView?
    get() = nativeOwner?.shown

  public abstract val nativeModuleName: String

  public open val nativeSize: Long
    get() = 0

  public open fun onRelease() {}

  protected fun nativeEmit(slot: Int, writer: NativeWriter?): ByteArray? =
    nativeOwner?.emit(nativeBase, slot, writer?.bytes(), nativeHandle)

  protected fun nativePost(slot: Int, writer: NativeWriter?) {
    nativeOwner?.post(nativeBase, slot, writer?.bytes(), nativeHandle)
  }

  public fun nativeLatest(key: String = "", emit: () -> Unit) {
    nativeOwner?.latest(key, emit)
  }

  protected fun nativeWriter(): NativeWriter = NativeWriter(nativeOwner)

  protected fun <T> nativeAnswer(data: ByteArray?, read: (NativeReader) -> T): T? = nativeOwner?.answer(data, read)

  protected fun nativeContext(): Context =
    nativeOwner?.view?.context ?: throw DOMException.invalidState("${javaClass.simpleName} is not attached to an app")

  protected fun nativeEmbed(view: View?, node: Int, attached: () -> Unit) {
    val root = nativeView ?: return
    if (view is NativePresentingView || (view == null && presenting != null)) {
      presenting?.let { root.presenters.remove(it) }
      presenting = view
      view?.let { root.presenters.add(it) }
      return
    }
    root.embedNative(node, view)
    if (view == null || view.isAttachedToWindow) return
    view.addOnAttachStateChangeListener(
      object : View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(target: View) {
          target.removeOnAttachStateChangeListener(this)
          target.post {
            root.embed(node)
            attached()
          }
        }

        override fun onViewDetachedFromWindow(target: View) = Unit
      },
    )
  }

  protected fun nativeMeasure(view: View): Pair<Double, Double> {
    if (!view.isAttachedToWindow) return 0.0 to 0.0
    val unspecified = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
    view.measureNative(unspecified, unspecified)
    view.requestLayout()
    val density = view.resources.displayMetrics.density.toDouble()
    return view.measuredWidth / density to view.measuredHeight / density
  }

  public fun nativePresenter(): Activity? = nativeView?.activity

  public fun nativeBar(edge: Int, view: View?) {
    nativeView?.setBar(edge, view)
  }

  public fun nativeAnchor(node: NativeNode): Pair<android.graphics.Rect, View>? {
    val view = nativeView?.nodeView(node.id) ?: return null
    if (!view.isAttachedToWindow) return null
    val origin = IntArray(2)
    view.getLocationInWindow(origin)
    return android.graphics.Rect(origin[0], origin[1], origin[0] + view.width, origin[1] + view.height) to view
  }

  public fun nativeLongPress(node: NativeNode, handler: ((IntArray) -> Unit)?) {
    nativeView?.longPresses?.set(node.id, handler)
  }

  protected fun nativeFailed(error: Throwable) {
    Log.e(TAG, "${javaClass.simpleName} failed to encode an event", error)
  }
}

private val mainThread = Handler(Looper.getMainLooper())

public abstract class NativeModule(
  public val nativeName: String,
  public val nativeHash: String,
  internal val workers: Boolean = false,
) {
  @Volatile
  internal var modules: NativeModules? = null
  internal var base = 0
  private var app: Context? = null

  public val context: Context
    get() = modules?.view?.context ?: app ?: error("$nativeName is not attached to an app")

  public val activity: Activity?
    get() = nativeView?.activity

  internal val nativeView: NativiumView?
    get() = modules?.shown

  internal val nativePage: NativiumView?
    get() = modules?.view

  internal open fun leave() {}

  internal open fun detach() {}

  internal fun close() {
    detach()
    app = context.applicationContext
    modules = null
  }

  internal open fun release() {}

  internal fun nativeMain(body: () -> Unit) {
    mainThread.post { if (modules != null) body() }
  }

  public abstract val nativeSignatures: Array<String>

  @Keep
  public open fun nativeObserve(slot: Int, active: Boolean, target: Double) {}

  protected fun nativeSend(value: NativeObject?): Double {
    if (value == null) return 0.0
    val owner = modules ?: throw DOMException.invalidState("$nativeName is not attached to an app")
    return owner.send(value)
  }

  protected inline fun <reified T : NativeObject> nativeObject(handle: Double): T? = nativeFind(handle) as T?

  protected inline fun <reified T : NativeObject> nativeRequire(handle: Double): T =
    nativeObject<T>(handle) ?: throw DOMException.data("expected a ${T::class.java.simpleName}")

  @PublishedApi
  internal fun nativeFind(handle: Double): NativeObject? {
    if (handle == 0.0) return null
    val owner = modules ?: throw DOMException.invalidState("$nativeName is not attached to an app")
    return owner.objectOf(handle) ?: throw DOMException.invalidState("the native object was released")
  }

  protected fun nativeReader(): NativeReader =
    NativeReader(modules?.scratch ?: throw DOMException.invalidState("$nativeName has no arguments buffer"), modules)

  protected fun nativeWriter(): NativeWriter = NativeWriter(modules)

  protected fun nativeEmit(slot: Int, writer: NativeWriter?): ByteArray? = modules?.emit(base, slot, writer?.bytes(), 0.0)

  protected fun nativePost(slot: Int, writer: NativeWriter?) {
    modules?.post(base, slot, writer?.bytes(), 0.0)
  }

  public fun nativeLatest(key: String = "", emit: () -> Unit) {
    modules?.latest(key, emit)
  }

  internal fun nativeDelivered(body: () -> Unit) {
    modules?.delivered(body)
  }

  protected fun <T> nativeAnswer(data: ByteArray?, read: (NativeReader) -> T): T? = modules?.answer(data, read)

  internal open val launchesOn: CoroutineDispatcher = Dispatchers.Default

  protected fun nativeLaunch(call: Double, body: suspend () -> NativeResult) {
    modules?.launch(call, launchesOn, body)
  }

  protected fun <T> nativeStream(call: Double, flow: Flow<T>, latest: Boolean, encode: suspend (T) -> NativeResult) {
    modules?.stream(call, flow.map { encode(it) }, latest)
  }

  protected fun <A, R> nativeCallback(id: Double, encode: NativeWriter.(A) -> Unit, decode: NativeReader.() -> R): JSFunction<A, R> {
    val owner = modules ?: throw DOMException.invalidState("$nativeName is not attached to an app")
    return JSFunction(id, owner, owner.generation, encode, decode)
  }

  protected fun nativeFailed(error: Throwable) {
    Log.e(TAG, "$nativeName failed to encode an event", error)
  }
}

internal interface NativeSink {
  fun settleSpec(call: Double, ok: Boolean, result: NativeResult?, name: String, message: String)

  fun streamSpec(stream: Double, state: Int, result: NativeResult?, name: String, message: String)

  fun emitSpec(base: Int, slot: Int, data: ByteArray?, target: Double): ByteArray?

  fun postSpec(base: Int, slot: Int, data: ByteArray?, target: Double, latest: String?)

  fun delivered(body: () -> Unit)

  fun invokeSpec(id: Double, data: ByteArray?): ByteArray?

  fun releaseSpec(id: Double)
}

internal class NativeModules(
  val view: NativiumView,
  private val host: NativeSink,
  private val home: CoroutineDispatcher = Dispatchers.Main.immediate,
  private val isWorker: Boolean = false,
) {
  companion object {
    val registered =
      linkedMapOf<String, () -> NativeModule>(
        "sn.permissions" to ::PermissionsHost,
        "sn.system" to ::SystemHost,
        "sn.storage" to ::StorageHost,
        "sn.fs" to ::FileSystemHost,
        "sn.clipboard" to ::ClipboardHost,
        "sn.sockets" to ::SocketsHost,
        "sn.uploads" to ::UploadsHost,
        "sn.files" to ::FilesHost,
        "sn.share" to ::ShareHost,
        "sn.contacts" to ::ContactsHost,
        "sn.credentials" to ::CredentialsHost,
        "sn.gamepad" to ::GamepadHost,
        "sn.device" to ::DeviceHost,
        "sn.sensors" to ::SensorsHost,
        "sn.geolocation" to ::GeolocationHost,
        "sn.capture" to ::CaptureHost,
        "sn.mediasession" to ::MediaSessionHost,
        "sn.speech" to ::SpeechHost,
        "sn.recognition" to ::RecognitionHost,
        "sn.notifications" to ::NotificationsHost,
        "sn.push" to ::PushHost,
        "sn.backgroundFetch" to ::BackgroundFetchHost,
        "sn.audiosession" to ::AudioSessionHost,
        "sn.updates" to ::UpdatesHost,
        "sn.secureStorage" to ::SecureStorageHost,
        "sn.haptics" to ::HapticsHost,
        "sn.appReview" to ::AppReviewHost,
        "sn.auth" to ::AuthHost,
        "sn.identity" to ::IdentityHost,
        "sn.digitalGoods" to ::DigitalGoodsHost,
        "sn.extensionStorage" to ::ExtensionStorageHost,
        "sn.crashReports" to ::CrashReportsHost,
        "sn.launch" to ::LaunchHost,
        "sn.forms" to ::FormsHost,
        "sn.editor" to ::EditorHost,
        "sn.frame" to ::SnFrameViewModule,
        "sn.canvas" to ::SnCanvasViewModule,
        "sn.media" to ::SnMediaViewModule,
        "sn.menu" to ::SnMenuViewModule,
      )
    private val nextObject = java.util.concurrent.atomic.AtomicLong()
  }

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
  private val modules = HashMap<String, NativeModule>()
  private val jobs = ConcurrentHashMap<Double, Job>()
  private val streams = ConcurrentHashMap<Double, Channel<NativeResult>>()
  private val objects = HashMap<Double, Pair<NativeObject, Int>>()
  private var next = 0
  @Volatile
  var isLeaving = false
    private set
  var scratch: ByteBuffer? = null
  var generation = 0
    private set

  val shown: NativiumView?
    get() = view.takeUnless { isLeaving }

  fun bind(name: String, hash: String?): Int = synchronized(modules) {
    modules[name]?.let { return if (hash == null || it.nativeHash == hash) it.base else -2 }
    val module = registered[name]?.invoke() ?: return -1
    if (hash != null && module.nativeHash != hash) return -2
    if (isWorker && !module.workers) return -1
    module.modules = this
    module.base = next
    next += module.nativeSignatures.size
    modules[name] = module
    module.base
  }

  fun moduleOf(name: String): NativeModule? = modules[name]

  fun runsAnywhere(name: String): Boolean = modules[name]?.workers == true

  fun release() {
    for (module in synchronized(modules) { modules.values.toList() }) module.release()
  }

  private class Raised(val base: Int, val slot: Int, val data: ByteArray?, val target: Double, val generation: Int)

  private val raised = ArrayList<Raised>()

  fun emit(base: Int, slot: Int, data: ByteArray?, target: Double): ByteArray? {
    if (!isAtHome) {
      post(base, slot, data, target)
      return null
    }
    runRaised { it.base == base && it.target == target }
    return host.emitSpec(base, slot, data, target)
  }

  private val latest = ThreadLocal<String?>()

  fun latest(key: String, emit: () -> Unit) {
    latest.set(key)
    try {
      emit()
    } finally {
      latest.remove()
    }
  }

  fun delivered(body: () -> Unit) = host.delivered(body)

  fun post(base: Int, slot: Int, data: ByteArray?, target: Double) {
    if (Halves.hasThread) return host.postSpec(base, slot, data, target, latest.get())
    if (isAtHome) {
      runRaised { it.base == base && it.target == target }
      return host.postSpec(base, slot, data, target, null)
    }
    val event = Raised(base, slot, data, target, generation)
    synchronized(raised) { raised += event }
    home.dispatch(EmptyCoroutineContext) { runRaised { it === event } }
  }

  private fun runRaised(isDue: (Raised) -> Boolean) {
    for (event in synchronized(raised) { raised.filter(isDue) }) {
      val isWaiting = synchronized(raised) { raised.remove(event) }
      if (isWaiting && event.generation == generation) host.postSpec(event.base, event.slot, event.data, event.target, null)
    }
  }

  private val isAtHome: Boolean
    get() = isWorker || Looper.myLooper() == Looper.getMainLooper() || Halves.isOnJavaScriptThread

  fun <T> answer(data: ByteArray?, read: (NativeReader) -> T): T? {
    if (data == null) return null
    return try {
      read(NativeReader(ByteBuffer.wrap(data), this))
    } catch (failure: Exception) {
      Log.e(TAG, "an event's answer didn't decode", failure)
      null
    }
  }

  fun send(value: NativeObject): Double = synchronized(objects) {
    if (value.nativeHandle == 0.0) {
      val base = bind(value.nativeModuleName, null)
      if (base < 0) throw DOMException.notSupported("${value.javaClass.simpleName} belongs to no linked module")
      value.nativeHandle = nextObject.incrementAndGet().toDouble()
      value.nativeBase = base
      value.nativeOwner = this
    } else if (value.nativeOwner !== this) {
      throw DOMException.invalidState("a native object belongs to the app runtime that first received it")
    }
    val refs = objects[value.nativeHandle]?.second ?: 0
    objects[value.nativeHandle] = value to refs + 1
    if (isLeaving && refs == 0) (value as? NativeViewInstance)?.close()
    value.nativeHandle
  }

  fun objectOf(handle: Double): NativeObject? = synchronized(objects) { objects[handle]?.first }

  fun invoke(id: Double, data: ByteArray?): ByteArray? = host.invokeSpec(id, data)

  fun release(id: Double, generation: Int) {
    view.post { if (generation == this.generation) host.releaseSpec(id) }
  }

  @OptIn(DelicateCoroutinesApi::class)
  fun launch(call: Double, dispatcher: CoroutineDispatcher, body: suspend () -> NativeResult) {
    val job = Job(scope.coroutineContext[Job])
    jobs[call] = job
    val running = scope.launch(dispatcher + job, CoroutineStart.ATOMIC) {
      val outcome = runCatching { body() }
      withContext(home) {
        if (jobs.remove(call) == null) return@withContext
        outcome.fold(
          { host.settleSpec(call, true, it, "", "") },
          { host.settleSpec(call, false, null, DOMException.nameOf(it), DOMException.messageOf(it)) },
        )
      }
    }
    running.invokeOnCompletion { job.complete() }
  }

  fun stream(id: Double, flow: Flow<NativeResult>, latest: Boolean) {
    val channel = Channel<NativeResult>(if (latest) Channel.CONFLATED else Channel.RENDEZVOUS)
    val job = scope.launch {
      try {
        flow.collect { channel.send(it) }
        channel.close()
      } catch (error: Throwable) {
        channel.close(error)
      }
    }
    streams[id] = channel
    jobs[id] = job
  }

  private fun pull(id: Double) {
    val channel = streams[id] ?: return
    scope.launch(home) {
      val result = channel.receiveCatching()
      if (streams[id] !== channel) return@launch
      val value = result.getOrNull()
      if (value != null) {
        host.streamSpec(id, 0, value, "", "")
        return@launch
      }
      streams.remove(id)
      jobs.remove(id)
      val error = result.exceptionOrNull()
      if (error == null) host.streamSpec(id, 1, null, "", "")
      else host.streamSpec(id, 2, null, DOMException.nameOf(error), DOMException.messageOf(error))
    }
  }

  fun control(target: Double, op: Int): Double {
    when (op) {
      1 -> pull(target)
      2 -> {
        val released = synchronized(objects) {
          val (value, refs) = objects[target] ?: return 0.0
          if (refs > 1) {
            objects[target] = value to refs - 1
            null
          } else {
            objects.remove(target)
            value
          }
        }
        released?.onRelease()
      }
      3 -> return (objectOf(target)?.nativeSize ?: 0L).toDouble()
      else -> {
        streams.remove(target)?.cancel()
        jobs.remove(target)?.cancel()
      }
    }
    return 0.0
  }

  fun leave() {
    for (module in modules.values) module.leave()
    for (value in synchronized(objects) { objects.values.map { it.first } }) (value as? NativeViewInstance)?.close()
    isLeaving = true
  }

  fun close() {
    scope.cancel()
    for (module in modules.values) module.close()
    modules.clear()
    jobs.clear()
    streams.clear()
    val released = synchronized(objects) { objects.values.map { it.first }.also { objects.clear() } }
    for (value in released) value.onRelease()
    generation += 1
    synchronized(raised) { raised.clear() }
  }
}

public fun registerNativeModules(vararg modules: Pair<String, () -> NativeModule>) {
  NativeModules.registered.putAll(modules)
}

public fun <T : Enum<T>> nativeEnum(entries: List<T>, index: Int): T =
  entries.getOrNull(index) ?: throw DOMException.data("${entries.firstOrNull()?.javaClass?.simpleName ?: "the enum"} has no case $index")
