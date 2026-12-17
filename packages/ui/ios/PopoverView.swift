import Nativium
import UIKit

final class PopoverView: UIView, NvPopoverViewSpec, NativeFrameObserver, NativePresentingView {
  private let events: NvPopoverEvents
  private var presentation: Presentation?

  init(events: NvPopoverEvents) {
    self.events = events
    super.init(frame: .zero)
    isUserInteractionEnabled = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  func update(_ props: NvPopoverProps, changed: NvPopoverProps.Changed) {
    let next = PresentationProps(
      kind: "popover", haptic: props.haptic, anchor: props.anchor, side: props.side, sideOffset: props.sideOffset)
    if let presentation {
      if props.presented { presentation.update(next) } else { presentation.dismiss() }
      return
    }
    guard props.presented, let surface = props.content else { return }
    let events = events
    presentation = Presentation(
      surface: surface, props: next, object: events.instance,
      onRequest: { reason in events.dismissRequest(PopoverRequest(reason: reason)) ?? true },
      onDismissed: { [weak self] in
        self?.close()
        events.dismissed()
      })
  }

  func nativeFrame() {
    presentation?.frame()
  }

  func close() {
    presentation?.destroy()
    presentation = nil
  }

  func userDismiss(reason: String) -> Bool {
    presentation?.userDismiss(reason) ?? false
  }
}
