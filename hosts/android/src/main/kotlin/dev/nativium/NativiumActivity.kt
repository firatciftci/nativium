package dev.nativium

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray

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

  private val start by lazy {
    metaData?.getString(START_URL)?.takeIf { Uri.parse(it).sameOrigin(Uri.parse(origin)) }
  }
  private val handlers by lazy {
    val list = JSONArray(metaData?.getString(PROTOCOL_HANDLERS) ?: "[]")
    (0 until list.length()).associate { index ->
      list.getJSONObject(index).let { it.getString("protocol") to it.getString("url") }
    }
  }
  internal val isFullscreenApp by lazy { metaData?.getString(DISPLAY) == "fullscreen" }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    NotificationResponses.take(this, intent)
    BackgroundFetches.take(intent)
    if (isFullscreenApp) hideSystemBars()
    Restoration.begin(this, savedInstanceState)
    load(target(intent))
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    Restoration.mark(outState)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    NotificationResponses.take(this, intent)
    BackgroundFetches.take(intent)
    target(intent)?.let(::load)
  }

  internal fun hideSystemBars() {
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    controller.hide(WindowInsetsCompat.Type.systemBars())
  }

  private fun Uri.sameOrigin(other: Uri): Boolean = scheme == other.scheme && host == other.host && port == other.port

  private fun target(intent: Intent?): String? {
    if (intent?.action != Intent.ACTION_VIEW) return null
    val uri = intent.data ?: return null
    val base = Uri.parse(origin)
    if (uri.sameOrigin(base)) return uri.toString()
    val scheme = uri.scheme?.lowercase() ?: return null
    val template = handlers[scheme] ?: return null
    return template.replace("%s", Uri.encode(uri.toString(), "!'()*").orEmpty())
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
    val next = NativiumView(this, origin, base, url ?: start ?: base, FILES)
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
    const val START_URL = "dev.nativium.startURL"
    const val DISPLAY = "dev.nativium.display"
    const val PROTOCOL_HANDLERS = "dev.nativium.protocolHandlers"
    const val RETRY = 1000L
    const val DEFAULT_ORIGIN = "https://localhost"
    const val FILES = "app"
  }
}
