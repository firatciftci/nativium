package dev.nativium.example

import dev.nativium.specs.LabSpec
import dev.nativium.specs.ProbeSpec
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

  private suspend fun elapse(ms: Double) = withContext(NonCancellable) { delay(ms.toLong()) }
}
