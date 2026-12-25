package dev.nativium

import android.os.Handler
import android.os.Looper
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

private const val TOKEN = "token"

private fun HttpUrl.hub(): HttpUrl {
  val hub = newBuilder().encodedPath("/__nativium").query(null)
  queryParameter(TOKEN)?.let { hub.addQueryParameter(TOKEN, it) }
  return hub.build()
}

@DevApi
public class HubSocket(
  http: OkHttpClient,
  server: HttpUrl,
  private val onMessage: (String) -> Unit,
  private val onDrop: (String) -> Unit,
  private val onOpen: () -> Unit = {},
  private val onInspect: (String) -> Boolean = { false },
) {
  private val main = Handler(Looper.getMainLooper())
  private val pending = ArrayList<String>()
  private var isOpen = false
  private var isClosed = false
  private val socket: WebSocket =
    http.newWebSocket(
      Request.Builder().url(server.hub()).build(),
      object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) =
          onMain {
            synchronized(pending) {
              isOpen = true
              for (text in pending) webSocket.send(text)
              pending.clear()
            }
            onOpen()
          }

        override fun onMessage(webSocket: WebSocket, text: String) {
          if (!onInspect(text)) onMain { onMessage(text) }
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = onMain { drop("closed: $code") }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = onMain { drop(t.toString()) }
      },
    )

  public fun send(text: String) {
    synchronized(pending) { if (isOpen) socket.send(text) else pending.add(text) }
  }

  public fun sendNow(text: String) {
    socket.send(text)
  }

  public fun close() {
    isClosed = true
    socket.cancel()
  }

  private fun drop(reason: String) {
    isClosed = true
    onDrop(reason)
  }

  private fun onMain(body: () -> Unit) {
    main.post { if (!isClosed) body() }
  }

  public companion object {
    public fun withoutToken(server: HttpUrl): HttpUrl = server.newBuilder().removeAllQueryParameters(TOKEN).build()
  }
}
