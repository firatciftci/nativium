import Foundation
import Nativium
import QuartzCore

final class LabModule: LabSpec {
  private var took = 0.0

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

  func ask(label: String, values: [Double], data: RawSpan) -> Asked {
    let before = Self.sum(data)
    let answer = emitAsked(label) ?? "nobody"
    return Asked(
      label: label, answer: answer, total: values.reduce(0, +), before: before, after: Self.sum(data))
  }

  func relay(label: String, reply: JSFunction<String, String>) throws -> String {
    try reply.callSync(label)
  }

  func refuse(reason: String) throws {
    throw DOMError.notAllowed(reason)
  }

  func overtake() {
    for label in ["1", "2", "3"] { emitNoted(label) }
    _ = emitAsked("4")
  }

  func interrupt() {
    DispatchQueue.main.async { _ = self.emitInterrupted() }
  }

  func burst() {
    DispatchQueue.main.async { [self] in
      let start = CACurrentMediaTime()
      emitNoted("first")
      for level in 1...3 { nativeLatest { emitMeasured(level) } }
      emitNoted("last")
      took = (CACurrentMediaTime() - start) * 1000
      _ = emitInterrupted()
    }
  }

  func held() -> Double { took }

  private static func sum(_ data: borrowing RawSpan) -> Int {
    var total = 0
    for index in data.byteOffsets {
      total += Int(data.unsafeLoad(fromByteOffset: index, as: UInt8.self))
    }
    return total
  }

  private static func elapse(_ ms: Double) async {
    await withCheckedContinuation { continuation in
      DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000) { continuation.resume() }
    }
  }
}
