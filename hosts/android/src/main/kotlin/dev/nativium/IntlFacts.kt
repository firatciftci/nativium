package dev.nativium

import android.icu.number.NumberFormatter
import android.icu.number.NumberRangeFormatter
import android.icu.number.Precision
import android.icu.text.CompactDecimalFormat
import android.icu.text.DateTimePatternGenerator
import android.icu.text.DecimalFormat
import android.icu.text.DecimalFormatSymbols
import android.icu.text.DisplayContext
import android.icu.text.ListFormatter
import android.icu.text.LocaleDisplayNames
import android.icu.text.MeasureFormat
import android.icu.text.NumberFormat
import android.icu.text.NumberingSystem
import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.Currency
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.icu.util.ULocale
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.text.FieldPosition

internal object IntlFacts {
  val KINDS = setOf("ListFormat", "RelativeTimeFormat", "NumberFormat", "currency", "unit", "DisplayNames")

  fun data(kind: String, locale: ULocale, request: JSONObject): String? = when (kind) {
    "ListFormat" -> lists(locale).toString()
    "RelativeTimeFormat" -> relative(locale, request.optJSONObject("samples") ?: JSONObject()).toString()
    "NumberFormat" -> numbers(locale, request)?.toString()
    "currency" -> currency(locale, request)?.toString()
    "unit" -> unit(locale, request)?.toString()
    "DisplayNames" -> names(locale, request)
    else -> null
  }

  private fun samples(request: JSONObject): List<Pair<String, Double>> =
    request.keys().asSequence().map { it to request.getDouble(it) }.toList()

  private fun numberText(locale: ULocale, value: Double): String = NumberFormat.getInstance(locale).format(value)

  private fun withNumber(text: String, number: String): String? {
    val at = text.indexOf(number)
    return if (at < 0) null else text.substring(0, at) + "{0}" + text.substring(at + number.length)
  }

  private fun sampled(text: String, number: String): String? =
    withNumber(text, number) ?: text.takeIf { it.none(Char::isDigit) }

  private fun listPatterns(raw: (List<String>) -> String): JSONObject {
    val format = { items: List<String> -> raw(items).filterNot { it == '\u2068' || it == '\u2069' } }
    val three = format(listOf("{0}", "{1}", "{2}"))
    val four = format(listOf("{0}", "{1}", "{2}", "{3}"))
    val one = three.indexOf("{1}")
    val two = three.indexOf("{2}")
    return JSONObject().apply {
      put("pair", format(listOf("{0}", "{1}")))
      put("start", three.substring(0, one) + "{1}")
      put("middle", "{0}" + four.substring(four.indexOf("{1}") + 3, four.indexOf("{2}")) + "{1}")
      put("end", "{0}" + three.substring(one + 3, two) + "{1}" + three.substring(two + 3))
    }
  }

  private fun lists(locale: ULocale): JSONObject {
    if (Build.VERSION.SDK_INT < 33) {
      val formatter = ListFormatter.getInstance(locale)
      return JSONObject().put("conjunction", JSONObject().put("long", listPatterns { formatter.format(it) }))
    }
    val types = mapOf(
      "conjunction" to ListFormatter.Type.AND,
      "disjunction" to ListFormatter.Type.OR,
      "unit" to ListFormatter.Type.UNITS,
    )
    val widths = mapOf(
      "long" to ListFormatter.Width.WIDE,
      "short" to ListFormatter.Width.SHORT,
      "narrow" to ListFormatter.Width.NARROW,
    )
    return JSONObject().apply {
      for ((type, kind) in types)
        put(type, JSONObject().apply {
          for ((width, size) in widths) {
            val formatter = ListFormatter.getInstance(locale, kind, size)
            put(width, listPatterns { formatter.format(it) })
          }
        })
    }
  }

  private val relativeUnits = listOf(
    "second" to RelativeDateTimeFormatter.RelativeDateTimeUnit.SECOND,
    "minute" to RelativeDateTimeFormatter.RelativeDateTimeUnit.MINUTE,
    "hour" to RelativeDateTimeFormatter.RelativeDateTimeUnit.HOUR,
    "day" to RelativeDateTimeFormatter.RelativeDateTimeUnit.DAY,
    "week" to RelativeDateTimeFormatter.RelativeDateTimeUnit.WEEK,
    "month" to RelativeDateTimeFormatter.RelativeDateTimeUnit.MONTH,
    "quarter" to RelativeDateTimeFormatter.RelativeDateTimeUnit.QUARTER,
    "year" to RelativeDateTimeFormatter.RelativeDateTimeUnit.YEAR,
  )

