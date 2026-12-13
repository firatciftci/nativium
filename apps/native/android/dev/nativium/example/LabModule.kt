package dev.nativium.example

import dev.nativium.specs.LabSpec
import dev.nativium.specs.ProbeSpec

class LabModule : LabSpec() {
  override fun spawn(label: String): ProbeSpec = Probe(label)

  override fun weigh(probes: List<ProbeSpec>): Int = probes.sumOf { it.hits }
}
