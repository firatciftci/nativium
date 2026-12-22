package dev.nativium

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.LocaleList
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.SpannableString
import android.text.Spanned
import android.text.TextWatcher
import android.text.style.AbsoluteSizeSpan
import android.text.style.TypefaceSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.autofill.AutofillValue
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.widget.EditText
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor", "AppCompatCustomView")
internal class TextField(context: Context, var nodeId: Int, private val root: NativiumView) : EditText(context) {
  class Options(
    val multiline: Boolean,
    val type: String,
    val inputMode: String?,
    val enterKeyHint: String?,
    val autocapitalize: String?,
    val autocorrect: String?,
    val spellcheck: String?,
    val autocomplete: String?,
    val maxLength: Int,
    val readOnly: Boolean,
    val disabled: Boolean,
  )

  class Look(
    val typeface: Typeface,
    val locales: LocaleList,
    val textSize: Float,
    val letterSpacing: Float,
    val lineHeight: Float,
    val color: Int,
    val caretColor: Int,
    val placeholderColor: Int,
    val placeholderTypeface: Typeface,
    val placeholderTextSize: Float,
    val textAlign: Int,
  )

  private var hintStyle: Pair<Typeface, Float>? = null
  private var isConstructed = true
  private var isSelecting = false
  private var requestedStart = -1
  private var requestedEnd = -1

  var multiline = false
    private set
  private var applying = false
  private var echoing = false
  private var batching = false
  private var known = ""
  private var committed = ""
  private var shown = ""
  private var isComposingShown = false
  private var maxLength = -1
  private var readOnly = false
  private var inputConfig = -1
  private var imeConfig = -1
  private var caretColor = 0
  private var lineHeightPx = -1f

  init {
    background = null
    setPadding(0, 0, 0, 0)
    includeFontPadding = false
    isSaveEnabled = false
    filters = arrayOf(InputFilter(::filter))
    addTextChangedListener(
      object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) = Unit

        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) = Unit

