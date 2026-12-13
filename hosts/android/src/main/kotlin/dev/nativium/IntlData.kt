package dev.nativium

import android.content.Context
import android.icu.text.DateFormat
import android.icu.text.DateFormatSymbols
import android.icu.text.DateIntervalFormat
import android.icu.text.DateTimePatternGenerator
import android.icu.text.DecimalFormatSymbols
import android.icu.text.NumberingSystem
import android.icu.text.SimpleDateFormat
import android.icu.text.TimeZoneFormat
import android.icu.util.Calendar
import android.icu.util.DateInterval
import android.icu.util.TimeZone
import android.icu.util.ULocale
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.Inflater

internal object IntlData {
  private val utc: TimeZone = TimeZone.getTimeZone("Etc/UTC")

  private val languages: Set<String> by lazy {
    ULocale.getAvailableLocales().mapTo(HashSet()) { it.language }
  }

  private val cached = setOf("DateTimeFormat", "ListFormat", "RelativeTimeFormat", "NumberFormat")

  private val universal = setOf("UTC", "UCT", "Etc/UCT", "Etc/Universal", "Etc/Zulu", "Universal", "Zulu")

  private class GapPack(val index: JSONObject, val bytes: ByteArray, val start: Int)

  private var gapPack: GapPack? = null

  fun gap(files: AppFiles, tag: String): String {
    val pack = gapPack ?: run {
      val bytes = files.bytes("intl/android.gaps") ?: return ""
      if (bytes.size < 4) return ""
      val size = ByteBuffer.wrap(bytes, 0, 4).order(ByteOrder.LITTLE_ENDIAN).int
      if (size < 0 || 4 + size > bytes.size) return ""
      GapPack(JSONObject(String(bytes, 4, size, Charsets.UTF_8)), bytes, 4 + size).also { gapPack = it }
    }
    val entry = pack.index.optJSONArray(tag) ?: return ""
    val out = ByteArray(entry.getInt(2))
    val inflater = Inflater(true)
    return try {
      inflater.setInput(pack.bytes, pack.start + entry.getInt(0), entry.getInt(1))
      var done = 0
      while (done < out.size && !inflater.finished()) {
        val read = inflater.inflate(out, done, out.size - done)
        if (read == 0 && (inflater.needsInput() || inflater.needsDictionary())) break
        done += read
      }
      if (done == out.size) String(out, Charsets.UTF_8) else ""
    } finally {
      inflater.end()
    }
  }

  fun data(context: Context, kind: String, tag: String, request: String): String {
    val parsed = runCatching { JSONObject(request) }.getOrDefault(JSONObject())
    val calendarName = parsed.optString("calendar", "gregorian")
    if (kind == "zoneOffsets") return zoneOffsets(parsed.optString("zone"))
    if (kind == "calendarDate") {
      val calendar = calendars.getOrPut(calendarName) { Calendar.getInstance(utc, ULocale("@calendar=$calendarName")) }
      if (calendar.type != calendarName) return ""
      return dateOf(calendar, parsed.optLong("time")).toString()
    }
    val isCached = kind in cached
    val file = cacheFile(context, kind, tag, request)
    if (isCached && file.exists()) {
      val _ = runCatching { return file.readText() }
    }
    val requested = ULocale.forLanguageTag(tag)
    if (requested.language.isEmpty() || requested.language !in languages) return ""
    val text = if (kind in IntlFacts.KINDS) {
      IntlFacts.data(kind, requested, parsed) ?: return ""
    } else {
      val locale = requested.setKeywordValue("calendar", calendarName)
      if (calendarOf(locale).type != calendarName) return ""
      when (kind) {
        "DateTimeFormat" -> dateFacts(locale, parsed).put("calendar", defaultCalendar(requested))
        "zone" -> zoneFacts(locale, parsed)
        else -> null
      }?.toString() ?: return ""
    }
    if (isCached) {
      val _ = runCatching {
        val directory = file.parentFile
        if (directory != null && !directory.exists()) directory.parentFile?.deleteRecursively()
        directory?.mkdirs()
        val partial = File(file.path + ".tmp")
        partial.writeText(text)
        partial.renameTo(file)
      }
    }
    return text
  }

