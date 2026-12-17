import Nativium
import UIKit

struct PresentationDetent {
  var height: Double?
  var fraction: Double?
}

struct PresentationProps {
  var kind = "dialog"
  var detents: Array<PresentationDetent> = []
  var selected = -1
  var fade = 0
  var grabber = false
  var modal = true
  var backdrop: Array<Double> = []
  var haptic = false
  var anchor: NativeNode?
  var side = "bottom"
  var sideOffset = 0.0
}

@MainActor
private final class SurfaceController: UIViewController, UIAdaptivePresentationControllerDelegate,
  UISheetPresentationControllerDelegate, UIPopoverPresentationControllerDelegate
{
  weak var presentation: Presentation?
  let card = UIView()
  let dim = UIView()

  func presentationControllerShouldDismiss(_ presentationController: UIPresentationController) -> Bool {
    presentation?.request("outside") ?? true
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    presentation?.finished()
  }

  func sheetPresentationControllerDidChangeSelectedDetentIdentifier(
    _ sheetPresentationController: UISheetPresentationController
  ) {
    presentation?.detentChanged(sheetPresentationController.selectedDetentIdentifier)
  }

  func adaptivePresentationStyle(
    for controller: UIPresentationController, traitCollection: UITraitCollection
  ) -> UIModalPresentationStyle {
    .none
  }

  override var keyCommands: Array<UIKeyCommand>? {
    [UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(escape))]
  }

  @objc private func escape() {
    _ = presentation?.escape()
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    presentation?.laidOut(view.bounds.width)
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    presentation?.willAppear()
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    presentation?.willDisappear()
  }

  @objc func dimTapped() {
    guard presentation?.request("outside") == true else { return }
    presentation?.dismiss()
  }
}

@MainActor
final class Presentation {
  let container: NativeSurface
  private(set) var props: PresentationProps
  private weak var object: NativeObject?
  private let onRequest: (String) -> Bool
  private let onDismissed: () -> Void
  private let onDetent: (Int) -> Void
  private var controller: SurfaceController?
  private var phase = Phase.pending
  private var isSized = false
  private var width: CGFloat = 0
  private var size = CGSize.zero
  private var anchorFrame: CGRect?

  enum Phase {
    case pending
    case presenting
    case presented
    case dismissing
    case done
  }

  init(
    surface: NativeSurface, props: PresentationProps, object: NativeObject?,
    onRequest: @escaping (String) -> Bool, onDismissed: @escaping () -> Void, onDetent: @escaping (Int) -> Void = { _ in }
  ) {
    container = surface
    self.props = props
    self.object = object
    self.onRequest = onRequest
    self.onDismissed = onDismissed
    self.onDetent = onDetent
    container.onEscape = { [weak self] in self?.escape() ?? false }
  }

  private var name: String { props.kind }

  private var isSheet: Bool { name == "sheet" || name == "dialog" }

  private var window: UIWindow? { object?.nativePresenter()?.view.window }

  private var bounds: CGRect { window?.bounds ?? .zero }

  private var bottomInset: CGFloat { window?.safeAreaInsets.bottom ?? 0 }

  private var availableWidth: CGFloat {
    switch name {
    case "alert": return min(bounds.width - 48, 400)
    case "popover": return bounds.width - 32
    default: return bounds.width
    }
  }

  private var insets: UIEdgeInsets {
    isSheet ? UIEdgeInsets(top: 0, left: 0, bottom: bottomInset, right: 0) : .zero
  }

  private func anchorView() -> UIView? {
    guard let node = props.anchor else { return nil }
    return object?.nativeAnchor(node)?.view
  }

  func escape() -> Bool {
    guard request("escape") else { return false }
    dismiss()
    return true
  }

  func frame() {
    if configure() { return }
    rendered()
    follow()
  }

  private func configure() -> Bool {
    guard !isSized else { return false }
    isSized = true
    width = availableWidth
    container.layOut(width: width, insets: insets)
    return true
  }

  private func follow() {
    guard name == "popover", phase == .presented, let popover = controller?.popoverPresentationController,
      let view = anchorView()
    else { return }
    let frame = view.convert(view.bounds, to: nil)
    guard frame != anchorFrame else { return }
    let isFirst = anchorFrame == nil
    anchorFrame = frame
    guard !isFirst else { return }
    anchor(popover)
    popover.containerView?.setNeedsLayout()
    popover.containerView?.layoutIfNeeded()
  }

