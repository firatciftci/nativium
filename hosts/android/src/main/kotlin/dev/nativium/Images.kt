package dev.nativium

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.util.Base64
import androidx.exifinterface.media.ExifInterface
import coil3.Extras
import coil3.Image
import coil3.ImageLoader
import coil3.asImage
import coil3.decode.DecodeResult
import coil3.decode.Decoder
import coil3.fetch.SourceFetchResult
import coil3.getExtra
import coil3.request.CachePolicy
import coil3.request.Disposable
import coil3.request.ErrorResult
import coil3.request.ImageRequest
import coil3.request.Options
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.size.Dimension
import coil3.size.Precision
import coil3.size.Size
import coil3.toBitmap
import java.net.URI
import java.nio.ByteBuffer
import kotlin.math.ceil
import kotlin.math.roundToInt
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okio.BufferedSource
import okio.ByteString.Companion.encodeUtf8

internal class Images(
  private val context: Context,
  private val baseURL: String,
  private val local: (String) -> String,
  private val host: () -> NativeHost,
) {
  private val loader = Clients.images(context)
  private val probes = HashMap<Int, Loading>()
  private val busy = HashMap<String, ArrayDeque<() -> Unit>>()
  private val waiting = LinkedHashMap<Int, String>()
  private val urgent = LinkedHashSet<Int>()
  private val flying = HashSet<Int>()
  private val vectors = HashSet<String>()
  private val allowed = HashMap<String, Boolean>()
  private val density get() = context.resources.displayMetrics.density

  fun resolve(source: String): String {
    val trimmed = source.trim()
    if (trimmed.startsWith("data:", ignoreCase = true)) return base64Data(trimmed)
    return baseURL.toHttpUrlOrNull()?.resolve(trimmed)?.toString()
      ?: runCatching { URI(baseURL).resolve(trimmed).toString() }.getOrDefault(trimmed)
  }

  private fun base64Data(source: String): String {
    val comma = source.indexOf(',')
    if (comma < 0) return source
    val meta = source.substring(5, comma)
    if (meta.endsWith(";base64", ignoreCase = true)) return source
    val payload = source.substring(comma + 1)
    val bytes = java.io.ByteArrayOutputStream()
    var index = 0
    while (index < payload.length) {
      val char = payload[index]
      val code = if (char == '%' && index + 2 < payload.length) payload.substring(index + 1, index + 3).toIntOrNull(16) else null
      if (code != null) {
        bytes.write(code)
        index += 3
      } else {
        bytes.write(char.toString().toByteArray())
        index++
      }
    }
    return "data:$meta;base64," + android.util.Base64.encodeToString(bytes.toByteArray(), android.util.Base64.NO_WRAP)
  }

  fun load(id: Int, source: String, urgent: Boolean) {
    cancel(id)
    waiting[id] = source
    if (urgent) this.urgent.add(id)
    pump()
  }

  fun promote(id: Int) {
    if (waiting.containsKey(id)) urgent.add(id)
  }

  fun cancel(id: Int) {
    waiting.remove(id)
    urgent.remove(id)
    flying.remove(id)
    probes.remove(id)?.dispose()
  }

  fun cancelAll() {
    allowed.clear()
    waiting.clear()
    urgent.clear()
    flying.clear()
    for (probe in probes.values) probe.dispose()
    probes.clear()
  }

  private fun pump() {
    while (flying.size < CONCURRENCY && waiting.isNotEmpty()) {
      val id = urgent.firstOrNull()?.also { urgent.remove(it) } ?: waiting.keys.first()
      val source = waiting.remove(id) ?: continue
      probe(id, source)
    }
  }

  private fun probe(id: Int, source: String) {
    val data = local(resolve(source))
    val request =
      ImageRequest.Builder(context)
        .data(data)
        .memoryCachePolicy(CachePolicy.DISABLED)
        .apply { extras[PROBE] = true }
        .listener(
          onSuccess = { _, result ->
            val image = result.image
            val intrinsic = (image as? Natural)?.intrinsic
            if (intrinsic != null) vectors.add(data)
            settle(id) {
              if (intrinsic == null) {
                host().loaded(id, image.width, image.height, orientation = (image as? Natural)?.orientation ?: 1)
              } else {
                host().loaded(id, image.width, image.height, intrinsic)
              }
            }
          },
          onError = { _, _ -> settle(id) { host().failed(id) } },
        )
        .build()
    flying.add(id)
    val loading = enqueue(data, request)
    if (id in flying) probes[id] = loading
  }

  private fun settle(id: Int, report: () -> Unit) {
    if (!flying.remove(id)) return
    probes.remove(id)
    report()
    pump()
  }

  private fun cachedBytes(data: String): ByteArray? {
    val comma = data.indexOf(',')
    return if (data.startsWith("data:", ignoreCase = true)) {
      if (comma < 0 || !data.substring(0, comma).endsWith(";base64", ignoreCase = true)) return null
      runCatching { Base64.decode(data.substring(comma + 1), Base64.DEFAULT) }.getOrNull()
    } else {
      loader.diskCache?.let { cache ->
        cache.openSnapshot(data)?.use { snapshot -> cache.fileSystem.read(snapshot.data) { readByteArray() } }
      }
    }
  }

  fun cachedBitmap(url: String, width: Int, height: Int): Bitmap? {
    val bytes = cachedBytes(local(url)) ?: return null
    val orientation = orientationOf(bytes.inputStream())
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    val (rawWidth, rawHeight) = if (orientation >= 5) height to width else width to height
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= rawWidth && bounds.outHeight / (sample * 2) >= rawHeight) sample *= 2
    val raw =
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
        ?: return null
    return turn(raw, upright(orientation))
  }

  fun fetch(url: String, width: Int, height: Int, onBitmap: (Bitmap) -> Unit): Loading {
    val data = local(url)
    return sized(data, width, height, data in vectors, onBitmap)
  }

  private fun sized(data: String, width: Int, height: Int, isExact: Boolean, onBitmap: (Bitmap) -> Unit): Loading =
    enqueue(
      data,
      ImageRequest.Builder(context)
        .data(data)
        .size(width, height)
        .precision(Precision.INEXACT)
        .allowHardware(false)
        .apply { if (isExact) memoryCacheKeyExtra(SIZE, "$width $height") }
        .target(onSuccess = { onBitmap(it.toBitmap()) })
        .build(),
    )

  val broken: Bitmap? by lazy {
    val bytes = Base64.decode(host().brokenImage().substringAfter(','), Base64.DEFAULT)
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
  }

  private fun enqueue(data: String, request: ImageRequest): Loading {
    var job: Disposable? = null
    var isDisposed = false
    var isReleased = false
    val done = {
      if (!isReleased) {
        isReleased = true
        val next = busy[data]?.removeFirstOrNull()
        if (next == null) busy.remove(data) else next()
      }
    }
    val inner = request.listener
    val gated =
      request.newBuilder()
        .listener(
          object : ImageRequest.Listener {
            override fun onStart(request: ImageRequest) {
              inner?.onStart(request)
            }

            override fun onCancel(request: ImageRequest) {
              inner?.onCancel(request)
              done()
            }

            override fun onError(request: ImageRequest, result: ErrorResult) {
              inner?.onError(request, result)
              done()
            }

            override fun onSuccess(request: ImageRequest, result: SuccessResult) {
              inner?.onSuccess(request, result)
              done()
            }
          },
        )
        .build()
    val start = { if (isDisposed) done() else job = loader.enqueue(gated) }
    val queue = busy[data]
    if (queue == null) {
      busy[data] = ArrayDeque()
      start()
    } else {
      queue.addLast(start)
    }
    return Loading {
      isDisposed = true
      job?.dispose()
    }
  }

  private fun allows(url: String): Boolean =
    allowed.getOrPut(url) {
      val trimmed = url.trim()
      val href = if (trimmed.startsWith("data:", ignoreCase = true)) trimmed else resolve(trimmed)
      host().allowsLoad("img-src", href)
    }

  private fun original(
    url: String,
    onError: () -> Unit = {},
    isAllowed: Boolean = allows(url),
    onImage: (String, Image) -> Unit,
  ): Loading {
    if (!isAllowed) {
      onError()
      return Loading {}
    }
    val data = local(resolve(url))
    return enqueue(
      data,
      ImageRequest.Builder(context)
        .data(data)
        .size(Size.ORIGINAL)
        .allowHardware(false)
        .target(onError = { onError() }, onSuccess = { onImage(data, it) })
        .build(),
    )
  }

  private fun pixels(length: Float): Int = ceil(length * density).toInt().coerceIn(0, MAX_PIXELS)

  fun background(url: String, onError: () -> Unit = {}, onBitmap: (Bitmap) -> Unit): Loading =
    original(url, onError) { data, image ->
      if (image is Vector) {
        sized(data, pixels(image.naturalWidth), pixels(image.naturalHeight), true, onBitmap)
      } else {
        onBitmap(image.toBitmap())
      }
    }

  fun picture(url: String, onError: () -> Unit, onVector: (Vector) -> Unit, onBitmap: (Bitmap) -> Unit): Loading =
    original(url, onError) { _, image -> if (image is Vector) onVector(image) else onBitmap(image.toBitmap()) }

  fun poster(url: String, onVector: (Vector) -> Unit, onBitmap: (Bitmap) -> Unit): Loading =
    original(url, isAllowed = true) { _, image -> if (image is Vector) onVector(image) else onBitmap(image.toBitmap()) }

  fun layer(url: String, layer: Layer, done: (Float, Float) -> Unit): Loading =
    original(url) { data, image ->
      if (image is Vector) {
        layer.place(image, host()::layerTile)
        val width = pixels(layer.tile[2])
        val height = pixels(layer.tile[3])
        if (width > 0 && height > 0) {
          sized(data, width, height, true) { bitmap ->
            layer.show(bitmap)
            done(image.naturalWidth, image.naturalHeight)
          }
        }
      } else {
        val upright = image.toBitmap()
        val bitmap =
          if (layer.unoriented) {
            turn(upright, undo(cachedBytes(data)?.let { orientationOf(it.inputStream()) } ?: 1))
          } else {
            upright
          }
        layer.place(bitmap, host()::layerTile)
        done(bitmap.width.toFloat(), bitmap.height.toFloat())
      }
    }

  private class Natural(
    override val width: Int,
    override val height: Int,
    val intrinsic: FloatArray? = null,
    val orientation: Int = 1,
  ) : Image {
    override val size = 0L
    override val shareable = false

    override fun draw(canvas: Canvas) = Unit
  }

  object Vectors : Decoder.Factory {
    override fun create(result: SourceFetchResult, options: Options, imageLoader: ImageLoader): Decoder? {
      if (!isVector(result)) return null
      return Decoder {
        val vector = Vector.of(result.source.source().readByteArray()) ?: error("the image could not be decoded")
        val width = (options.size.width as? Dimension.Pixels)?.px
        val height = (options.size.height as? Dimension.Pixels)?.px
        if (width == null || height == null) return@Decoder DecodeResult(image = vector, isSampled = false)
        val density = options.context.resources.displayMetrics.density
        val bitmap =
          vector.render(width / density, height / density, width.coerceIn(1, MAX_PIXELS), height.coerceIn(1, MAX_PIXELS))
            ?: error("the image could not be drawn")
        DecodeResult(image = bitmap.asImage(), isSampled = true)
      }
    }
  }

  object Probe : Decoder.Factory {
    override fun create(result: SourceFetchResult, options: Options, imageLoader: ImageLoader): Decoder? {
      if (!options.getExtra(PROBE)) return null
      return Decoder {
        if (isVector(result)) {
          val vector = Vector.of(result.source.source().readByteArray()) ?: error("the image could not be decoded")
          return@Decoder DecodeResult(
            image = Natural(vector.naturalWidth.roundToInt(), vector.naturalHeight.roundToInt(), vector.intrinsic),
            isSampled = false,
          )
        }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        result.source.source().peek().inputStream().use { BitmapFactory.decodeStream(it, null, bounds) }
        check(bounds.outWidth > 0 && bounds.outHeight > 0) { "the image could not be decoded" }
        val orientation = result.source.source().peek().inputStream().use(::orientationOf)
        DecodeResult(
          image =
            if (orientation >= 5) {
              Natural(bounds.outHeight, bounds.outWidth, orientation = orientation)
            } else {
              Natural(bounds.outWidth, bounds.outHeight, orientation = orientation)
            },
          isSampled = false,
        )
      }
    }
  }

  private companion object {
    const val CONCURRENCY = 8
    const val MAX_PIXELS = 4096
    const val SIZE = "nativium.size"
    val PROBE = Extras.Key(default = false)
    val SVG_TAG = "<svg".encodeUtf8()

    fun isVector(result: SourceFetchResult): Boolean {
      if (result.mimeType == "image/svg+xml") return true
      val source: BufferedSource = result.source.source().peek()
      return source.request(1) && source.indexOf(SVG_TAG, 0, 1024) != -1L
    }
  }
}

