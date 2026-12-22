package dev.nativium.example

import android.os.Handler
import android.os.Looper
import java.nio.ByteBuffer
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.withContext

class LabModule : LabSpec() {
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

  override fun interrupt() {
    Handler(Looper.getMainLooper()).post { emitInterrupted() }
  }

  private fun sum(data: ByteBuffer): Int = (0 until data.limit()).sumOf { data.get(it).toInt() and 0xFF }

  private suspend fun elapse(ms: Double) = withContext(NonCancellable) { delay(ms.toLong()) }
}