  private fun relative(locale: ULocale, request: JSONObject): JSONObject {
    val styles = mapOf(
      "" to RelativeDateTimeFormatter.Style.LONG,
      "-short" to RelativeDateTimeFormatter.Style.SHORT,
      "-narrow" to RelativeDateTimeFormatter.Style.NARROW,
    )
    val samples = samples(request)
    return JSONObject().apply {
      put("nu", NumberingSystem.getInstance(locale).name)
      for ((suffix, style) in styles) {
        val formatter = RelativeDateTimeFormatter.getInstance(locale, null, style, DisplayContext.CAPITALIZATION_NONE)
        for ((name, unit) in relativeUnits) {
          val entry = JSONObject()
          val future = JSONObject()
          val past = JSONObject()
          for ((category, sample) in samples) {
            val number = numberText(locale, sample)
            sampled(formatter.formatNumeric(sample, unit), number)?.let { future.put(category, it) }
            sampled(formatter.formatNumeric(-sample, unit), number)?.let { past.put(category, it) }
          }
          entry.put("future", future).put("past", past)
          for (offset in -2..2) {
            val named = formatter.format(offset.toDouble(), unit)
            if (named != formatter.formatNumeric(offset.toDouble(), unit)) entry.put(offset.toString(), named)
          }
          put(name + suffix, entry)
        }
      }
    }
  }

  private fun pattern(format: NumberFormat): String? = (format as? DecimalFormat)?.toPattern()

  private fun compactPattern(text: String, digits: Int): String =
    text.split("{0}").joinToString("0".repeat(digits)) { affix ->
      affix.map { if (it.isDigit() || it in ".,#%\u2030\u00A4+-;") "'$it'" else it.toString() }.joinToString("")
    }

  private fun compactPatterns(locale: ULocale, style: CompactDecimalFormat.CompactStyle, request: JSONArray): JSONObject {
    val format = CompactDecimalFormat.getInstance(locale, style)
    val plain = NumberFormat.getInstance(locale).apply { isGroupingUsed = false }
    val grouped = NumberFormat.getInstance(locale)
    val out = JSONObject()
    for (power in 3..14) {
      val magnitude = Math.pow(10.0, power.toDouble())
      val whole = format.format(magnitude)
      val digits = (4 downTo 1).firstOrNull { count ->
        val shown = plain.format(Math.pow(10.0, count - 1.0))
        val at = whole.indexOf(shown)
        at >= 0 && (whole.substring(0, at) + whole.substring(at + shown.length)).none { it.isDigit() }
      }
      val forms = JSONObject()
      if (digits == null || whole == plain.format(magnitude) || whole == grouped.format(magnitude)) {
        forms.put("other", "0")
      } else {
        val samples = request.optJSONObject(digits - 1) ?: JSONObject()
        for (category in samples.keys()) {
          val sample = samples.getDouble(category)
          val text = format.format(sample * Math.pow(10.0, (power - digits + 1).toDouble()))
          withNumber(text, plain.format(sample))?.let { forms.put(category, compactPattern(it, digits)) }
        }
        if (!forms.has("other")) withNumber(whole, plain.format(Math.pow(10.0, digits - 1.0)))?.let {
          forms.put("other", compactPattern(it, digits))
        }
      }
      out.put(magnitude.toLong().toString(), forms)
    }
    return out
  }

