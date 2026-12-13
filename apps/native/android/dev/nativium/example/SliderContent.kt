package dev.nativium.example

import androidx.compose.material3.Slider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import dev.nativium.specs.SliderChange
import dev.nativium.specs.SliderContentSpec
import dev.nativium.specs.SliderEvents
import dev.nativium.specs.SliderProps
import kotlin.math.roundToInt

object SliderContent : SliderContentSpec {
  @Composable
  override fun Content(props: SliderProps, events: SliderEvents) {
    val lower = props.min.toFloat()
    val upper = maxOf(props.min, props.max).toFloat()
    val steps = if (props.step > 0) ((upper - lower) / props.step.toFloat()).roundToInt() - 1 else 0
    Slider(
      value = props.value.toFloat().coerceIn(lower, upper),
      onValueChange = { events.change(SliderChange(it.toDouble())) },
      valueRange = lower..upper,
      steps = steps.coerceAtLeast(0),
      modifier = Modifier.semantics { contentDescription = props.label },
    )
  }

  override fun reset(props: SliderProps, events: SliderEvents) {
    events.change(SliderChange(props.min))
  }
}
