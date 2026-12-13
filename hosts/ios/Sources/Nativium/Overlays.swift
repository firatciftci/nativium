import NativiumCore
import UIKit

typealias Props = Dictionary<String, Any>

private func parse(_ json: String) -> Props {
  guard let data = json.data(using: .utf8),
    let value = try? JSONSerialization.jsonObject(with: data) as? Props
  else { return [:] }
  return value
}

private func encode(_ value: Any) -> String {
  guard JSONSerialization.isValidJSONObject(["value": value]),
    let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]),
    let text = String(data: data, encoding: .utf8)
  else { return "" }
  return text
}

private func number(_ value: Any?) -> Double? {
  (value as? NSNumber)?.doubleValue
}

private func node(_ value: Any?) -> UInt32? {
  number(value).map { UInt32($0) }
}

@MainActor
final class SurfaceView: UIView {
  let surface: UInt32
  private unowned let owner: NativiumView
  private let touches = TouchRecognizer()
  private var pressed: UInt32?

  init(surface: UInt32, owner: NativiumView) {
    self.surface = surface
    self.owner = owner
    super.init(frame: .zero)
    isMultipleTouchEnabled = false
    clipsToBounds = false
    touches.onBegan = { [weak self] point in
      guard let self else { return }
      pressed = owner.press(at: point, surface: surface)
    }
    touches.onMoved = { [weak self] point in
      guard let self, let target = pressed else { return }
      owner.move(target, to: point)
    }
    touches.onEnded = { [weak self] point in
      guard let self, let target = pressed else { return }
      pressed = nil
      owner.release(target, at: point, surface: surface)
    }
    addGestureRecognizer(touches)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard self.point(inside: point, with: event) else { return nil }
    return owner.hitView(at: point, surface: surface) ?? self
  }

  override var isAccessibilityElement: Bool {
    get { false }
    set {}
  }

  override var accessibilityElements: Array<Any>? {
    get { owner.accessibility.list(surface) }
    set {}
  }

  override func accessibilityPerformEscape() -> Bool {
    owner.escape(surface)
  }
}

@MainActor
private class Overlay {
  let handle: Double
  let name: String
  var props: Props
  unowned let overlays: Overlays

  init(handle: Double, name: String, props: Props, overlays: Overlays) {
    self.handle = handle
    self.name = name
    self.props = props
    self.overlays = overlays
  }

  func send(_ type: String, _ detail: Props = [:]) -> String {
    overlays.send(handle, type, detail)
  }

  func update(_ next: Props) {
    props.merge(next) { _, new in new }
  }

  func present(_ props: Props) {}
  func dismiss() {}
  func destroy() {}
  func rendered() {}
  func user(_ method: String, _ props: Props) -> String { "" }
}

