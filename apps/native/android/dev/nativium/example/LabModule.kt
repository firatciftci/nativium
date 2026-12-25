package dev.nativium.example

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

class LabModule : LabSpec() {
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

  private fun sum(data: ByteBuffer): Int = (0 until data.limit()).sumOf { data.get(it).toInt() and 0xFF }

  private suspend fun elapse(ms: Double) = withContext(NonCancellable) { delay(ms.toLong()) }
}
