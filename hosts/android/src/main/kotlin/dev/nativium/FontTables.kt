package dev.nativium

import android.graphics.fonts.SystemFonts
import android.os.Build
import android.util.Xml
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import org.xmlpull.v1.XmlPullParser

internal object FontTables {
  private class Entry(val file: String, val index: Int, val weight: Int, val italic: Boolean)

  private val families: Map<String, List<Entry>> by lazy { parse() }
  private val located: Map<String, File> by lazy { locate() }
  private val widths = ConcurrentHashMap<String, FloatArray>()
  private val coverage = ConcurrentHashMap<String, IntArray>()

  private fun entry(family: String, weight: Int, italic: Boolean): Pair<File, Int>? {
    val entries = families[family] ?: return null
    val entry = entries.filter { it.italic == italic }.ifEmpty { entries }.minByOrNull { abs(it.weight - weight) } ?: return null
    val file = located[entry.file] ?: listOf("/system/fonts", "/product/fonts").map { File(it, entry.file) }.firstOrNull { it.exists() } ?: return null
    return file to entry.index
  }

  fun system(family: String, weight: Int, italic: Boolean): FloatArray? {
    val (file, index) = entry(family, weight, italic) ?: return null
    return read(file, index)
  }

  fun covers(family: String, weight: Int, italic: Boolean, point: Int): Boolean? {
    val ranges =
      coverage.getOrPut("$family/$weight/$italic") {
        entry(family, weight, italic)?.let { (file, index) -> runCatching { cmap(file, index) }.getOrNull() } ?: IntArray(0)
      }.takeIf { it.isNotEmpty() } ?: return null
    var low = 0
    var high = ranges.size / 2 - 1
    while (low <= high) {
      val middle = (low + high) ushr 1
      when {
        point < ranges[middle * 2] -> high = middle - 1
        point > ranges[middle * 2 + 1] -> low = middle + 1
        else -> return true
      }
    }
    return false
  }

  private fun cmap(file: File, index: Int): IntArray? =
    RandomAccessFile(file, "r").use { input ->
      fun u16(at: Long): Int {
        input.seek(at)
        return input.readUnsignedShort()
      }
      fun u32(at: Long): Long {
        input.seek(at)
        return input.readInt().toLong() and 0xffffffffL
      }
      var start = 0L
      if (u32(0) == 0x74746366L) start = u32(12L + 4L * index)
      var cmap = -1L
      for (table in 0 until u16(start + 4)) {
        val record = start + 12 + 16L * table
        if (u32(record) == 0x636d6170L) cmap = u32(record + 8)
      }
      if (cmap < 0) return@use null
      var wide = -1L
      var narrow = -1L
      for (table in 0 until u16(cmap + 2)) {
        val record = cmap + 4 + 8L * table
        val platform = u16(record)
        val encoding = u16(record + 2)
        val offset = cmap + u32(record + 4)
        when (u16(offset)) {
          12 -> if (platform == 0 || (platform == 3 && encoding == 10)) wide = offset
          4 -> if (platform == 0 || (platform == 3 && encoding == 1)) narrow = offset
        }
      }
      val ranges = ArrayList<Int>()
      if (wide >= 0) {
        for (group in 0 until u32(wide + 12)) {
          val record = wide + 16 + 12L * group
          ranges += u32(record).toInt()
          ranges += u32(record + 4).toInt()
        }
      } else if (narrow >= 0) {
        val segments = u16(narrow + 6) / 2
        for (segment in 0 until segments) {
          val end = u16(narrow + 14 + 2L * segment)
          val first = u16(narrow + 16 + 2L * segments + 2L * segment)
          if (first == 0xffff) continue
          ranges += first
          ranges += end
        }
      } else {
        return@use null
      }
      ranges.toIntArray()
    }

  fun has(family: String, bold: Boolean, italic: Boolean): Boolean =
    families[family]?.any { (!bold || it.weight >= 600) && (!italic || it.italic) } ?: true

  fun read(file: File, index: Int = 0): FloatArray? = widths.getOrPut("${file.path}#$index") { runCatching { tables(file, index) }.getOrNull() ?: FloatArray(0) }.takeIf { it.isNotEmpty() }