@MainActor
private final class SurfaceController: UIViewController, UIAdaptivePresentationControllerDelegate,
  UISheetPresentationControllerDelegate, UIPopoverPresentationControllerDelegate
{
  weak var overlay: Presented?
  let container: SurfaceView
  let card = UIView()
  let dim = UIView()

  init(container: SurfaceView) {
    self.container = container
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  func presentationControllerShouldDismiss(_ presentationController: UIPresentationController) -> Bool {
    overlay?.request("outside") ?? true
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    overlay?.finished()
  }

  func sheetPresentationControllerDidChangeSelectedDetentIdentifier(
    _ sheetPresentationController: UISheetPresentationController
  ) {
    overlay?.detentChanged(sheetPresentationController.selectedDetentIdentifier)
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
    guard overlay?.request("escape") == true else { return }
    overlay?.dismiss()
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    overlay?.laidOut(view.bounds.width)
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    overlay?.willAppear()
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    overlay?.willDisappear()
  }

  @objc func dimTapped() {
    guard overlay?.request("outside") == true else { return }
    overlay?.dismiss()
  }
}

@MainActor
private final class Presented: Overlay {
  let surface: UInt32
  let container: SurfaceView
  private var controller: SurfaceController?
  private var phase = Phase.pending
  private var isSized = false
  private var width: CGFloat = 0
  private var size = CGSize.zero

  enum Phase {
    case pending
    case presenting
    case presented
    case dismissing
    case done
  }

  private var anchorFrame: CGRect?

  init(handle: Double, name: String, props: Props, overlays: Overlays, surface: UInt32) {
    self.surface = surface
    container = SurfaceView(surface: surface, owner: overlays.owner)
    super.init(handle: handle, name: name, props: props, overlays: overlays)
  }

  func follow() {
    guard name == "popover", phase == .presented, let popover = controller?.popoverPresentationController,
      let id = node(props["anchor"]), let view = overlays.owner.nodeView(id), view.window != nil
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

  private var isSheet: Bool { name == "sheet" || name == "dialog" }

  private var availableWidth: CGFloat {
    let bounds = overlays.owner.window?.bounds ?? overlays.owner.bounds
    switch name {
    case "alert": return min(bounds.width - 48, 400)
    case "popover": return bounds.width - 32
    default: return bounds.width
    }
  }

  private var insets: Array<Float> {
    guard isSheet else { return [0, 0, 0, 0] }
    let bottom = overlays.owner.window?.safeAreaInsets.bottom ?? overlays.owner.safeAreaInsets.bottom
    return [0, 0, Float(bottom), 0]
  }

  func configure() -> Bool {
    guard !isSized else { return false }
    isSized = true
    width = availableWidth
    overlays.owner.setSurface(surface, width: width, insets: insets)
    return true
  }

  func laidOut(_ next: CGFloat) {
    guard isSheet, next > 0, abs(next - width) > 0.5 else { return }
    width = next
    overlays.owner.setSurface(surface, width: width, insets: insets)
    overlays.owner.scheduleRender()
  }

  private func paint() {
    guard let controller, let background = overlays.owner.background(surface) else { return }
    switch name {
    case "alert": controller.card.backgroundColor = background
    case "popover": controller.popoverPresentationController?.backgroundColor = background
    default: controller.view.backgroundColor = background
    }
  }

  override func update(_ next: Props) {
    super.update(next)
    guard let sheet = controller?.sheetPresentationController, phase == .presented else { return }
    sheet.animateChanges { applyDetents(sheet) }
    shade(animated: true)
  }

  private var isShaded: Bool { name == "sheet" && props["modal"] as? Bool != false }

  private var shadeColor: UIColor {
    let color = node(props["overlay"]).flatMap { overlays.owner.computedBackground($0) } ?? .clear
    guard !detents.isEmpty else { return color }
    let selected = max(0, Int(number(props["selected"]) ?? 0))
    return selected >= Int(number(props["fade"]) ?? 0) ? color : .clear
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

  func willAppear() {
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

  func willDisappear() {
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

  override func rendered() {
    guard isSized, let rect = overlays.owner.rect(surface), rect.width > 0 else { return }
    let next = CGSize(width: rect.width, height: rect.height)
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
      if detents.isEmpty, let sheet = controller.sheetPresentationController {
        sheet.animateChanges { sheet.invalidateDetents() }
      }
    }
  }

  private var detents: Array<Props> {
    props["detents"] as? Array<Props> ?? []
  }

  private func detentID(_ index: Int) -> UISheetPresentationController.Detent.Identifier {
    .init("detent-\(index)")
  }

  private func applyDetents(_ sheet: UISheetPresentationController) {
    let window = overlays.owner.window?.bounds.height ?? overlays.owner.bounds.height
    let bottom = overlays.owner.window?.safeAreaInsets.bottom ?? overlays.owner.safeAreaInsets.bottom
    if detents.isEmpty {
      sheet.detents = [
        .custom(identifier: detentID(0)) { [weak self] context in
          min(max(1, (self?.size.height ?? 0) - bottom), context.maximumDetentValue)
        }
      ]
    } else {
      sheet.detents = detents.enumerated().map { index, detent in
        let height = number(detent["height"]).map { CGFloat($0) }
        let fraction = number(detent["fraction"]).map { CGFloat($0) }
        return .custom(identifier: detentID(index)) { context in
          min(max(1, (height ?? (fraction ?? 1) * window) - bottom), context.maximumDetentValue)
        }
      }
    }
    let selected = Int(number(props["selected"]) ?? -1)
    sheet.selectedDetentIdentifier = selected >= 0 ? detentID(selected) : sheet.detents.first?.identifier
    sheet.prefersGrabberVisible = props["grabber"] as? Bool ?? false
    sheet.largestUndimmedDetentIdentifier =
      name == "sheet" || props["modal"] as? Bool == false ? sheet.detents.last?.identifier : nil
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
    guard let presenter = overlays.presenter() else { return }
    phase = .presenting
    let controller = SurfaceController(container: container)
    controller.overlay = self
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
    overlays.owner.attachSurface(surface)
    let haptic = props["haptic"] as? Bool == true
    presenter.present(controller, animated: !UIAccessibility.isReduceMotionEnabled || name != "popover") {
      [weak self] in
      guard let self, phase == .presenting else { return }
      phase = .presented
      if haptic { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
    }
  }

  private func anchor(_ popover: UIPopoverPresentationController) {
    let owner = overlays.owner
    let offset = CGFloat(number(props["sideOffset"]) ?? 0)
    let side = props["side"] as? String ?? "bottom"
    if let id = node(props["anchor"]), let view = owner.nodeView(id) {
      popover.sourceView = view
      popover.sourceRect = view.bounds.insetBy(dx: -offset, dy: -offset)
    } else {
      popover.sourceView = owner
      popover.sourceRect = CGRect(x: owner.bounds.midX, y: owner.bounds.midY, width: 0, height: 0)
    }
    popover.permittedArrowDirections =
      switch side {
      case "top": [.down, .up]
      case "left": [.right, .left]
      case "right": [.left, .right]
      default: [.up, .down]
      }
    popover.backgroundColor = .systemBackground
  }

  func request(_ reason: String) -> Bool {
    send("dismiss-request", ["reason": reason]) != "false"
  }

  func detentChanged(_ identifier: UISheetPresentationController.Detent.Identifier?) {
    guard let identifier, !detents.isEmpty,
      let index = detents.indices.first(where: { detentID($0) == identifier })
    else { return }
    props["selected"] = index
    shade(animated: true)
    _ = send("detent", ["index": index])
  }

  override func dismiss() {
    switch phase {
    case .pending:
      phase = .done
      _ = send("dismissed")
    case .presenting, .presented:
      phase = .dismissing
      controller?.presentingViewController?.dismiss(animated: true) { [weak self] in self?.finished() }
    case .dismissing, .done:
      break
    }
  }

  func finished() {
    guard phase != .done else { return }
    phase = .done
    overlays.owner.detachSurface(surface)
    _ = send("dismissed")
  }

  override func destroy() {
    let presented = phase == .presenting || phase == .presented || phase == .dismissing
    phase = .done
    overlays.owner.detachSurface(surface)
    if presented, let controller, controller.presentingViewController != nil {
      controller.presentingViewController?.dismiss(animated: false)
    }
    controller = nil
    overlays.owner.setSurface(surface, width: -1, insets: nil)
  }

  override func user(_ method: String, _ props: Props) -> String {
    guard method == "user-dismiss" else { return "" }
    let reason = props["reason"] as? String ?? "outside"
    guard phase == .presented || phase == .presenting, request(reason) else { return "false" }
    dismiss()
    return "true"
  }
}

@MainActor
final class MenuButton: UIButton {
  var onRequest: (() -> UIMenu?)?
  var onEnd: (() -> Void)?

  override init(frame: CGRect) {
    super.init(frame: frame)
    showsMenuAsPrimaryAction = true
    preferredMenuElementOrder = .fixed
    backgroundColor = .clear
    menu = UIMenu(children: [
      UIDeferredMenuElement.uncached { [weak self] completion in
        completion(self?.onRequest?()?.children ?? [])
      }
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    preview()
  }

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
    dismissalPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    preview()
  }

  private func preview() -> UITargetedPreview? {
    guard window != nil else { return nil }
    let parameters = UIPreviewParameters()
    parameters.backgroundColor = .clear
    return UITargetedPreview(view: self, parameters: parameters)
  }

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
    if let animator {
      animator.addCompletion { [weak self] in self?.onEnd?() }
    } else {
      onEnd?()
    }
  }
}

@MainActor
private final class Menu: Overlay {
  let anchor: UInt32
  private var items: Array<Props> = []
  private var isShowing = false
  private(set) lazy var button: MenuButton = {
    let button = MenuButton(frame: .zero)
    button.onRequest = { [weak self] in self?.request() }
    button.onEnd = { [weak self] in self?.ended() }
    return button
  }()

  init(handle: Double, props: Props, overlays: Overlays) {
    anchor = node(props["anchor"]) ?? noNode
    super.init(handle: handle, name: "menu", props: props, overlays: overlays)
  }

  var isDropdown: Bool { props["mode"] as? String != "context" }

  func request() -> UIMenu? {
    guard let entries = parseEntries(send("menu-request")) else { return nil }
    items = entries
    isShowing = true
    return UIMenu(children: elements(entries))
  }

  func ended() {
    guard isShowing else { return }
    isShowing = false
    DispatchQueue.main.async { [weak self] in _ = self?.send("dismissed") }
  }

  private func parseEntries(_ json: String) -> Array<Props>? {
    guard let data = json.data(using: .utf8) else { return nil }
    return try? JSONSerialization.jsonObject(with: data) as? Array<Props>
  }

  private func icon(_ entry: Props) -> UIImage? {
    guard let id = node(entry["icon"]) else { return nil }
    return overlays.owner.svgImage(id, size: CGSize(width: 20, height: 20))
  }

  private func elements(_ entries: Array<Props>) -> Array<UIMenuElement> {
    entries.compactMap { entry in
      let title = entry["title"] as? String ?? ""
      let children = entry["children"] as? Array<Props> ?? []
      switch entry["kind"] as? String {
      case "section":
        return UIMenu(title: title, options: .displayInline, children: elements(children))
      case "submenu":
        return UIMenu(
          title: title, image: icon(entry), identifier: submenuIdentifier(entry["id"] as? String ?? ""),
          children: elements(children))
      default:
        let id = entry["id"] as? String ?? ""
        var attributes: UIMenuElement.Attributes = [.keepsMenuPresented]
        if entry["disabled"] as? Bool == true { attributes.insert(.disabled) }
        if entry["destructive"] as? Bool == true { attributes.insert(.destructive) }
        let kind = entry["kind"] as? String
        let state: UIMenuElement.State =
          kind != "item" && entry["checked"] as? Bool == true ? .on : .off
        let action = UIAction(title: title, image: icon(entry), attributes: attributes, state: state) {
          [weak self] _ in self?.select(id)
        }
        if let shortcut = entry["shortcut"] as? String, !shortcut.isEmpty { action.subtitle = shortcut }
        return action
      }
    }
  }

  private func submenuIdentifier(_ id: String) -> UIMenu.Identifier {
    UIMenu.Identifier("nativium.\(handle).\(id)")
  }

  private func select(_ id: String) {
    let reply = send("select", ["id": id])
    guard let data = reply.data(using: .utf8),
      let selected = try? JSONSerialization.jsonObject(with: data) as? Props,
      selected["keep"] as? Bool == true, let entries = selected["items"] as? Array<Props>
    else {
      dismiss()
      return
    }
    items = entries
    let fresh = elements(entries)
    let update: (UIMenu) -> UIMenu = { [weak self] current in
      self?.find(fresh, identifier: current.identifier) ?? current.replacingChildren(fresh)
    }
    button.contextMenuInteraction?.updateVisibleMenu(update)
    if !isDropdown { overlays.contextMenus.updateVisibleMenu(update) }
  }

  private func find(_ elements: Array<UIMenuElement>, identifier: UIMenu.Identifier) -> UIMenu? {
    for case let menu as UIMenu in elements {
      if menu.identifier == identifier { return menu }
      if let nested = find(menu.children, identifier: identifier) { return nested }
    }
    return nil
  }

  override func present(_ props: Props) {
    if let entries = props["items"] as? Array<Props> { items = entries }
    guard !isShowing else { return }
    open()
  }

  private func open() {
    DispatchQueue.main.async { [weak self] in
      guard let self, !isShowing, overlays.owner.placeMenuButton(button, anchor: anchor) else { return }
      button.performPrimaryAction()
    }
  }

  override func dismiss() {
    button.contextMenuInteraction?.dismissMenu()
    if !isDropdown { overlays.contextMenus.dismissMenu() }
  }

  override func destroy() {
    button.removeFromSuperview()
  }

  override func user(_ method: String, _ props: Props) -> String {
    switch method {
    case "user-open":
      open()
    case "user-select":
      select(props["id"] as? String ?? find(items, title: props["title"] as? String ?? "") ?? "")
    case "user-dismiss":
      dismiss()
      if isShowing {
        isShowing = false
        _ = send("dismissed")
      }
      return "true"
    default:
      break
    }
    return ""
  }

  private func find(_ entries: Array<Props>, title: String) -> String? {
    for entry in entries {
      if entry["title"] as? String == title, let id = entry["id"] as? String { return id }
      if let nested = find(entry["children"] as? Array<Props> ?? [], title: title) { return nested }
    }
    return nil
  }
}

@MainActor
final class ContextMenus: NSObject, UIContextMenuInteractionDelegate {
  fileprivate unowned let overlays: Overlays
  private var active: Menu?
  private var interactions: Array<UIContextMenuInteraction> = []

  fileprivate init(overlays: Overlays) {
    self.overlays = overlays
  }

  func install(on view: UIView) {
    guard !interactions.contains(where: { $0.view === view }) else { return }
    interactions.removeAll { $0.view == nil }
    let interaction = UIContextMenuInteraction(delegate: self)
    view.addInteraction(interaction)
    interactions.append(interaction)
  }

  func dismissMenu() {
    for interaction in interactions { interaction.dismissMenu() }
  }

  func updateVisibleMenu(_ update: @escaping (UIMenu) -> UIMenu) {
    for interaction in interactions { interaction.updateVisibleMenu(update) }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    let surface = (interaction.view as? SurfaceView)?.surface ?? noNode
    guard let menu = overlays.contextMenu(at: location, surface: surface) else { return nil }
    return UIContextMenuConfiguration(identifier: NSNumber(value: menu.handle), previewProvider: nil) {
      [weak menu] _ in menu?.request()
    }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    guard let handle = (configuration.identifier as? NSNumber)?.doubleValue,
      let menu = overlays.menu(handle), let view = overlays.owner.nodeView(menu.anchor), view.window != nil
    else { return nil }
    active = menu
    return UITargetedPreview(view: view)
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    let handle = (configuration.identifier as? NSNumber)?.doubleValue
    let finish = { [weak self] in
      guard let self, let handle, let menu = overlays.menu(handle) else { return }
      active = nil
      menu.ended()
    }
    if let animator { animator.addCompletion(finish) } else { finish() }
  }
}

@MainActor
final class Overlays {
  unowned let owner: NativiumView
  private var overlays: Dictionary<Double, Overlay> = [:]
  private(set) lazy var contextMenus = ContextMenus(overlays: self)
  static let names: Set<String> = ["sheet", "dialog", "alert", "popover", "menu"]

  init(owner: NativiumView) {
    self.owner = owner
  }

  func call(_ handle: Double, name: String, method: String, props json: String) -> String {
    if method == "has" { return Self.names.contains(name) ? "true" : "false" }
    let props = parse(json)
    if method == "create" {
      create(handle, name: name, props: props)
      return ""
    }
    guard let overlay = overlays[handle] else { return "" }
    switch method {
    case "update": overlay.update(props)
    case "present": overlay.present(props)
    case "dismiss": overlay.dismiss()
    case "destroy":
      overlays[handle] = nil
      overlay.destroy()
    default:
      if method.hasPrefix("user-") { return overlay.user(method, props) }
    }
    return ""
  }

  private func create(_ handle: Double, name: String, props: Props) {
    guard Self.names.contains(name) else { return }
    if name == "menu" {
      let menu = Menu(handle: handle, props: props, overlays: self)
      overlays[handle] = menu
      if !menu.isDropdown {
        contextMenus.install(on: owner)
        for case let presented as Presented in overlays.values { contextMenus.install(on: presented.container) }
      }
      return
    }
    guard let surface = node(props["surface"]) else { return }
    let presented = Presented(handle: handle, name: name, props: props, overlays: self, surface: surface)
    overlays[handle] = presented
    if overlays.values.contains(where: { ($0 as? Menu)?.isDropdown == false }) { contextMenus.install(on: presented.container) }
    owner.scheduleRender()
  }

  fileprivate func send(_ handle: Double, _ type: String, _ detail: Props) -> String {
    owner.nativeEvent(handle, type: type, detail: encode(detail))
  }

  func didRender() -> Bool {
    var configured = false
    for overlay in overlays.values {
      guard let presented = overlay as? Presented else { continue }
      if presented.configure() { configured = true }
    }
    if configured { return true }
    for overlay in overlays.values { overlay.rendered() }
    follow()
    return false
  }

  func follow() {
    for overlay in overlays.values { (overlay as? Presented)?.follow() }
  }

  func escape(_ surface: UInt32) -> Bool {
    for overlay in overlays.values {
      guard let presented = overlay as? Presented, presented.surface == surface else { continue }
      guard presented.request("escape") else { return false }
      presented.dismiss()
      return true
    }
    return false
  }

  func container(_ surface: UInt32) -> UIView? {
    for overlay in overlays.values {
      if let presented = overlay as? Presented, presented.surface == surface { return presented.container }
    }
    return nil
  }

  fileprivate func menu(_ handle: Double) -> Menu? {
    overlays[handle] as? Menu
  }

  func claims(_ location: CGPoint) -> Bool {
    contextMenu(at: location, surface: noNode) != nil
  }

  fileprivate func contextMenu(at location: CGPoint, surface: UInt32) -> Menu? {
    var id = owner.hit(at: location, surface: surface)
    while id != noNode {
      for overlay in overlays.values {
        if let menu = overlay as? Menu, !menu.isDropdown, menu.anchor == id { return menu }
      }
      id = owner.parentNode(of: id)
    }
    return nil
  }

  func presenter() -> UIViewController? {
    var top = owner.window?.rootViewController
    while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
    return top
  }

  var isPresenting: Bool {
    owner.window?.rootViewController?.presentedViewController != nil
  }

  func reset() {
    for overlay in overlays.values { overlay.destroy() }
    overlays = [:]
  }
}
