// Generated from gauge.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import androidx.annotation.Keep
import dev.nativium.BlobRef
import dev.nativium.DOMException
import dev.nativium.JSFunction
import dev.nativium.JSONValue
import dev.nativium.NativeModule
import dev.nativium.NativeNode
import dev.nativium.NativeObject
import dev.nativium.NativeReader
import dev.nativium.NativeRecord
import dev.nativium.NativeResult
import dev.nativium.NativeSurface
import dev.nativium.NativeViewInstance
import dev.nativium.NativeWriter
import dev.nativium.nativeEnum
import kotlinx.coroutines.flow.Flow
import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.AbstractComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import dev.nativium.NativeSizing
import dev.nativium.NativeStyle
import dev.nativium.NativeStyled

enum class GaugeTone(val value: String) {
  Calm("calm"),
  Loud("loud"),
}

data class GaugeChange(
  val level: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.level)
  }

  companion object {
    fun read(r: NativeReader): GaugeChange = GaugeChange(level = r.f64())
  }
}

data class GaugeProps(
  val level: Double,
  val tone: GaugeTone,
  val caption: String? = null,
  val legend: NativeSurface? = null,
  val pointer: NativeNode? = null,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.level)
    w.u8(this.tone.ordinal)
    w.optional(this.caption) { x1 -> this.string(x1) }
    w.optional(this.legend) { x1 -> this.unsupported() }
    w.optional(this.pointer) { x1 -> this.unsupported() }
  }

  companion object {
    fun read(r: NativeReader): GaugeProps = GaugeProps(level = r.f64(), tone = nativeEnum(GaugeTone.entries, r.u8()), caption = r.optional { this.string() }, legend = r.optional { this.surface() }, pointer = r.optional { this.node() })
  }
}

data class GaugeSize(
  val width: Double,
  val height: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.width)
    w.f64(this.height)
  }

  companion object {
    fun read(r: NativeReader): GaugeSize = GaugeSize(width = r.f64(), height = r.f64())
  }
}

/** A gauge drawn by the platform. */
abstract class GaugeSpec : NativeModule("Gauge", "dafb5219e2678fc4") {
  final override val nativeSignatures: Array<String> = arrayOf("(I)D", "(DI)[B", "(D)V", "(DI)V", "(DD)V", "", "", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      5 -> nativeObject<GaugeInstanceSpec>(target)?.observe(GaugeInstanceObservable.Settle, active)
      6 -> nativeObject<GaugeInstanceSpec>(target)?.observe(GaugeInstanceObservable.Check, active)
      7 -> nativeObject<GaugeInstanceSpec>(target)?.observe(GaugeInstanceObservable.Tapped, active)
      8 -> nativeObject<GaugeInstanceSpec>(target)?.observe(GaugeInstanceObservable.Resize, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Int): Double {
    val r = nativeReader()
    val a1 = GaugeProps.read(r)
    return nativeSend(GaugeInstance(a0, a1))
  }

  @Keep
  protected fun __sn1(o: Double, a0: Int): ByteArray {
    val self = nativeRequire<GaugeInstanceSpec>(o)
    val r = nativeReader()
    val a1 = GaugeProps.read(r)
    val value = self.update(a0, a1)
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn2(o: Double) {
    val self = nativeRequire<GaugeInstanceSpec>(o)
    self.close()
  }

  @Keep
  protected fun __sn3(o: Double, a0: Int) {
    val self = nativeRequire<GaugeInstanceSpec>(o)
    self.nudge(a0)
  }

  @Keep
  protected fun __sn4(call: Double, o: Double) {
    val self = nativeRequire<GaugeInstanceSpec>(o)
    nativeLaunch(call) {
      NativeResult.Number(self.measure())
    }
  }
}

enum class GaugeInstanceObservable {
  Settle,
  Check,
  Tapped,
  Resize,
}

abstract class GaugeInstanceSpec : NativeObject() {
  final override val nativeModuleName: String = "Gauge"

  abstract fun update(changed: Int, props: GaugeProps): GaugeSize

  abstract fun close()

  /** Moves the needle. */
  abstract fun nudge(by: Int)

  abstract suspend fun measure(): Double

  open fun observe(member: GaugeInstanceObservable, active: Boolean) {}

  fun emitSettle(detail: GaugeChange) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }

  /** Asks the app whether a level is allowed. */
  fun emitCheck(detail: GaugeChange): Boolean? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(6, w)) { r -> r.bool() }
  }

  fun emitTapped() {
    nativeEmit(7, null)
  }

  fun emitResize(detail: GaugeSize) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(8, w)
  }
}