  private fun numbers(base: ULocale, request: JSONObject): JSONObject? {
    val nu = request.optString("nu")
    if (nu.isNotEmpty() && NumberingSystem.getInstanceByName(nu) == null) return null
    val locale = if (nu.isEmpty()) base else base.setKeywordValue("numbers", nu)
    val symbols = DecimalFormatSymbols.getInstance(locale)
    val decimal = NumberFormat.getInstance(locale)
    val compact = request.optJSONArray("compact") ?: JSONArray()
    return JSONObject().apply {
      put("nu", NumberingSystem.getInstance(locale).name)
      put("symbols", JSONObject().apply {
        put("decimal", symbols.decimalSeparatorString)
        put("group", symbols.groupingSeparatorString)
        put("list", symbols.patternSeparator.toString())
        put("percentSign", symbols.percentString)
        put("plusSign", symbols.plusSignString)
        put("minusSign", symbols.minusSignString)
        put("exponential", symbols.exponentSeparator)
        put("superscriptingExponent", symbols.exponentMultiplicationSign)
        put("perMille", symbols.perMillString)
        put("infinity", symbols.infinity)
        put("nan", symbols.naN)
        if (Build.VERSION.SDK_INT >= 30) {
          val ranges = NumberRangeFormatter.withLocale(locale)
          val three = decimal.format(3)
          val five = decimal.format(5)
          put("rangeSign", ranges.formatRange(3, 5).toString().substringAfter(three).substringBeforeLast(five))
          put("approximatelySign", ranges.formatRange(5, 5).toString().substringBefore(five))
        }
      })
      put("decimal", pattern(decimal))
      put("percent", pattern(NumberFormat.getPercentInstance(locale)))
      put("currency", pattern(NumberFormat.getInstance(locale, NumberFormat.CURRENCYSTYLE)))
      put("accounting", pattern(NumberFormat.getInstance(locale, NumberFormat.ACCOUNTINGCURRENCYSTYLE)))
      if (Build.VERSION.SDK_INT >= 30) {
        val modern = NumberFormatter.withLocale(locale)
        val grouped = { value: Int -> modern.format(value).toString().all { it.isDigit() } }
        put("minimumGroupingDigits", if (grouped(1000) && !grouped(10000)) 2 else 1)
      }
      put("currencySpacing", JSONObject().apply {
        put("beforeInsertBetween", symbols.getPatternForCurrencySpacing(DecimalFormatSymbols.CURRENCY_SPC_INSERT, true))
        put("afterInsertBetween", symbols.getPatternForCurrencySpacing(DecimalFormatSymbols.CURRENCY_SPC_INSERT, false))
      })
      unitPattern(locale)?.let { put("unitPattern", it) }
      put("short", compactPatterns(locale, CompactDecimalFormat.CompactStyle.SHORT, compact))
      put("long", compactPatterns(locale, CompactDecimalFormat.CompactStyle.LONG, compact))
    }
  }

  private fun unitPattern(locale: ULocale): String? {
    if (Build.VERSION.SDK_INT < 30) return null
    val currency = Currency.getInstance("EUR")
    val formatted = NumberFormatter.withLocale(locale).unit(currency).unitWidth(NumberFormatter.UnitWidth.FULL_NAME)
      .precision(Precision.integer()).runCatching { format(2).toString() }.getOrNull() ?: return null
    val text = withNumber(formatted, NumberFormatter.withLocale(locale).format(2).toString()) ?: return null
    val name = listOf("other", "few", "many", "two", "one", "zero")
      .map { currency.getName(locale, Currency.PLURAL_LONG_NAME, it, null) }
      .sortedByDescending { it.length }
      .firstOrNull { text.contains(it) } ?: return null
    return text.replaceFirst(name, "{1}")
  }

  private fun currency(locale: ULocale, request: JSONObject): JSONObject? {
    val code = request.optString("code")
    val currency = runCatching { Currency.getInstance(code) }.getOrNull() ?: return null
    val names = JSONObject()
    for ((category, _) in samples(request.optJSONObject("samples") ?: JSONObject()))
      names.put(category, currency.getName(locale, Currency.PLURAL_LONG_NAME, category, null))
    return JSONObject().apply {
      put("symbol", currency.getName(locale, Currency.SYMBOL_NAME, null))
      if (Build.VERSION.SDK_INT >= 30) put("narrow", currency.getName(locale, Currency.NARROW_SYMBOL_NAME, null))
      put("displayName", names)
    }
  }

