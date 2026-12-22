import Nativium
import UIKit

final class MeterView: UIProgressView, MeterViewSpec {
  private let events: MeterEvents
  private var shade: UIUserInterfaceStyle?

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

  override func systemLayoutSizeFitting(
    _ size: CGSize, withHorizontalFittingPriority horizontal: UILayoutPriority,
    verticalFittingPriority vertical: UILayoutPriority
  ) -> CGSize {
    events.sized()
    if let shade {
      self.shade = nil
      window?.overrideUserInterfaceStyle = shade
      window?.updateTraitsIfNeeded()
    }
    return super.systemLayoutSizeFitting(
      size, withHorizontalFittingPriority: horizontal, verticalFittingPriority: vertical)
  }

  func ping() -> Int {
    events.pinged(MeterPing(level: Double(progress * 100))) ?? -1
  }

  func shade(isShaded: Bool) -> Int {
    shade = isShaded ? (traitCollection.userInterfaceStyle == .dark ? .light : .dark) : nil
    if !isShaded { window?.overrideUserInterfaceStyle = .unspecified }
    return ping()
  }

  func close() {
    _ = ping()
  }

  func currentWidth() async -> Double {
    Double(bounds.width)
  }
}
