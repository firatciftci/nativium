// Generated from editor.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import androidx.annotation.Keep
import dev.nativium.BlobRef
import dev.nativium.DOMException
import dev.nativium.JSFunction
import dev.nativium.JSONValue
import dev.nativium.NativeModule
import dev.nativium.NativeObject
import dev.nativium.NativeReader
import dev.nativium.NativeRecord
import dev.nativium.NativeResult
import dev.nativium.NativeWriter
import dev.nativium.nativeEnum
import kotlinx.coroutines.flow.Flow

internal data class EditorTraits(
  val inputmode: String? = null,
  val enterkeyhint: String? = null,
  val autocapitalize: String? = null,
  val autocorrect: String? = null,
  val spellcheck: String? = null,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.optional(this.inputmode) { x1 -> this.string(x1) }
    w.optional(this.enterkeyhint) { x1 -> this.string(x1) }
    w.optional(this.autocapitalize) { x1 -> this.string(x1) }
    w.optional(this.autocorrect) { x1 -> this.string(x1) }
    w.optional(this.spellcheck) { x1 -> this.string(x1) }
  }

  companion object {
    fun read(r: NativeReader): EditorTraits = EditorTraits(inputmode = r.optional { this.string() }, enterkeyhint = r.optional { this.string() }, autocapitalize = r.optional { this.string() }, autocorrect = r.optional { this.string() }, spellcheck = r.optional { this.string() })
  }
}

internal data class EditorState(
  val text: String,
  val start: Double,
  val end: Double,
  val composition: List<Double>? = null,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.text)
    w.f64(this.start)
    w.f64(this.end)
    w.optional(this.composition) { x1 -> this.array(x1) { x2 -> this.f64(x2) } }
  }

  companion object {
    fun read(r: NativeReader): EditorState = EditorState(text = r.string(), start = r.f64(), end = r.f64(), composition = r.optional { this.array { this.f64() } })
  }
}

internal data class EditorInput(
  val key: String? = null,
  val text: String,
  val marked: List<String>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.optional(this.key) { x1 -> this.string(x1) }
    w.string(this.text)
    w.array(this.marked) { x1 -> this.string(x1) }
  }

  companion object {
    fun read(r: NativeReader): EditorInput = EditorInput(key = r.optional { this.string() }, text = r.string(), marked = r.array { this.string() })
  }
}

internal data class HighlightPiece(
  val x: Double,
  val y: Double,
  val width: Double,
  val height: Double,
  val background: String? = null,
  val color: String? = null,
  val fragment: Double,
  val left: Double,
  val top: Double,
  val baseline: Double,
  val text: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.x)
    w.f64(this.y)
    w.f64(this.width)
    w.f64(this.height)
    w.optional(this.background) { x1 -> this.string(x1) }
    w.optional(this.color) { x1 -> this.string(x1) }
    w.f64(this.fragment)
    w.f64(this.left)
    w.f64(this.top)
    w.f64(this.baseline)
    w.string(this.text)
  }

  companion object {
    fun read(r: NativeReader): HighlightPiece = HighlightPiece(x = r.f64(), y = r.f64(), width = r.f64(), height = r.f64(), background = r.optional { this.string() }, color = r.optional { this.string() }, fragment = r.f64(), left = r.f64(), top = r.f64(), baseline = r.f64(), text = r.string())
  }
}

internal data class SelectionCaret(
  val rect: List<Double>,
  val color: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.array(this.rect) { x1 -> this.f64(x1) }
    w.string(this.color)
  }

  companion object {
    fun read(r: NativeReader): SelectionCaret = SelectionCaret(rect = r.array { this.f64() }, color = r.string())
  }
}

