// Generated from frame.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import dev.nativium.SnFrameView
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

internal data class FrameMessage(
  val data: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.data)
  }

  companion object {
    fun read(r: NativeReader): FrameMessage = FrameMessage(data = r.string())
  }
}

internal data class FrameLink(
  val url: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.url)
  }

  companion object {
    fun read(r: NativeReader): FrameLink = FrameLink(url = r.string())
  }
}

internal data class SnFrameProps(
  val page: List<String>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.array(this.page) { x1 -> this.string(x1) }
  }

  companion object {
    fun read(r: NativeReader): SnFrameProps = SnFrameProps(page = r.array { this.string() })
  }
}

internal data class SnFrameSize(
  val width: Double,
  val height: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.width)
    w.f64(this.height)
  }

  companion object {
    fun read(r: NativeReader): SnFrameSize = SnFrameSize(width = r.f64(), height = r.f64())
  }
}

internal abstract class SnFrameSpec : NativeModule("sn.frame", "7f8ab6c57211d0a6") {
  final override val nativeSignatures: Array<String> = arrayOf("(I)D", "(DI)[B", "(D)V", "(DLjava/lang/String;)V", "(DDLjava/lang/String;)V", "", "", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      5 -> nativeObject<SnFrameInstanceSpec>(target)?.observe(SnFrameInstanceObservable.Message, active)
      6 -> nativeObject<SnFrameInstanceSpec>(target)?.observe(SnFrameInstanceObservable.Open, active)
      7 -> nativeObject<SnFrameInstanceSpec>(target)?.observe(SnFrameInstanceObservable.Navigate, active)
      8 -> nativeObject<SnFrameInstanceSpec>(target)?.observe(SnFrameInstanceObservable.Resize, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Int): Double {
    val r = nativeReader()
    val a1 = SnFrameProps.read(r)
    return nativeSend(SnFrameInstance(a0, a1))
  }

  @Keep
  protected fun __sn1(o: Double, a0: Int): ByteArray {
    val self = nativeRequire<SnFrameInstanceSpec>(o)
    val r = nativeReader()
    val a1 = SnFrameProps.read(r)
    val value = self.update(a0, a1)
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn2(o: Double) {
    val self = nativeRequire<SnFrameInstanceSpec>(o)
    self.close()
  }

  @Keep
  protected fun __sn3(o: Double, a0: String) {
    val self = nativeRequire<SnFrameInstanceSpec>(o)
    self.run(a0)
  }

  @Keep
  protected fun __sn4(call: Double, o: Double, a0: String) {
    val self = nativeRequire<SnFrameInstanceSpec>(o)
    nativeLaunch(call) {
      NativeResult.Text(self.evaluate(a0))
    }
  }
}

internal enum class SnFrameInstanceObservable {
  Message,
  Open,
  Navigate,
  Resize,
}

internal abstract class SnFrameInstanceSpec : NativeObject() {
  final override val nativeModuleName: String = "sn.frame"

  abstract fun update(changed: Int, props: SnFrameProps): SnFrameSize

  abstract fun close()

  abstract fun run(script: String)

  abstract suspend fun evaluate(script: String): String

  open fun observe(member: SnFrameInstanceObservable, active: Boolean) {}

  fun emitMessage(detail: FrameMessage) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }

  fun emitOpen(detail: FrameLink) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(6, w)
  }

  fun emitNavigate(detail: FrameLink) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(7, w)
  }

  fun emitResize(detail: SnFrameSize) {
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
internal value class SnFrameChanges(val bits: Int) {
  val page: Boolean get() = bits and 1 != 0

  companion object {
    val All = SnFrameChanges(1)
  }
}

internal class SnFrameEvents internal constructor(internal val instance: SnFrameInstance) {
  fun message(detail: FrameMessage) = instance.emitMessage(detail)

  fun open(detail: FrameLink) = instance.emitOpen(detail)

  fun navigate(detail: FrameLink) = instance.emitNavigate(detail)

  fun invalidateSize() = instance.invalidateSize()
}

internal interface SnFrameViewSpec {
  fun update(props: SnFrameProps, changed: SnFrameChanges)

  fun close() {}

  fun run(script: String)

  suspend fun evaluate(script: String): String
}

internal class SnFrameViewModule : SnFrameSpec()

internal class SnFrameInstance(private val node: Int, @Suppress("UNUSED_PARAMETER") props: SnFrameProps) : SnFrameInstanceSpec(), NativeViewInstance {
  private val events = SnFrameEvents(this)
  private var view: SnFrameView? = null

  override fun update(changed: Int, props: SnFrameProps): SnFrameSize {
    val current = view
    if (current != null) {
      current.update(props, SnFrameChanges(changed))
    } else {
      val created = SnFrameView(nativeContext(), events).also { it.update(props, SnFrameChanges.All) }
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

  private fun measured(): SnFrameSize {
    val current = view ?: return SnFrameSize(0.0, 0.0)
    val (width, height) = nativeMeasure(current)
    return SnFrameSize(width, height)
  }

  private fun mounted(): SnFrameView = view ?: throw DOMException.invalidState("the sn.frame view isn't mounted")

  override fun run(script: String) = mounted().run(script)

  override suspend fun evaluate(script: String): String = withContext(Dispatchers.Main.immediate) { mounted().evaluate(script) }
}
