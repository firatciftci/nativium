package dev.nativium

import android.content.Context
import android.os.Bundle
import android.util.AtomicFile
import java.io.File
import org.json.JSONObject

internal object Restoration {
  private const val SAVED = "dev.nativium.saved"
  private var isProcessStarted = false
  private var isDiscarded = false

  private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "dev.nativium.session.json"))

  fun begin(context: Context, saved: Bundle?) {
    if (isProcessStarted) return
    isProcessStarted = true
    val file = file(context)
    if (saved?.getBoolean(SAVED) == true) {
      runCatching { StorageHost.restore(JSONObject(String(file.readFully()))) }.onSuccess { isDiscarded = true }
    }
    file.delete()
  }

  fun mark(state: Bundle) = state.putBoolean(SAVED, true)

  fun save(context: Context) {
    val file = file(context)
    val stream = file.startWrite()
    runCatching { stream.write(StorageHost.snapshot().toString().toByteArray()) }
      .onSuccess { file.finishWrite(stream) }
      .onFailure { file.failWrite(stream) }
  }

  fun takeDiscarded(): Boolean = isDiscarded.also { isDiscarded = false }
}
