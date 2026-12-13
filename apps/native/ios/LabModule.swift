import Nativium

final class LabModule: LabSpec {
  func spawn(label: String) -> Probe {
    Probe(label: label)
  }

  func weigh(probes: [Probe]) -> Int {
    probes.reduce(0) { $0 + $1.hits }
  }
}
