package dev.nativium.example

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import dev.nativium.specs.ActionContentSpec
import dev.nativium.specs.ActionEvents
import dev.nativium.specs.ActionProps
import dev.nativium.specs.LocalNativeStyle

object ActionContent : ActionContentSpec {
  @Composable
  override fun Content(props: ActionProps, events: ActionEvents) {
    val scheme = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()
    val accent = LocalNativeStyle.current.accent
    MaterialTheme(colorScheme = if (accent == null) scheme else scheme.copy(primary = Color(accent))) {
      Button(onClick = { events.press() }) { Text(props.text) }
    }
  }
}
