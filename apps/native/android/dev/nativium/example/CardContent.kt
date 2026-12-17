package dev.nativium.example

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Card
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import dev.nativium.specs.CardContentSpec
import dev.nativium.specs.CardEvents
import dev.nativium.specs.CardProps

object CardContent : CardContentSpec {
  @Composable
  override fun Content(props: CardProps, events: CardEvents) {
    val surface = props.content ?: return
    Card {
      AndroidView(
        factory = { surface.apply { onResize = { events.invalidateSize() } } },
        modifier = Modifier.fillMaxWidth().padding(12.dp),
      )
    }
  }
}
