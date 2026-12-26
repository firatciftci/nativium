package dev.nativium

import dev.nativium.specs.SnStorageSpec
import dev.nativium.specs.StoreEstimate
import java.nio.ByteBuffer
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.future.await
import kotlinx.coroutines.suspendCancellableCoroutine

internal class StorageHost : SnStorageSpec() {
  override val launchesOn = Dispatchers.Unconfined
  private val writes = ConcurrentHashMap<Double, CompletableFuture<Unit>>()
  private var last = 0.0
  private val window: WindowState
    get() = Restoration.of(nativePage)

  override fun session(origin: String): Map<String, String> = window.sessions[origin]?.toMap() ?: emptyMap()

  override fun setSession(origin: String, key: String, value: String?) {
    val window = window
    val items = window.sessions.getOrPut(origin) { HashMap() }
    if (value == null) items.remove(key) else items[key] = value
    window.version++
  }

  override fun clearSession(origin: String) {
    val window = window
    window.sessions.remove(origin)
    window.version++
  }

  override fun sessionVersion(origin: String): Double = window.version

  override suspend fun read(origin: String, ranges: ByteArray, limit: Double?, isReverse: Boolean): ByteArray {
    val data = store()
    return suspendCancellableCoroutine { continuation ->
      data.read(ranges, limit?.toInt(), isReverse) { bytes, failure ->
        if (failure != null) continuation.resumeWithException(error(failure)) else continuation.resume(bytes ?: ByteArray(0))
      }
    }
  }

  override fun readNow(origin: String, ranges: ByteBuffer, limit: Double?, isReverse: Boolean): ByteArray {
    val answer = CompletableFuture<ByteArray>()
    val wire = ByteArray(ranges.remaining()).also(ranges::get)
    store().read(wire, limit?.toInt(), isReverse) { bytes, failure ->
      if (failure != null) answer.completeExceptionally(error(failure)) else answer.complete(bytes ?: ByteArray(0))
    }
    return result(answer)
  }

  override fun write(origin: String, ops: ByteBuffer, isStrict: Boolean): Double {
    val written = CompletableFuture<Unit>()
    store().write(ByteArray(ops.remaining()).also(ops::get), isStrict) { failure ->
      if (failure != null) written.completeExceptionally(error(failure)) else written.complete(Unit)
    }
    last += 1
    writes[last] = written
    return last
  }

  override suspend fun written(id: Double) {
    writes[id]?.await()
    writes.remove(id)
  }

  override fun writtenNow(id: Double) {
    writes.remove(id)?.let(::result)
  }

  private fun <T> result(answer: CompletableFuture<T>): T =
    try {
      answer.get()
    } catch (failure: ExecutionException) {
      throw failure.cause ?: failure
    }

  override fun estimate(origin: String): StoreEstimate {
    val estimate = store().estimate()
    return StoreEstimate(estimate.optDouble("usage", 0.0), estimate.optDouble("quota", 0.0))
  }

  private fun store(): DataStore = nativePage?.data ?: throw DOMException.invalidState("no app is running")

  private fun error(failure: DataStore.Failure): DOMException =
    if (failure.isQuota) DOMException.quotaExceeded(failure.message ?: "") else DOMException.unknown(failure.message ?: "")
}
