// Generated from menu.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import dev.nativium.SnMenuView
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

internal data class MenuItem(
  val kind: String,
  val id: String,
  val title: String,
  val parent: Int,
  val disabled: Boolean,
  val destructive: Boolean,
  val checked: Boolean,
  val shortcut: String,
  val icon: NativeNode? = null,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.kind)
    w.string(this.id)
    w.string(this.title)
    w.int(this.parent)
    w.bool(this.disabled)
    w.bool(this.destructive)
    w.bool(this.checked)
    w.string(this.shortcut)
    w.optional(this.icon) { x1 -> this.unsupported() }
  }

  companion object {
    fun read(r: NativeReader): MenuItem = MenuItem(kind = r.string(), id = r.string(), title = r.string(), parent = r.int(), disabled = r.bool(), destructive = r.bool(), checked = r.bool(), shortcut = r.string(), icon = r.optional { this.node() })
  }
}

internal data class MenuSelection(
  val id: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.id)
  }

  companion object {
    fun read(r: NativeReader): MenuSelection = MenuSelection(id = r.string())
  }
}

internal data class MenuReply(
  val keep: Boolean,
  val items: List<MenuItem>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.bool(this.keep)
    w.array(this.items) { x1 -> x1.write(this) }
  }

  companion object {
    fun read(r: NativeReader): MenuReply = MenuReply(keep = r.bool(), items = r.array { MenuItem.read(this) })
  }
}

internal data class SnMenuProps(
  val anchor: NativeNode? = null,
  val mode: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.optional(this.anchor) { x1 -> this.unsupported() }
    w.string(this.mode)
  }

  companion object {
    fun read(r: NativeReader): SnMenuProps = SnMenuProps(anchor = r.optional { this.node() }, mode = r.string())
  }
}

internal data class SnMenuSize(
  val width: Double,
  val height: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.width)
    w.f64(this.height)
  }

  companion object {
    fun read(r: NativeReader): SnMenuSize = SnMenuSize(width = r.f64(), height = r.f64())
  }
}

/** Shows a dropdown menu, a context menu, or a picker with the platform's own menus. */
internal abstract class SnMenuSpec : NativeModule("sn.menu", "c972d4667462a5e4") {
  final override val nativeSignatures: Array<String> = arrayOf("(I)D", "(DI)[B", "(D)V", "(D)V", "(D)V", "(D)V", "(DLjava/lang/String;Ljava/lang/String;)V", "(D)Z", "", "", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      8 -> nativeObject<SnMenuInstanceSpec>(target)?.observe(SnMenuInstanceObservable.Request, active)
      9 -> nativeObject<SnMenuInstanceSpec>(target)?.observe(SnMenuInstanceObservable.Select, active)
      10 -> nativeObject<SnMenuInstanceSpec>(target)?.observe(SnMenuInstanceObservable.Dismissed, active)
      11 -> nativeObject<SnMenuInstanceSpec>(target)?.observe(SnMenuInstanceObservable.Resize, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Int): Double {
    val r = nativeReader()
    val a1 = SnMenuProps.read(r)
    return nativeSend(SnMenuInstance(a0, a1))
  }

  @Keep
  protected fun __sn1(o: Double, a0: Int): ByteArray {
    val self = nativeRequire<SnMenuInstanceSpec>(o)
    val r = nativeReader()
    val a1 = SnMenuProps.read(r)
    val value = self.update(a0, a1)
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn2(o: Double) {
    val self = nativeRequire<SnMenuInstanceSpec>(o)
    self.close()
  }

  @Keep
  protected fun __sn3(o: Double) {
    val self = nativeRequire<SnMenuInstanceSpec>(o)
    val r = nativeReader()
    val a0 = r.array { MenuItem.read(this) }
    self.show(a0)
  }

  @Keep
  protected fun __sn4(o: Double) {
    val self = nativeRequire<SnMenuInstanceSpec>(o)
    self.dismiss()
  }

  @Keep
  protected fun __sn5(o: Double) {
    val self = nativeRequire<SnMenuInstanceSpec>(o)
    self.userOpen()
  }

  @Keep
  protected fun __sn6(o: Double, a0: String, a1: String) {
    val self = nativeRequire<SnMenuInstanceSpec>(o)
    self.userSelect(a0, a1)
  }

  @Keep
  protected fun __sn7(o: Double): Boolean {
    val self = nativeRequire<SnMenuInstanceSpec>(o)
    return self.userDismiss()
  }
}

internal enum class SnMenuInstanceObservable {
  Request,
  Select,
  Dismissed,
  Resize,
}

internal abstract class SnMenuInstanceSpec : NativeObject() {
  final override val nativeModuleName: String = "sn.menu"

  abstract fun update(changed: Int, props: SnMenuProps): SnMenuSize

  abstract fun close()

  /** Opens the menu with these items. */
  abstract fun show(items: List<MenuItem>)

  /** Closes the menu. */
  abstract fun dismiss()

  /** Acts out a long press or a tap that opens the menu, for the driver. */
  abstract fun userOpen()

  /** Acts out choosing an item, by id or else by title, for the driver. */
  abstract fun userSelect(id: String, title: String)

  /** Acts out a user's dismissal for the driver. */
  abstract fun userDismiss(): Boolean

  open fun observe(member: SnMenuInstanceObservable, active: Boolean) {}

  fun emitRequest(): List<MenuItem>? {
    return nativeAnswer(nativeEmit(8, null)) { r -> r.array { MenuItem.read(this) } }
  }

  fun emitSelect(detail: MenuSelection): MenuReply? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(9, w)) { r -> MenuReply.read(r) }
  }