internal fun orientationOf(stream: java.io.InputStream): Int =
  runCatching { stream.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) } }
    .getOrDefault(1)
    .takeIf { it in 1..8 } ?: 1

private val ORIENTATIONS =
  arrayOf(
    floatArrayOf(-1f, 0f, 0f, 1f),
    floatArrayOf(-1f, 0f, 0f, -1f),
    floatArrayOf(1f, 0f, 0f, -1f),
    floatArrayOf(0f, 1f, 1f, 0f),
    floatArrayOf(0f, -1f, 1f, 0f),
    floatArrayOf(0f, -1f, -1f, 0f),
    floatArrayOf(0f, 1f, -1f, 0f),
  )

internal fun upright(orientation: Int): Matrix? =
  ORIENTATIONS.getOrNull(orientation - 2)?.let { (a, b, c, d) ->
    Matrix().apply { setValues(floatArrayOf(a, b, 0f, c, d, 0f, 0f, 0f, 1f)) }
  }

internal fun undo(orientation: Int): Matrix? =
  upright(
    when (orientation) {
      6 -> 8
      8 -> 6
      else -> orientation
    },
  )

internal fun turn(bitmap: Bitmap, matrix: Matrix?): Bitmap =
  if (matrix == null) bitmap else Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)

internal fun interface Loading {
  fun dispose()
}

