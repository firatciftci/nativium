import Nativium
import UIKit

final class DialogView: UIView, NvDialogViewSpec, NativeFrameObserver, NativePresentingView {
  private let events: NvDialogEvents
  private var presentation: Presentation?

  init(events: NvDialogEvents) {
    self.events = events
    super.init(frame: .zero)
    isUserInteractionEnabled = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  func update(_ props: NvDialogProps, changed: NvDialogProps.Changed) {
    let next = PresentationProps(
      kind: props.kind,
      detents: props.detents.map { PresentationDetent(height: $0.height, fraction: $0.fraction) },
      selected: props.selected, fade: props.fade, grabber: props.grabber, modal: props.modal,
      backdrop: props.backdrop)
    if let presentation {
      if props.presented { presentation.update(next) } else { presentation.dismiss() }
      return
    }
    guard props.presented, let surface = props.content else { return }
    let events = events
    presentation = Presentation(
      surface: surface, props: next, object: events.instance,
      onRequest: { reason in events.dismissRequest(DialogRequest(reason: reason)) ?? true },
      onDismissed: { [weak self] in
        self?.close()
        events.dismissed()
      },
      onDetent: { index in events.detent(DialogDetentChange(index: index)) })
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
