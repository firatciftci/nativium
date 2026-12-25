package dev.nativium

import android.os.Handler
import android.os.Looper
import android.os.Process
import java.util.concurrent.CompletableFuture

internal object Halves {
  init {
    NativeHost.load()
  }

  private val isChecked = isChecked()
  val hasThread = hasThread()
  private val ui = Handler.createAsync(Looper.getMainLooper())
  private val drain = Runnable(::drainUi)
  val looper: Looper by lazy { if (hasThread) start() else Looper.getMainLooper() }
  val isOnJavaScriptThread: Boolean
    get() = hasThread && looper.isCurrentThread

  private fun start(): Looper {
    val started = CompletableFuture<Looper>()
    Thread(
      null,
      {
        Process.setThreadPriority(Process.THREAD_PRIORITY_DISPLAY)
        Looper.prepare()
        own()
        started.complete(Looper.myLooper()!!)
        Looper.loop()
      },
      "nativium.js",
      STACK,
    ).start()
    return started.get()
  }

  fun requireUi() {
    if (!isChecked || isUi()) return
    val caller = Throwable().stackTrace.first { it.className != Halves::class.java.name && !it.methodName.startsWith("getView") }
    refuse("${caller.className.substringAfterLast('.')}.${caller.methodName} used a view from JavaScript's half")
  }

  fun requireJs() {
    if (!isChecked || isJs()) return
    val caller = Throwable().stackTrace.first { it.className != Halves::class.java.name }
    refuse("${caller.className.substringAfterLast('.')}.${caller.methodName} changed JavaScript's state from the UI thread's half")
  }

  fun afterEvents(body: () -> Unit) = if (hasThread) runAfterEvents(body) else body()

  fun toJs(body: () -> Unit) = if (isChecked || hasThread) runAsJavaScript(body) else body()

  fun wakeUi() {
    ui.post(drain)
  }

  fun crash(error: Throwable) {
    Handler(Looper.myLooper()!!).post { throw error }
  }

  private external fun isChecked(): Boolean

  private external fun hasThread(): Boolean

  private external fun isUi(): Boolean

  private external fun isJs(): Boolean

  private external fun own()

  private external fun drainUi()

  private external fun refuse(message: String)

  private external fun runAsJavaScript(body: Runnable)

  private external fun runAfterEvents(body: Runnable)

  private const val STACK = 8L shl 20
}