        override fun afterTextChanged(s: Editable) = edited(s)
      },
    )
    setOnEditorActionListener { _, _, event ->
      if (event != null) return@setOnEditorActionListener false
      if (enter()) insertNewline()
      true
    }
  }

  fun configure(options: Options, look: Look, value: String?, placeholder: String?) {
    applying = true
    try {
      restyle(options, look, placeholder)
    } finally {
      applying = false
    }
    sync(value ?: "")
  }

  private fun restyle(options: Options, look: Look, placeholder: String?) {
    multiline = options.multiline
    maxLength = options.maxLength
    readOnly = options.readOnly
    val inputType = inputType(options)
    if (inputType != inputConfig) {
      inputConfig = inputType
      this.inputType = inputType
    }
    val ime = imeOptions(options)
    if (ime != imeConfig) {
      imeConfig = ime
      imeOptions = ime
    }
    showSoftInputOnFocus = !options.readOnly && options.inputMode != "none"
    val autofill = Autofill.of(options.autocomplete, options.type)
    if (!(autofillHints ?: emptyArray()).contentEquals(autofill.hints)) setAutofillHints(*autofill.hints)
    if (importantForAutofill != autofill.importance) importantForAutofill = autofill.importance
    PasskeyFields.mark(this, Autofill.isPasskey(options.autocomplete))
    if (isEnabled != !options.disabled) isEnabled = !options.disabled
    isFocusable = !options.disabled
    isFocusableInTouchMode = !options.disabled

    if (typeface != look.typeface) typeface = look.typeface
    if (textLocales != look.locales) textLocales = look.locales
    if (textSize != look.textSize) setTextSize(TypedValue.COMPLEX_UNIT_PX, look.textSize)
    if (letterSpacing != look.letterSpacing) letterSpacing = look.letterSpacing
    if (currentTextColor != look.color) setTextColor(look.color)
    if (currentHintTextColor != look.placeholderColor) setHintTextColor(look.placeholderColor)
    val style = look.placeholderTypeface to look.placeholderTextSize
    if (hint?.toString() != placeholder || hintStyle != style) {
      hintStyle = style
      hint =
        placeholder?.let {
          SpannableString(it).apply {
            setSpan(TypefaceSpan(look.placeholderTypeface), 0, length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
            setSpan(AbsoluteSizeSpan(look.placeholderTextSize.roundToInt()), 0, length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
          }
        }
    }
    val horizontal =
      when (look.textAlign) {
        1 -> Gravity.CENTER_HORIZONTAL
        2 -> Gravity.RIGHT
        else -> Gravity.LEFT
      }
    val vertical = if (multiline) Gravity.TOP else Gravity.CENTER_VERTICAL
    if (gravity != horizontal or vertical) gravity = horizontal or vertical
    if (multiline && look.lineHeight != lineHeightPx) {
      lineHeightPx = look.lineHeight
      if (look.lineHeight < 0) setLineSpacing(0f, 1f) else setLineHeight(look.lineHeight.roundToInt().coerceAtLeast(1))
    }
    if (caretColor != look.caretColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      caretColor = look.caretColor
      textCursorDrawable =
        GradientDrawable().apply {
          setColor(look.caretColor)
          setSize((2 * root.density).roundToInt(), 1)
        }
    }
  }

  override fun autofill(value: AutofillValue) {
    if (!value.isText || !isEnabled || readOnly) return
    val text = value.textValue.toString()
    if (root.autofill(nodeId, text)) sync(text)
  }

  private fun sync(value: String) {
    committed = value
    if (echoing) return
    if (value != known) {
      known = value
      replace(value, value.length)
      return
    }
    settle()
  }

  private fun settle() {
    if (batching || composing()) return
    val current = text.toString()
    if (current == known) return
    replace(known, selectionEnd + known.length - current.length)
  }

  private fun replace(value: String, caret: Int) {
    val editable = text ?: return
    if (editable.toString() == value) return
    applying = true
    try {
      BaseInputConnection.removeComposingSpans(editable)
      editable.replace(0, editable.length, value)
      shown = value
    } finally {
      applying = false
    }
    isSelecting = true
    setSelection(caret.coerceIn(0, value.length))
    isSelecting = false
    applySelection()
  }

  fun select(start: Int, end: Int) {
    requestedStart = start
    requestedEnd = end
    applySelection()
  }

  private fun applySelection() {
    if (requestedStart < 0) return
    val length = text?.length ?: 0
    isSelecting = true
    setSelection(requestedStart.coerceIn(0, length), requestedEnd.coerceIn(0, length))
    isSelecting = false
  }

  private fun composing(): Boolean = text?.let { BaseInputConnection.getComposingSpanStart(it) } != -1

  private fun edited(editable: Editable) {
    if (applying || echoing) return
    val value = editable.toString()
    val start = BaseInputConnection.getComposingSpanStart(editable)
    val end = BaseInputConnection.getComposingSpanEnd(editable)
    val isComposing = start != -1 && end != -1
    if (value == shown && isComposing == isComposingShown) return
    shown = value
    known = value
    isComposingShown = isComposing
    echoing = true
    val id = nodeId
    val result =
      try {
        if (isComposing) root.input(nodeId, value, minOf(start, end), maxOf(start, end)) else root.input(nodeId, value, -1, -1)
      } finally {
        echoing = false
      }
    if (nodeId != id) return sync(committed)
    if (result == null) return
    known = result
    settle()
  }

  private fun enter(): Boolean = root.key(nodeId, "Enter") && multiline

  private fun insertNewline() {
    val editable = text ?: return
    val start = selectionStart.coerceAtLeast(0)
    val end = selectionEnd.coerceAtLeast(0)
    editable.replace(minOf(start, end), maxOf(start, end), "\n")
  }

  fun compose(text: String, marked: Array<String>) {
    val connection = onCreateInputConnection(EditorInfo()) ?: return
    for (step in marked) connection.setComposingText(step, 1)
    if (text.isEmpty()) connection.finishComposingText() else connection.commitText(text, 1)
  }

  fun type(text: String) {
    val connection = onCreateInputConnection(EditorInfo()) ?: return
    var index = 0
    while (index < text.length) {
      val next = text.offsetByCodePoints(index, 1)
      connection.commitText(text.substring(index, next), 1)
      index = next
    }
  }

  override fun onTextContextMenuItem(id: Int): Boolean {
    if (id != android.R.id.paste && id != android.R.id.pasteAsPlainText) return super.onTextContextMenuItem(id)
    return !root.paste(nodeId, Clipboard.pasteValue(context)) || super.onTextContextMenuItem(android.R.id.pasteAsPlainText)
  }

  override fun onSelectionChanged(selStart: Int, selEnd: Int) {
    super.onSelectionChanged(selStart, selEnd)
    if (!isConstructed || isSelecting || applying || !isFocused) return
    if (batching && !composing() && text.toString() != known) return
    requestedStart = -1
    root.selectionChanged(nodeId, selStart, selEnd)
  }

  override fun onBeginBatchEdit() {
    batching = true
  }

  override fun onEndBatchEdit() {
    batching = false
    settle()
  }

  override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
    if (!isEnter(keyCode)) return super.onKeyDown(keyCode, event)
    return if (enter()) super.onKeyDown(keyCode, event) else true
  }

  override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean =
    if (isEnter(keyCode) && !multiline) true else super.onKeyUp(keyCode, event)

  override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
    val base = super.onCreateInputConnection(outAttrs) ?: return null
    return object : InputConnectionWrapper(base, false) {
      override fun commitText(text: CharSequence, newCursorPosition: Int): Boolean {
        if (!text.contains('\n')) return super.commitText(text, newCursorPosition)
        for ((index, part) in text.split('\n').withIndex()) {
          if (index > 0 && enter()) super.commitText("\n", 1)
          if (part.isNotEmpty()) super.commitText(part, 1)
        }
        return true
      }

      override fun finishComposingText(): Boolean {
        val done = super.finishComposingText()
        text?.let(::edited)
        settle()
        return done
      }
    }
  }

  private fun filter(source: CharSequence, start: Int, end: Int, dest: Spanned, dstart: Int, dend: Int): CharSequence? {
    if (applying) return null
    if (readOnly) return dest.subSequence(dstart, dend)
    if (maxLength < 0) return null
    val room = maxLength - (dest.length - (dend - dstart))
    if (room >= end - start) return null
    if (room <= 0) return ""
    var cut = start + room
    if (Character.isHighSurrogate(source[cut - 1])) cut--
    return source.subSequence(start, cut)
  }

  private fun inputType(options: Options): Int {
    val type = options.type
    val text = InputType.TYPE_CLASS_TEXT
    val base =
      when (options.inputMode) {
        "decimal" -> InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        "numeric" -> InputType.TYPE_CLASS_NUMBER
        "tel" -> InputType.TYPE_CLASS_PHONE
        "email" -> text or InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
        "url" -> text or InputType.TYPE_TEXT_VARIATION_URI
        "text", "search", "none" -> text or InputType.TYPE_TEXT_VARIATION_WEB_EDIT_TEXT
        else ->
          when (type) {
            "password" -> text or InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
            "email" -> text or InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
            "url" -> text or InputType.TYPE_TEXT_VARIATION_URI
            "tel" -> InputType.TYPE_CLASS_PHONE
            "number" ->
              InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED
            else -> text or InputType.TYPE_TEXT_VARIATION_WEB_EDIT_TEXT
          }
      }
    if (type == "password" && base and InputType.TYPE_MASK_CLASS == InputType.TYPE_CLASS_TEXT) {
      return text or InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
    }
    if (base and InputType.TYPE_MASK_CLASS != InputType.TYPE_CLASS_TEXT) return base
    var flags = base
    if (options.multiline) flags = flags or InputType.TYPE_TEXT_FLAG_MULTI_LINE
    val plain = type !in setOf("email", "url", "password")
    flags =
      flags or
      when (options.autocapitalize?.lowercase()) {
        "off", "none" -> 0
        "characters" -> InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
        "words" -> InputType.TYPE_TEXT_FLAG_CAP_WORDS
        "sentences", "on", "" -> InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        else -> if (plain) InputType.TYPE_TEXT_FLAG_CAP_SENTENCES else 0
      }
    if (options.autocorrect?.lowercase() != "off" && plain) flags = flags or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
    if (options.spellcheck?.lowercase() == "false") flags = flags or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
    return flags
  }

  private fun imeOptions(options: Options): Int {
    val flags = EditorInfo.IME_FLAG_NO_FULLSCREEN or EditorInfo.IME_FLAG_NO_EXTRACT_UI
    val action =
      when (options.enterKeyHint?.lowercase()) {
        "enter" -> EditorInfo.IME_ACTION_NONE or EditorInfo.IME_FLAG_NO_ENTER_ACTION
        "done" -> EditorInfo.IME_ACTION_DONE
        "go" -> EditorInfo.IME_ACTION_GO
        "next" -> EditorInfo.IME_ACTION_NEXT
        "previous" -> EditorInfo.IME_ACTION_PREVIOUS
        "search" -> EditorInfo.IME_ACTION_SEARCH
        "send" -> EditorInfo.IME_ACTION_SEND
        else ->
          when {
            options.multiline -> EditorInfo.IME_ACTION_NONE or EditorInfo.IME_FLAG_NO_ENTER_ACTION
            options.type == "search" || options.inputMode == "search" -> EditorInfo.IME_ACTION_SEARCH
            else -> EditorInfo.IME_ACTION_GO
          }
      }
    return flags or action
  }

  private companion object {
    fun isEnter(keyCode: Int) = keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
  }
}
