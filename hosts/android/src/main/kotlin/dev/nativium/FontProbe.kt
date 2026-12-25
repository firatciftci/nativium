package dev.nativium

import android.view.ViewTreeObserver
import kotlin.math.abs

internal class FontProbe(private val view: NativiumView, private val text: String) : ViewTreeObserver.OnPreDrawListener {
  private val drawn = LinkedHashSet<Float>()
  private val wrong = LinkedHashSet<String>()
  @Volatile
  private var isPaused = false
  private var frames = 0
  private var onSecond = {}

  fun run(done: (String) -> Unit) {
    val show = view.fonts.onChange
    Halves.toJs {
      view.fonts.onChange = {
        show(it)
        isPaused = true
        Thread.sleep(PAUSE_MS)
        isPaused = false
      }
    }
    val finish = Runnable {
      view.viewTreeObserver.removeOnPreDrawListener(this)
      Halves.toJs { view.fonts.onChange = show }
      if (Halves.hasThread && frames < FRAMES) wrong += "drew only $frames frames between the fonts and their commit"
      done("${drawn.size} widths" + wrong.joinToString("") { ", $it" })
    }
    onSecond = {
      view.removeCallbacks(finish)
      view.postDelayed(finish, AFTER_MS)
    }
    view.viewTreeObserver.addOnPreDrawListener(this)
    view.invalidate()
    view.postDelayed(finish, LENGTH_MS)
  }

  override fun onPreDraw(): Boolean {
    if (isPaused) frames += 1
    view.textWidths(text)?.let { (measured, shown) ->
      if (drawn.add(shown) && drawn.size == 2) onSecond()
      if (abs(measured - shown) > 0.5f) wrong += "drew $shown px in a line measured as $measured px"
    }
    view.invalidate()
    return true
  }

  private companion object {
    const val PAUSE_MS = 300L
    const val FRAMES = 5
    const val AFTER_MS = 1000L
    const val LENGTH_MS = 20_000L
  }
}