  private fun cacheFile(context: Context, kind: String, tag: String, request: String): File {
    var hash = 5381L
    for (char in request) hash = hash * 33 + char.code
    val installed = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime }.getOrDefault(0L)
    val version = "${Build.VERSION.SDK_INT}-${Build.VERSION.INCREMENTAL}-$installed"
    val name = "$kind-$tag-${java.lang.Long.toHexString(hash)}.json"
    return File(File(File(context.cacheDir, "nativium-intl"), version), name)
  }

  private const val FIRST_TIME = -5364662400000L
  private const val LAST_TIME = 7258118400000L
  private const val ADAR_II = 1710460800000L

  private fun zoneOffsets(id: String): String {
    val rules = runCatching { java.time.ZoneId.of(id).rules }.getOrNull() ?: return ""
    var instant = java.time.Instant.ofEpochMilli(FIRST_TIME)
    val out = StringBuilder("[[null,")
    out.append(rules.getOffset(instant).totalSeconds).append(',').append(if (rules.isDaylightSavings(instant)) 1 else 0).append(']')
    while (true) {
      val transition = rules.nextTransition(instant) ?: break
      instant = transition.instant
      if (instant.toEpochMilli() >= LAST_TIME) break
      out.append(",[").append(instant.epochSecond).append(',').append(transition.offsetAfter.totalSeconds)
        .append(',').append(if (rules.isDaylightSavings(instant)) 1 else 0).append(']')
    }
    return out.append(']').toString()
  }

  private val calendars = HashMap<String, Calendar>()

  private fun calendarOf(locale: ULocale): Calendar = Calendar.getInstance(utc, locale)

  private fun defaultCalendar(locale: ULocale): String =
    locale.getKeywordValue("calendar") ?: when (ULocale.addLikelySubtags(locale).country) {
      "TH" -> "buddhist"
      "AF", "IR" -> "persian"
      else -> "gregorian"
    }

  private fun dateOf(calendar: Calendar, at: Long): JSONArray {
    calendar.timeInMillis = at
    val month = calendar[Calendar.MONTH]
    val isShortHebrewYear = calendar.type == "hebrew" && calendar.getActualMaximum(Calendar.DAY_OF_YEAR) < 380
    return JSONArray(listOf(
      calendar[Calendar.ERA],
      calendar[Calendar.YEAR],
      month,
      calendar[Calendar.DAY_OF_MONTH],
      calendar[Calendar.DAY_OF_WEEK] - 1,
      calendar[Calendar.IS_LEAP_MONTH],
      if (isShortHebrewYear && month >= 6) month - 1 else month,
      if (isCyclic(calendar)) relatedYear(calendar) else calendar[Calendar.YEAR],
    ))
  }

  private val relatedFormats = HashMap<String, SimpleDateFormat>()

  private fun relatedYear(calendar: Calendar): Int {
    val format = relatedFormats.getOrPut(calendar.type) {
      SimpleDateFormat("r", ULocale("en@calendar=${calendar.type}")).apply { timeZone = utc }
    }
    return format.format(calendar.time).toIntOrNull() ?: calendar[Calendar.YEAR]
  }

  private fun isCyclic(calendar: Calendar) = calendar.type == "chinese" || calendar.type == "dangi"

  private fun samplesIn(calendar: Calendar, start: Long): (Long) -> Long {
    if (calendar.type == "gregorian") return { it }
    val gregorian = Calendar.getInstance(utc, ULocale("@calendar=gregorian"))
    gregorian.timeInMillis = start
    val baseYear = gregorian[Calendar.YEAR]
    calendar.timeInMillis = start
    val era = calendar[Calendar.ERA]
    val year = calendar[Calendar.YEAR]
    return { time ->
      gregorian.timeInMillis = time
      val moved = calendar.clone() as Calendar
      moved.clear()
      moved.set(Calendar.ERA, era)
      moved.set(Calendar.YEAR, year + gregorian[Calendar.YEAR] - baseYear)
      moved.set(Calendar.MONTH, gregorian[Calendar.MONTH])
      moved.set(Calendar.DAY_OF_MONTH, gregorian[Calendar.DAY_OF_MONTH])
      moved.set(Calendar.HOUR_OF_DAY, gregorian[Calendar.HOUR_OF_DAY])
      moved.set(Calendar.MINUTE, gregorian[Calendar.MINUTE])
      moved.set(Calendar.SECOND, gregorian[Calendar.SECOND])
      moved.timeInMillis
    }
  }

  private fun formatter(locale: ULocale, pattern: String, zone: TimeZone = utc): SimpleDateFormat =
    SimpleDateFormat(pattern, locale).apply {
      calendar = calendarOf(locale)
      timeZone = zone
    }

  private fun stylePattern(locale: ULocale, date: Int, time: Int): String {
    val calendar = calendarOf(locale)
    val format = when {
      date == DateFormat.NONE -> DateFormat.getTimeInstance(calendar, time, locale)
      time == DateFormat.NONE -> DateFormat.getDateInstance(calendar, date, locale)
      else -> DateFormat.getDateTimeInstance(calendar, date, time, locale)
    }
    return (format as? SimpleDateFormat)?.toPattern() ?: ""
  }

  private fun glued(combined: String, date: String, time: String, fallback: String): String {
    val dateAt = combined.indexOf(date)
    val timeAt = combined.indexOf(time)
    if (dateAt < 0 || timeAt < 0 || date.isEmpty() || time.isEmpty()) return fallback
    return if (dateAt > timeAt) {
      combined.replaceRange(dateAt, dateAt + date.length, "{1}").replaceRange(timeAt, timeAt + time.length, "{0}")
    } else {
      val withTime = combined.replaceRange(timeAt, timeAt + time.length, "{0}")
      val at = withTime.indexOf(date)
      withTime.replaceRange(at, at + date.length, "{1}")
    }
  }

  private fun hourCycleOf(pattern: String, fallback: String): String {
    var quoted = false
    for (char in pattern) {
      if (char == '\'') quoted = !quoted
      if (quoted) continue
      when (char) {
        'H' -> return "h23"
        'h' -> return "h12"
        'K' -> return "h11"
        'k' -> return "h24"
      }
    }
    return fallback
  }

  private fun array(values: Array<String>): JSONArray = JSONArray(values.toList())

  private fun dateFacts(locale: ULocale, request: JSONObject): JSONObject {
    val generator = DateTimePatternGenerator.getInstance(locale)
    fun pattern(skeleton: String) = generator.getBestPattern(skeleton)
    val symbols = DateFormatSymbols(calendarOf(locale), locale)
    val digits = DecimalFormatSymbols.getInstance(locale).digitStrings
    val requestedStart = request.optLong("start")
    val sample = samplesIn(calendarOf(locale), requestedStart)
    val start = sample(requestedStart)
    val ends = request.optJSONObject("ends") ?: JSONObject()
    fun format(pattern: String, at: Long): String = formatter(locale, pattern).format(java.util.Date(at))

    val counts = intArrayOf(5, 1, 4)
    val periods = Array(3) { JSONObject() }
    val day = start - Math.floorMod(start, 86_400_000L)
    val requested = request.optJSONArray("periods") ?: JSONArray()
    for (index in 0 until requested.length()) {
      val period = requested.getJSONObject(index)
      val name = period.getString("name")
      val letter = when (name) {
        "am", "pm" -> "a"
        "noon", "midnight" -> "b"
        else -> "B"
      }
      val at = day + period.getLong("at")
      for (width in 0 until 3) periods[width].put(name, format(letter.repeat(counts[width]), at))
    }

    val calendar = calendarOf(locale)
    val eraCount = calendar.getActualMaximum(Calendar.ERA) + 1
    fun eras(pattern: String) = JSONArray((0 until if (eraCount > 512) 0 else eraCount).map { era ->
      val inEra = (11 downTo 0).asSequence().map { month ->
        calendar.apply {
          clear()
          set(Calendar.ERA, era)
          set(Calendar.YEAR, 1)
          set(Calendar.MONTH, month)
          set(Calendar.DAY_OF_MONTH, 1)
        }.timeInMillis
      }.firstOrNull { calendar.timeInMillis = it; calendar[Calendar.ERA] == era }
      if (inEra == null) symbols.eras.getOrElse(era) { "" } else format(pattern, inEra)
    })
    val dates = JSONObject()
    if (calendar.type != "gregorian")
      for (time in listOf(requestedStart) + ends.keys().asSequence().map { ends.getLong(it) })
        dates.put(time.toString(), dateOf(calendar, sample(time)))

    val styles = mapOf(
      "full" to DateFormat.FULL,
      "long" to DateFormat.LONG,
      "medium" to DateFormat.MEDIUM,
      "short" to DateFormat.SHORT,
    )
    val dateSkeletons = mapOf("full" to "yMMMMEEEEd", "long" to "yMMMMd", "medium" to "yMMMd", "short" to "yMd")
    val dateStyles = JSONObject()
    val timeStyles = JSONObject()
    val glue = JSONObject()
    val atTime = JSONObject()
    val shortTime = pattern("jmm")
    for ((name, style) in styles) {
      val date = stylePattern(locale, style, DateFormat.NONE)
      val time = stylePattern(locale, DateFormat.NONE, style)
      dateStyles.put(name, date)
      timeStyles.put(name, time)
      val combined = glued(stylePattern(locale, style, style), date, time, "{1} {0}")
      atTime.put(name, combined)
      val skeleton = dateSkeletons.getValue(name)
      glue.put(name, glued(pattern(skeleton + "jmm"), pattern(skeleton), shortTime, combined))
    }

    val formats = JSONObject()
    val skeletons = request.optJSONArray("skeletons") ?: JSONArray()
    for (index in 0 until skeletons.length()) {
      val skeleton = skeletons.getString(index)
      formats.put(skeleton, pattern(skeleton))
    }

    val samples = JSONObject()
    val intervals = request.optJSONObject("intervals") ?: JSONObject()
    for (skeleton in intervals.keys()) {
      val interval = DateIntervalFormat.getInstance(generator.getSkeleton(formats.optString(skeleton, pattern(skeleton))), locale)
        .apply { timeZone = utc }
      val fields = intervals.getJSONArray(skeleton)
      val found = JSONObject()
      for (index in 0 until fields.length()) {
        val field = fields.getString(index)
        if (!ends.has(field)) continue
        found.put(field, interval.format(DateInterval(start, sample(ends.getLong(field)))))
      }
      samples.put(skeleton, found)
      if (!formats.has(skeleton)) formats.put(skeleton, pattern(skeleton))
    }

    val fallback = DateIntervalFormat.getInstance("Hms", locale).dateIntervalInfo.fallbackIntervalPattern
    val zoneFormat = TimeZoneFormat.getInstance(locale)
    val hourFormat = zoneFormat.getGMTOffsetPattern(TimeZoneFormat.GMTOffsetPatternType.POSITIVE_HM) + ";" +
      zoneFormat.getGMTOffsetPattern(TimeZoneFormat.GMTOffsetPatternType.NEGATIVE_HM)

    return JSONObject().apply {
      if (calendar.type != "gregorian") {
        val patterns = formats.keys().asSequence().map { formats.getString(it) } +
          dateStyles.keys().asSequence().map { dateStyles.getString(it) }
        val tokens = patterns.flatMap { Regex("'[^']*'|d+").findAll(it).map { match -> match.value } }
          .filterNot { it.startsWith("'") }.toSet()
        calendar.timeInMillis = start
        val count = calendar.getActualMaximum(Calendar.DAY_OF_MONTH)
        calendar.set(Calendar.DAY_OF_MONTH, 1)
        val first = calendar.timeInMillis
        put("days", JSONObject().apply {
          for (token in tokens) put(token, JSONArray((0 until count).map { format(token, first + it * 86_400_000L) }))
        })
        put("styleDays", JSONObject().apply {
          for ((name, style) in styles) {
            val styled = DateFormat.getDateInstance(calendarOf(locale), style, locale)
            put(name, JSONArray((0 until count).map {
              val position = java.text.FieldPosition(DateFormat.DATE_FIELD)
              val text = styled.format(java.util.Date(first + it * 86_400_000L), StringBuffer(), position)
              text.substring(position.beginIndex, position.endIndex)
            }))
          }
        })
      }
      if (calendar.type == "hebrew") {
        put("adarII", JSONObject().apply {
          put("format", JSONArray(listOf(format("MMMMM", ADAR_II), format("MMM", ADAR_II), format("MMMM", ADAR_II))))
          put("standalone", JSONArray(listOf(format("LLLLL", ADAR_II), format("LLL", ADAR_II), format("LLLL", ADAR_II))))
        })
      }
      if (isCyclic(calendar)) {
        calendar.timeInMillis = start
        val era = calendar[Calendar.ERA]
        put("yearNames", JSONArray((1..60).map { year ->
          format("U", calendar.apply {
            clear()
            set(Calendar.ERA, era)
            set(Calendar.YEAR, year)
            set(Calendar.MONTH, 5)
            set(Calendar.DAY_OF_MONTH, 1)
          }.timeInMillis)
        }))
        calendar.timeInMillis = start
        for (step in 0 until 60) {
          if (calendar[Calendar.IS_LEAP_MONTH] == 1) {
            val at = calendar.timeInMillis
            put("leap", JSONObject().apply {
              put("month", calendar[Calendar.MONTH])
              put("format", JSONArray(listOf(format("MMMMM", at), format("MMM", at), format("MMMM", at))))
              put("standalone", JSONArray(listOf(format("LLLLL", at), format("LLL", at), format("LLLL", at))))
              put("numeric", format("M", at))
            })
            break
          }
          calendar.add(Calendar.MONTH, 1)
        }
      }
      put("dates", dates)
      put("nu", NumberingSystem.getInstance(locale).name)
      put("digits", array(digits))
      put("hourCycle", hourCycleOf(pattern("j"), "h23"))
      put("hourCycle12", hourCycleOf(pattern("hm"), "h12"))
      put("hourCycle24", hourCycleOf(pattern("Hm"), "h23"))
      put("am", symbols.amPmStrings[0])
      put("pm", symbols.amPmStrings[1])
      put("periods", JSONArray(periods.toList()))
      put("months", JSONArray(listOf(DateFormatSymbols.NARROW, DateFormatSymbols.ABBREVIATED, DateFormatSymbols.WIDE).map {
        array(symbols.getMonths(DateFormatSymbols.FORMAT, it))
      }))
      put("standaloneMonths", JSONArray(listOf(DateFormatSymbols.NARROW, DateFormatSymbols.ABBREVIATED, DateFormatSymbols.WIDE).map {
        array(symbols.getMonths(DateFormatSymbols.STANDALONE, it))
      }))
      put("weekdays", JSONArray(listOf(DateFormatSymbols.NARROW, DateFormatSymbols.ABBREVIATED, DateFormatSymbols.WIDE).map {
        array(symbols.getWeekdays(DateFormatSymbols.FORMAT, it).copyOfRange(1, 8))
      }))
      put("standaloneWeekdays", JSONArray(listOf(DateFormatSymbols.NARROW, DateFormatSymbols.ABBREVIATED, DateFormatSymbols.WIDE).map {
        array(symbols.getWeekdays(DateFormatSymbols.STANDALONE, it).copyOfRange(1, 8))
      }))
      put("eras", JSONArray(listOf(eras("GGGGG"), eras("G"), eras("GGGG"))))
      put("dateStyles", dateStyles)
      put("timeStyles", timeStyles)
      put("glue", glue)
      put("atTime", atTime)
      put("formats", formats)
      put("intervalSamples", samples)
      put("fallback", fallback)
      put("gmt", zoneFormat.gmtPattern)
      put("gmtZero", zoneFormat.gmtZeroFormat)
      put("hourFormat", hourFormat)
    }
  }

  private fun zoneFacts(locale: ULocale, request: JSONObject): JSONObject? {
    val name = request.optString("zone")
    val zone = TimeZone.getTimeZone(if (name in universal) "Etc/UTC" else name)
    if (zone.id == TimeZone.UNKNOWN_ZONE_ID) return null
    val winter = 1_768_478_400_000L
    val summer = 1_784_116_800_000L
    val isWinterDaylight = zone.inDaylightTime(java.util.Date(winter))
    val standard = if (isWinterDaylight) summer else winter
    var daylight = if (isWinterDaylight) winter else summer
    if (!zone.inDaylightTime(java.util.Date(daylight))) daylight = standard
    fun format(pattern: String, at: Long) = formatter(locale, pattern, zone).format(java.util.Date(at))
    val shortGMT = format("O", standard)
    val longGMT = format("OOOO", standard)
    val longGeneric = format("vvvv", standard)
    val shortGeneric = format("v", standard)
    val shortStandard = format("z", standard)
    return JSONObject().apply {
      put("long", JSONArray(listOf(format("zzzz", standard), format("zzzz", daylight))))
      if (longGeneric != longGMT) put("longGeneric", longGeneric)
      if (shortGeneric != shortGMT) put("shortGeneric", shortGeneric)
      if (shortStandard != shortGMT) put("short", JSONArray(listOf(shortStandard, format("z", daylight))))
    }
  }
}
