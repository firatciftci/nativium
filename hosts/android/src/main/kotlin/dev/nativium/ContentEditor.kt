package dev.nativium

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.text.Editable
import android.text.InputType
import android.text.Selection
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextUtils
import android.text.TextWatcher
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.CompletionInfo
import android.view.inputmethod.CorrectionInfo
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import dev.nativium.specs.EditorInput
import dev.nativium.specs.EditorState
import dev.nativium.specs.EditorTraits
import dev.nativium.specs.KeyPress
import dev.nativium.specs.Marked
import dev.nativium.specs.TextRange
import dev.nativium.specs.Typed

private const val RESTART_PAUSE_MS = 500L

@SuppressLint("ViewConstructor")
internal class ContentEditor(
  context: Context,
  private val module: () -> EditorHost?,
  private val queue: (() -> Unit) -> Unit,
) : View(context) {
  private val keyboard = context.getSystemService(InputMethodManager::class.java)
  private val mirror = SpannableStringBuilder()
  private val writer =
    object : BaseInputConnection(this, true) {
      override fun getEditable(): Editable = mirror
    }
  private var replaced: IntArray? = null
  private var shown = 0.0
  private var late: EditorState? = null
  private var isStale = false
  private var edited = 0L
  private val restart = Runnable {
    isStale = false
    keyboard.restartInput(this)
  }
  private var traits = EditorTraits()
  private val start get() = Selection.getSelectionStart(mirror).coerceAtLeast(0)
  private val end get() = Selection.getSelectionEnd(mirror).coerceAtLeast(0)
  private var batch = 0
  private var connection: Connection? = null
  var isEditing = false
    private set

  init {
    isFocusable = true
    isFocusableInTouchMode = true
    defaultFocusHighlightEnabled = false
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    mirror.setSpan(
      object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) = Unit

        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
          val (from, to, size) = replaced ?: intArrayOf(start, start, 0)
          val first = minOf(from, start)
          val last = maxOf(from + size, start + before)
          replaced = intArrayOf(first, to + last - from - size, last - first + count - before)
        }

        override fun afterTextChanged(s: Editable) = Unit
      },
      0, 0, Spanned.SPAN_INCLUSIVE_INCLUSIVE,
    )
  }

  override fun onCheckIsTextEditor(): Boolean = isEditing

  fun begin(next: EditorTraits, initial: EditorState) {
    traits = next
    isEditing = true
    settle()
    show(initial, notify = false)
    if (!isFocused) requestFocus()
    keyboard.restartInput(this)
    if (next.inputmode == "none") keyboard.hideSoftInputFromWindow(windowToken, 0)
    else if (!keyboard.showSoftInput(this, 0)) post { if (isFocused && isEditing) keyboard.showSoftInput(this, 0) }
  }

  fun end() {
    if (!isEditing) return
    isEditing = false
    connection = null
    settle()
    keyboard.hideSoftInputFromWindow(windowToken, 0)
    keyboard.restartInput(this)
    clearFocus()
  }

  fun state(next: EditorState) {
    if (!isEditing) return
    if (batch > 0) {
      late = next
      return
    }
    if (mirror.toString() != next.text) isStale = true
    show(next, notify = true)
    removeCallbacks(restart)
    if (!isStale || next.composition != null) return
    val pause = edited + RESTART_PAUSE_MS - SystemClock.uptimeMillis()
    if (pause > 0) postDelayed(restart, pause) else restart.run()
  }

  private fun settle() {
    batch = 0
    late = null
    isStale = false
    removeCallbacks(restart)
  }

  private fun show(state: EditorState, notify: Boolean) {
    shown = state.number
    if (mirror.toString() != state.text) mirror.replace(0, mirror.length, state.text)
    Selection.setSelection(mirror, within(state.start.toInt()), within(state.end.toInt()))
    BaseInputConnection.removeComposingSpans(mirror)
    state.composition?.let { (from, to) -> writer.setComposingRegion(from.toInt(), to.toInt()) }
    if (notify && batch == 0) report()
  }

  private fun within(index: Int): Int = index.coerceIn(0, mirror.length)

  private fun report() {
    keyboard.updateSelection(
      this, start, end, BaseInputConnection.getComposingSpanStart(mirror), BaseInputConnection.getComposingSpanEnd(mirror),
    )
  }

  private fun edit(change: () -> Unit, send: (EditorHost) -> Unit): Boolean {
    if (!isEditing) return false
    val editor = module() ?: return false
    replaced = null
    change()
    if (batch == 0) report()
    late = null
    removeCallbacks(restart)
    edited = SystemClock.uptimeMillis()
    editor.unanswered += 1
    val typed = Typed(shown, replaced?.map(Int::toDouble))
    queue {
      editor.emitTyped(typed)
      send(editor)
    }
    return true
  }

  private fun delete(from: Int, to: Int) {
    if (start != end) mirror.delete(minOf(start, end), maxOf(start, end)) else mirror.delete(from, to)
  }

  fun drive(detail: EditorInput) {
    if (!isEditing) return
    val input = connection ?: Connection()
    val pressed = when (detail.key) {
      "Backspace" -> KeyEvent.KEYCODE_DEL to 0
      "Undo" -> KeyEvent.KEYCODE_Z to KeyEvent.META_CTRL_ON
      "Redo" -> KeyEvent.KEYCODE_Z to (KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON)
      else -> null
    }
    if (pressed != null) {
      val now = SystemClock.uptimeMillis()
      for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP))
        input.sendKeyEvent(KeyEvent(now, now, action, pressed.first, 0, pressed.second))
      return
    }
    val steps = detail.marked
    val text = detail.text
    for (step in steps) input.setComposingText(step, 1)
    if (steps.isNotEmpty()) {
      input.commitText(text, 1)
      return
    }
    var at = 0
    while (at < text.length) {
      val next = text.offsetByCodePoints(at, 1)
      input.commitText(text.substring(at, next), 1)
      at = next
    }
  }

  override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
    if (!isEditing) return null
    outAttrs.inputType = inputType()
    outAttrs.imeOptions = EditorInfo.IME_FLAG_NO_FULLSCREEN or EditorInfo.IME_FLAG_NO_EXTRACT_UI or action()
    outAttrs.initialSelStart = start
    outAttrs.initialSelEnd = end
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) outAttrs.setInitialSurroundingText(mirror)
    batch = 0
    late = null
    return Connection().also { connection = it }
  }

  private fun inputType(): Int {
    val text = InputType.TYPE_CLASS_TEXT
    val base =
      when (traits.inputmode) {
        "decimal" -> return InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        "numeric" -> return InputType.TYPE_CLASS_NUMBER
        "tel" -> return InputType.TYPE_CLASS_PHONE
        "email" -> text or InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
        "url" -> text or InputType.TYPE_TEXT_VARIATION_URI
        else -> text or InputType.TYPE_TEXT_VARIATION_WEB_EDIT_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
      }
    var flags = base
    if (traits.autocorrect != "off") flags = flags or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
    flags =
      flags or
      when (traits.autocapitalize) {
        "characters" -> InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
        "words" -> InputType.TYPE_TEXT_FLAG_CAP_WORDS
        "off", "none" -> 0
        else -> InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      }
    return flags
  }

  private fun action(): Int =
    when (traits.enterkeyhint) {
      "done" -> EditorInfo.IME_ACTION_DONE
      "go" -> EditorInfo.IME_ACTION_GO
      "next" -> EditorInfo.IME_ACTION_NEXT
      "previous" -> EditorInfo.IME_ACTION_PREVIOUS
      "search" -> EditorInfo.IME_ACTION_SEARCH
      "send" -> EditorInfo.IME_ACTION_SEND
      else -> EditorInfo.IME_ACTION_NONE
    }

  private fun key(event: KeyEvent): Boolean {
    if (event.action != KeyEvent.ACTION_DOWN) return true
    if (event.isCtrlPressed && (event.keyCode == KeyEvent.KEYCODE_Z || event.keyCode == KeyEvent.KEYCODE_Y)) {
      val isRedo = event.keyCode == KeyEvent.KEYCODE_Y || event.isShiftPressed
      return edit({}) { if (isRedo) it.emitRedo() else it.emitUndo() }
    }
    val isShift = event.isShiftPressed
    return when (event.keyCode) {
      KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> enter(isShift)
      KeyEvent.KEYCODE_DEL ->
        edit({ delete(TextUtils.getOffsetBefore(mirror, end), end) }) { it.emitKey(KeyPress("Backspace", isShift)) }
      KeyEvent.KEYCODE_FORWARD_DEL ->
        edit({ delete(end, TextUtils.getOffsetAfter(mirror, end)) }) { it.emitKey(KeyPress("Delete", isShift)) }
      else -> event.unicodeChar != 0 && insert(String(Character.toChars(event.unicodeChar)))
    }
  }

  private fun enter(isShift: Boolean): Boolean =
    edit({ writer.commitText("\n", 1) }) { it.emitKey(KeyPress("Enter", isShift)) }

  private fun insert(text: String): Boolean = edit({ writer.commitText(text, 1) }) { it.emitInsert(text) }

  private fun range(from: Int, to: Int, change: (Int, Int) -> Unit, send: (EditorHost, TextRange) -> Unit): Boolean {
    val first = within(from)
    val last = within(to)
    return edit({ change(first, last) }) { send(it, TextRange(first.toDouble(), last.toDouble())) }
  }

  private inner class Connection : BaseInputConnection(this@ContentEditor, true) {
    override fun getEditable(): Editable = mirror

    override fun beginBatchEdit(): Boolean {
      batch++
      return true
    }

    override fun endBatchEdit(): Boolean {
      if (batch > 0) batch--
      if (batch > 0) return true
      report()
      late?.let(::state)
      late = null
      return false
    }

    override fun commitText(text: CharSequence, newCursorPosition: Int): Boolean = insert(text.toString())

    override fun setComposingText(text: CharSequence, newCursorPosition: Int): Boolean {
      val length = text.length
      val caret = if (newCursorPosition > 0) length + newCursorPosition - 1 else newCursorPosition
      val inside = caret.coerceIn(0, length)
      return edit({ writer.setComposingText(text, newCursorPosition) }) {
        it.emitMark(Marked(text.toString(), inside.toDouble(), inside.toDouble()))
      }
    }

    override fun setComposingRegion(start: Int, end: Int): Boolean =
      range(minOf(start, end), maxOf(start, end), writer::setComposingRegion) { editor, range -> editor.emitRegion(range) }

    override fun finishComposingText(): Boolean = edit({ writer.finishComposingText() }) { it.emitUnmark() }

    override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean =
      range(start - beforeLength, end + afterLength, { _, _ -> writer.deleteSurroundingText(beforeLength, afterLength) }) {
          editor, range -> editor.emitSurrounding(range)
      }

    override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int): Boolean {
      val text = mirror.toString()
      var before = start
      repeat(beforeLength) { if (before > 0) before = text.offsetByCodePoints(before, -1) }
      var after = end
      repeat(afterLength) { if (after < text.length) after = text.offsetByCodePoints(after, 1) }
      return deleteSurroundingText(start - before, after - end)
    }

    override fun setSelection(start: Int, end: Int): Boolean =
      range(start, end, writer::setSelection) { editor, range -> editor.emitSelect(range) }

    override fun sendKeyEvent(event: KeyEvent): Boolean {
      val isSoft = event.flags and KeyEvent.FLAG_SOFT_KEYBOARD != 0 || event.deviceId == KeyCharacterMap.VIRTUAL_KEYBOARD
      return if (isSoft) key(event) else super.sendKeyEvent(event)
    }

    override fun performEditorAction(editorAction: Int): Boolean =
      when (editorAction) {
        EditorInfo.IME_ACTION_NEXT, EditorInfo.IME_ACTION_PREVIOUS -> true
        else -> enter(false)
      }

    override fun commitCompletion(text: CompletionInfo): Boolean = commitText(text.text ?: "", 1)

    override fun commitCorrection(correctionInfo: CorrectionInfo): Boolean = true

    override fun performPrivateCommand(action: String, data: Bundle?): Boolean = false
  }
}
