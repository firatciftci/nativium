package dev.nativium

import dev.nativium.specs.SnStorageSpec
import dev.nativium.specs.StoreEstimate
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine

internal class StorageHost : SnStorageSpec() {
  override val launchesOn = Dispatchers.Unconfined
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

  override suspend fun write(origin: String, ops: ByteArray, isStrict: Boolean) {
    val data = store()
    suspendCancellableCoroutine { continuation ->
      data.write(ops, isStrict) { failure ->
        if (failure != null) continuation.resumeWithException(error(failure)) else continuation.resume(Unit)
      }
    }
  }

  override fun estimate(origin: String): StoreEstimate {
    val estimate = store().estimate()
    return StoreEstimate(estimate.optDouble("usage", 0.0), estimate.optDouble("quota", 0.0))
  }

  private fun store(): DataStore = nativePage?.data ?: throw DOMException.invalidState("no app is running")

  private fun error(failure: DataStore.Failure): DOMException =
    if (failure.isQuota) DOMException.quotaExceeded(failure.message ?: "") else DOMException.unknown(failure.message ?: "")
}
