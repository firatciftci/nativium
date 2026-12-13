import SwiftUI
import UIKit

@MainActor
public final class HostingView<Content: SwiftUI.View>: UIView {
  public let controller: UIHostingController<Content>

  public var rootView: Content {
    get { controller.rootView }
    set { controller.rootView = newValue }
  }

  public init(_ content: Content) {
    controller = UIHostingController(rootView: content)
    super.init(frame: .zero)
    controller.sizingOptions = [.intrinsicContentSize]
    controller.safeAreaRegions = []
    controller.view.backgroundColor = .clear
    addSubview(controller.view)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override public var intrinsicContentSize: CGSize {
    controller.view.intrinsicContentSize
  }

  override public func layoutSubviews() {
    super.layoutSubviews()
    controller.view.frame = bounds
  }

  override public func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil, controller.parent == nil, let parent = owningController() else { return }
    parent.addChild(controller)
    controller.didMove(toParent: parent)
  }

  override public func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    guard newWindow == nil, controller.parent != nil else { return }
    controller.willMove(toParent: nil)
    controller.removeFromParent()
  }

  private func owningController() -> UIViewController? {
    var responder: UIResponder? = next
    while let current = responder {
      if let controller = current as? UIViewController { return controller }
      responder = current.next
    }
    return nil
  }
}