internal class Vector private constructor(val data: ByteArray, size: FloatArray) : Image {
  val naturalWidth = size[0]
  val naturalHeight = size[1]
  val intrinsic = floatArrayOf(size[2], size[3], size[4])
  override val width = naturalWidth.roundToInt()
  override val height = naturalHeight.roundToInt()
  override val size = data.size.toLong()
  override val shareable = true

  fun concrete(width: Float, height: Float): FloatArray {
    val (fixedWidth, fixedHeight, ratio) = intrinsic.map { it.takeIf { value -> value >= 0f } }
    val proportion = ratio?.takeIf { it > 0f }
    return when {
      fixedWidth != null && fixedHeight != null -> floatArrayOf(fixedWidth, fixedHeight)
      fixedWidth != null && proportion != null -> floatArrayOf(fixedWidth, fixedWidth / proportion)
      fixedHeight != null && proportion != null -> floatArrayOf(fixedHeight * proportion, fixedHeight)
      fixedWidth != null -> floatArrayOf(fixedWidth, height)
      fixedHeight != null -> floatArrayOf(width, fixedHeight)
      proportion != null ->
        if (width / proportion > height) floatArrayOf(height * proportion, height) else floatArrayOf(width, width / proportion)
      else -> floatArrayOf(width, height)
    }
  }

  override fun draw(canvas: Canvas) {
    val bitmap = render(naturalWidth, naturalHeight, canvas.width, canvas.height) ?: return
    canvas.drawBitmap(bitmap, 0f, 0f, null)
  }

  fun render(width: Float, height: Float, pixelWidth: Int, pixelHeight: Int): Bitmap? {
    if (pixelWidth <= 0 || pixelHeight <= 0) return null
    val pixels = ByteBuffer.allocateDirect(pixelWidth * pixelHeight * 4)
    if (!SvgImages.render(data, width, height, pixelWidth, pixelHeight, pixels)) return null
    pixels.rewind()
    return Bitmap.createBitmap(pixelWidth, pixelHeight, Bitmap.Config.ARGB_8888).apply { copyPixelsFromBuffer(pixels) }
  }

  companion object {
    fun of(data: ByteArray): Vector? {
      val size = FloatArray(5)
      return if (SvgImages.size(data, size)) Vector(data, size) else null
    }
  }
}

internal object SvgImages {
  @JvmStatic external fun size(data: ByteArray, out: FloatArray): Boolean

  @JvmStatic
  external fun render(data: ByteArray, width: Float, height: Float, pixelWidth: Int, pixelHeight: Int, target: ByteBuffer): Boolean
}
