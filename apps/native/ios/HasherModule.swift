import Foundation
import Nativium

final class HasherModule: HasherSpec {
  var thread: String { Thread.isMainThread ? "main" : "worker" }

  func sum(values: [Double]) throws -> Double { values.reduce(0, +) }

  func offer(values: [Double]) throws -> [Double] { (emitOffered(values) ?? []).reversed() }

  func overtake() throws {
    let raised = DispatchSemaphore(value: 0)
    DispatchQueue.global().async {
      for done in 1...2 { self.emitProgress(HasherProgressDetail(done: Double(done))) }
      raised.signal()
    }
    raised.wait()
    emitProgress(HasherProgressDetail(done: 3))
  }

  @concurrent func digest(data: Data) async throws -> String {
    var hash: UInt32 = 0x811C_9DC5
    let half = (data.count + 1) / 2
    for (index, byte) in data.enumerated() {
      hash = (hash ^ UInt32(byte)) &* 0x0100_0193
      if index + 1 == half || index + 1 == data.count {
        emitProgress(HasherProgressDetail(done: Double(index + 1)))
      }
    }
    return String(format: "%08x", hash)
  }
}
