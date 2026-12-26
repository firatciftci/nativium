package dev.nativium

import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.util.AtomicFile
import android.util.Base64
import dev.nativium.specs.BundleVersion
import dev.nativium.specs.SnUpdatesSpec
import java.io.File
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

internal class BundleManifest(val id: String, val runtime: String, val created: String, val files: Map<String, String>) {
  companion object {
    fun parse(text: String): BundleManifest {
      val json = JSONObject(text)
      val files = json.getJSONObject("files")
      return BundleManifest(
        json.getString("id"),
        json.getString("runtime"),
        json.getString("created"),
        files.keys().asSequence().associateWith { files.getString(it) },
      )
    }
  }
}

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
  private var root: File? = null
  private var embedded: BundleSource? = null
  var source: BundleSource? = null
    private set

  private class State(
    var active: String? = null,
    var previous: String? = null,
    var waiting: String? = null,
    var launching: String? = null,
    val failed: MutableList<String> = mutableListOf(),
  )

  private fun stateFile(root: File) = AtomicFile(File(root, "state.json"))

  private fun load(root: File): State =
    runCatching {
      val json = JSONObject(String(stateFile(root).readFully()))
      val failed = json.optJSONArray("failed") ?: JSONArray()
      State(
        json.optString("active").ifEmpty { null },
        json.optString("previous").ifEmpty { null },
        json.optString("waiting").ifEmpty { null },
        json.optString("launching").ifEmpty { null },
        (0 until failed.length()).map { failed.getString(it) }.toMutableList(),
      )
    }.getOrElse { State() }

  private fun save(root: File, state: State) {
    root.mkdirs()
    val json =
      JSONObject()
        .put("active", state.active ?: "")
        .put("previous", state.previous ?: "")
        .put("waiting", state.waiting ?: "")
        .put("launching", state.launching ?: "")
        .put("failed", JSONArray(state.failed))
    val file = stateFile(root)
    val stream = file.startWrite()
    runCatching { stream.write(json.toString().toByteArray()) }
      .onSuccess { file.finishWrite(stream) }
      .onFailure { file.failWrite(stream) }
  }

  fun manifest(source: BundleSource?): BundleManifest? =
    source?.open("update.json")?.let { runCatching { BundleManifest.parse(String(it)) }.getOrNull() }

  private fun config(context: Context): Pair<String, String>? {
    val metaData = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
    val json = metaData?.getString(UPDATES)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return null
    val url = json.optString("url").ifEmpty { return null }
    return Pair(if (url.endsWith("/")) url else "$url/", json.optString("publicKey"))
  }

  fun launch(context: Context, assets: String): BundleSource {
    source?.let { return it }
    val root = File(context.noBackupFilesDir, UPDATES).also { root = it }
    val base = BundleSource.Assets(context, assets).also { embedded = it }
    val state = load(root)
    state.launching?.let { launching ->
      state.failed.add(launching)
      if (state.active == launching) state.active = state.previous
      state.launching = null
    }
    state.waiting?.let { waiting ->
      state.previous = state.active
      state.active = waiting
      state.waiting = null
      state.launching = waiting
    }
    val baseManifest = manifest(base)
    val chosen =
      state.active?.let { BundleSource.Folder(File(root, it)) }?.takeIf { folder ->
        val next = manifest(folder)
        next != null && baseManifest != null && next.runtime == baseManifest.runtime && next.created > baseManifest.created
      }
    if (chosen == null) {
      state.active = null
      state.launching = null
    }
    save(root, state)
    return (chosen ?: base).also { source = it }
  }

  fun peek(context: Context, assets: String): BundleSource {
    source?.let { return it }
    val base = BundleSource.Assets(context, assets)
    val root = File(context.noBackupFilesDir, UPDATES)
    val baseManifest = manifest(base)
    val chosen =
      load(root).active?.let { BundleSource.Folder(File(root, it)) }?.takeIf { folder ->
        val next = manifest(folder)
        next != null && baseManifest != null && next.runtime == baseManifest.runtime && next.created > baseManifest.created
      }
    return chosen ?: base
  }

  fun ready() {
    val root = root ?: return
    val state = load(root)
    if (state.launching == null) return
    state.launching = null
    save(root, state)
  }

  val active: BundleManifest?
    get() = manifest(source)

  val waiting: BundleManifest?
    get() {
      val root = root ?: return null
      return load(root).waiting?.let { manifest(BundleSource.Folder(File(root, it))) }
    }

  private fun hex(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  private fun fetch(http: OkHttpClient, url: String): ByteArray =
    http.newCall(Request.Builder().url(url).build()).execute().use { response ->
      if (!response.isSuccessful) throw DOMException.network("$url answered ${response.code}")
      response.body.bytes()
    }

  suspend fun check(context: Context, http: OkHttpClient): BundleManifest? =
    withContext(Dispatchers.IO) {
      val (url, publicKey) = config(context) ?: return@withContext null
      val root = root ?: return@withContext null
      val current = active ?: return@withContext null
      val text = fetch(http, "${url}manifest.json")
      val signature = Base64.decode(String(fetch(http, "${url}manifest.sig")).trim(), Base64.DEFAULT)
      val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.decode(publicKey, Base64.DEFAULT)))
      val verifier = Signature.getInstance("SHA256withECDSA").apply {
        initVerify(key)
        update(text)
      }
      if (!runCatching { verifier.verify(signature) }.getOrDefault(false)) {
        throw DOMException.security("the update's signature doesn't match updates.publicKey")
      }
      val next = BundleManifest.parse(String(text))
      if (!next.id.matches(Regex("[0-9a-f]{64}"))) throw DOMException.data("the update's id isn't a SHA-256 hash")
      if (next.runtime != current.runtime) {
        throw DOMException.notSupported("the update needs native code that this build of the app doesn't have")
      }
      val state = load(root)
      if (next.id == current.id || next.id == state.waiting || next.id in state.failed) return@withContext null
      val partial = File(root, "${next.id}.partial").apply { deleteRecursively() }
      val sources = listOfNotNull(source, embedded).mapNotNull { source -> manifest(source)?.let { source to it } }
      for ((file, hash) in next.files) {
        val target = File(partial, file)
        if (!target.canonicalPath.startsWith(partial.canonicalPath + File.separator)) {
          throw DOMException.security("the update names a file outside its folder")
        }
        target.parentFile?.mkdirs()
        val local = sources.firstOrNull { it.second.files[file] == hash }?.first?.open(file)
        val bytes = local ?: fetch(http, "${url}files/$hash")
        if (hex(bytes) != hash) throw DOMException.security("the update's $file doesn't match its hash")
        target.writeBytes(bytes)
      }
      File(partial, "update.json").writeBytes(text)
      val directory = File(root, next.id).apply { deleteRecursively() }
      if (!partial.renameTo(directory)) throw DOMException.unknown("couldn't install the update")
      val latest = load(root)
      latest.waiting = next.id
      save(root, latest)
      val kept = setOfNotNull(latest.active, latest.previous, latest.waiting, "state.json")
      root.listFiles()?.filter { it.name !in kept }?.forEach { it.deleteRecursively() }
      next
    }
}

internal class UpdatesHost : SnUpdatesSpec() {
  private fun version(manifest: BundleManifest?): BundleVersion? = manifest?.let { BundleVersion(it.id, it.created) }

  override fun active(): BundleVersion? = version(BundleUpdates.active)

  override fun waiting(): BundleVersion? = version(BundleUpdates.waiting)

  override suspend fun check(): BundleVersion? {
    val view = nativeView ?: throw DOMException.invalidState("no app is running")
    return version(BundleUpdates.check(view.context, view.http))
  }

  override fun ready() = BundleUpdates.ready()
}
