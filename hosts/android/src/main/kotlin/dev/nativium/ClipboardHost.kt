package dev.nativium

import dev.nativium.specs.ClipboardItem
import dev.nativium.specs.SnClipboardSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal class ClipboardHost : SnClipboardSpec() {
  override fun write(items: List<ClipboardItem>) {
    Clipboard.write(context, items.map { Clipboard.Entry(it.type, it.data) })
  }

  override suspend fun read(): List<ClipboardItem>? {
    val isFocused = withContext(Dispatchers.Main) { nativeView?.hasWindowFocus() == true }
    if (!isFocused) return null
    return (Clipboard.entries(context) ?: emptyList()).map { ClipboardItem(it.type, it.data) }
  }
}
