// Generated from canvas.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import dev.nativium.SnCanvasView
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

internal data class SnCanvasProps(
  val canvas: Int,
  val live: Boolean,
  val gpu: Boolean,
  val direct: Boolean,
  val width: Int,
  val height: Int,
  val fit: String,
  val position: List<Double>,
  val rendering: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.int(this.canvas)
    w.bool(this.live)
    w.bool(this.gpu)
    w.bool(this.direct)
    w.int(this.width)
    w.int(this.height)
    w.string(this.fit)
    w.array(this.position) { x1 -> this.f64(x1) }
    w.string(this.rendering)
  }

  companion object {
    fun read(r: NativeReader): SnCanvasProps = SnCanvasProps(canvas = r.int(), live = r.bool(), gpu = r.bool(), direct = r.bool(), width = r.int(), height = r.int(), fit = r.string(), position = r.array { this.f64() }, rendering = r.string())
  }
}

internal data class SnCanvasSize(
  val width: Double,
  val height: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.width)
    w.f64(this.height)
  }

  companion object {
    fun read(r: NativeReader): SnCanvasSize = SnCanvasSize(width = r.f64(), height = r.f64())
  }
}

internal abstract class SnCanvasSpec : NativeModule("sn.canvas", "f9baec05ae7bb31f") {
  final override val nativeSignatures: Array<String> = arrayOf("(I)D", "(DI)[B", "(D)V", "(D)V", "(D)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      5 -> nativeObject<SnCanvasInstanceSpec>(target)?.observe(SnCanvasInstanceObservable.Resize, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Int): Double {
    val r = nativeReader()
    val a1 = SnCanvasProps.read(r)
    return nativeSend(SnCanvasInstance(a0, a1))
  }

  @Keep
  protected fun __sn1(o: Double, a0: Int): ByteArray {
    val self = nativeRequire<SnCanvasInstanceSpec>(o)
    val r = nativeReader()
    val a1 = SnCanvasProps.read(r)
    val value = self.update(a0, a1)
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn2(o: Double) {
    val self = nativeRequire<SnCanvasInstanceSpec>(o)
    self.close()
  }

  @Keep
  protected fun __sn3(o: Double) {
    val self = nativeRequire<SnCanvasInstanceSpec>(o)
    self.draw()
  }

  @Keep
  protected fun __sn4(o: Double) {
    val self = nativeRequire<SnCanvasInstanceSpec>(o)
    self.presented()
  }
}

internal enum class SnCanvasInstanceObservable {
  Resize,
}

internal abstract class SnCanvasInstanceSpec : NativeObject() {
  final override val nativeModuleName: String = "sn.canvas"

  abstract fun update(changed: Int, props: SnCanvasProps): SnCanvasSize

  abstract fun close()

  abstract fun draw()

  abstract fun presented()

  open fun observe(member: SnCanvasInstanceObservable, active: Boolean) {}

  fun emitResize(detail: SnCanvasSize) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }
}

@JvmInline
internal value class SnCanvasChanges(val bits: Int) {
  val canvas: Boolean get() = bits and 1 != 0
  val live: Boolean get() = bits and 2 != 0
  val gpu: Boolean get() = bits and 4 != 0
  val direct: Boolean get() = bits and 8 != 0
  val width: Boolean get() = bits and 16 != 0
  val height: Boolean get() = bits and 32 != 0
  val fit: Boolean get() = bits and 64 != 0
  val position: Boolean get() = bits and 128 != 0
  val rendering: Boolean get() = bits and 256 != 0

  companion object {
    val All = SnCanvasChanges(511)
  }
}

internal class SnCanvasEvents internal constructor(internal val instance: SnCanvasInstance) {
  fun invalidateSize() = instance.invalidateSize()
}

internal interface SnCanvasViewSpec {
  fun update(props: SnCanvasProps, changed: SnCanvasChanges)

  fun close() {}

  fun draw()

  fun presented()
}

internal class SnCanvasViewModule : SnCanvasSpec()

internal class SnCanvasInstance(private val node: Int, @Suppress("UNUSED_PARAMETER") props: SnCanvasProps) : SnCanvasInstanceSpec(), NativeViewInstance {
  private val events = SnCanvasEvents(this)
  private var view: SnCanvasView? = null

  override fun update(changed: Int, props: SnCanvasProps): SnCanvasSize {
    val current = view
    if (current != null) {
      current.update(props, SnCanvasChanges(changed))
    } else {
      val created = SnCanvasView(nativeContext(), events).also { it.update(props, SnCanvasChanges.All) }
      view = created
      nativeEmbed(created, node) { invalidateSize() }
    }
    return measured()
  }

  override fun close() {
    view?.close()
    nativeEmbed(null, node) {}
    view = null
  }

  internal fun invalidateSize() {
    emitResize(measured())
  }

  private fun measured(): SnCanvasSize {
    val current = view ?: return SnCanvasSize(0.0, 0.0)
    val (width, height) = nativeMeasure(current)
    return SnCanvasSize(width, height)
  }

  private fun mounted(): SnCanvasView = view ?: throw DOMException.invalidState("the sn.canvas view isn't mounted")

  override fun draw() = mounted().draw()

  override fun presented() = mounted().presented()
}