  private fun tables(file: File, index: Int): FloatArray? =
    RandomAccessFile(file, "r").use { input ->
      fun u16(at: Long): Int {
        input.seek(at)
        return input.readUnsignedShort()
      }
      fun s16(at: Long): Int {
        input.seek(at)
        return input.readShort().toInt()
      }
      fun u32(at: Long): Long {
        input.seek(at)
        return input.readInt().toLong() and 0xffffffffL
      }
      var start = 0L
      if (u32(0) == 0x74746366L) start = u32(12L + 4L * index)
      var head = -1L
      var os2 = -1L
      for (table in 0 until u16(start + 4)) {
        val record = start + 12 + 16L * table
        when (u32(record)) {
          0x68656164L -> head = u32(record + 8)
          0x4f532f32L -> os2 = u32(record + 8)
        }
      }
      if (head < 0) return@use null
      val units = u16(head + 18).toFloat()
      if (units <= 0f) return@use null
      val average = if (os2 >= 0) s16(os2 + 2) / units else 0f
      val heights = os2 >= 0 && u16(os2) in 2..0xfffe
      floatArrayOf(
        average,
        (s16(head + 40) - s16(head + 36)) / units,
        if (heights) s16(os2 + 86) / units else 0f,
        if (heights) s16(os2 + 88) / units else 0f,
        if (os2 >= 0) typo(s16(os2 + 68), -s16(os2 + 70)) else 0f,
      )
    }

  private fun typo(ascender: Int, descender: Int): Float =
    if (ascender > 0 && descender >= 0) ascender.toFloat() / (ascender + descender) else 0f

  private fun locate(): Map<String, File> {
    if (Build.VERSION.SDK_INT < 29) return emptyMap()
    val out = HashMap<String, File>()
    for (font in runCatching { SystemFonts.getAvailableFonts() }.getOrDefault(emptySet())) {
      val file = font.file ?: continue
      out.putIfAbsent(file.name, file)
    }
    return out
  }

  private fun parse(): Map<String, List<Entry>> {
    val out = HashMap<String, List<Entry>>()
    val aliases = ArrayList<Triple<String, String, Int?>>()
    for (path in listOf("/system/etc/fonts.xml", "/system/etc/font_fallback.xml")) {
      val file = File(path)
      if (!file.canRead()) continue
      val _ = runCatching {
        file.inputStream().use { stream ->
          val parser = Xml.newPullParser()
          parser.setInput(stream, null)
          var family: String? = null
          var entries = ArrayList<Entry>()
          while (parser.next() != XmlPullParser.END_DOCUMENT) {
            if (parser.eventType == XmlPullParser.END_TAG && parser.name == "family") {
              family?.let { name -> if (!out.containsKey(name)) out[name] = entries }
              family = null
              continue
            }
            if (parser.eventType != XmlPullParser.START_TAG) continue
            when (parser.name) {
              "family" -> {
                family = parser.getAttributeValue(null, "name")?.lowercase()
                entries = ArrayList()
              }
              "font" -> {
                val weight = parser.getAttributeValue(null, "weight")?.toIntOrNull() ?: 400
                val italic = parser.getAttributeValue(null, "style") == "italic"
                val index = parser.getAttributeValue(null, "index")?.toIntOrNull() ?: 0
                val name = StringBuilder()
                var depth = 1
                while (depth > 0) {
                  when (parser.next()) {
                    XmlPullParser.TEXT -> if (depth == 1) name.append(parser.text)
                    XmlPullParser.START_TAG -> depth++
                    XmlPullParser.END_TAG -> depth--
                    XmlPullParser.END_DOCUMENT -> depth = 0
                  }
                }
                val trimmed = name.toString().trim()
                if (trimmed.isNotEmpty()) entries += Entry(trimmed, index, weight, italic)
              }
              "alias" -> {
                val name = parser.getAttributeValue(null, "name")?.lowercase()
                val to = parser.getAttributeValue(null, "to")?.lowercase()
                if (name != null && to != null) aliases += Triple(name, to, parser.getAttributeValue(null, "weight")?.toIntOrNull())
              }
            }
          }
        }
      }
    }
    for ((name, to, weight) in aliases) {
      if (out.containsKey(name)) continue
      val target = out[to] ?: continue
      out[name] = if (weight == null) target else target.filter { it.weight == weight }.ifEmpty { target }
    }
    return out
  }
}
