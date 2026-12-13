package dev.nativium.example

import dev.nativium.specs.ProbeSpec

class Probe(override val label: String) : ProbeSpec() {
  override var hits = 0
    private set

  init {
    live += 1
  }

  override fun hit(): Int {
    hits += 1
    hitsDidChange()
    emitStruck(hits)
    return hits
  }

  override fun close() {}

  override fun onRelease() {
    live -= 1
  }

  companion object {
    var live = 0
  }
}
