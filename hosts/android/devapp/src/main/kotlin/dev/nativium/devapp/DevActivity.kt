package dev.nativium.devapp

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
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
  private lateinit var server: HttpUrl
  private val sockets = HashMap<NativiumView, HubSocket>()
  private val prerenders = Prerenders(this, ::create, ::boot, ::discard, ::load)
  private var generation = 0
  private var failures = 0

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    server = serverOf(intent) ?: remembered() ?: "http://localhost:5173".toHttpUrl()
    remember(server)
    DeviceName.take(intent)
    load(null)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (AuthSessions.take(intent)) return
    val next = serverOf(intent) ?: return
    DeviceName.take(intent)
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

  private fun remembered(): HttpUrl? = getPreferences(MODE_PRIVATE).getString(SERVER_KEY, null)?.toHttpUrlOrNull()

  private fun remember(url: HttpUrl) {
    getPreferences(MODE_PRIVATE).edit().putString(SERVER_KEY, url.toString()).apply()
  }

  override fun onPause() {
    super.onPause()
    AuthSessions.paused()
  }

  override fun onResume() {
    super.onResume()
    AuthSessions.resumed()
  }

  override fun onDestroy() {
    generation++
    main.removeCallbacksAndMessages(null)
    prerenders.cancelAll()
    prerenders.active?.let(::discard)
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
    val target = url ?: prerenders.active?.url ?: server.toString()
    fetch { source, reason ->
      onMain(current) { if (source == null) retry(reason) else start(target, source) }
    }
  }

  private fun create(url: String): NativiumView {
    val current = generation
    val previous = prerenders.active
    val origin = "${server.scheme}://${server.host}:${server.port}"
    val next = NativiumView(this, origin, "$origin/", url)
    next.preferredDark = previous?.preferredDark
    next.preferredFontScale = previous?.preferredFontScale
    val connection =
      HubSocket(
        http,
        server,
        onMessage = next::receive,
        onDrop = { reason -> onMain(current) { if (next === prerenders.active) retry(reason) } },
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

  private fun retry(reason: String) {
    val delay = (BACKOFF shl failures.coerceAtMost(4)).coerceAtMost(MAX_BACKOFF)
    failures++
    Log.w(TAG, "the dev server at $server is unreachable ($reason); retrying in $delay ms")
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
    const val SERVER_KEY = "nativiumServer"
  }
}
