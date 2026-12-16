package dev.nativium

import android.graphics.fonts.SystemFonts
import android.os.Build
import android.util.Xml
import java.io.File
import java.io.RandomAccessFile
import kotlin.math.abs
import org.xmlpull.v1.XmlPullParser

internal object FontTables {
  private class Entry(val file: String, val index: Int, val weight: Int, val italic: Boolean)

  private val families: Map<String, List<Entry>> by lazy { parse() }
  private val located: Map<String, File> by lazy { locate() }
  private val widths = HashMap<String, FloatArray?>()

  fun system(family: String, weight: Int, italic: Boolean): FloatArray? {
    val entries = families[family] ?: return null
    val entry = entries.filter { it.italic == italic }.ifEmpty { entries }.minByOrNull { abs(it.weight - weight) } ?: return null
    val file = located[entry.file] ?: listOf("/system/fonts", "/product/fonts").map { File(it, entry.file) }.firstOrNull { it.exists() } ?: return null
    return read(file, entry.index)
  }

  fun has(family: String, bold: Boolean, italic: Boolean): Boolean =
    families[family]?.any { (!bold || it.weight >= 600) && (!italic || it.italic) } ?: true

  fun read(file: File, index: Int = 0): FloatArray? = widths.getOrPut("${file.path}#$index") { runCatching { tables(file, index) }.getOrNull() }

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
