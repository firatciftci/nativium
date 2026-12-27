package dev.nativium

import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ShortcutManager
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
  private val sockets = HashMap<NativiumView, HubSocket>()
  private val prerenders = Prerenders(this, ::create, NativiumView::run, ::discard, ::load)
  private val main = Handler(Looper.getMainLooper())
  private val metaData by lazy {
    packageManager.getApplicationInfo(packageName, PackageManager.GET_META_DATA).metaData
  }
  private val origin by lazy { appOrigin(this) }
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
  private val launchConfig by lazy { LaunchConfig(metaData) }
  private lateinit var windowState: WindowState

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    NotificationResponses.take(this, intent)
    BackgroundFetches.take(intent)
    if (isFullscreenApp) hideSystemBars()
    windowState = Restoration.begin(this, savedInstanceState != null)
    Launches.begin(this, savedInstanceState != null)
    if (metaData?.getBoolean(DRIVER) == true) DeviceName.take(intent)
    if (savedInstanceState != null) {
      load(target(intent))
      return
    }
    val isRepeated = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    val launch = (if (isRepeated) null else launchOf(intent)) ?: PendingLaunch(start ?: "$origin/")
    windowState.queue(launch)
    load(launch.url)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (AuthSessions.take(this, intent)) return
    NotificationResponses.take(this, intent)
    BackgroundFetches.take(intent)
    val launch = launchOf(intent) ?: return
    if (launchConfig.isFocusExisting && prerenders.active != null) {
      windowState.focus(launch)
      return
    }
    windowState.queue(launch)
    follow(launch.url)
  }

  private fun follow(url: String) {
    val page = prerenders.active
    if (page == null) load(url) else page.leave { load(url) }
  }

  private fun launchOf(intent: Intent): PendingLaunch? =
    launchConfig.shared(intent) ?: launchConfig.opened(this, intent) ?: target(intent)?.let { PendingLaunch(it, isLink = !isShortcut(it)) }

  private fun isShortcut(url: String): Boolean =
    getSystemService(ShortcutManager::class.java)?.manifestShortcuts.orEmpty().any { it.intent?.dataString == url }

  override fun onPause() {
    super.onPause()
    AuthSessions.paused(this)
  }

  override fun onResume() {
    super.onResume()
    AuthSessions.resumed(this)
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
    prerenders.cancelAll()
    prerenders.active?.let(::discard)
    prerenders.active = null
    if (isFinishing) Restoration.discard(this, windowState)
    super.onDestroy()
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    prerenders.cancelAll()
  }

  private fun create(url: String): NativiumView {
    val previous = prerenders.active
    val next = NativiumView(this, origin, "$origin/", url, FILES, windowState.id)
    next.preferredDark = previous?.preferredDark
    next.preferredFontScale = previous?.preferredFontScale
    server?.let { hub ->
      val connection =
        HubSocket(
          Clients.http(this),
          hub,
          onMessage = next::receive,
          onInspect = next::inspect,
          onDrop = { reason ->
            Log.w(TAG, "the hub at ${HubSocket.withoutToken(hub)} is unreachable ($reason)")
            main.postDelayed({ if (next === prerenders.active) load(next.url) }, RETRY)
          },
        )
      sockets[next] = connection
      next.onSend = connection::send
      next.onInspected = connection::sendNow
    }
    return next
  }

  private fun discard(view: NativiumView) {
    sockets.remove(view)?.close()
    view.destroy()
  }

  private fun load(url: String?) {
    prerenders.cancelAll()
    val previous = prerenders.active
    val next = create(url ?: start ?: "$origin/")
    previous?.let(::discard)
    setContentView(next)
    prerenders.active = next
    prerenders.attach(next)
    next.run()
  }

  private companion object {
    const val TAG = "Nativium"
    const val DRIVER = "dev.nativium.driver"
    const val START_URL = "dev.nativium.startURL"
    const val DISPLAY = "dev.nativium.display"
    const val PROTOCOL_HANDLERS = "dev.nativium.protocolHandlers"
    const val RETRY = 1000L
    const val FILES = "app"
  }
}
