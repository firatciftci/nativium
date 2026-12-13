package dev.nativium

import android.content.Context
import android.icu.text.DateFormat
import android.icu.text.DateFormatSymbols
import android.icu.text.DateTimePatternGenerator
import android.icu.text.DecimalFormatSymbols
import android.icu.text.SimpleDateFormat
import android.icu.util.GregorianCalendar
import android.icu.util.ULocale
import android.os.LocaleList
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

internal object DateFormats {
  fun locale(): ULocale {
    val preferred = LocaleList.getDefault()[0] ?: Locale.US
    val regional = Locale.getDefault(Locale.Category.FORMAT)
    return ULocale.forLocale(if (regional.language == preferred.language) regional else preferred)
  }

  fun json(context: Context): String {
    val locale = locale()
    val calendar = GregorianCalendar(locale)
    fun pattern(format: DateFormat) = (format as? SimpleDateFormat)?.toPattern() ?: ""
    val date = pattern(DateFormat.getDateInstance(calendar, DateFormat.SHORT, locale))
    var time = pattern(DateFormat.getTimeInstance(calendar, DateFormat.SHORT, locale))
    var timeWithSeconds = pattern(DateFormat.getTimeInstance(calendar, DateFormat.MEDIUM, locale))
    var dateTime = pattern(DateFormat.getDateTimeInstance(calendar, DateFormat.SHORT, DateFormat.SHORT, locale))
    var dateTimeWithSeconds = pattern(DateFormat.getDateTimeInstance(calendar, DateFormat.SHORT, DateFormat.MEDIUM, locale))
    val generator = DateTimePatternGenerator.getInstance(locale)
    val is24 = android.text.format.DateFormat.is24HourFormat(context)
    if (is24 == Regex("[hK]").containsMatchIn(time.replace(Regex("'[^']*'"), ""))) {
      val short = generator.getBestPattern(if (is24) "Hm" else "hm")
      val medium = generator.getBestPattern(if (is24) "Hms" else "hms")
      dateTime = dateTime.replace(time, short)
      dateTimeWithSeconds = dateTimeWithSeconds.replace(timeWithSeconds, medium)
      time = short
      timeWithSeconds = medium
    }
    val symbols = DateFormatSymbols(calendar, locale)
    fun months(context: Int, width: Int) = JSONArray(symbols.getMonths(context, width).take(12))
    val numbers = DecimalFormatSymbols.getInstance(locale)
    return JSONObject()
      .put("date", date)
      .put("time", time)
      .put("timeWithSeconds", timeWithSeconds)
      .put("dateTime", dateTime)
      .put("dateTimeWithSeconds", dateTimeWithSeconds)
      .put("month", generator.getBestPattern("yyyyMMMM"))
      .put("months", months(DateFormatSymbols.FORMAT, DateFormatSymbols.WIDE))
      .put("shortMonths", months(DateFormatSymbols.FORMAT, DateFormatSymbols.ABBREVIATED))
      .put("standaloneMonths", months(DateFormatSymbols.STANDALONE, DateFormatSymbols.WIDE))
      .put("shortStandaloneMonths", months(DateFormatSymbols.STANDALONE, DateFormatSymbols.ABBREVIATED))
      .put("periods", JSONArray(symbols.amPmStrings.take(2)))
      .put("digits", JSONArray(numbers.digitStrings.take(10)))
      .put("decimal", numbers.decimalSeparatorString)
      .put("isRtl", locale.isRightToLeft)
      .toString()
  }
}
