package dev.nativium

internal object Halves {
  init {
    NativeHost.load()
  }

  private val isOn = isChecked()

  fun requireUi() {
    if (!isOn || !isJavaScript()) return
    val caller = Throwable().stackTrace.first { it.className != Halves::class.java.name && !it.methodName.startsWith("getView") }
    refuse("${caller.className.substringAfterLast('.')}.${caller.methodName} used a view from JavaScript's half")
  }

  fun toJs(body: () -> Unit) = if (isOn) runAsJavaScript(body) else body()

  private external fun isChecked(): Boolean

  private external fun isJavaScript(): Boolean

  private external fun refuse(message: String)

  private external fun runAsJavaScript(body: Runnable)
}
