// Generated from sockets.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import androidx.annotation.Keep
import dev.nativium.BlobRef
import dev.nativium.DOMException
import dev.nativium.JSFunction
import dev.nativium.JSONValue
import dev.nativium.NativeModule
import dev.nativium.NativeNode
import dev.nativium.NativeObject
import dev.nativium.NativeReader
import dev.nativium.NativeRecord
import dev.nativium.NativeResult
import dev.nativium.NativeSurface
import dev.nativium.NativeViewInstance
import dev.nativium.NativeWriter
import dev.nativium.nativeEnum
import kotlinx.coroutines.flow.Flow

internal data class SocketOpened(
  val id: Double,
  val protocol: String,
  val extensions: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.id)
    w.string(this.protocol)
    w.string(this.extensions)
  }

  companion object {
    fun read(r: NativeReader): SocketOpened = SocketOpened(id = r.f64(), protocol = r.string(), extensions = r.string())
  }
}

internal data class SocketMessage(
  val id: Double,
  val text: String? = null,
  val data: ByteArray? = null,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.id)
    w.optional(this.text) { x1 -> this.string(x1) }
    w.optional(this.data) { x1 -> this.buffer(x1) }
  }

  companion object {
    fun read(r: NativeReader): SocketMessage = SocketMessage(id = r.f64(), text = r.optional { this.string() }, data = r.optional { this.buffer() })
  }
}

internal data class SocketSent(
  val id: Double,
  val size: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.id)
    w.f64(this.size)
  }

  companion object {
    fun read(r: NativeReader): SocketSent = SocketSent(id = r.f64(), size = r.f64())
  }
}

internal data class SocketRef(
  val id: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.id)
  }

  companion object {
    fun read(r: NativeReader): SocketRef = SocketRef(id = r.f64())
  }
}

internal data class SocketClosed(
  val id: Double,
  val code: Double,
  val reason: String,
  val wasClean: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.id)
    w.f64(this.code)
    w.string(this.reason)
    w.bool(this.wasClean)
  }

  companion object {
    fun read(r: NativeReader): SocketClosed = SocketClosed(id = r.f64(), code = r.f64(), reason = r.string(), wasClean = r.bool())
  }
}

internal enum class SnSocketsObservable {
  Opened,
  Received,
  Sent,
  Failed,
  Closed,
}

internal abstract class SnSocketsSpec : NativeModule("sn.sockets", "1e06d8891040bbb8") {
  abstract fun open(id: Double, url: String, protocols: List<String>)

  abstract fun sendText(id: Double, text: String)

  abstract fun sendBytes(id: Double, data: java.nio.ByteBuffer)

  abstract fun close(id: Double, code: Double?, reason: String)

  open fun observe(member: SnSocketsObservable, active: Boolean) {}

  fun emitOpened(detail: SocketOpened) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(4, w)
  }

  fun emitReceived(detail: SocketMessage) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }

  fun emitSent(detail: SocketSent) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(6, w)
  }

  fun emitFailed(detail: SocketRef) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(7, w)
  }

  fun emitClosed(detail: SocketClosed) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(8, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(DLjava/lang/String;)V", "(DLjava/lang/String;)V", "(DLjava/nio/ByteBuffer;)V", "(DLjava/lang/String;)V", "", "", "", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      4 -> observe(SnSocketsObservable.Opened, active)
      5 -> observe(SnSocketsObservable.Received, active)
      6 -> observe(SnSocketsObservable.Sent, active)
      7 -> observe(SnSocketsObservable.Failed, active)
      8 -> observe(SnSocketsObservable.Closed, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Double, a1: String) {
    val r = nativeReader()
    val a2 = r.array { this.string() }
    open(a0, a1, a2)
  }

  @Keep
  protected fun __sn1(a0: Double, a1: String) {
    sendText(a0, a1)
  }

  @Keep
  protected fun __sn2(a0: Double, a1: java.nio.ByteBuffer) {
    sendBytes(a0, a1)
  }

  @Keep
  protected fun __sn3(a0: Double, a2: String) {
    val r = nativeReader()
    val a1 = r.optional { this.f64() }
    close(a0, a1, a2)
  }
}
