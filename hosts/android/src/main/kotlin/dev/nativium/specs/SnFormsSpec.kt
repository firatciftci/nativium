// Generated from forms.native.ts by Nativium. Edits are overwritten.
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

internal data class FieldBox(
  val x: Double,
  val y: Double,
  val width: Double,
  val height: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.x)
    w.f64(this.y)
    w.f64(this.width)
    w.f64(this.height)
  }

  companion object {
    fun read(r: NativeReader): FieldBox = FieldBox(x = r.f64(), y = r.f64(), width = r.f64(), height = r.f64())
  }
}

internal data class Suggestion(
  val value: String,
  val label: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.value)
    w.string(this.label)
  }

  companion object {
    fun read(r: NativeReader): Suggestion = Suggestion(value = r.string(), label = r.string())
  }
}

internal data class PickerRequest(
  val type: String,
  val value: String,
  val min: String,
  val max: String,
  val step: String,
  val box: FieldBox,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.type)
    w.string(this.value)
    w.string(this.min)
    w.string(this.max)
    w.string(this.step)
    this.box.write(w)
  }

  companion object {
    fun read(r: NativeReader): PickerRequest = PickerRequest(type = r.string(), value = r.string(), min = r.string(), max = r.string(), step = r.string(), box = FieldBox.read(r))
  }
}

internal data class FieldSelection(
  val node: Double,
  val anchor: Double,
  val focus: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.node)
    w.f64(this.anchor)
    w.f64(this.focus)
  }

  companion object {
    fun read(r: NativeReader): FieldSelection = FieldSelection(node = r.f64(), anchor = r.f64(), focus = r.f64())
  }
}

internal data class FieldValue(
  val node: Double,
  val value: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.node)
    w.string(this.value)
  }

  companion object {
    fun read(r: NativeReader): FieldValue = FieldValue(node = r.f64(), value = r.string())
  }
}

internal data class FieldChoice(
  val node: Double,
  val value: String? = null,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.node)
    w.optional(this.value) { x1 -> this.string(x1) }
  }

  companion object {
    fun read(r: NativeReader): FieldChoice = FieldChoice(node = r.f64(), value = r.optional { this.string() })
  }
}

internal enum class SnFormsObservable {
  Selected,
  Suggested,
  Chosen,
}

internal abstract class SnFormsSpec : NativeModule("sn.forms", "a164068532e3c98b") {
  abstract fun select(node: Double, start: Double, end: Double, direction: String)

  abstract fun showBubble(node: Double, message: String, box: FieldBox, limit: Double)

  abstract fun hideBubble(node: Double)

  abstract fun showSuggestions(node: Double, options: List<Suggestion>, box: FieldBox)

  abstract fun hideSuggestions(node: Double)

  abstract fun openPicker(node: Double, request: PickerRequest)

  abstract fun completePicker(value: String?): Boolean

  open fun observe(member: SnFormsObservable, active: Boolean) {}

  fun emitSelected(detail: FieldSelection) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(7, w)
  }

  fun emitSuggested(detail: FieldValue) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(8, w)
  }

  fun emitChosen(detail: FieldChoice) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(9, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(DDDLjava/lang/String;)V", "(DLjava/lang/String;D)V", "(D)V", "(D)V", "(D)V", "(D)V", "()Z", "", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      7 -> observe(SnFormsObservable.Selected, active)
      8 -> observe(SnFormsObservable.Suggested, active)
      9 -> observe(SnFormsObservable.Chosen, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Double, a1: Double, a2: Double, a3: String) {
    select(a0, a1, a2, a3)
  }

  @Keep
  protected fun __sn1(a0: Double, a1: String, a3: Double) {
    val r = nativeReader()
    val a2 = FieldBox.read(r)
    showBubble(a0, a1, a2, a3)
  }

  @Keep
  protected fun __sn2(a0: Double) {
    hideBubble(a0)
  }

  @Keep
  protected fun __sn3(a0: Double) {
    val r = nativeReader()
    val a1 = r.array { Suggestion.read(this) }
    val a2 = FieldBox.read(r)
    showSuggestions(a0, a1, a2)
  }

  @Keep
  protected fun __sn4(a0: Double) {
    hideSuggestions(a0)
  }

  @Keep
  protected fun __sn5(a0: Double) {
    val r = nativeReader()
    val a1 = PickerRequest.read(r)
    openPicker(a0, a1)
  }

  @Keep
  protected fun __sn6(): Boolean {
    val r = nativeReader()
    val a0 = r.optional { this.string() }
    return completePicker(a0)
  }
}
