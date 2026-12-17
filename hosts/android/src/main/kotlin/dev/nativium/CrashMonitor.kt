package dev.nativium

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Process
import android.util.AtomicFile
import dev.nativium.specs.CrashReason
import dev.nativium.specs.CrashRecord
import dev.nativium.specs.SnCrashReportsSpec
import java.io.File
import org.json.JSONObject

internal object CrashMonitor {
  private var file: AtomicFile? = null
  private var session = JSONObject()
  private var pending = emptyList<CrashRecord>()

  @Synchronized
  fun begin(context: Context) {
    if (file != null) return
    val store = AtomicFile(File(context.noBackupFilesDir, "dev.nativium.crashes.json"))
    file = store
    val previous = runCatching { JSONObject(String(store.readFully())) }.getOrNull()
    pending = listOfNotNull(previous?.let { crashOf(context, it) })
    session =
      JSONObject()
        .put("url", previous?.optString("url") ?: "")
        .put("data", "{}")
        .put("visible", true)
        .put("pid", Process.myPid())
        .put("crashed", 0L)
    save()
    if (Build.VERSION.SDK_INT < 30) {
      val prior = Thread.getDefaultUncaughtExceptionHandler()
      Thread.setDefaultUncaughtExceptionHandler { thread, error ->
        synchronized(this) {
          session.put("crashed", System.currentTimeMillis()).put("oom", error is OutOfMemoryError)
          save()
        }
        prior?.uncaughtException(thread, error)
      }
    }
  }

  @Synchronized
  fun remember(url: String, data: String) {
    if (session.optString("url") == url && session.optString("data") == data) return
    session.put("url", url).put("data", data)
    save()
  }

  @Synchronized
  fun visible(isVisible: Boolean) {
    if (file == null || session.optBoolean("visible") == isVisible) return
    session.put("visible", isVisible)
    save()
  }

  @Synchronized fun takeCrashes(): List<CrashRecord> = pending.also { pending = emptyList() }

  private fun crashOf(context: Context, previous: JSONObject): CrashRecord? {
    fun record(reason: CrashReason, isVisible: Boolean, time: Long) =
      CrashRecord(reason, isVisible, previous.optString("url"), previous.optString("data", "{}"), time.toDouble())
    if (Build.VERSION.SDK_INT < 30) {
      val time = previous.optLong("crashed")
      if (time == 0L) return null
      val reason = if (previous.optBoolean("oom")) CrashReason.Oom else CrashReason.Empty
      return record(reason, previous.optBoolean("visible"), time)
    }
    val manager = context.getSystemService(ActivityManager::class.java) ?: return null
    val info =
      manager.getHistoricalProcessExitReasons(null, previous.optInt("pid"), 1).firstOrNull() ?: return null
    val isVisible = info.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE
    val reason =
      when (info.reason) {
        ApplicationExitInfo.REASON_CRASH ->
          if (info.description?.contains("OutOfMemoryError") == true) CrashReason.Oom else CrashReason.Empty
        ApplicationExitInfo.REASON_CRASH_NATIVE -> CrashReason.Empty
        ApplicationExitInfo.REASON_ANR -> CrashReason.Unresponsive
        ApplicationExitInfo.REASON_LOW_MEMORY -> if (isVisible) CrashReason.Oom else return null
        else -> return null
      }
    return record(reason, isVisible, info.timestamp)
  }

  private fun save() {
    val store = file ?: return
    val stream = store.startWrite()
    runCatching { stream.write(session.toString().toByteArray()) }
      .onSuccess { store.finishWrite(stream) }
      .onFailure { store.failWrite(stream) }
  }
}

internal class CrashReportsHost : SnCrashReportsSpec() {
  override fun remember(url: String, data: String) = CrashMonitor.remember(url, data)

  override suspend fun takeCrashes(): List<CrashRecord> = CrashMonitor.takeCrashes()
}