  func laidOut(_ next: CGFloat) {
    guard isSheet, next > 0, abs(next - width) > 0.5 else { return }
    width = next
    container.layOut(width: width, insets: insets)
  }

  private func paint() {
    guard let controller, let background = container.canvasColor else { return }
    switch name {
    case "alert": controller.card.backgroundColor = background
    case "popover": controller.popoverPresentationController?.backgroundColor = background
    default: controller.view.backgroundColor = background
    }
  }

  func update(_ next: PresentationProps) {
    props = next
    guard let sheet = controller?.sheetPresentationController, phase == .presented else { return }
    sheet.animateChanges { applyDetents(sheet) }
    shade(animated: true)
  }

  private var isShaded: Bool { name == "sheet" && props.modal }

  private var shadeColor: UIColor {
    let channels = props.backdrop
    let color =
      channels.count >= 3
      ? UIColor(
        red: channels[0] / 255, green: channels[1] / 255, blue: channels[2] / 255,
        alpha: channels.count > 3 ? channels[3] : 1)
      : UIColor.clear
    guard !props.detents.isEmpty else { return color }
    return max(0, props.selected) >= props.fade ? color : .clear
  }

  private func shade(animated: Bool) {
    guard isShaded, let dim = controller?.dim, dim.superview != nil else { return }
    let color = shadeColor
    guard animated else {
      dim.backgroundColor = color
      return
    }
    UIView.animate(withDuration: 0.3) { dim.backgroundColor = color }
  }

