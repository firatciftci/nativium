package dev.nativium.example

import android.annotation.SuppressLint
import android.content.Context
import android.widget.ProgressBar
import dev.nativium.specs.MeterChanges
import dev.nativium.specs.MeterEvents
import dev.nativium.specs.MeterPing
import dev.nativium.specs.MeterProps
import dev.nativium.specs.MeterViewSpec
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor")
class MeterView(context: Context, private val events: MeterEvents) :
  ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal),
  MeterViewSpec {
  init {
    max = 100
  }

  override fun update(props: MeterProps, changed: MeterChanges) {
    if (changed.level) progress = props.level.roundToInt()
    if (changed.label) contentDescription = props.label
  }

  override fun ping(): Int = events.pinged(MeterPing(progress.toDouble())) ?: -1

  override fun close() {
    ping()
  }

  override suspend fun currentWidth(): Double = width / resources.displayMetrics.density.toDouble()
}
