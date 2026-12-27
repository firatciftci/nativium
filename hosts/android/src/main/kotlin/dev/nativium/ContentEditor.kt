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
import dev.nativium.specs.Surrounding
import dev.nativium.specs.TextRange

@SuppressLint("ViewConstructor")
internal class ContentEditor(
  context: Context,
  private val module: () -> EditorHost?,
  private val sync: () -> Unit,
) : View(context) {
  private val keyboard = context.getSystemService(InputMethodManager::class.java)
  private val mirror = SpannableStringBuilder()
  private var traits = EditorTraits()
  private var start = 0
  private var end = 0
  private var compositionStart = -1
  private var compositionEnd = -1
  private var batch = 0
  private var isApplying = false
  private var connection: Connection? = null
  var isEditing = false
    private set

  init {
    isFocusable = true
    isFocusableInTouchMode = true
    defaultFocusHighlightEnabled = false
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
  }

  override fun onCheckIsTextEditor(): Boolean = isEditing

  fun begin(next: EditorTraits, initial: EditorState) {
    traits = next
    isEditing = true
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
    keyboard.hideSoftInputFromWindow(windowToken, 0)
    keyboard.restartInput(this)
    clearFocus()
  }

  fun state(next: EditorState) {
    if (!isEditing || isApplying) return
    val wasText = mirror.toString()
    show(next, notify = true)
    if (wasText != mirror.toString() && compositionStart < 0) keyboard.restartInput(this)
  }

  private fun show(state: EditorState, notify: Boolean) {
    if (mirror.toString() != state.text) mirror.replace(0, mirror.length, state.text)
    start = state.start.toInt().coerceIn(0, mirror.length)
    end = state.end.toInt().coerceIn(0, mirror.length)
    Selection.setSelection(mirror, start, end)
    val composed = state.composition
    compositionStart = composed?.getOrNull(0)?.toInt() ?: -1
    compositionEnd = composed?.getOrNull(1)?.toInt() ?: -1
    if (notify && batch == 0) report()
  }

  private fun report() {
    keyboard.updateSelection(this, start, end, compositionStart, compositionEnd)
  }

  private fun call(send: (EditorHost) -> EditorState?): Boolean {
    if (!isEditing) return false
    val editor = module() ?: return false
    isApplying = true
    val result =
      try {
        send(editor).also { sync() }
      } finally {
        isApplying = false
      }
    if (result != null) show(result, notify = true)
    return true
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
      return call { if (isRedo) it.emitRedo() else it.emitUndo() }
    }
    val name =
      when (event.keyCode) {
        KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> "Enter"
        KeyEvent.KEYCODE_DEL -> "Backspace"
        KeyEvent.KEYCODE_FORWARD_DEL -> "Delete"
        else -> null
      }
    if (name != null) return call { it.emitKey(KeyPress(name, event.isShiftPressed)) }
    val character = event.unicodeChar
    if (character == 0) return false
    return call { it.emitInsert(String(Character.toChars(character))) }
  }

  private inner class Connection : BaseInputConnection(this@ContentEditor, true) {
    override fun getEditable(): Editable = mirror

    override fun beginBatchEdit(): Boolean {
      batch++
      return true
    }

    override fun endBatchEdit(): Boolean {
      if (batch > 0) batch--
      if (batch == 0) report()
      return batch > 0
    }

    override fun commitText(text: CharSequence, newCursorPosition: Int): Boolean =
      call { it.emitInsert(text.toString()) }

    override fun setComposingText(text: CharSequence, newCursorPosition: Int): Boolean {
      val length = text.length
      val caret = if (newCursorPosition > 0) length + newCursorPosition - 1 else newCursorPosition
      val inside = caret.coerceIn(0, length)
      return call { it.emitMark(Marked(text.toString(), inside.toDouble(), inside.toDouble())) }
    }

    override fun setComposingRegion(start: Int, end: Int): Boolean =
      call { it.emitRegion(TextRange(minOf(start, end).toDouble(), maxOf(start, end).toDouble())) }

    override fun finishComposingText(): Boolean = call { it.emitUnmark() }

    override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean =
      call { it.emitSurrounding(Surrounding(beforeLength.toDouble(), afterLength.toDouble())) }

    override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int): Boolean {
      val text = mirror.toString()
      var before = start
      repeat(beforeLength) { if (before > 0) before = text.offsetByCodePoints(before, -1) }
      var after = end
      repeat(afterLength) { if (after < text.length) after = text.offsetByCodePoints(after, 1) }
      return deleteSurroundingText(start - before, after - end)
    }

    override fun setSelection(start: Int, end: Int): Boolean =
      call { it.emitSelect(TextRange(start.toDouble(), end.toDouble())) }

    override fun sendKeyEvent(event: KeyEvent): Boolean {
      val isSoft = event.flags and KeyEvent.FLAG_SOFT_KEYBOARD != 0 || event.deviceId == KeyCharacterMap.VIRTUAL_KEYBOARD
      return if (isSoft) key(event) else super.sendKeyEvent(event)
    }

    override fun performEditorAction(editorAction: Int): Boolean =
      when (editorAction) {
        EditorInfo.IME_ACTION_NEXT, EditorInfo.IME_ACTION_PREVIOUS -> true
        else -> call { it.emitKey(KeyPress("Enter", false)) }
      }

    override fun commitCompletion(text: CompletionInfo): Boolean = commitText(text.text ?: "", 1)

    override fun commitCorrection(correctionInfo: CorrectionInfo): Boolean = true

    override fun performPrivateCommand(action: String, data: Bundle?): Boolean = false
  }
}
