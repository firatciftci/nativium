package dev.nativium

import android.content.Context
import android.graphics.Typeface
import android.os.Handler
import android.util.Base64
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import kotlin.math.max
import kotlin.math.roundToInt

internal class WebFace(
  val family: String,
  val weight: ClosedFloatingPointRange<Float>,
  val stretch: ClosedFloatingPointRange<Float>,
  val style: Int,
  val ranges: List<IntRange>,
  val sources: List<Source>,
) {
  class Source(val url: String, val format: String, val local: Boolean)

  sealed interface State {
    data object Idle : State

    data object Loading : State

    data object Failed : State

    class Loaded(val file: File?, val local: Typeface?, val glyphs: List<IntRange>? = null) : State {
      val typefaces = ConcurrentHashMap<String, Typeface>()
      val palettes = ConcurrentHashMap<String, File>()
    }
  }

  var state: State = State.Idle
  var index = 0
  val status: Int
    get() = when (state) {
      State.Idle -> 0
      State.Loading -> 1
      is State.Loaded -> 2
      State.Failed -> 3
    }
  var colors: (String, ByteArray) -> IntArray? = { _, _ -> null }

  val identity = "$family|${sources.joinToString { it.url }}|$weight|$stretch|$style|$ranges"

  companion object {
    fun parse(encoded: String): WebFace {
      val parts = encoded.split('\u0001')
      val ranges =
        parts[4].split(',').filter { it.isNotEmpty() }.map { range ->
          val (start, end) = range.split('-').map { it.toLong().coerceAtMost(Int.MAX_VALUE.toLong()).toInt() }
          start..max(start, end)
        }
      val sources =
        parts[5].split('\u0002').filter { it.isNotEmpty() }.map { source ->
          val (url, format, local) = source.split('\u0003')
          Source(url, format.lowercase(), local == "1")
        }
      val low = parts[1].toFloat()
      val narrow = parts[6].toFloat()
      return WebFace(
        parts[0].lowercase(),
        low..max(low, parts[2].toFloat()),
        narrow..max(narrow, parts[7].toFloat()),
        parts[3].toFloat().toInt(),
        ranges,
        sources,
      )
    }
  }
}

private fun File.replace(bytes: ByteArray) {
  val next = File.createTempFile("font", null, parentFile)
  try {
    next.writeBytes(bytes)
    if (!next.renameTo(this)) throw IOException("can't replace $name")
  } finally {
    next.delete()
  }
}

internal class ShownFace(val face: WebFace, val state: WebFace.State) {
  val weight get() = face.weight
  val stretch get() = face.stretch
  val style get() = face.style
  val loaded get() = state as? WebFace.State.Loaded

  private fun paletted(file: File, program: String): File? = runCatching {
    val bytes = file.readBytes()
    val buffer = java.nio.ByteBuffer.wrap(bytes)
    val start = if (buffer.getInt(0) == 0x74746366) buffer.getInt(12) else 0
    val record =
      (0 until (buffer.getShort(start + 4).toInt() and 0xffff)).map { start + 12 + 16 * it }.firstOrNull { buffer.getInt(it) == 0x4350414c }
        ?: return null
    val offset = buffer.getInt(record + 8)
    val table = face.colors(program, bytes.copyOfRange(offset, offset + buffer.getInt(record + 12)))?.takeIf { it.isNotEmpty() } ?: return null
    val cpal = java.nio.ByteBuffer.allocate(14 + 4 * table.size)
    cpal.putShort(0).putShort(table.size.toShort()).putShort(1).putShort(table.size.toShort()).putInt(14).putShort(0)
    for (color in table) cpal.put((color ushr 8).toByte()).put((color ushr 16).toByte()).put((color ushr 24).toByte()).put(color.toByte())
    val aligned = (bytes.size + 3) and 3.inv()
    val out = bytes.copyOf(aligned + cpal.capacity())
    System.arraycopy(cpal.array(), 0, out, aligned, cpal.capacity())
    java.nio.ByteBuffer.wrap(out).putInt(record + 8, aligned).putInt(record + 12, cpal.capacity())
    File(file.parentFile, "${file.nameWithoutExtension}-${Integer.toHexString(program.hashCode())}.ttf").apply { replace(out) }
  }.getOrNull()

