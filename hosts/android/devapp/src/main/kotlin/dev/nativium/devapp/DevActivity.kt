package dev.nativium.devapp

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.activity.ComponentActivity
import dev.nativium.Clients
import dev.nativium.DevApi
import dev.nativium.HubSocket
import dev.nativium.NativiumView
import java.io.IOException
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import okhttp3.Response

@OptIn(DevApi::class)
class DevActivity : ComponentActivity() {
  private val main = Handler(Looper.getMainLooper())
  private val http by lazy { Clients.http(this) }
  private lateinit var server: HttpUrl
  private var view: NativiumView? = null
  private var socket: HubSocket? = null
  private var generation = 0
  private var failures = 0

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    server = (intent.getStringExtra("nativiumServer") ?: "http://localhost:5173").toHttpUrl()
    load()
  }

  override fun onDestroy() {
    generation++
    main.removeCallbacksAndMessages(null)
    socket?.close()
    view?.destroy()
    super.onDestroy()
  }

  private fun load() {
    val current = ++generation
    main.removeCallbacksAndMessages(null)
    socket?.close()
    socket = null
    val request = Request.Builder().url(server.resolve(CLIENT_PATH)!!).build()
    http.newCall(request).enqueue(
      object : Callback {
        override fun onFailure(call: Call, e: IOException) = onMain(current) { retry(e.toString()) }

        override fun onResponse(call: Call, response: Response) {
          val source = response.use { if (it.isSuccessful) it.body.string() else null }
          onMain(current) { if (source == null) retry("the dev client returned ${response.code}") else start(current, source) }
        }
      },
    )
  }

  private fun start(current: Int, source: String) {
    val previous = view
    val origin = "${server.scheme}://${server.host}:${server.port}"
    val next = NativiumView(this, origin, "$origin/", previous?.url ?: server.toString())
    next.preferredDark = previous?.preferredDark
    next.preferredFontScale = previous?.preferredFontScale
    previous?.destroy()
    setContentView(next)
    view = next
    val connection =
      HubSocket(
        http,
        server,
        onMessage = next::receive,
        onDrop = { reason -> onMain(current) { retry(reason) } },
        onOpen = { failures = 0 },
      )
    socket = connection
    next.onSend = connection::send
    next.onReload = ::load
    next.evaluate(source, server.resolve(CLIENT_PATH).toString())
  }

  private fun retry(reason: String) {
    val delay = (BACKOFF shl failures.coerceAtMost(4)).coerceAtMost(MAX_BACKOFF)
    failures++
    Log.w(TAG, "the dev server at $server is unreachable ($reason); retrying in $delay ms")
    socket?.close()
    socket = null
    generation++
    main.postDelayed(::load, delay)
  }

  private fun onMain(current: Int, body: () -> Unit) {
    main.post { if (current == generation) body() }
  }

  private companion object {
    const val TAG = "Nativium"
    const val CLIENT_PATH = "/__nativium/client.js"
    const val BACKOFF = 250L
    const val MAX_BACKOFF = 4000L
  }
}
