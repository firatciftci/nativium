package dev.nativium

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Bitmap
import android.net.Uri
import android.util.Base64
import androidx.core.content.FileProvider
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.URLDecoder
import java.net.URLEncoder
import org.json.JSONArray
import org.json.JSONObject

public class ClipboardProvider : FileProvider() {
  override fun getType(uri: Uri): String? {
    if (uri.pathSegments.firstOrNull() == "share") return super.getType(uri)
    val name = uri.lastPathSegment ?: return null
    return URLDecoder.decode(name.substringBeforeLast('.'), "UTF-8")
  }
}

internal object Clipboard {
  class Entry(val type: String, val data: ByteArray)

  private const val FOLDER = "nativium-clipboard"

  private fun manager(context: Context): ClipboardManager = context.getSystemService(ClipboardManager::class.java)

  fun authority(context: Context) = "${context.packageName}.nativium.clipboard"

  fun write(context: Context, entries: List<Entry>) {
    val clipboard = manager(context)
    if (entries.isEmpty()) return clipboard.clearPrimaryClip()
    val text = entries.firstOrNull { it.type == "text/plain" }?.data?.toString(Charsets.UTF_8)
    val html = entries.firstOrNull { it.type == "text/html" }?.data?.toString(Charsets.UTF_8)
    val folder = File(context.cacheDir, FOLDER)
    folder.deleteRecursively()
    folder.mkdirs()
    val mimeTypes = ArrayList<String>()
    val items = ArrayList<ClipData.Item>()
    if (html != null) {
      mimeTypes.add(ClipDescription.MIMETYPE_TEXT_HTML)
      items.add(ClipData.Item(text ?: "", html))
    } else if (text != null) {
      mimeTypes.add(ClipDescription.MIMETYPE_TEXT_PLAIN)
      items.add(ClipData.Item(text))
    }
    for ((index, entry) in entries.withIndex()) {
      if (entry.type.startsWith("text/")) continue
      val file = File(folder, "${URLEncoder.encode(entry.type, "UTF-8")}.$index")
      file.writeBytes(entry.data)
      mimeTypes.add(entry.type)
      items.add(ClipData.Item(FileProvider.getUriForFile(context, authority(context), file)))
    }
    val clip = ClipData(ClipDescription("", mimeTypes.toTypedArray()), items.first())
    for (item in items.drop(1)) clip.addItem(item)
    clipboard.setPrimaryClip(clip)
  }

  fun entries(context: Context): List<Entry>? {
    val clip = manager(context).primaryClip ?: return null
    val entries = ArrayList<Entry>()
    for (index in 0 until clip.itemCount) {
      val item = clip.getItemAt(index)
      val uri = item.uri
      if (uri == null) {
        val text = item.text?.toString() ?: item.intent?.toUri(0)
        if (!text.isNullOrEmpty() && entries.none { it.type == "text/plain" }) {
          entries.add(Entry("text/plain", text.toByteArray()))
        }
        val html = item.htmlText
        if (!html.isNullOrEmpty() && entries.none { it.type == "text/html" }) {
          entries.add(Entry("text/html", html.toByteArray()))
        }
        continue
      }
      val type = context.contentResolver.getType(uri) ?: continue
      val bytes = runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull() ?: continue
      when {
        type == "image/png" || type == "image/svg+xml" || type.startsWith("web ") -> entries.add(Entry(type, bytes))
        type.startsWith("image/") && entries.none { it.type == "image/png" } -> {
          val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: continue
          val png = ByteArrayOutputStream()
          bitmap.compress(Bitmap.CompressFormat.PNG, 100, png)
          entries.add(Entry("image/png", png.toByteArray()))
        }
        type.startsWith("text/") && entries.none { it.type == "text/plain" } -> entries.add(Entry("text/plain", bytes))
      }
    }
    return entries
  }

  fun pasteValue(context: Context): String {
    val items = JSONArray()
    for (entry in entries(context).orEmpty()) {
      val item = JSONObject().put("type", entry.type)
      if (entry.type.startsWith("text/")) item.put("text", entry.data.toString(Charsets.UTF_8))
      else item.put("base64", Base64.encodeToString(entry.data, Base64.NO_WRAP))
      items.put(item)
    }
    return items.toString()
  }
}
