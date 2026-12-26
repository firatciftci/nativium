package dev.nativium

import androidx.annotation.Keep
import java.nio.ByteBuffer
import kotlinx.coroutines.Dispatchers

internal class WorkerNatives(view: NativiumView, private val link: Long) : NativeSink {
  private val modules = NativeModules(view, this, Dispatchers.Default, isWorker = true)
  private val home = Thread.currentThread()
  private var isClosed = false

  @Keep
  fun nativeBind(name: String, hash: String): Int = modules.bind(name, hash)

  @Keep
  fun nativeModuleOf(name: String): NativeModule? = modules.moduleOf(name)

  @Keep
  fun nativeSignaturesOf(name: String): Array<String> = modules.moduleOf(name)?.nativeSignatures ?: emptyArray()

  @Keep
  fun nativeScratch(buffer: ByteBuffer) {
    modules.scratch = buffer
  }

  @Keep
  fun nativeErrorName(error: Throwable): String = DOMException.nameOf(error)

  @Keep
  fun nativeErrorMessage(error: Throwable): String = DOMException.messageOf(error)

  @Keep
  fun nativeControl(target: Double, op: Int): Double = modules.control(target, op)

  @Keep
  fun release() = modules.release()

  @Keep
  fun close() {
    synchronized(this) { isClosed = true }
    modules.close()
  }

  override fun settleSpec(call: Double, ok: Boolean, result: NativeResult?, name: String, message: String) =
    deliver(false, call, if (ok) 0 else 2, result, name, message)

  override fun streamSpec(stream: Double, state: Int, result: NativeResult?, name: String, message: String) =
    deliver(true, stream, state, result, name, message)

  override fun emitSpec(base: Int, slot: Int, data: ByteArray?, target: Double): ByteArray? =
    if (Thread.currentThread() === home) emit(base + slot, data) else synchronized(this) { emit(base + slot, data) }

  private fun emit(id: Int, data: ByteArray?): ByteArray? = if (isClosed) null else nativeEmit(link, id, data)

  override fun postSpec(base: Int, slot: Int, data: ByteArray?, target: Double, latest: String?) {
    emitSpec(base, slot, data, target)
  }

  override fun delivered(body: () -> Unit) = body()

  override fun invokeSpec(id: Double, data: ByteArray?): ByteArray? = null

  override fun releaseSpec(id: Double) = Unit

  private fun deliver(isStream: Boolean, target: Double, state: Int, result: NativeResult?, name: String, message: String) {
    val (kind, number) =
      when (result) {
        null, NativeResult.Void -> 0 to 0.0
        is NativeResult.Number -> 1 to result.value
        is NativeResult.Bool -> 2 to if (result.value) 1.0 else 0.0
        is NativeResult.Text -> 3 to 0.0
        is NativeResult.Bytes -> 4 to 0.0
      }
    val text = if (state == 2) name else (result as? NativeResult.Text)?.value ?: ""
    synchronized(this) {
      if (!isClosed) {
        nativeDeliver(
          link, isStream, target, state, kind, number, text.encodeToByteArray(), message.encodeToByteArray(),
          (result as? NativeResult.Bytes)?.value,
        )
      }
    }
  }

  private external fun nativeDeliver(
    link: Long,
    isStream: Boolean,
    target: Double,
    state: Int,
    kind: Int,
    number: Double,
    text: ByteArray,
    message: ByteArray,
    data: ByteArray?,
  )

  private external fun nativeEmit(link: Long, id: Int, data: ByteArray?): ByteArray?
}