  private val units: Map<String, MeasureUnit> by lazy {
    buildMap {
      put("acre", MeasureUnit.ACRE)
      put("bit", MeasureUnit.BIT)
      put("byte", MeasureUnit.BYTE)
      put("celsius", MeasureUnit.CELSIUS)
      put("centimeter", MeasureUnit.CENTIMETER)
      put("day", MeasureUnit.DAY)
      put("degree", MeasureUnit.DEGREE)
      put("fahrenheit", MeasureUnit.FAHRENHEIT)
      put("fluid-ounce", MeasureUnit.FLUID_OUNCE)
      put("foot", MeasureUnit.FOOT)
      put("gallon", MeasureUnit.GALLON)
      put("gigabit", MeasureUnit.GIGABIT)
      put("gigabyte", MeasureUnit.GIGABYTE)
      put("gram", MeasureUnit.GRAM)
      put("hectare", MeasureUnit.HECTARE)
      put("hour", MeasureUnit.HOUR)
      put("inch", MeasureUnit.INCH)
      put("kilobit", MeasureUnit.KILOBIT)
      put("kilobyte", MeasureUnit.KILOBYTE)
      put("kilogram", MeasureUnit.KILOGRAM)
      put("kilometer", MeasureUnit.KILOMETER)
      put("kilometer-per-hour", MeasureUnit.KILOMETER_PER_HOUR)
      put("liter", MeasureUnit.LITER)
      put("liter-per-kilometer", MeasureUnit.LITER_PER_KILOMETER)
      put("megabit", MeasureUnit.MEGABIT)
      put("megabyte", MeasureUnit.MEGABYTE)
      put("meter", MeasureUnit.METER)
      put("meter-per-second", MeasureUnit.METER_PER_SECOND)
      put("microsecond", MeasureUnit.MICROSECOND)
      put("mile", MeasureUnit.MILE)
      put("mile-per-gallon", MeasureUnit.MILE_PER_GALLON)
      put("mile-per-hour", MeasureUnit.MILE_PER_HOUR)
      put("mile-scandinavian", MeasureUnit.MILE_SCANDINAVIAN)
      put("milliliter", MeasureUnit.MILLILITER)
      put("millimeter", MeasureUnit.MILLIMETER)
      put("millisecond", MeasureUnit.MILLISECOND)
      put("minute", MeasureUnit.MINUTE)
      put("month", MeasureUnit.MONTH)
      put("nanosecond", MeasureUnit.NANOSECOND)
      put("ounce", MeasureUnit.OUNCE)
      put("pound", MeasureUnit.POUND)
      put("second", MeasureUnit.SECOND)
      put("stone", MeasureUnit.STONE)
      put("terabit", MeasureUnit.TERABIT)
      put("terabyte", MeasureUnit.TERABYTE)
      put("week", MeasureUnit.WEEK)
      put("yard", MeasureUnit.YARD)
      put("year", MeasureUnit.YEAR)
      if (Build.VERSION.SDK_INT >= 30) {
        put("petabyte", MeasureUnit.PETABYTE)
        put("percent", MeasureUnit.PERCENT)
      }
    }
  }

  private fun unit(locale: ULocale, request: JSONObject): JSONObject? {
    val unit = units[request.optString("unit")] ?: return null
    val samples = samples(request.optJSONObject("samples") ?: JSONObject())
    val widths = listOf(
      Triple("long", MeasureFormat.FormatWidth.WIDE, NumberFormatter.UnitWidth.FULL_NAME),
      Triple("short", MeasureFormat.FormatWidth.SHORT, NumberFormatter.UnitWidth.SHORT),
      Triple("narrow", MeasureFormat.FormatWidth.NARROW, NumberFormatter.UnitWidth.NARROW),
    )
    val perUnit = JSONObject()
    return JSONObject().apply {
      for ((name, width, unitWidth) in widths) {
        val format = MeasureFormat.getInstance(locale, width)
        val text: (Double) -> String =
          if (Build.VERSION.SDK_INT >= 30) {
            val formatter = NumberFormatter.withLocale(locale).unit(unit).unitWidth(unitWidth);
            { formatter.format(it).toString() }
          } else {
            { format.format(Measure(it, unit)) }
          }
        val forms = JSONObject()
        for ((category, sample) in samples)
          sampled(text(sample), numberText(locale, sample))?.let { forms.put(category, it) }
        put(name, forms)
        val numerator = format.format(Measure(7, MeasureUnit.BIT))
        val per = format.formatMeasurePerUnit(Measure(7, MeasureUnit.BIT), unit, StringBuilder(), FieldPosition(0)).toString()
        withNumber(per, numerator)?.let { perUnit.put(name, it) }
      }
      put("perUnit", perUnit)
    }
  }

