package dev.nativium

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import dev.nativium.specs.BundleVersion
import dev.nativium.specs.SnUpdatesSpec
import java.io.File
import java.io.IOException
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.concurrent.Executors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.CookieJar
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

private external fun updatesRun(request: ByteArray): ByteArray

internal sealed interface BundleSource {
  fun open(path: String): ByteArray?

  fun exists(path: String): Boolean

  fun uri(path: String): String

  class Assets(private val context: Context, val root: String) : BundleSource {
    override fun open(path: String): ByteArray? = runCatching { context.assets.open("$root/$path").use { it.readBytes() } }.getOrNull()

    override fun exists(path: String): Boolean = runCatching { context.assets.open("$root/$path").close() }.isSuccess

    override fun uri(path: String): String = "file:///android_asset/$root/$path"
  }

  class Folder(val directory: File) : BundleSource {
    private fun file(path: String): File? =
      File(directory, path).takeIf { it.canonicalPath.startsWith(directory.canonicalPath + File.separator) && it.isFile }

    override fun open(path: String): ByteArray? = file(path)?.readBytes()

    override fun exists(path: String): Boolean = file(path) != null

    override fun uri(path: String): String = Uri.fromFile(File(directory, path)).toString()
  }
}

internal object BundleUpdates {
  private const val UPDATES = "dev.nativium.updates"
  private const val MANIFEST_LIMIT = 9L shl 20
  private const val HEALTHY_AFTER_MS = 10_000L

  private class Config(val url: String, val keys: JSONArray, val root: File, val embedded: BundleSource, val manifest: String) {
    @Volatile var running: String? = null

    fun ask(op: String, more: Map<String, Any?> = emptyMap()): JSONObject? {
      NativeHost.load()
      val request = JSONObject().put("op", op).put("root", root.path).put("embedded", manifest).put("keys", keys).put("running", running)
      for ((name, value) in more) request.put(name, value)
      val text = String(updatesRun(request.toString().toByteArray()))
      if (text == "null") return null
      val answer = JSONObject(text)
      answer.optJSONObject("error")?.let { throw DOMException(it.getString("name"), it.getString("message")) }
      return answer
    }

    fun signer(signed: String, signature: String): Int =
      (0 until keys.length()).indexOfFirst { index ->
        runCatching {
          val key = X509EncodedKeySpec(Base64.decode(keys.getString(index), Base64.DEFAULT))
          Signature.getInstance("SHA256withECDSA").run {
            initVerify(KeyFactory.getInstance("EC").generatePublic(key))
            update(signed.toByteArray())
            verify(Base64.decode(signature, Base64.DEFAULT))
          }
        }.getOrDefault(false)
      }
  }

  private val store = Executors.newSingleThreadExecutor { Thread(it, "nativium-updates") }
  private val checking = Mutex()
  private var config: Config? = null
  private var isDrawn = false
  var source: BundleSource? = null
    private set

  private fun read(context: Context, embedded: BundleSource): Config? {
    val metaData = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
    val json = metaData?.getString(UPDATES)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return null
    val url = json.optString("url").ifEmpty { return null }
    val keys = json.optJSONArray("publicKeys") ?: return null
    val manifest = embedded.open("update.json")?.let { String(it) } ?: return null
    return Config(if (url.endsWith("/")) url else "$url/", keys, File(context.noBackupFilesDir, UPDATES), embedded, manifest)
  }

  private fun folder(config: Config?, op: String): String? =
    runCatching { config?.ask(op)?.optString("folder")?.takeIf { it.isNotEmpty() && it != "null" } }.getOrNull()

  fun launch(context: Context, assets: String): BundleSource {
    source?.let { return it }
    val embedded = BundleSource.Assets(context, assets)
    config = read(context, embedded)
    val running = folder(config, "launch")
    config?.running = running
    if (running != null) watch(context.applicationContext as Application)
    return (running?.let { BundleSource.Folder(File(it)) } ?: embedded).also { source = it }
  }

  fun peek(context: Context, assets: String): BundleSource {
    source?.let { return it }
    val embedded = BundleSource.Assets(context, assets)
    return folder(read(context, embedded), "peek")?.let { BundleSource.Folder(File(it)) } ?: embedded
  }

  private fun note(op: String) {
    val config = config?.takeIf { it.running != null } ?: return
    store.execute { val _ = runCatching { config.ask(op) } }
  }

