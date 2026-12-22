package dev.nativium.example

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import dev.nativium.compose.LocalNativeStyle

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