  private val nameFormatters = HashMap<String, LocaleDisplayNames>()

  private val fields = mapOf(
    "era" to DateTimePatternGenerator.ERA,
    "year" to DateTimePatternGenerator.YEAR,
    "quarter" to DateTimePatternGenerator.QUARTER,
    "month" to DateTimePatternGenerator.MONTH,
    "weekOfYear" to DateTimePatternGenerator.WEEK_OF_YEAR,
    "weekday" to DateTimePatternGenerator.WEEKDAY,
    "day" to DateTimePatternGenerator.DAY,
    "dayPeriod" to DateTimePatternGenerator.DAYPERIOD,
    "hour" to DateTimePatternGenerator.HOUR,
    "minute" to DateTimePatternGenerator.MINUTE,
    "second" to DateTimePatternGenerator.SECOND,
    "timeZoneName" to DateTimePatternGenerator.ZONE,
  )

  private val calendarKeys = mapOf("gregory" to "gregorian", "ethioaa" to "ethiopic-amete-alem")

  private fun names(locale: ULocale, request: JSONObject): String {
    if (!request.has("type")) return "{}"
    val type = request.optString("type")
    val style = request.optString("style", "long")
    val code = request.optString("code")
    val isDialect = request.optString("display") != "standard"
    val name: String? = when (type) {
      "dateTimeField" -> {
        val field = fields[code] ?: return "null"
        val generator = DateTimePatternGenerator.getInstance(locale)
        if (Build.VERSION.SDK_INT >= 30) {
          val width = when (style) {
            "short" -> DateTimePatternGenerator.DisplayWidth.ABBREVIATED
            "narrow" -> DateTimePatternGenerator.DisplayWidth.NARROW
            else -> DateTimePatternGenerator.DisplayWidth.WIDE
          }
          generator.getFieldDisplayName(field, width)
        } else if (style == "long") generator.getAppendItemName(field) else return ""
      }
      "currency" -> {
        val currency = runCatching { Currency.getInstance(code) }.getOrNull() ?: return "null"
        currency.getName(locale, Currency.LONG_NAME, null).takeIf { it != code }
      }
      "region", "script" -> {
        if (style != "long") return ""
        val formatter = displayNames(locale, style, isDialect)
        if (type == "region") formatter.regionDisplayName(code) else inContext(formatter, code)
      }
      "language" -> {
        val tag = ULocale.forLanguageTag(code)
        displayNames(locale, style, isDialect && (tag.script.isEmpty() || tag.country.isEmpty())).localeDisplayName(tag)
      }
      else -> {
        val formatter = displayNames(locale, style, isDialect)
        when (type) {
          "variant" -> formatter.variantDisplayName(code)
          "calendar" -> formatter.keyValueDisplayName("calendar", calendarKeys[code] ?: code)
          else -> null
        }
      }
    }
    return JSONObject.quote(name ?: return "null")
  }

  private fun inContext(formatter: LocaleDisplayNames, script: String): String? {
    val unknown = formatter.languageDisplayName("und")
    val composed = formatter.localeDisplayName(ULocale.Builder().setLanguage("und").setScript(script).build())
    if (!composed.startsWith(unknown)) return formatter.scriptDisplayName(script)
    return composed.removePrefix(unknown).trim { it.isWhitespace() || it in "()（）" }.takeIf { it.isNotEmpty() && it != script }
  }

  private fun displayNames(locale: ULocale, style: String, isDialect: Boolean): LocaleDisplayNames =
    nameFormatters.getOrPut("${locale.toLanguageTag()} $style $isDialect") {
      LocaleDisplayNames.getInstance(
        locale,
        if (isDialect) DisplayContext.DIALECT_NAMES else DisplayContext.STANDARD_NAMES,
        if (style == "long") DisplayContext.LENGTH_FULL else DisplayContext.LENGTH_SHORT,
        DisplayContext.CAPITALIZATION_NONE,
        DisplayContext.NO_SUBSTITUTE,
      )
    }
}
