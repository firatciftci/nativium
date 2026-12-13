package dev.nativium

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ListPopupWindow
import android.widget.PopupWindow
import android.widget.SimpleAdapter
import android.widget.TextView
import dev.nativium.specs.FieldBox
import dev.nativium.specs.FieldChoice
import dev.nativium.specs.FieldSelection
import dev.nativium.specs.FieldValue
import dev.nativium.specs.PickerRequest
import dev.nativium.specs.SnFormsSpec
import dev.nativium.specs.Suggestion
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal class FormsHost : SnFormsSpec() {
  private val main = Handler(Looper.getMainLooper())
  private var bubble: PopupWindow? = null
  private var bubbleGeneration = 0
  private var suggestions: ListPopupWindow? = null
  private var valuePicker: ValuePicker? = null

  override fun select(node: Double, start: Double, end: Double, direction: String) {
    val field = nativeView?.field(node.toInt()) ?: return
    val lower = start.toInt()
    val upper = max(lower, end.toInt())
    if (direction == "backward") field.select(upper, lower) else field.select(lower, upper)
  }

  fun selectionChanged(id: Int, anchor: Int, focus: Int) {
    emitSelected(FieldSelection(id.toDouble(), anchor.toDouble(), focus.toDouble()))
  }

  override fun showBubble(node: Double, message: String, box: FieldBox, limit: Double) {
    val view = nativeView ?: return
    hideBubble(node)
    val density = view.resources.displayMetrics.density
    val label =
      TextView(view.context).apply {
        text = message
        setTextColor(Color.BLACK)
        textSize = 14f
        val padding = (10 * density).roundToInt()
        setPadding(padding, (8 * density).roundToInt(), padding, (8 * density).roundToInt())
        background = GradientDrawable().apply {
          setColor(Color.WHITE)
          cornerRadius = 8 * density
          setStroke(density.roundToInt(), Color.LTGRAY)
        }
        elevation = 6 * density
        maxWidth = (320 * density).roundToInt()
      }
    label.measure(
      View.MeasureSpec.makeMeasureSpec(view.width, View.MeasureSpec.AT_MOST),
      View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
    )
    val origin = IntArray(2).also(view::getLocationInWindow)
    val left = (box.x * density).roundToInt()
    val top = (box.y * density).roundToInt()
    val bottom = top + (box.height * density).roundToInt()
    val gap = (6 * density).roundToInt()
    val x = min(max(gap, left), max(gap, view.width - label.measuredWidth - gap))
    val floor = if (limit.isFinite()) min(view.height, (limit * density).roundToInt()) else view.height
    val y = if (bottom + gap + label.measuredHeight > floor) top - gap - label.measuredHeight else bottom + gap
    val popup = PopupWindow(label, ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, false)
    popup.isTouchable = false
    popup.showAtLocation(view, Gravity.NO_GRAVITY, origin[0] + x, origin[1] + y)
    bubble = popup
    val generation = ++bubbleGeneration
    main.postDelayed({ if (bubbleGeneration == generation) hideBubble(node) }, BUBBLE_MILLIS)
  }

  override fun hideBubble(node: Double) {
    bubble?.dismiss()
    bubble = null
  }

  override fun showSuggestions(node: Double, options: List<Suggestion>, box: FieldBox) {
    val view = nativeView ?: return
    val field = view.field(node.toInt()) ?: return
    val rows = options.map { mapOf("value" to it.value, "label" to it.label) }
    val popup =
      suggestions
        ?: ListPopupWindow(view.context).apply {
          inputMethodMode = PopupWindow.INPUT_METHOD_NEEDED
          isModal = false
          suggestions = this
        }
    popup.anchorView = field
    popup.width = max(field.width, (200 * view.resources.displayMetrics.density).roundToInt())
    popup.setAdapter(
      SimpleAdapter(
        view.context,
        rows,
        android.R.layout.simple_list_item_2,
        arrayOf("value", "label"),
        intArrayOf(android.R.id.text1, android.R.id.text2),
      ),
    )
    popup.setOnItemClickListener { _, _, position, _ ->
      val value = options.getOrNull(position)?.value ?: return@setOnItemClickListener
      emitSuggested(FieldValue(node, value))
    }
    popup.show()
  }

  override fun hideSuggestions(node: Double) {
    suggestions?.dismiss()
    suggestions = null
  }

  override fun openPicker(node: Double, request: PickerRequest) {
    valuePicker?.complete(null)
    val picker =
      ValuePicker(context, request.type, request.value, request.min, request.max) { value ->
        valuePicker = null
        if (modules != null) emitChosen(FieldChoice(node, value))
      }
    valuePicker = picker
    picker.show()
  }

  override fun completePicker(value: String?): Boolean {
    val open = valuePicker ?: return false
    open.complete(value)
    return true
  }

  override fun detach() {
    valuePicker?.complete(null)
    valuePicker = null
    hideBubble(0.0)
    hideSuggestions(0.0)
  }

  private companion object {
    const val BUBBLE_MILLIS = 5000L
  }
}
