package dev.nativium.devapp

import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.ViewGroup
import android.widget.LinearLayout
import androidx.activity.ComponentActivity
import dev.nativium.AuthSessions
import dev.nativium.Clients
import dev.nativium.DevApi
import dev.nativium.DeviceName
import dev.nativium.HubSocket
import dev.nativium.NativiumView
import dev.nativium.Prerenders
import java.io.IOException
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import okhttp3.Response

@OptIn(DevApi::class)
class DevActivity : ComponentActivity() {
  private val main = Handler(Looper.getMainLooper())
  private val http by lazy { Clients.http(this) }
  private val saved by lazy { getSharedPreferences("DevActivity", MODE_PRIVATE) }
  private lateinit var server: HttpUrl
  private val sockets = HashMap<NativiumView, HubSocket>()
  private val prerenders = Prerenders(this, ::create, ::boot, ::discard, ::load)
  private var generation = 0
  private var failures = 0
  private var windows = 1
  private var question: AlertDialog? = null
  private val panes = ArrayList<NativiumView>()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val asked = if (savedInstanceState == null) serverOf(intent) else null
    val isAllowed = asked != null && isAllowed(asked, intent)
    server = asked?.takeIf { isAllowed }?.also(::remember) ?: remembered() ?: "http://localhost:5173".toHttpUrl()
    DeviceName.take(intent)
    windows = intent.getIntExtra(WINDOWS_KEY, 1)
    load(null)
    if (asked != null && !isAllowed) ask(asked)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (AuthSessions.take(this, intent)) return
    val next = serverOf(intent) ?: return
    if (!isAllowed(next, intent)) return ask(next)
    DeviceName.take(intent)
    connect(next)
  }

  private fun isAllowed(url: HttpUrl, intent: Intent): Boolean =
    intent.component?.className == LAUNCH || url.toString() in known()

  private fun ask(url: HttpUrl) {
    question?.dismiss()
    question =
      AlertDialog.Builder(this)
        .setTitle(R.string.connect_title)
        .setMessage(getString(R.string.connect_message, originOf(url)))
        .setNegativeButton(android.R.string.cancel, null)
        .setPositiveButton(R.string.connect) { _, _ -> connect(url) }
        .show()
  }

  private fun connect(next: HttpUrl) {
    server = next
    remember(next)
    prerenders.active?.let(::discard)
    prerenders.active = null
    failures = 0
    load(null)
  }

  private fun serverOf(intent: Intent): HttpUrl? {
    val link = intent.data?.takeIf { it.scheme == "nativium-dev" && it.host == "connect" }
    val value = link?.getQueryParameter("url") ?: intent.getStringExtra("nativiumServer")
    return value?.toHttpUrlOrNull()?.takeIf { it.scheme == "http" || it.scheme == "https" }
  }

  private fun originOf(url: HttpUrl): String =
    HttpUrl.Builder().scheme(url.scheme).host(url.host).port(url.port).build().toString().removeSuffix("/")

  private fun remembered(): HttpUrl? = saved.getString(SERVER_KEY, null)?.toHttpUrlOrNull()

  private fun known(): Set<String> = saved.getStringSet(KNOWN_KEY, null).orEmpty()

  private fun remember(url: HttpUrl) {
    val name = url.toString()
    saved.edit().putString(SERVER_KEY, name).putStringSet(KNOWN_KEY, known() + name).apply()
  }

  override fun onPause() {
    super.onPause()
    AuthSessions.paused(this)
  }

  override fun onResume() {
    super.onResume()
    AuthSessions.resumed(this)
  }

  override fun onDestroy() {
    generation++
    question?.dismiss()
    main.removeCallbacksAndMessages(null)
    prerenders.cancelAll()
    prerenders.active?.let(::discard)
    panes.forEach(::discard)
    super.onDestroy()
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    prerenders.cancelAll()
  }

  private fun fetch(done: (String?, String) -> Unit) {
    val request = Request.Builder().url(server.resolve(CLIENT_PATH)!!).build()
    http.newCall(request).enqueue(
      object : Callback {
        override fun onFailure(call: Call, e: IOException) = done(null, e.toString())

        override fun onResponse(call: Call, response: Response) {
          val source = response.use { if (it.isSuccessful) it.body.string() else null }
          done(source, "the dev client returned ${response.code}")
        }
      },
    )
  }

  private fun load(url: String?) {
    val current = ++generation
    main.removeCallbacksAndMessages(null)
    prerenders.cancelAll()
    val target = url ?: prerenders.active?.url ?: HubSocket.withoutToken(server).toString()
    fetch { source, reason ->
      onMain(current) {
        when {
          source == null -> retry(reason)
          windows > 1 -> split(target, source)
          else -> start(target, source)
        }
      }
    }
  }

  private fun create(url: String, window: String = "main"): NativiumView {
    val current = generation
    val previous = prerenders.active
    val origin = originOf(server)
    val next = NativiumView(this, origin, "$origin/", url, null, window)
    next.preferredDark = previous?.preferredDark
    next.preferredFontScale = previous?.preferredFontScale
    val connection =
      HubSocket(
        http,
        server,
        onMessage = next::receive,
        onDrop = { reason -> onMain(current) { if (next === prerenders.active || next in panes) retry(reason) } },
        onOpen = { failures = 0 },
        onInspect = next::inspect,
      )
    sockets[next] = connection
    next.onSend = connection::send
    next.onInspected = connection::sendNow
    return next
  }

  private fun discard(view: NativiumView) {
    sockets.remove(view)?.close()
    view.destroy()
  }

  private fun boot(view: NativiumView) {
    fetch { source, _ ->
      main.post { if (source != null && sockets.containsKey(view)) view.evaluate(source, server.resolve(CLIENT_PATH).toString()) }
    }
  }

  private fun start(url: String, source: String) {
    val previous = prerenders.active
    val next = create(url)
    previous?.let(::discard)
    setContentView(next)
    prerenders.active = next
    prerenders.attach(next)
    next.evaluate(source, server.resolve(CLIENT_PATH).toString())
  }

  private fun split(url: String, source: String) {
    panes.forEach(::discard)
    panes.clear()
    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
    for (index in 1..windows) {
      val pane = create(url, index.toString())
      panes.add(pane)
      row.addView(pane, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
    }
    setContentView(row)
    for (pane in panes) pane.evaluate(source, server.resolve(CLIENT_PATH).toString())
  }

  private fun retry(reason: String) {
    val delay = (BACKOFF shl failures.coerceAtMost(4)).coerceAtMost(MAX_BACKOFF)
    failures++
    Log.w(TAG, "the dev server at ${HubSocket.withoutToken(server)} is unreachable ($reason); retrying in $delay ms")
    generation++
    main.postDelayed({ load(null) }, delay)
  }

  private fun onMain(current: Int, body: () -> Unit) {
    main.post { if (current == generation) body() }
  }

  private companion object {
    const val TAG = "Nativium"
    const val CLIENT_PATH = "/__nativium/client.js"
    const val BACKOFF = 250L
    const val MAX_BACKOFF = 4000L
    const val LAUNCH = "dev.nativium.devapp.DevLaunch"
    const val SERVER_KEY = "nativiumServer"
    const val KNOWN_KEY = "nativiumServers"
    const val WINDOWS_KEY = "nativiumWindows"
  }
}
