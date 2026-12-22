import Foundation
import Nativium

final class LabModule: LabSpec {
  func spawn(label: String) -> Probe {
    Probe(label: label)
  }

  func weigh(probes: [Probe]) -> Int {
    probes.reduce(0) { $0 + $1.hits }
  }

  func finish(label: String, ms: Double) async -> String {
    await Self.elapse(ms)
    return label
  }

  func trickle(label: String, ms: Double) -> AsyncThrowingStream<String, Error> {
    AsyncThrowingStream {
      await Self.elapse(ms)
      return label
    }
  }

  private static func elapse(_ ms: Double) async {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000) { continuation.resume() }
    }
  }
}
