package dev.nativium

import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.activity.ComponentActivity
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

public open class NativiumActivity : ComponentActivity() {
  private var view: NativiumView? = null
  private var socket: HubSocket? = null
  private val main = Handler(Looper.getMainLooper())
  private val metaData by lazy {
    packageManager.getApplicationInfo(packageName, PackageManager.GET_META_DATA).metaData
  }
  private val origin by lazy { metaData?.getString(ORIGIN)?.trimEnd('/') ?: DEFAULT_ORIGIN }
  private val server by lazy {
    if (metaData?.getBoolean(DRIVER) == true) intent.getStringExtra("nativiumServer")?.toHttpUrlOrNull() else null
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    NotificationResponses.take(this, intent)
    load(null)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    NotificationResponses.take(this, intent)
  }

  override fun onDestroy() {
    main.removeCallbacksAndMessages(null)
    socket?.close()
    socket = null
    view?.destroy()
    view = null
    super.onDestroy()
  }

  private fun load(url: String?) {
    val base = "$origin/"
    val previous = view
    val next = NativiumView(this, origin, base, url ?: base, FILES)
    next.preferredDark = previous?.preferredDark
    next.preferredFontScale = previous?.preferredFontScale
    previous?.destroy()
    setContentView(next)
    view = next
    next.onReload = { load(next.url) }
    server?.let { hub ->
      socket?.close()
      val connection =
        HubSocket(
          Clients.http(this),
          hub,
          onMessage = next::receive,
          onDrop = { reason ->
            Log.w(TAG, "the hub at $hub is unreachable ($reason)")
            main.postDelayed({ load(next.url) }, RETRY)
          },
        )
      socket = connection
      next.onSend = connection::send
    }
    next.run()
  }

  private companion object {
    const val TAG = "Nativium"
    const val ORIGIN = "dev.nativium.origin"
    const val DRIVER = "dev.nativium.driver"
    const val RETRY = 1000L
    const val DEFAULT_ORIGIN = "https://localhost"
    const val FILES = "app"
  }
}