@JvmInline
value class GaugeChanges(val bits: Int) {
  val level: Boolean get() = bits and 1 != 0
  val tone: Boolean get() = bits and 2 != 0
  val caption: Boolean get() = bits and 4 != 0
  val legend: Boolean get() = bits and 8 != 0
  val pointer: Boolean get() = bits and 16 != 0

  companion object {
    val All = GaugeChanges(31)
  }
}

class GaugeEvents internal constructor(internal val instance: GaugeInstance) {
  fun settle(detail: GaugeChange) = instance.emitSettle(detail)

  /** Asks the app whether a level is allowed. */
  fun check(detail: GaugeChange): Boolean? = instance.emitCheck(detail)

  fun tapped() = instance.emitTapped()

  fun invalidateSize() = instance.invalidateSize()
}

/** A gauge drawn by the platform. */
interface GaugeContentSpec {
  @Composable
  fun Content(props: GaugeProps, events: GaugeEvents)

  /** Moves the needle. */
  fun nudge(props: GaugeProps, events: GaugeEvents, by: Int)

  suspend fun measure(props: GaugeProps, events: GaugeEvents): Double
}

private class GaugeCompose(
  context: Context,
  private val content: GaugeContentSpec,
  events: GaugeEvents,
  props: GaugeProps,
) : AbstractComposeView(context), NativeStyled, NativeSizing {
  var props by mutableStateOf(props)
  var events by mutableStateOf(events)
  private var style by mutableStateOf(NativeStyle())
  private val host = NativeCompose.of(context)

  init {
    setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
    setParentCompositionContext(host.recomposer)
  }

  override fun nativeStyle(style: NativeStyle) {
    this.style = style
  }

  override fun nativeMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) = host.measure(this, widthMeasureSpec, heightMeasureSpec)

  @Composable
  override fun Content() {
    ProvideNativeStyle(style) { content.Content(props, events) }
  }
}

class GaugeViewModule : GaugeSpec()

class GaugeInstance(private val node: Int, @Suppress("UNUSED_PARAMETER") props: GaugeProps) : GaugeInstanceSpec(), NativeViewInstance {
  private val events = GaugeEvents(this)
  private val content: GaugeContentSpec = GaugeContent
  private var view: GaugeCompose? = null

  override fun update(changed: Int, props: GaugeProps): GaugeSize {
    val current = view
    if (current != null) {
      current.props = props
    } else {
      val created = pool.removeLastOrNull()?.takeIf { it.context === nativeContext() }?.also {
        it.events = events
        it.props = props
      } ?: GaugeCompose(nativeContext(), content, events, props)
      view = created
      nativeEmbed(created, node) { invalidateSize() }
    }
    return measured()
  }

  override fun close() {
    nativeEmbed(null, node) {}
    view?.let { if (pool.size < 8) pool.add(it) }
    view = null
  }

  internal fun invalidateSize() {
    emitResize(measured())
  }

  private fun measured(): GaugeSize {
    val current = view ?: return GaugeSize(0.0, 0.0)
    val (width, height) = nativeMeasure(current)
    return GaugeSize(width, height)
  }

  private fun mounted(): GaugeCompose = view ?: throw DOMException.invalidState("the Gauge view isn't mounted")

  override fun nudge(by: Int) = content.nudge(mounted().props, events, by)

  override suspend fun measure(): Double = withContext(Dispatchers.Main.immediate) { content.measure(mounted().props, events) }

  private companion object {
    val pool = ArrayList<GaugeCompose>()
  }
}
