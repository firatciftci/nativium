package dev.nativium

import android.app.AlertDialog
import android.app.DatePickerDialog
import android.app.Dialog
import android.app.TimePickerDialog
import android.content.Context
import android.content.DialogInterface
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.icu.text.DateFormatSymbols
import android.text.format.DateFormat
import android.view.View
import android.widget.DatePicker
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.NumberPicker
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TimePicker
import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale
import kotlin.math.roundToInt

internal const val CHROME_DIM = 0.32f

internal class ValuePicker(
  private val context: Context,
  private val type: String,
  private val initial: String,
  private val low: String,
  private val high: String,
  private val done: (String?) -> Unit,
) {
  private var dialog: Dialog? = null
  private var chosen: String? = null
  private var isFinished = false

  fun show() {
    val shown =
      when (type) {
        "time" -> timeDialog()
        "datetime-local" -> dateTimeDialog()
        "month" -> monthDialog()
        "week" -> weekDialog()
        "color" -> colorDialog()
        else -> dateDialog()
      }
    shown.setOnDismissListener { finish(chosen) }
    dialog = shown
    shown.show()
    shown.window?.setDimAmount(CHROME_DIM)
  }

  fun complete(value: String?) {
    chosen = value
    dialog?.dismiss()
    finish(value)
  }

  private fun finish(value: String?) {
    if (isFinished) return
    isFinished = true
    done(if (value == initial) null else value)
  }

  private fun numbers(text: String): List<Int> = text.split(Regex("[^0-9]+")).filter { it.isNotEmpty() }.map { it.toInt() }

  private fun day(text: String): Calendar? {
    val parts = numbers(text)
    if (parts.size < 3) return null
    return GregorianCalendar().apply {
      clear()
      set(parts[0], parts[1] - 1, parts[2], parts.getOrElse(3) { 0 }, parts.getOrElse(4) { 0 })
    }
  }

  private fun today(): Calendar = GregorianCalendar()

  private fun limit(picker: DatePicker) {
    day(low)?.let { picker.minDate = it.timeInMillis }
    day(high)?.let { picker.maxDate = it.timeInMillis }
  }

  private fun dayText(year: Int, month: Int, dayOfMonth: Int) = "%04d-%02d-%02d".format(Locale.ROOT, year, month + 1, dayOfMonth)

  private fun clearing(dialog: AlertDialog) =
    dialog.setButton(DialogInterface.BUTTON_NEUTRAL, CLEAR) { _, _ -> chosen = "" }

  private fun dateDialog(): Dialog {
    val start = day(initial) ?: today()
    val dialog =
      DatePickerDialog(
        context,
        { _, year, month, dayOfMonth -> chosen = dayText(year, month, dayOfMonth) },
        start.get(Calendar.YEAR),
        start.get(Calendar.MONTH),
        start.get(Calendar.DAY_OF_MONTH),
      )
    limit(dialog.datePicker)
    clearing(dialog)
    return dialog
  }

  private fun timeDialog(): Dialog {
    val parts = numbers(initial)
    val now = today()
    val dialog =
      TimePickerDialog(
        context,
        { _, hour, minute -> chosen = "%02d:%02d".format(Locale.ROOT, hour, minute) },
        parts.getOrElse(0) { now.get(Calendar.HOUR_OF_DAY) },
        parts.getOrElse(1) { now.get(Calendar.MINUTE) },
        DateFormat.is24HourFormat(context),
      )
    clearing(dialog)
    return dialog
  }

  @Suppress("DEPRECATION")
  private fun dateTimeDialog(): Dialog {
    val start = day(initial) ?: today()
    val date =
      DatePicker(context).apply {
        calendarViewShown = false
        updateDate(start.get(Calendar.YEAR), start.get(Calendar.MONTH), start.get(Calendar.DAY_OF_MONTH))
      }
    limit(date)
    val time =
      TimePicker(context).apply {
        setIs24HourView(DateFormat.is24HourFormat(context))
        hour = start.get(Calendar.HOUR_OF_DAY)
        minute = start.get(Calendar.MINUTE)
      }
    val content =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        addView(date)
        addView(time)
      }
    return confirm(ScrollView(context).apply { addView(content) }) {
      "${dayText(date.year, date.month, date.dayOfMonth)}T${"%02d:%02d".format(Locale.ROOT, time.hour, time.minute)}"
    }
  }

  private fun yearPicker(year: Int) =
    NumberPicker(context).apply {
      minValue = 1
      maxValue = 275760
      value = year
      wrapSelectorWheel = false
    }

  private fun pair(first: View, second: View) =
    LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = android.view.Gravity.CENTER
      addView(first)
      addView(second)
    }

  private fun monthDialog(): Dialog {
    val parts = numbers(initial)
    val now = today()
    val months =
      NumberPicker(context).apply {
        minValue = 0
        maxValue = 11
        displayedValues =
          DateFormatSymbols(DateFormats.locale()).getMonths(DateFormatSymbols.STANDALONE, DateFormatSymbols.ABBREVIATED).copyOfRange(0, 12)
        value = (parts.getOrNull(1) ?: (now.get(Calendar.MONTH) + 1)) - 1
      }
    val years = yearPicker(parts.getOrNull(0) ?: now.get(Calendar.YEAR))
    return confirm(pair(months, years)) { "%04d-%02d".format(Locale.ROOT, years.value, months.value + 1) }
  }

  private fun weeksIn(year: Int): Int =
    GregorianCalendar().apply {
      clear()
      firstDayOfWeek = Calendar.MONDAY
      minimalDaysInFirstWeek = 4
      set(year, Calendar.DECEMBER, 28)
    }.get(Calendar.WEEK_OF_YEAR)

  private fun weekDialog(): Dialog {
    val parts = numbers(initial)
    val now =
      GregorianCalendar().apply {
        firstDayOfWeek = Calendar.MONDAY
        minimalDaysInFirstWeek = 4
      }
    val year = parts.getOrNull(0) ?: now.getWeekYear()
    val weeks =
      NumberPicker(context).apply {
        minValue = 1
        maxValue = weeksIn(year)
        value = parts.getOrNull(1) ?: now.get(Calendar.WEEK_OF_YEAR)
      }
    val years = yearPicker(year)
    years.setOnValueChangedListener { _, _, next -> weeks.maxValue = weeksIn(next) }
    return confirm(pair(weeks, years)) { "%04d-W%02d".format(Locale.ROOT, years.value, weeks.value) }
  }

  private fun confirm(content: View, value: () -> String): Dialog {
    val dialog =
      AlertDialog.Builder(context)
        .setView(content)
        .setPositiveButton(android.R.string.ok) { _, _ -> chosen = value() }
        .setNegativeButton(android.R.string.cancel, null)
        .create()
    if (type != "color") clearing(dialog)
    return dialog
  }

  private fun swatch(color: Int, size: Int) =
    View(context).apply {
      background =
        GradientDrawable().apply {
          setColor(color)
          setStroke(1, Color.GRAY)
        }
      layoutParams = GridLayout.LayoutParams().apply {
        width = size
        height = size
        setMargins(size / 6, size / 6, size / 6, size / 6)
      }
    }

  private fun colorDialog(): Dialog {
    val density = context.resources.displayMetrics.density
    val start = runCatching { Color.parseColor(initial) }.getOrDefault(Color.BLACK)
    var current = start
    val preview = View(context).apply { setBackgroundColor(start) }
    val hsv = FloatArray(3).also { Color.colorToHSV(start, it) }
    val bars =
      listOf(360, 100, 100).mapIndexed { index, range ->
        SeekBar(context).apply {
          max = range
          progress = if (index == 0) hsv[0].roundToInt() else (hsv[index] * 100).roundToInt()
        }
      }
    val sliders =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        visibility = View.GONE
        for (bar in bars) addView(bar)
      }
    fun pick(color: Int) {
      current = color
      preview.setBackgroundColor(color)
    }
    for (bar in bars) {
      bar.setOnSeekBarChangeListener(
        object : SeekBar.OnSeekBarChangeListener {
          override fun onProgressChanged(seekBar: SeekBar, progress: Int, fromUser: Boolean) {
            if (!fromUser) return
            pick(Color.HSVToColor(floatArrayOf(bars[0].progress.toFloat(), bars[1].progress / 100f, bars[2].progress / 100f)))
          }

          override fun onStartTrackingTouch(seekBar: SeekBar) = Unit

          override fun onStopTrackingTouch(seekBar: SeekBar) = Unit
        },
      )
    }
    val grid = GridLayout(context).apply { columnCount = 4 }
    for (color in SUGGESTIONS) grid.addView(swatch(color, (48 * density).roundToInt()).apply { setOnClickListener { pick(color) } })
    val padding = (16 * density).roundToInt()
    val content =
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(padding, padding, padding, 0)
        addView(preview, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, (32 * density).roundToInt()))
        addView(grid)
        addView(sliders)
      }
    val dialog =
      confirm(content) { "#%06x".format(Locale.ROOT, current and 0xFFFFFF) } as AlertDialog
    dialog.setButton(DialogInterface.BUTTON_NEUTRAL, MORE) { _, _ -> }
    dialog.setOnShowListener {
      dialog.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener { button ->
        grid.visibility = View.GONE
        sliders.visibility = View.VISIBLE
        button.visibility = View.GONE
      }
    }
    return dialog
  }

  private companion object {
    const val CLEAR = "Clear"
    const val MORE = "More"
    val SUGGESTIONS =
      intArrayOf(Color.RED, Color.CYAN, Color.BLUE, Color.GREEN, Color.MAGENTA, Color.YELLOW, Color.BLACK, Color.WHITE)
  }
}
