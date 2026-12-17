package dev.nativium

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import dev.nativium.specs.LaunchFile
import dev.nativium.specs.LaunchRecord
import dev.nativium.specs.SnLaunchObservable
import dev.nativium.specs.SnLaunchSpec
import java.io.File
import java.net.URLEncoder
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal class PendingLaunch(
  val url: String,
  val isShare: Boolean = false,
  val title: String = "",
  val text: String = "",
  val files: List<Pair<Uri, String?>> = emptyList(),
  val target: String = "",
)

internal class LaunchConfig(metaData: android.os.Bundle?) {
  private class FileHandler(val action: String, val types: List<String>, val extensions: List<String>)

  val shareTarget: String? = metaData?.getString("dev.nativium.shareTarget")
  val isFocusExisting = metaData?.getString("dev.nativium.clientMode") == "focus-existing"
  private val share = shareTarget?.let(::JSONObject)
  private val handlers =
    JSONArray(metaData?.getString("dev.nativium.fileHandlers") ?: "[]").let { list ->
      (0 until list.length()).map { index ->
        val item = list.getJSONObject(index)
        FileHandler(item.getString("action"), item.getJSONArray("types").strings(), item.getJSONArray("extensions").strings())
      }
    }

  private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it).lowercase() }

  fun shared(intent: Intent): PendingLaunch? {
    val target = share ?: return null
    if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return null
    val title = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
    val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
    val action = target.getString("action")
    val params = target.optJSONObject("params") ?: JSONObject()
    val url =
      if (target.optString("method") == "POST") {
        action
      } else {
        val query = Uri.Builder()
        for ((name, value) in listOf(params.optString("title") to title, params.optString("text") to text)) {
          if (name.isNotEmpty() && value.isNotEmpty()) query.appendQueryParameter(name, value)
        }
        val encoded = query.build().toString()
        if (encoded.isEmpty()) action else Uri.parse(action).buildUpon().encodedQuery(encoded.replace("%20", "+").substring(1)).build().toString()
      }
    return PendingLaunch(url, true, title, text, streams(intent).map { it to null }, shareTarget.orEmpty())
  }

  fun opened(context: Context, intent: Intent): PendingLaunch? {
    if (intent.action != Intent.ACTION_VIEW) return null
    val uri = intent.data ?: return null
    if (uri.scheme != "content" && uri.scheme != "file") return null
    val type = (intent.type ?: context.contentResolver.getType(uri))?.lowercase().orEmpty()
    val name = displayName(context, uri).lowercase()
    val handler =
      handlers.firstOrNull { handler ->
        handler.types.any { accepts(it, type) } || handler.extensions.any { name.endsWith(it) }
      } ?: return null
    return PendingLaunch(handler.action, files = listOf(uri to type.ifEmpty { null }))
  }

  private fun accepts(pattern: String, type: String): Boolean =
    when {
      type.isEmpty() -> false
      pattern == "*/*" -> true
      pattern.endsWith("/*") -> type.startsWith(pattern.dropLast(1))
      else -> pattern == type
    }

  @Suppress("DEPRECATION")
  private fun streams(intent: Intent): List<Uri> =
    if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
      if (Build.VERSION.SDK_INT >= 33) {
        intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
      } else {
        intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
      }
    } else {
      listOfNotNull(
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableExtra(Intent.EXTRA_STREAM),
      )
    }
}

internal fun displayName(context: Context, uri: Uri): String {
  val queried =
    runCatching {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) cursor.getString(0) else null
      }
    }.getOrNull()
  return (queried ?: uri.lastPathSegment ?: "file").substringAfterLast('/').ifEmpty { "file" }
}

internal object Launches {
  private val main = Handler(Looper.getMainLooper())
  private val pending = ArrayList<PendingLaunch>()
  private val focused = ArrayList<PendingLaunch>()
  private var listener: ((PendingLaunch) -> Unit)? = null

  fun root(context: Context): File =
    File(context.filesDir, "Nativium/FileSystem/${URLEncoder.encode("nativium-launch", "UTF-8")}/r")

  fun reset(context: Context) {
    root(context).deleteRecursively()
  }

  fun queue(launch: PendingLaunch) {
    synchronized(this) { pending.add(launch) }
  }

  fun focus(launch: PendingLaunch) {
    val current = listener
    if (current == null) synchronized(this) { focused.add(launch) } else main.post { current(launch) }
  }

  fun take(): List<PendingLaunch> = synchronized(this) { pending.toList().also { pending.clear() } }

  fun listen(next: ((PendingLaunch) -> Unit)?) {
    listener = next
    if (next == null) return
    val waiting = synchronized(this) { focused.toList().also { focused.clear() } }
    main.post { for (launch in waiting) next(launch) }
  }

  fun record(context: Context, launch: PendingLaunch): LaunchRecord {
    val folder = File(root(context), UUID.randomUUID().toString())
    val files =
      launch.files.mapNotNull { (uri, given) ->
        runCatching {
          val name = displayName(context, uri).replace('/', '_')
          val file = File(folder, name)
          folder.mkdirs()
          context.contentResolver.openInputStream(uri)?.use { input -> file.outputStream().use { input.copyTo(it) } } ?: return@runCatching null
          val type = given ?: context.contentResolver.getType(uri).orEmpty()
          LaunchFile("${folder.name}/$name", name, type)
        }.getOrNull()
      }
    return LaunchRecord(launch.url, launch.isShare, launch.title, launch.text, files, launch.target)
  }
}

internal class LaunchHost : SnLaunchSpec() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  override suspend fun take(): List<LaunchRecord> {
    val launches = Launches.take()
    return withContext(Dispatchers.IO) { launches.map { Launches.record(context, it) } }
  }

  override fun observe(member: SnLaunchObservable, active: Boolean) {
    Launches.listen(
      if (active) {
        { launch ->
          scope.launch {
            val record = Launches.record(context, launch)
            withContext(Dispatchers.Main) { emitFocused(record) }
          }
        }
      } else {
        null
      },
    )
  }

  override fun detach() {
    Launches.listen(null)
  }
}