  fun covers(point: Int): Boolean {
    if (face.ranges.none { point in it }) return false
    val glyphs = loaded?.glyphs ?: return true
    var low = 0
    var high = glyphs.size - 1
    while (low <= high) {
      val middle = (low + high) ushr 1
      val range = glyphs[middle]
      when {
        point < range.first -> high = middle - 1
        point > range.last -> low = middle + 1
        else -> return true
      }
    }
    return false
  }

  fun rank(desired: Int, italic: Boolean, width: Float): Triple<Float, Int, Float> {
    val narrower = width - stretch.endInclusive
    val wider = stretch.start - width
    val stretchRank =
      when {
        width in stretch -> 0f
        width <= 100 -> if (narrower > 0) narrower else 1000 + wider
        else -> if (wider > 0) wider else 1000 + narrower
      }
    val styleRank = if (italic) intArrayOf(2, 0, 1)[style.coerceIn(0, 2)] else intArrayOf(0, 2, 1)[style.coerceIn(0, 2)]
    val wanted = desired.toFloat()
    if (wanted in weight) return Triple(stretchRank, styleRank, 0f)
    val below = wanted - weight.endInclusive
    val above = weight.start - wanted
    val distance =
      when {
        wanted < 400 -> if (below > 0) below else 1000 + above
        wanted > 500 -> if (above > 0) above else 1000 + below
        above > 0 && weight.start <= 500 -> above
        below > 0 -> 500 + below
        else -> 1000 + above
      }
    return Triple(stretchRank, styleRank, distance)
  }

  fun owns(typeface: Typeface): Boolean = loaded?.let { it.local === typeface || it.typefaces.containsValue(typeface) } ?: false

  fun typeface(desired: Int, axes: List<Pair<String, Float>>, palette: String = ""): Typeface? {
    val loaded = loaded ?: return null
    loaded.local?.let { return it }
    val file = loaded.file?.let { if (palette.isEmpty()) it else loaded.palettes.computeIfAbsent(palette) { program -> paletted(it, program) ?: it } } ?: return null
    val clamped = desired.toFloat().coerceIn(weight.start, weight.endInclusive).roundToInt()
    val settings = LinkedHashMap<String, Float>()
    settings["wght"] = clamped.toFloat()
    for ((tag, value) in axes) settings[tag] = if (tag == "wdth") value.coerceIn(stretch.start, stretch.endInclusive) else value
    val key = settings.entries.joinToString { "'${it.key}' ${it.value}" }
    return loaded.typefaces.getOrPut("$key|$palette") {
      Typeface.Builder(file)
        .setFontVariationSettings(key)
        .setWeight(clamped.coerceIn(1, 1000))
        .setItalic(style != 0)
        .build()
    }
  }
}

