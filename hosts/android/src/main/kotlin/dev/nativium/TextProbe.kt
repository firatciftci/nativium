package dev.nativium

import android.graphics.Bitmap
import android.graphics.Canvas
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread

internal class TextProbe(private val view: NativiumView, private val host: NativeHost, private val fault: String, private val runs: List<Pair<String, String>>) {
  private val measuring = if (fault == "shared") view.typesetter else view.measuring

  private fun widths(): List<Float> {
    val box = FloatArray(16)
    val metrics = FloatArray(5)
    return runs.flatMap { (family, text) ->
      measuring.measure(text, family, SIZE, 400, false, 0f, 0, "", box)
      val _ = CanvasBridge.path(host, text.toByteArray(), family.toByteArray(), SIZE, 400, false, 0f, ByteArray(0), metrics)
      listOf(box[0], metrics[0])
    }
  }

  private fun changes(expected: List<Float>): List<String> =
    widths().withIndex().filter { (index, width) -> width != expected[index] }.map { (index, width) ->
      val (family, text) = runs[index / 2]
      "${if (index % 2 == 0) "layout" else "canvas"} measured \"$text\" in $family as $width, not ${expected[index]}"
    }

  private fun pixels(): Int {
    val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
    view.draw(Canvas(bitmap))
    val pixels = IntArray(bitmap.width * bitmap.height)
    bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
    bitmap.recycle()
    return pixels.contentHashCode()
  }

  private fun <T> onJs(body: () -> T): T = CompletableFuture.supplyAsync({ body() }, { Halves.toJs(it::run) }).get()

  fun run(): String {
    val expected = onJs(::widths)
    val drawn = pixels()
    val problems = java.util.concurrent.ConcurrentLinkedQueue<String>()
    val home = view.measuring.thread
    val done = CountDownLatch(1)
    val measure = {
      val _ = runCatching {
        repeat(ROUNDS * 5) {
          measuring.density = view.density
          problems += changes(expected)
        }
      }.onFailure { problems += "measuring threw $it" }
      done.countDown()
    }
    if (Halves.hasThread) {
      if (fault == "thread") view.measuring.thread = Thread.currentThread()
      Halves.toJs(measure)
    } else {
      val helper = thread(start = false, name = "text-probe", block = measure)
      if (fault != "thread") view.measuring.thread = helper
      helper.start()
    }
    val _ = runCatching {
      repeat(ROUNDS) {
        view.typesetter.density = view.density
        if (pixels() != drawn) problems += "the page drew different pixels"
      }
    }.onFailure { problems += "drawing threw $it" }
    done.await()
    view.measuring.thread = home
    val shown = view.typesetter.webFaces
    view.typesetter.show(emptyMap())
    val leaked = onJs { changes(expected) }.map { "without the drawing side's fonts, $it" }
    view.typesetter.show(shown)
    return (leaked.take(1) + problems).distinct().take(5).joinToString("; ").ifEmpty { "same" }
  }

  private companion object {
    const val SIZE = 17f
    const val ROUNDS = 20
  }
}