internal data class SelectionView(
  val pieces: List<HighlightPiece>,
  val handles: List<List<Double>>? = null,
  val menu: List<String>? = null,
  val text: String,
  val caret: SelectionCaret? = null,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.array(this.pieces) { x1 -> x1.write(this) }
    w.optional(this.handles) { x1 -> this.array(x1) { x2 -> this.array(x2) { x3 -> this.f64(x3) } } }
    w.optional(this.menu) { x1 -> this.array(x1) { x2 -> this.string(x2) } }
    w.string(this.text)
    w.optional(this.caret) { x1 -> x1.write(this) }
  }

  companion object {
    fun read(r: NativeReader): SelectionView = SelectionView(pieces = r.array { HighlightPiece.read(this) }, handles = r.optional { this.array { this.array { this.f64() } } }, menu = r.optional { this.array { this.string() } }, text = r.string(), caret = r.optional { SelectionCaret.read(this) })
  }
}

internal data class Marked(
  val text: String,
  val start: Double,
  val end: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.text)
    w.f64(this.start)
    w.f64(this.end)
  }

  companion object {
    fun read(r: NativeReader): Marked = Marked(text = r.string(), start = r.f64(), end = r.f64())
  }
}

internal data class EditHistory(
  val undo: Boolean,
  val redo: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.bool(this.undo)
    w.bool(this.redo)
  }

  companion object {
    fun read(r: NativeReader): EditHistory = EditHistory(undo = r.bool(), redo = r.bool())
  }
}

internal data class TextRange(
  val start: Double,
  val end: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.start)
    w.f64(this.end)
  }

  companion object {
    fun read(r: NativeReader): TextRange = TextRange(start = r.f64(), end = r.f64())
  }
}

internal data class KeyPress(
  val key: String,
  val shift: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.key)
    w.bool(this.shift)
  }

  companion object {
    fun read(r: NativeReader): KeyPress = KeyPress(key = r.string(), shift = r.bool())
  }
}

internal data class Surrounding(
  val before: Double,
  val after: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.before)
    w.f64(this.after)
  }

  companion object {
    fun read(r: NativeReader): Surrounding = Surrounding(before = r.f64(), after = r.f64())
  }
}

internal data class Replacement(
  val start: Double,
  val end: Double,
  val text: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.start)
    w.f64(this.end)
    w.string(this.text)
  }

  companion object {
    fun read(r: NativeReader): Replacement = Replacement(start = r.f64(), end = r.f64(), text = r.string())
  }
}

internal data class EditPoint(
  val x: Double,
  val y: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.x)
    w.f64(this.y)
  }

  companion object {
    fun read(r: NativeReader): EditPoint = EditPoint(x = r.f64(), y = r.f64())
  }
}

internal data class Press(
  val x: Double,
  val y: Double,
  val claimed: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.x)
    w.f64(this.y)
    w.bool(this.claimed)
  }

  companion object {
    fun read(r: NativeReader): Press = Press(x = r.f64(), y = r.f64(), claimed = r.bool())
  }
}

internal data class HandleDrag(
  val handle: String,
  val x: Double,
  val y: Double,
  val phase: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.handle)
    w.f64(this.x)
    w.f64(this.y)
    w.string(this.phase)
  }

  companion object {
    fun read(r: NativeReader): HandleDrag = HandleDrag(handle = r.string(), x = r.f64(), y = r.f64(), phase = r.string())
  }
}

internal enum class SnEditorObservable {
  Sync,
  Insert,
  Mark,
  Unmark,
  History,
  Undo,
  Copy,
  Cut,
  Paste,
  Redo,
  Region,
  Key,
  Surrounding,
  Select,
  Replace,
  Rects,
  Caret,
  Closest,
  Press,
  Drag,
  Action,
  Dismiss,
}

internal abstract class SnEditorSpec : NativeModule("sn.editor", "a889f9afccbaa79a") {
  abstract fun focus(traits: EditorTraits, state: EditorState?)

  abstract fun update(state: EditorState)

  abstract fun blur()

  abstract fun drive(input: EditorInput)

  abstract fun showSelection(view: SelectionView?)

  open fun observe(member: SnEditorObservable, active: Boolean) {}