internal class Fonts(
  context: Context,
  private val http: OkHttpClient,
  private val resolve: (String) -> String,
  private val host: () -> NativeHost,
) {
  var onChange: (Map<String, List<ShownFace>>) -> Unit = {}
  var shown: Map<String, List<ShownFace>> = emptyMap()
    private set
  private val handler = Handler(Halves.looper)
  private val directory = context.cacheDir.resolve("nativium-fonts")
  private var scheduled = false
  private var isMeasuring = false
  private var isStale = false

  private var all: List<WebFace> = emptyList()

  fun show(list: List<WebFace>) {
    val previous = all.associateBy { it.identity }
    all =
      list.mapIndexed { index, face ->
        (previous[face.identity] ?: face).also {
          it.index = index
          it.colors = { program, table -> host().fontPalette(program, table) }
        }
      }
    publish()
  }

  private fun publish() {
    Halves.requireJs()
    shown = all.map { ShownFace(it, it.state) }.groupBy { it.face.family }
    onChange(shown)
  }

  private fun later(body: () -> Unit) = handler.post { Halves.toJs(body) }

  fun load(index: Int) {
    all.getOrNull(index)?.let(::load)
  }

  fun <T> whileMeasuring(body: () -> T): T {
    isMeasuring = true
    try {
      return body()
    } finally {
      isMeasuring = false
    }
  }

  fun load(face: WebFace) {
    if (face.state != WebFace.State.Idle) return
    move(face, WebFace.State.Loading)
    host().fontStatus(face.index, face.status)
    later { host().fontsChanged() }
    attempt(face, 0)
  }

  private fun attempt(face: WebFace, index: Int) {
    val source = face.sources.getOrNull(index)
    if (source == null) {
      finish(face, WebFace.State.Failed)
      return
    }
    if (source.local) {
      val typeface = host().localFont(source.url)?.let { (file, face) ->
        runCatching { Typeface.Builder(file).setTtcIndex(face).build() }.getOrNull()
      }
      if (typeface == null) return attempt(face, index + 1)
      finish(face, WebFace.State.Loaded(null, typeface))
      return
    }
    if (source.url.startsWith("nativium-font:")) {
      val data = host().scriptFont(source.url) ?: return
      return register(face, index, source.url, data, decode = false)
    }
    if (source.format !in FORMATS) return attempt(face, index + 1)
    val url = resolve(source.url)
    if (!host().allowsLoad("font-src", url)) return attempt(face, index + 1)
    if (url.startsWith("data:", ignoreCase = true)) return register(face, index, url, runCatching { Base64.decode(url.substringAfter(','), Base64.DEFAULT) }.getOrNull())
    val request = runCatching { Request.Builder().url(url).build() }.getOrNull() ?: return attempt(face, index + 1)
    http.newCall(request).enqueue(
      object : Callback {
        override fun onFailure(call: Call, e: IOException) {
          later { attempt(face, index + 1) }
        }

        override fun onResponse(call: Call, response: Response) {
          val body = response.use { if (it.isSuccessful) it.body.bytes() else null }
          later { register(face, index, url, body) }
        }
      },
    )
  }

  private fun register(face: WebFace, index: Int, url: String, body: ByteArray?, decode: Boolean = true) {
    val decoded = if (decode) body?.let { host().decodeFont(it) } else body
    if (decoded == null || decoded.isEmpty()) return attempt(face, index + 1)
    val file = directory.resolve(digest(url) + ".ttf")
    val written = runCatching {
      directory.mkdirs()
      file.replace(decoded)
      Typeface.Builder(file).build()
    }.getOrNull()
    if (written == null) return attempt(face, index + 1)
    finish(face, WebFace.State.Loaded(file, null, runCatching { coverage(decoded) }.getOrNull()))
  }

  private fun move(face: WebFace, state: WebFace.State) {
    Halves.requireJs()
    face.state = state
  }

  private fun finish(face: WebFace, state: WebFace.State) {
    move(face, state)
    host().fontStatus(face.index, face.status)
    publish()
    host().fontsMoved(!isMeasuring)
    isStale = isStale || isMeasuring
    if (scheduled) return
    scheduled = true
    later {
      scheduled = false
      if (isStale) {
        isStale = false
        publish()
        host().fontsMoved(true)
      }
      host().fontsLoaded()
    }
  }

  private fun coverage(data: ByteArray): List<IntRange>? {
    val pairs = host().fontCoverage(data) ?: return null
    return List(pairs.size / 2) { pairs[it * 2]..pairs[it * 2 + 1] }
  }

  private fun digest(text: String): String =
    MessageDigest.getInstance("SHA-1").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

  private companion object {
    val FORMATS =
      setOf(
        "", "woff", "woff2", "truetype", "opentype", "woff-variations", "woff2-variations", "truetype-variations",
        "opentype-variations",
      )
  }
}
