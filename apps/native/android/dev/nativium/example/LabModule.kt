package dev.nativium.example

import android.media.AudioAttributes
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import dev.nativium.DOMException
import dev.nativium.JSFunction
import java.nio.ByteBuffer
import kotlin.concurrent.thread
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.withContext

private class StayExit : RuntimeException()

class LabModule : LabSpec() {
  private val order = ++made
  private var took = 0.0

  override fun spawn(label: String): ProbeSpec = Probe(label)

  override fun weigh(probes: List<ProbeSpec>): Int = probes.sumOf { it.hits }

  override suspend fun finish(label: String, ms: Double): String {
    elapse(ms)
    return label
  }

  override fun trickle(label: String, ms: Double): Flow<String> =
    flow {
      while (true) {
        elapse(ms)
        emit(label)
      }
    }

  override suspend fun keep(name: String, text: String, ms: Double) {
    if (ms == 0.0) save(name, text)
    else Handler(Looper.getMainLooper()).postDelayed({ save(name, text) }, ms.toLong())
  }

  override fun kept(name: String): String = saved().getString(name, null) ?: ""

  override fun stay(ms: Double) {
    val main = Handler(Looper.getMainLooper())
    val end = SystemClock.uptimeMillis() + ms.toLong()
    fun look() {
      if (made > order || SystemClock.uptimeMillis() > end) main.postDelayed({ throw StayExit() }, 1000)
      else main.postDelayed(::look, 100)
    }
    look()
    try {
      Looper.loop()
    } catch (_: StayExit) {}
  }

  override fun isTransient(): Boolean =
    context.getSystemService(AudioManager::class.java).activePlaybackConfigurations.any {
      it.audioAttributes.usage == AudioAttributes.USAGE_ASSISTANCE_SONIFICATION
    }

  override fun ask(label: String, values: List<Double>, data: ByteBuffer): Asked {
    val before = sum(data)
    val answer = emitAsked(label) ?: "nobody"
    return Asked(label, answer, values.sum(), before, sum(data))
  }

  override fun relay(label: String, reply: JSFunction<String, String>): String = reply.callSync(label)

  override fun refuse(reason: String): Unit = throw DOMException.notAllowed(reason)

  override fun overtake() {
    thread { emitNoted("1") }.join()
    emitNoted("2")
    thread { emitNoted("3") }.join()
    emitAsked("4")
  }

  override fun interrupt() {
    Handler(Looper.getMainLooper()).post { emitInterrupted() }
  }

  override fun burst() {
    Handler(Looper.getMainLooper()).post {
      val start = SystemClock.elapsedRealtimeNanos()
      emitNoted("first")
      for (level in 1..3) nativeLatest { emitMeasured(level) }
      emitNoted("last")
      took = (SystemClock.elapsedRealtimeNanos() - start) / 1e6
      emitInterrupted()
    }
  }

  override fun held(): Double = took

  private fun saved() = context.getSharedPreferences("lab", 0)

  private fun save(name: String, text: String) = saved().edit().putString(name, text).apply()

  private fun sum(data: ByteBuffer): Int = (0 until data.limit()).sumOf { data.get(it).toInt() and 0xFF }

  private suspend fun elapse(ms: Double) = withContext(NonCancellable) { delay(ms.toLong()) }

  private companion object {
    var made = 0
  }
}
