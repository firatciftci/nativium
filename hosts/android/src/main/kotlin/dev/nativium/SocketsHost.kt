package dev.nativium

import android.os.Handler
import android.os.Looper
import dev.nativium.specs.SnSocketsSpec
import dev.nativium.specs.SocketClosed
import dev.nativium.specs.SocketMessage
import dev.nativium.specs.SocketOpened
import dev.nativium.specs.SocketRef
import dev.nativium.specs.SocketSent
import java.nio.ByteBuffer
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString

internal class SocketsHost : SnSocketsSpec() {
  private val main = Handler(Looper.getMainLooper())
  private val sockets = HashMap<Double, WebSocket>()

  override fun open(id: Double, url: String, protocols: List<String>) {
    val client = nativeView?.http ?: return
    val request =
      try {
        val builder = Request.Builder().url(url)
        if (protocols.isNotEmpty()) builder.header("Sec-WebSocket-Protocol", protocols.joinToString(", "))
        builder.build()
      } catch (_: IllegalArgumentException) {
        emitFailed(SocketRef(id))
        emitClosed(SocketClosed(id, 1006.0, "", false))
        return
      }
    sockets[id] = client.newWebSocket(request, listener(id))
  }

  override fun sendText(id: Double, text: String) {
    val socket = sockets[id] ?: return
    socket.send(text)
    sent(id, text.toByteArray().size)
  }

  override fun sendBytes(id: Double, data: ByteBuffer) {
    val socket = sockets[id] ?: return
    val bytes = ByteArray(data.remaining()).also { data.get(it) }
    socket.send(bytes.toByteString())
    sent(id, bytes.size)
  }

  override fun close(id: Double, code: Double?, reason: String) {
    sockets[id]?.close(code?.toInt() ?: 1000, reason)
  }

  override fun detach() {
    for (socket in sockets.values) socket.cancel()
    sockets.clear()
  }

  private fun sent(id: Double, size: Int) {
    main.post { emitSent(SocketSent(id, size.toDouble())) }
  }

  private fun listener(id: Double) =
    object : WebSocketListener() {
      private fun post(action: () -> Unit) = main.post { if (sockets.containsKey(id)) action() }

      override fun onOpen(webSocket: WebSocket, response: Response) {
        val protocol = response.header("Sec-WebSocket-Protocol") ?: ""
        val extensions = response.header("Sec-WebSocket-Extensions") ?: ""
        post { emitOpened(SocketOpened(id, protocol, extensions)) }
      }

      override fun onMessage(webSocket: WebSocket, text: String) {
        post { emitReceived(SocketMessage(id, text = text)) }
      }

      override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
        val data = bytes.toByteArray()
        post { emitReceived(SocketMessage(id, data = data)) }
      }

      override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        webSocket.close(code, reason)
      }

      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
        post {
          sockets.remove(id)
          emitClosed(SocketClosed(id, code.toDouble(), reason, true))
        }
      }

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        post {
          sockets.remove(id)
          emitFailed(SocketRef(id))
          emitClosed(SocketClosed(id, 1006.0, "", false))
        }
      }
    }
}
