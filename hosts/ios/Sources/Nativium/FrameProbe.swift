import UIKit

@MainActor
final class FrameProbe: NSObject {
  private let scroller: Scroller
  private let start: CGPoint
  private let dy: CGFloat
  private let duration: CFTimeInterval
  private let completion: (Dictionary<String, NSNumber>) -> Void
  private var link: CADisplayLink?
  private var began: CFTimeInterval?
  private var previous: CFTimeInterval?
  private var interval: CFTimeInterval = 1.0 / 60
  private var deltas: Array<CFTimeInterval> = []
  private var work: Array<CFTimeInterval> = []

  init(
    scroller: Scroller, dy: CGFloat, duration: CFTimeInterval,
    completion: @escaping (Dictionary<String, NSNumber>) -> Void
  ) {
    self.scroller = scroller
    start = scroller.contentOffset
    self.dy = dy
    self.duration = max(duration, 0.1)
    self.completion = completion
    super.init()
    let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  func stop() {
    link?.invalidate()
    link = nil
  }

  @objc private func tick(_ link: CADisplayLink) {
    let entered = CACurrentMediaTime()
    if let previous { deltas.append(link.timestamp - previous) }
    previous = link.timestamp
    interval = link.targetTimestamp - link.timestamp
    let began = began ?? link.timestamp
    self.began = began
    let progress = min(1, (link.timestamp - began) / duration)
    let next = scroller.clamp(CGPoint(x: start.x, y: start.y + dy * progress))
    if next != scroller.contentOffset { scroller.contentOffset = next }
    work.append(CACurrentMediaTime() - entered)
    guard progress >= 1 else { return }
    stop()
    completion(summary)
  }

  private var summary: Dictionary<String, NSNumber> {
    var dropped = 0
    var long = 0
    for delta in deltas where delta > interval * 1.5 {
      long += 1
      dropped += Int((delta / interval).rounded()) - 1
    }
    let sorted = deltas.sorted()
    let p50 = sorted.isEmpty ? 0 : sorted[sorted.count / 2]
    let p95 = sorted.isEmpty ? 0 : sorted[min(sorted.count - 1, Int(Double(sorted.count) * 0.95))]
    var total: CFTimeInterval = 0
    for value in work { total += value }
    return [
      "frames": NSNumber(value: deltas.count),
      "frameBudgetMilliseconds": NSNumber(value: interval * 1000),
      "longFrames": NSNumber(value: long),
      "droppedFrames": NSNumber(value: dropped),
      "longestFrameMilliseconds": NSNumber(value: (sorted.last ?? 0) * 1000),
      "p50FrameMilliseconds": NSNumber(value: p50 * 1000),
      "p95FrameMilliseconds": NSNumber(value: p95 * 1000),
      "maxScrollWorkMilliseconds": NSNumber(value: (work.max() ?? 0) * 1000),
      "meanScrollWorkMilliseconds": NSNumber(value: work.isEmpty ? 0 : total / Double(work.count) * 1000),
      "scrolled": NSNumber(value: Double(scroller.contentOffset.y - start.y)),
    ]
  }
}
