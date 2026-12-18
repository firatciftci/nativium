package dev.nativium.twins

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.AlertDialogDefaults
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

class TwinActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    val name = intent.getStringExtra("twin") ?: ""
    setContent { MaterialTheme { Surface(Modifier.fillMaxSize()) { Twin(name) } } }
  }
}

@Composable
private fun Page(content: @Composable () -> Unit) {
  Column(
    Modifier.safeDrawingPadding().padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(16.dp),
  ) {
    Text("Twins", style = MaterialTheme.typography.headlineLarge, modifier = Modifier.semantics { heading() })
    content()
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Twin(name: String) {
  var isOpen by remember { mutableStateOf(name == "dialog") }
  var text by remember { mutableStateOf("") }
  when (name) {
    "dialog" -> {
      Page { Button(onClick = { isOpen = true }) { Text("Edit") } }
      if (isOpen) {
        BasicAlertDialog(onDismissRequest = { isOpen = false }) {
          Surface(shape = AlertDialogDefaults.shape, color = AlertDialogDefaults.containerColor, tonalElevation = AlertDialogDefaults.TonalElevation) {
            Column(Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
              Text("Edit profile", style = MaterialTheme.typography.headlineSmall, modifier = Modifier.semantics { heading() })
              TextField(value = text, onValueChange = { text = it }, placeholder = { Text("Name") })
              Button(onClick = { isOpen = false }) { Text("Save") }
            }
          }
        }
      }
    }
    "menu" -> Page {
      Box {
        Button(onClick = { isOpen = true }) { Text("Options") }
        DropdownMenu(expanded = isOpen, onDismissRequest = { isOpen = false }) {
          DropdownMenuItem(text = { Text("Profile") }, onClick = { isOpen = false })
          DropdownMenuItem(text = { Text("Billing") }, onClick = { isOpen = false })
        }
      }
    }
    "navigation-bar" -> Scaffold(
      topBar = {
        TopAppBar(
          title = {
            Column {
              Text("Inbox")
              Text("3 unread", style = MaterialTheme.typography.bodyMedium)
            }
          },
          actions = {
            TextButton(onClick = {}) { Text("Edit") }
            TextButton(onClick = {}) { Text("Compose") }
          },
        )
      },
    ) { padding -> Text("Mail", Modifier.padding(padding).padding(16.dp)) }
    else -> Page { Text("No twin named $name") }
  }
}
