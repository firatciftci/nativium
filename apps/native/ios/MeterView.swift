import Nativium
import UIKit

final class MeterView: UIProgressView, MeterViewSpec {
  private let events: MeterEvents

  init(events: MeterEvents) {
    self.events = events
    super.init(frame: .zero)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  func update(_ props: MeterProps, changed: MeterProps.Changed) {
    if changed.contains(.level) { progress = Float(props.level / 100) }
    if changed.contains(.label) { accessibilityLabel = props.label }
  }

  func ping() -> Int {
    events.pinged(MeterPing(level: Double(progress * 100))) ?? -1
  }

  func close() {
    _ = ping()
  }

  func currentWidth() async -> Double {
    Double(bounds.width)
  }
}
