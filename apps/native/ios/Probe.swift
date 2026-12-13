import Nativium

final class Probe: NativeObject, ProbeSpec {
  nonisolated(unsafe) static var live = 0
  let label: String
  private(set) var hits = 0

  init(label: String) {
    self.label = label
    super.init()
    Probe.live += 1
  }

  deinit {
    Probe.live -= 1
  }

  func hit() -> Int {
    hits += 1
    hitsDidChange()
    emitStruck(hits)
    return hits
  }

  func close() {}
}