  private fun watch(application: Application) =
    application.registerActivityLifecycleCallbacks(
      object : Application.ActivityLifecycleCallbacks {
        override fun onActivityStopped(activity: Activity) {
          if (!activity.isChangingConfigurations) note(if (isDrawn) "settled" else "left")
        }

        override fun onActivityCreated(activity: Activity, state: Bundle?) = Unit

        override fun onActivityStarted(activity: Activity) = Unit

        override fun onActivityResumed(activity: Activity) = Unit

        override fun onActivityPaused(activity: Activity) = Unit

        override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit

        override fun onActivityDestroyed(activity: Activity) = Unit
      },
    )

  fun ready() {
    if (config?.running == null || isDrawn) return
    isDrawn = true
    note("drawn")
    Handler(Looper.getMainLooper()).postDelayed({ note("settled") }, HEALTHY_AFTER_MS)
  }

  private fun version(name: String): BundleVersion? =
    runCatching { config?.ask("versions")?.optJSONObject(name) }
      .getOrNull()
      ?.let { BundleVersion(it.getString("id"), it.getString("created")) }

  val active: BundleVersion?
    get() = version("active")

  val waiting: BundleVersion?
    get() = version("waiting")

  private fun download(http: OkHttpClient, url: String, target: File, limit: Long) =
    http.newCall(Request.Builder().url(url).build()).execute().use { response ->
      if (!response.isSuccessful) throw DOMException.network("$url answered ${response.code}")
      target.outputStream().use { out ->
        val buffer = ByteArray(1 shl 16)
        val input = response.body.byteStream()
        var size = 0L
        while (true) {
          val count = input.read(buffer)
          if (count < 0) break
          size += count
          if (size > limit) throw DOMException.security("$url is larger than the update says")
          out.write(buffer, 0, count)
        }
      }
    }

  suspend fun check(context: Context, http: OkHttpClient): BundleVersion? {
    val config = config ?: return null
    val client = http.newBuilder().cache(null).cookieJar(CookieJar.NO_COOKIES).build()
    return withContext(Dispatchers.IO) {
      checking.withLock {
        try {
          install(config, client, context.cacheDir)
        } catch (error: IOException) {
          throw DOMException.network(error.message ?: "the download failed")
        }
      }
    }
  }

  private fun install(config: Config, http: OkHttpClient, cache: File): BundleVersion? {
    val file = File.createTempFile("nativium-update", null, cache)
    val envelope =
      try {
        download(http, "${config.url}android.json", file, MANIFEST_LIMIT)
        file.readText()
      } finally {
        file.delete()
      }
    val opened = config.ask("open", mapOf("envelope" to envelope)) ?: return null
    val signer = config.signer(opened.getString("signed"), opened.getString("signature"))
    val update = mapOf("manifest" to opened.getString("manifest"), "key" to signer)
    try {
      val files = config.ask("accept", update)?.getJSONArray("files") ?: return null
      for (index in 0 until files.length()) {
        val wanted = files.getJSONObject(index)
        val target = File(wanted.getString("path"))
        val embedded = if (wanted.isNull("embedded")) null else config.embedded.open(wanted.getString("embedded"))
        if (embedded != null) target.writeBytes(embedded)
        val copied = mapOf("path" to target.path, "hash" to wanted.getString("hash"), "size" to wanted.getLong("size"))
        if (embedded == null || config.ask("holds", copied)?.getBoolean("isHeld") != true) {
          download(http, "${config.url}files/${wanted.getString("hash")}", target, wanted.getLong("size"))
        }
      }
      val licenses = config.embedded.open("licenses.json")?.let { String(it) }
      return config.ask("finish", update + ("licenses" to licenses))?.let { BundleVersion(it.getString("id"), it.getString("created")) }
    } finally {
      config.ask("discard", update)
    }
  }
}

internal class UpdatesHost : SnUpdatesSpec() {
  override fun active(): BundleVersion? = BundleUpdates.active

  override fun waiting(): BundleVersion? = BundleUpdates.waiting

  override suspend fun check(): BundleVersion? {
    val view = nativeView ?: throw DOMException.invalidState("no app is running")
    return BundleUpdates.check(view.context, view.http)
  }

  override fun ready() = BundleUpdates.ready()
}
