package dev.nativium

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.util.AtomicFile
import java.io.File
import org.json.JSONObject

internal class WindowState(val id: String) {
  val sessions = HashMap<String, HashMap<String, String>>()
  var version = 0.0
  var isDiscarded = false
  private val launches = ArrayList<PendingLaunch>()
  private val focused = ArrayList<PendingLaunch>()
  private val listeners = Listeners<PendingLaunch>()

  fun queue(launch: PendingLaunch) {
    synchronized(this) { launches.add(launch) }
  }

  fun focus(launch: PendingLaunch) {
    synchronized(this) { focused.add(launch) }
    deliver()
  }

  fun takeLaunches(): List<PendingLaunch> = synchronized(this) { launches.toList().also { launches.clear() } }

  fun listen(owner: Any, next: ((PendingLaunch) -> Unit)?) {
    listeners.listen(owner, next)
    deliver()
  }

  private fun deliver() {
    Launches.main.post {
      val next = listeners.current ?: return@post
      val waiting = synchronized(this) { focused.toList().also { focused.clear() } }
      for (launch in waiting) next(launch)
    }
  }

  fun snapshot(): JSONObject = JSONObject(sessions.mapValues { (_, items) -> JSONObject(items.toMap()) })

  fun restore(saved: JSONObject) {
    sessions.clear()
    for (origin in saved.keys()) {
      val items = saved.getJSONObject(origin)
      sessions[origin] = items.keys().asSequence().associateWithTo(HashMap()) { items.getString(it) }
    }
    version++
  }
}

internal object Restoration {
  private const val MAIN = "main"
  private const val PREFIX = "dev.nativium.session."
  private var isProcessStarted = false
  private val states = HashMap<String, WindowState>()

  private fun file(context: Context, id: String): AtomicFile {
    return AtomicFile(File(context.noBackupFilesDir, "$PREFIX$id.json"))
  }

  private fun state(id: String): WindowState = states.getOrPut(id) { WindowState(id) }

  fun begin(activity: Activity, isRestoring: Boolean): WindowState {
    if (!isProcessStarted) {
      isProcessStarted = true
      forgetClosedTasks(activity)
    }
    val id = activity.taskId.toString()
    states[id]?.let { if (isRestoring) return it }
    val state = WindowState(id)
    states[id] = state
    val file = file(activity, id)
    if (isRestoring) runCatching { state.restore(JSONObject(String(file.readFully()))) }.onSuccess { state.isDiscarded = true }
    file.delete()
    return state
  }

  private fun forgetClosedTasks(context: Context) {
    val manager = context.getSystemService(ActivityManager::class.java) ?: return
    val live =
      manager.appTasks.mapNotNull { task ->
        runCatching { task.taskInfo }.getOrNull()?.let { info ->
          (if (Build.VERSION.SDK_INT >= 29) info.taskId else @Suppress("DEPRECATION") info.persistentId).toString()
        }
      }.toSet()
    val files = context.noBackupFilesDir.listFiles() ?: return
    for (file in files) {
      val name = file.name
      if (name.startsWith(PREFIX) && name.removePrefix(PREFIX).substringBefore('.') !in live) file.delete()
    }
  }

  fun of(view: NativiumView?): WindowState = state(view?.windowId ?: MAIN)

  fun discard(context: Context, window: WindowState) {
    states.remove(window.id)
    file(context, window.id).delete()
  }

  fun save(context: Context) {
    for (state in states.values) {
      val file = file(context, state.id)
      val stream = file.startWrite()
      runCatching { stream.write(state.snapshot().toString().toByteArray()) }
        .onSuccess { file.finishWrite(stream) }
        .onFailure { file.failWrite(stream) }
    }
  }
}
