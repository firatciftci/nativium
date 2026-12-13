import Foundation
import Nativium
import UIKit

final class DeviceModule: DeviceSpec {
  private var timer: Timer?
  private var count = 0
  private var tapCount = 0
  private var producing = 0

  func haptic(style: ImpactStyle) {
    let strength: UIImpactFeedbackGenerator.FeedbackStyle =
      switch style {
      case .heavy: .heavy
      case .medium: .medium
      case .light: .light
      }
    UIImpactFeedbackGenerator(style: strength).impactOccurred()
    tapCount += 1
    tapsDidChange()
  }

  func model() -> String {
    UIDevice.current.model
  }

  @MainActor func battery() async -> Double {
    UIDevice.current.isBatteryMonitoringEnabled = true
    return Double(max(0, UIDevice.current.batteryLevel))
  }

  var taps: Int {
    tapCount
  }

  func count(interval: Double) -> AsyncThrowingStream<Int, Error> {
    AsyncThrowingStream { continuation in
      let task = Task { @MainActor in
        self.producing += 1
        defer { self.producing -= 1 }
        var value = 0
        while !Task.isCancelled {
          try? await Task.sleep(for: .milliseconds(interval))
          value += 1
          if case .terminated = continuation.yield(value) { break }
        }
      }
      continuation.onTermination = { _ in task.cancel() }
    }
  }

  func producers() -> Int {
    producing
  }

  func wait(ms: Double) async throws {
    try await Task.sleep(for: .milliseconds(ms))
  }

  func steps(total: Int, step: JSFunction<Int, Int>) async throws -> Int {
    var sum = 0
    for index in 0..<total { sum += try await step(index + 1) }
    return sum
  }

  func probes() -> Int {
    Probe.live
  }

  func same(probe: Probe) -> Probe {
    probe
  }

  func team(roster: Roster) -> [Probe] {
    [roster.lead] + (1..<max(roster.size, 1)).map { Probe(label: "member \($0)") }
  }

  func stamp(file: BlobRef, when: Date, at: URL) -> BlobRef {
    let text = "\(file.name ?? "")|\(file.data.count)|\(file.type)|\(Int(when.timeIntervalSince1970 * 1000))|\(at.host() ?? "")"
    return BlobRef(type: "text/plain", data: Data(text.utf8))
  }

  func observe(_ member: DeviceObservable, active: Bool) {
    guard member == .tick else { return }
    timer?.invalidate()
    timer = nil
    guard active else { return }
    timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.count += 1
        self.emitTick(DeviceTickDetail(count: self.count))
      }
    }
  }
}
