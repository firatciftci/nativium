package dev.nativium

import dev.nativium.specs.SnStorageSpec
import dev.nativium.specs.StoreEstimate
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONObject

internal class StorageHost : SnStorageSpec() {
  override fun session(origin: String): Map<String, String> = sessions[origin]?.toMap() ?: emptyMap()

  override fun setSession(origin: String, key: String, value: String?) {
    val items = sessions.getOrPut(origin) { HashMap() }
    if (value == null) items.remove(key) else items[key] = value
    version++
  }

  override fun clearSession(origin: String) {
    sessions.remove(origin)
    version++
  }

  override fun sessionVersion(origin: String): Double = version

  override suspend fun read(origin: String, ranges: ByteArray, limit: Double?, isReverse: Boolean): ByteArray {
    val data = store()
    return suspendCancellableCoroutine { continuation ->
      data.read(ranges, limit?.toInt(), isReverse) { bytes, failure ->
        if (failure != null) continuation.resumeWithException(error(failure)) else continuation.resume(bytes ?: ByteArray(0))
      }
    }
  }

  override suspend fun write(origin: String, ops: ByteArray) {
    val data = store()
    suspendCancellableCoroutine { continuation ->
      data.write(ops) { failure ->
        if (failure != null) continuation.resumeWithException(error(failure)) else continuation.resume(Unit)
      }
    }
  }

  override fun estimate(origin: String): StoreEstimate {
    val estimate = store().estimate()
    return StoreEstimate(estimate.optDouble("usage", 0.0), estimate.optDouble("quota", 0.0))
  }

  private fun store(): DataStore = nativeView?.data ?: throw DOMException.invalidState("no app is running")

  private fun error(failure: DataStore.Failure): DOMException =
    if (failure.isQuota) DOMException.quotaExceeded(failure.message ?: "") else DOMException.unknown(failure.message ?: "")

  companion object {
    private val sessions = HashMap<String, HashMap<String, String>>()
    private var version = 0.0

    fun snapshot(): JSONObject = JSONObject(sessions.mapValues { (_, items) -> JSONObject(items.toMap()) })

    fun restore(saved: JSONObject) {
      sessions.clear()
      for (origin in saved.keys()) {
        val items = saved.getJSONObject(origin)
        sessions[origin] = items.keys().asSequence().associateWithTo(HashMap()) { items.getString(it) }
      }
    }
  }
}