  fileprivate func willAppear() {
    guard isShaded, let controller, let container = controller.presentationController?.containerView else { return }
    let dim = controller.dim
    dim.frame = container.bounds
    dim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    dim.backgroundColor = .clear
    if dim.gestureRecognizers?.isEmpty ?? true {
      dim.addGestureRecognizer(UITapGestureRecognizer(target: controller, action: #selector(SurfaceController.dimTapped)))
    }
    container.insertSubview(dim, at: 0)
    let color = shadeColor
    guard let coordinator = controller.transitionCoordinator else {
      dim.backgroundColor = color
      return
    }
    coordinator.animate { _ in dim.backgroundColor = color }
  }

  fileprivate func willDisappear() {
    guard isShaded, let controller, controller.dim.superview != nil else { return }
    let dim = controller.dim
    let color = dim.backgroundColor
    guard let coordinator = controller.transitionCoordinator else {
      dim.backgroundColor = .clear
      return
    }
    coordinator.animate { _ in dim.backgroundColor = .clear } completion: { context in
      if context.isCancelled { dim.backgroundColor = color }
    }
  }

  private func rendered() {
    let next = container.contentSize
    guard isSized, next.width > 0 else { return }
    if next != size {
      size = next
      container.frame = CGRect(origin: container.frame.origin, size: next)
      resize()
    }
    if phase == .pending { present() }
    paint()
  }

  private func resize() {
    guard let controller else { return }
    switch name {
    case "popover":
      controller.preferredContentSize = size
    case "alert":
      layoutCard(controller)
    default:
      if props.detents.isEmpty, let sheet = controller.sheetPresentationController {
        sheet.animateChanges { sheet.invalidateDetents() }
      }
    }
  }

  private func detentID(_ index: Int) -> UISheetPresentationController.Detent.Identifier {
    .init("detent-\(index)")
  }

  private func applyDetents(_ sheet: UISheetPresentationController) {
    let height = bounds.height
    let bottom = bottomInset
    if props.detents.isEmpty {
      sheet.detents = [
        .custom(identifier: detentID(0)) { [weak self] context in
          min(max(1, (self?.size.height ?? 0) - bottom), context.maximumDetentValue)
        }
      ]
    } else {
      sheet.detents = props.detents.enumerated().map { index, detent in
        .custom(identifier: detentID(index)) { context in
          let value = detent.height.map { CGFloat($0) } ?? CGFloat(detent.fraction ?? 1) * height
          return min(max(1, value - bottom), context.maximumDetentValue)
        }
      }
    }
    sheet.selectedDetentIdentifier = props.selected >= 0 ? detentID(props.selected) : sheet.detents.first?.identifier
    sheet.prefersGrabberVisible = props.grabber
    sheet.largestUndimmedDetentIdentifier = name == "sheet" || !props.modal ? sheet.detents.last?.identifier : nil
    sheet.prefersScrollingExpandsWhenScrolledToEdge = false
  }

  private func layoutCard(_ controller: SurfaceController) {
    let bounds = controller.view.bounds
    controller.card.frame = CGRect(
      x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width,
      height: size.height)
    container.frame = controller.card.bounds
  }

  private func present() {
    guard let presenter = object?.nativePresenter() else { return }
    phase = .presenting
    let controller = SurfaceController(nibName: nil, bundle: nil)
    controller.presentation = self
    self.controller = controller
    let view = controller.view!
    switch name {
    case "alert":
      controller.modalPresentationStyle = .overFullScreen
      controller.modalTransitionStyle = .crossDissolve
      view.backgroundColor = .clear
      controller.dim.backgroundColor = UIColor.black.withAlphaComponent(0.2)
      controller.dim.frame = view.bounds
      controller.dim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      controller.dim.addGestureRecognizer(
        UITapGestureRecognizer(target: controller, action: #selector(SurfaceController.dimTapped)))
      view.addSubview(controller.dim)
      controller.card.layer.cornerRadius = 28
      controller.card.layer.cornerCurve = .continuous
      controller.card.clipsToBounds = true
      controller.card.backgroundColor = .systemBackground
      controller.card.addSubview(container)
      view.addSubview(controller.card)
      view.frame = presenter.view.window?.bounds ?? presenter.view.bounds
      layoutCard(controller)
      container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    case "popover":
      controller.modalPresentationStyle = .popover
      controller.preferredContentSize = size
      view.addSubview(container)
      container.frame = CGRect(origin: .zero, size: size)
      if let popover = controller.popoverPresentationController {
        popover.delegate = controller
        anchor(popover)
      }
    default:
      controller.modalPresentationStyle = .pageSheet
      view.backgroundColor = .systemBackground
      view.addSubview(container)
      container.frame = CGRect(origin: .zero, size: size)
      if let sheet = controller.sheetPresentationController {
        sheet.delegate = controller
        applyDetents(sheet)
      }
    }
    controller.presentationController?.delegate = controller
    let haptic = props.haptic
    presenter.present(controller, animated: !UIAccessibility.isReduceMotionEnabled || name != "popover") {
      [weak self] in
      guard let self, phase == .presenting else { return }
      phase = .presented
      if haptic { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
    }
  }

  private func anchor(_ popover: UIPopoverPresentationController) {
    let offset = CGFloat(props.sideOffset)
    if let view = anchorView() {
      popover.sourceView = view
      popover.sourceRect = view.bounds.insetBy(dx: -offset, dy: -offset)
    } else if let root = object?.nativePresenter()?.view {
      popover.sourceView = root
      popover.sourceRect = CGRect(x: root.bounds.midX, y: root.bounds.midY, width: 0, height: 0)
    }
    popover.permittedArrowDirections =
      switch props.side {
      case "top": [.down, .up]
      case "left": [.right, .left]
      case "right": [.left, .right]
      default: [.up, .down]
      }
    popover.backgroundColor = .systemBackground
  }

  func request(_ reason: String) -> Bool {
    onRequest(reason)
  }

  fileprivate func detentChanged(_ identifier: UISheetPresentationController.Detent.Identifier?) {
    guard let identifier, !props.detents.isEmpty,
      let index = props.detents.indices.first(where: { detentID($0) == identifier })
    else { return }
    props.selected = index
    shade(animated: true)
    onDetent(index)
  }

  func dismiss() {
    switch phase {
    case .pending:
      phase = .done
      onDismissed()
    case .presenting, .presented:
      phase = .dismissing
      controller?.presentingViewController?.dismiss(animated: true) { [weak self] in self?.finished() }
    case .dismissing, .done:
      break
    }
  }

  fileprivate func finished() {
    guard phase != .done else { return }
    phase = .done
    container.detach()
    onDismissed()
  }

  func destroy() {
    let presented = phase == .presenting || phase == .presented || phase == .dismissing
    phase = .done
    container.onEscape = nil
    container.detach()
    if presented, let controller, controller.presentingViewController != nil {
      controller.presentingViewController?.dismiss(animated: false)
    }
    controller = nil
  }

  func userDismiss(_ reason: String) -> Bool {
    guard phase == .presented || phase == .presenting, request(reason) else { return false }
    dismiss()
    return true
  }
}