  fun emitSync(): EditorState? {
    return nativeAnswer(nativeEmit(5, null)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitInsert(detail: String): EditorState? {
    val w = nativeWriter()
    try {
      w.string(detail)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(6, w)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitMark(detail: Marked): EditorState? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(7, w)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitUnmark(): EditorState? {
    return nativeAnswer(nativeEmit(8, null)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitHistory(): EditHistory? {
    return nativeAnswer(nativeEmit(9, null)) { r -> EditHistory.read(r) }
  }

  fun emitUndo(): EditorState? {
    return nativeAnswer(nativeEmit(10, null)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitCopy(): EditorState? {
    return nativeAnswer(nativeEmit(11, null)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitCut(): EditorState? {
    return nativeAnswer(nativeEmit(12, null)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitPaste(detail: String): EditorState? {
    val w = nativeWriter()
    try {
      w.string(detail)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(13, w)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitRedo(): EditorState? {
    return nativeAnswer(nativeEmit(14, null)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitRegion(detail: TextRange): EditorState? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(15, w)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitKey(detail: KeyPress): EditorState? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(16, w)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitSurrounding(detail: Surrounding): EditorState? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(17, w)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitSelect(detail: TextRange): EditorState? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(18, w)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitReplace(detail: Replacement): EditorState? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(19, w)) { r -> r.optional { EditorState.read(this) } }
  }

  fun emitRects(detail: TextRange): List<List<Double>>? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(20, w)) { r -> r.array { this.array { this.f64() } } }
  }

  fun emitCaret(detail: Double): List<Double>? {
    val w = nativeWriter()
    try {
      w.f64(detail)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(21, w)) { r -> r.optional { this.array { this.f64() } } }
  }

  fun emitClosest(detail: EditPoint): Double? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(22, w)) { r -> r.optional { this.f64() } }
  }

  fun emitPress(detail: Press): Boolean? {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return null
    }
    return nativeAnswer(nativeEmit(23, w)) { r -> r.bool() }
  }

  fun emitDrag(detail: HandleDrag) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(24, w)
  }

  fun emitAction(detail: String) {
    val w = nativeWriter()
    try {
      w.string(detail)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(25, w)
  }

  fun emitDismiss() {
    nativeEmit(26, null)
  }

  final override val nativeSignatures: Array<String> = arrayOf("()V", "()V", "()V", "()V", "()V", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      5 -> observe(SnEditorObservable.Sync, active)
      6 -> observe(SnEditorObservable.Insert, active)
      7 -> observe(SnEditorObservable.Mark, active)
      8 -> observe(SnEditorObservable.Unmark, active)
      9 -> observe(SnEditorObservable.History, active)
      10 -> observe(SnEditorObservable.Undo, active)
      11 -> observe(SnEditorObservable.Copy, active)
      12 -> observe(SnEditorObservable.Cut, active)
      13 -> observe(SnEditorObservable.Paste, active)
      14 -> observe(SnEditorObservable.Redo, active)
      15 -> observe(SnEditorObservable.Region, active)
      16 -> observe(SnEditorObservable.Key, active)
      17 -> observe(SnEditorObservable.Surrounding, active)
      18 -> observe(SnEditorObservable.Select, active)
      19 -> observe(SnEditorObservable.Replace, active)
      20 -> observe(SnEditorObservable.Rects, active)
      21 -> observe(SnEditorObservable.Caret, active)
      22 -> observe(SnEditorObservable.Closest, active)
      23 -> observe(SnEditorObservable.Press, active)
      24 -> observe(SnEditorObservable.Drag, active)
      25 -> observe(SnEditorObservable.Action, active)
      26 -> observe(SnEditorObservable.Dismiss, active)
    }
  }

  @Keep
  protected fun __sn0() {
    val r = nativeReader()
    val a0 = EditorTraits.read(r)
    val a1 = r.optional { EditorState.read(this) }
    focus(a0, a1)
  }

  @Keep
  protected fun __sn1() {
    val r = nativeReader()
    val a0 = EditorState.read(r)
    update(a0)
  }

  @Keep
  protected fun __sn2() {
    blur()
  }

  @Keep
  protected fun __sn3() {
    val r = nativeReader()
    val a0 = EditorInput.read(r)
    drive(a0)
  }

  @Keep
  protected fun __sn4() {
    val r = nativeReader()
    val a0 = r.optional { SelectionView.read(this) }
    showSelection(a0)
  }
}