  fun emitDismissed() {
    nativeEmit(10, null)
  }

  fun emitResize(detail: SnMenuSize) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(11, w)
  }
}

@JvmInline
internal value class SnMenuChanges(val bits: Int) {
  val anchor: Boolean get() = bits and 1 != 0
  val mode: Boolean get() = bits and 2 != 0

  companion object {
    val All = SnMenuChanges(3)
  }
}

internal class SnMenuEvents internal constructor(internal val instance: SnMenuInstance) {
  fun request(): List<MenuItem>? = instance.emitRequest()

  fun select(detail: MenuSelection): MenuReply? = instance.emitSelect(detail)

  fun dismissed() = instance.emitDismissed()

  fun invalidateSize() = instance.invalidateSize()
}

/** Shows a dropdown menu, a context menu, or a picker with the platform's own menus. */
internal interface SnMenuViewSpec {
  fun update(props: SnMenuProps, changed: SnMenuChanges)

  fun close() {}

  /** Opens the menu with these items. */
  fun show(items: List<MenuItem>)

  /** Closes the menu. */
  fun dismiss()

  /** Acts out a long press or a tap that opens the menu, for the driver. */
  fun userOpen()

  /** Acts out choosing an item, by id or else by title, for the driver. */
  fun userSelect(id: String, title: String)

  /** Acts out a user's dismissal for the driver. */
  fun userDismiss(): Boolean
}

internal class SnMenuViewModule : SnMenuSpec()

internal class SnMenuInstance(private val node: Int, @Suppress("UNUSED_PARAMETER") props: SnMenuProps) : SnMenuInstanceSpec(), NativeViewInstance {
  private val events = SnMenuEvents(this)
  private var view: SnMenuView? = null

  override fun update(changed: Int, props: SnMenuProps): SnMenuSize {
    val current = view
    if (current != null) {
      current.update(props, SnMenuChanges(changed))
    } else {
      val created = SnMenuView(nativeContext(), events).also { it.update(props, SnMenuChanges.All) }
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

  private fun measured(): SnMenuSize {
    val current = view ?: return SnMenuSize(0.0, 0.0)
    val (width, height) = nativeMeasure(current)
    return SnMenuSize(width, height)
  }

  private fun mounted(): SnMenuView = view ?: throw DOMException.invalidState("the sn.menu view isn't mounted")

  override fun show(items: List<MenuItem>) = mounted().show(items)

  override fun dismiss() = mounted().dismiss()

  override fun userOpen() = mounted().userOpen()

  override fun userSelect(id: String, title: String) = mounted().userSelect(id, title)

  override fun userDismiss(): Boolean = mounted().userDismiss()
}
