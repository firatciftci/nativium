import UIKit

struct ShownMenu {
  let showing: Int
  let menu: UIMenu
}

@MainActor
final class MenuButton: UIButton {
  private let onRequest: () -> ShownMenu?
  private let onEnd: (Int?) -> Void
  private(set) var showing: Int?
  private(set) var hasEnded = false

  init(onRequest: @escaping () -> ShownMenu?, onEnd: @escaping (Int?) -> Void) {
    self.onRequest = onRequest
    self.onEnd = onEnd
    super.init(frame: .zero)
    showsMenuAsPrimaryAction = true
    preferredMenuElementOrder = .fixed
    backgroundColor = .clear
    menu = UIMenu(children: [
      UIDeferredMenuElement.uncached { [weak self] completion in
        let shown = self?.onRequest()
        self?.showing = shown?.showing
        completion(shown?.menu.children ?? [])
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
    hasEnded = true
    onEnd(showing)
    if let animator {
      animator.addCompletion { [weak self] in self?.removeFromSuperview() }
    } else {
      removeFromSuperview()
    }
  }
}

@MainActor
final class SnMenuView: UIView, SnMenuViewSpec, NativeFrameObserver, NativePresentingView {
  private let events: SnMenuEvents
  private(set) var anchor: NativeNode?
  private var mode = "dropdown"
  private var items: Array<MenuItem> = []
  private var pending: MenuShowing?
  private var showing = 0
  private var isShowing = false
  private var button: MenuButton?

  init(events: SnMenuEvents) {
    self.events = events
    super.init(frame: .zero)
    isUserInteractionEnabled = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  private var isDropdown: Bool { mode != "context" }

  func update(_ props: SnMenuProps, changed: SnMenuProps.Changed) {
    anchor = props.anchor
    mode = props.mode
    if isDropdown { ContextMenus.shared.remove(self) } else { ContextMenus.shared.add(self) }
  }

  func close() {
    ContextMenus.shared.remove(self)
    button?.contextMenuInteraction?.dismissMenu()
    button?.removeFromSuperview()
  }

  func nativeFrame() {
    guard !isDropdown, let anchor, let view = events.instance?.nativeAnchor(anchor)?.view else { return }
    ContextMenus.shared.install(on: Self.container(of: view))
  }

  private static func container(of view: UIView) -> UIView {
    var container = view
    while !(container is NativeSurface || container is NativiumView), let parent = container.superview { container = parent }
    return container
  }

  func hit(at location: CGPoint, in view: UIView) -> Array<NativeNode> {
    events.instance?.nativeHit(at: location, in: view) ?? []
  }

  func anchorView() -> UIView? {
    guard let anchor else { return nil }
    return events.instance?.nativeAnchor(anchor)?.view
  }

  func request() -> ShownMenu? {
    let menu: MenuShowing
    if let pending {
      menu = pending
      self.pending = nil
    } else {
      guard let reply = events.request(), !reply.items.isEmpty else { return nil }
      menu = reply
    }
    items = menu.items
    showing = menu.showing
    isShowing = true
    return ShownMenu(showing: showing, menu: UIMenu(children: elements(-1)))
  }

  func ended(_ ended: Int?) {
    guard isShowing, let ended, ended == showing else { return }
    isShowing = false
    DispatchQueue.main.async { [weak self] in self?.events.dismissed(MenuDismissal(showing: ended)) }
  }

  private func icon(_ item: MenuItem) -> UIImage? {
    guard let node = item.icon else { return nil }
    return events.instance?.nativeImage(node, size: CGSize(width: 20, height: 20))
  }

  private func elements(_ parent: Int) -> Array<UIMenuElement> {
    items.enumerated().compactMap { index, item in
      guard item.parent == parent else { return nil }
      switch item.kind {
      case "section":
        return UIMenu(title: item.title, options: .displayInline, children: elements(index))
      case "submenu":
        return UIMenu(
          title: item.title, image: icon(item), identifier: submenuIdentifier(item.id), children: elements(index))
      default:
        var attributes: UIMenuElement.Attributes = [.keepsMenuPresented]
        if item.disabled { attributes.insert(.disabled) }
        if item.destructive { attributes.insert(.destructive) }
        let state: UIMenuElement.State = item.kind != "item" && item.checked ? .on : .off
        let action = UIAction(title: item.title, image: icon(item), attributes: attributes, state: state) {
          [weak self] _ in self?.select(item.id)
        }
        if !item.shortcut.isEmpty { action.subtitle = item.shortcut }
        return action
      }
    }
  }

  private func submenuIdentifier(_ id: String) -> UIMenu.Identifier {
    UIMenu.Identifier("nativium.\(ObjectIdentifier(self).hashValue).\(id)")
  }

  private func select(_ id: String) {
    let picked = showing
    let reply = events.select(MenuSelection(showing: picked, id: id))
    guard pending == nil, picked == showing else { return }
    guard let reply, reply.keep else {
      dismiss()
      return
    }
    items = reply.items
    let fresh = elements(-1)
    let update: (UIMenu) -> UIMenu = { [weak self] current in
      self?.find(fresh, identifier: current.identifier) ?? current.replacingChildren(fresh)
    }
    button?.contextMenuInteraction?.updateVisibleMenu(update)
    if !isDropdown { ContextMenus.shared.updateVisibleMenu(update) }
  }

  private func find(_ elements: Array<UIMenuElement>, identifier: UIMenu.Identifier) -> UIMenu? {
    for case let menu as UIMenu in elements {
      if menu.identifier == identifier { return menu }
      if let nested = find(menu.children, identifier: identifier) { return nested }
    }
    return nil
  }

  func show(menu: MenuShowing) {
    guard !isShowing else { return }
    pending = menu
    DispatchQueue.main.async { [weak self] in if self?.pending != nil { self?.open() } }
  }

  private func open() {
    guard !isShowing, let anchor, let (_, view) = events.instance?.nativeAnchor(anchor) else { return }
    let container = Self.container(of: view)
    let button = readyButton()
    if button.superview !== container { container.addSubview(button) }
    button.frame = view.convert(view.bounds, to: container)
    button.performPrimaryAction()
  }

  private func readyButton() -> MenuButton {
    if let button, button.showing == nil, !button.hasEnded { return button }
    let fresh = MenuButton(
      onRequest: { [weak self] in self?.request() },
      onEnd: { [weak self] in self?.ended($0) })
    button = fresh
    return fresh
  }

  func dismiss() {
    pending = nil
    isShowing = false
    button?.contextMenuInteraction?.dismissMenu()
    if !isDropdown { ContextMenus.shared.dismissMenu() }
  }

  func userOpen() {
    DispatchQueue.main.async { [weak self] in self?.open() }
  }

  func userSelect(id: String, title: String) {
    select(id.isEmpty ? items.first { $0.title == title && $0.kind != "section" }?.id ?? "" : id)
  }

  func userDismiss() -> Bool {
    let wasShowing = isShowing
    dismiss()
    if wasShowing { events.dismissed(MenuDismissal(showing: showing)) }
    return true
  }
}

@MainActor
private final class ContextPresentation: NSObject, NSCopying {
  weak var menu: SnMenuView?
  var showing: Int?

  init(_ menu: SnMenuView) {
    self.menu = menu
  }

  func request() -> UIMenu? {
    let shown = menu?.request()
    showing = shown?.showing
    return shown?.menu
  }

  nonisolated func copy(with zone: NSZone? = nil) -> Any { self }
}

@MainActor
final class ContextMenus: NSObject, UIContextMenuInteractionDelegate {
  static let shared = ContextMenus()
  private let menus = NSHashTable<SnMenuView>.weakObjects()
  private var interactions: Array<UIContextMenuInteraction> = []

  func add(_ menu: SnMenuView) {
    menus.add(menu)
  }

  func remove(_ menu: SnMenuView) {
    menus.remove(menu)
  }

  func install(on view: UIView) {
    interactions.removeAll { $0.view == nil }
    guard !interactions.contains(where: { $0.view === view }) else { return }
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

  private func menu(at location: CGPoint, in view: UIView) -> SnMenuView? {
    let all = menus.allObjects.filter { $0.anchorView()?.isDescendant(of: view) == true }
    guard let first = all.first else { return nil }
    for node in first.hit(at: location, in: view) {
      if let menu = all.first(where: { $0.anchor == node }) { return menu }
    }
    return nil
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard let view = interaction.view, let menu = menu(at: location, in: view) else { return nil }
    let presentation = ContextPresentation(menu)
    return UIContextMenuConfiguration(identifier: presentation, previewProvider: nil) { _ in presentation.request() }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    guard let view = (configuration.identifier as? ContextPresentation)?.menu?.anchorView() else { return nil }
    return UITargetedPreview(view: view)
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    let presentation = configuration.identifier as? ContextPresentation
    presentation?.menu?.ended(presentation?.showing)
  }
}
