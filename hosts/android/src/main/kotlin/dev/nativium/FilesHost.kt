package dev.nativium

import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import dev.nativium.specs.PickedFiles
import dev.nativium.specs.SnFilesSpec
import java.io.File
import java.util.Date
import java.util.concurrent.Executors

internal class FilesHost : SnFilesSpec() {
  private val writer = Executors.newSingleThreadExecutor()
  private var count = 0
  private var picking: ((List<Uri>) -> Unit)? = null

  override fun pick(node: Double, accept: String, isMultiple: Boolean, capture: String?) {
    val activity = nativeView?.context as? ComponentActivity
    if (activity == null) {
      emitPicked(PickedFiles(node))
      return
    }
    val tokens = accept.split(",").map { it.trim().lowercase() }.filter { it.isNotEmpty() }
    val isMedia = tokens.isNotEmpty() && tokens.all { it.startsWith("image/") || it.startsWith("video/") }
    val key = "nativium.file.${count++}"
    var launcher: ActivityResultLauncher<*>? = null
    val done = { uris: List<Uri> ->
      picking = null
      launcher?.unregister()
      deliver(node, uris)
    }
    picking = done
    val registry = activity.activityResultRegistry
    if (isMedia) {
      val hasImages = tokens.any { it.startsWith("image/") }
      val hasVideos = tokens.any { it.startsWith("video/") }
      val type =
        when {
          hasImages && hasVideos -> ActivityResultContracts.PickVisualMedia.ImageAndVideo
          hasVideos -> ActivityResultContracts.PickVisualMedia.VideoOnly
          else -> ActivityResultContracts.PickVisualMedia.ImageOnly
        }
      val request = PickVisualMediaRequest.Builder().setMediaType(type).build()
      if (isMultiple) {
        val registered = registry.register(key, ActivityResultContracts.PickMultipleVisualMedia(), done)
        launcher = registered
        registered.launch(request)
      } else {
        val registered = registry.register(key, ActivityResultContracts.PickVisualMedia()) { done(listOfNotNull(it)) }
        launcher = registered
        registered.launch(request)
      }
      return
    }
    val types = mimeTypes(tokens)
    if (isMultiple) {
      val registered = registry.register(key, ActivityResultContracts.OpenMultipleDocuments(), done)
      launcher = registered
      registered.launch(types)
    } else {
      val contract: ActivityResultContract<Array<String>, Uri?> = ActivityResultContracts.OpenDocument()
      val registered = registry.register(key, contract) { done(listOfNotNull(it)) }
      launcher = registered
      registered.launch(types)
    }
  }

  override fun complete(files: List<BlobRef>): Boolean {
    val done = picking ?: return false
    val activity = nativeView?.context as? ComponentActivity ?: return false
    val directory = File(activity.cacheDir, "nativium-pick-${System.nanoTime()}").apply { mkdirs() }
    val uris =
      files.map { file ->
        val target = File(directory, file.name ?: "file")
        target.writeBytes(file.data)
        Uri.fromFile(target)
      }
    activity.startActivity(
      Intent(activity, activity.javaClass).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
    )
    done(uris)
    return true
  }

  override fun save(file: BlobRef) {
    val activity = nativeView?.context as? ComponentActivity ?: return
    val type = file.type.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
    var launcher: ActivityResultLauncher<String>? = null
    launcher =
      activity.activityResultRegistry.register("nativium.download.${count++}", ActivityResultContracts.CreateDocument(type)) { uri ->
        launcher?.unregister()
        if (uri != null) writer.execute { val _ = runCatching { activity.contentResolver.openOutputStream(uri)?.use { it.write(file.data) } } }
      }
    launcher.launch(file.name?.ifEmpty { null } ?: "download")
  }

  override fun detach() {
    picking = null
    writer.shutdown()
  }

  private fun mimeTypes(accept: List<String>): Array<String> {
    val types =
      accept.mapNotNull { token ->
        if (token.startsWith(".")) MimeTypeMap.getSingleton().getMimeTypeFromExtension(token.drop(1)) else token
      }
    return if (types.isEmpty()) arrayOf("*/*") else types.toTypedArray()
  }

  private fun deliver(node: Double, uris: List<Uri>) {
    val resolver = nativeView?.context?.contentResolver
    if (uris.isEmpty() || resolver == null) {
      emitPicked(PickedFiles(node))
      return
    }
    val files =
      uris.mapNotNull { uri ->
        val bytes = resolver.openInputStream(uri)?.use { it.readBytes() } ?: return@mapNotNull null
        var name = uri.lastPathSegment ?: "file"
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
          if (cursor.moveToFirst()) name = cursor.getString(0) ?: name
        }
        val type =
          resolver.getType(uri)
            ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(MimeTypeMap.getFileExtensionFromUrl(uri.toString()))
            ?: ""
        BlobRef(type, bytes, name, Date())
      }
    emitPicked(PickedFiles(node, files.ifEmpty { null }))
  }
}
