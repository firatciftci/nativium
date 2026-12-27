import UIKit

@MainActor
final class MenuButton: UIButton {
  private let onRequest: () -> UIMenu?
  private let onEnd: (MenuButton) -> Void
  private(set) var hasEnded = false

  init(onRequest: @escaping () -> UIMenu?, onEnd: @escaping (MenuButton) -> Void) {
    self.onRequest = onRequest
    self.onEnd = onEnd
    super.init(frame: .zero)
    showsMenuAsPrimaryAction = true
    preferredMenuElementOrder = .fixed
    backgroundColor = .clear
    menu = UIMenu(children: [
      UIDeferredMenuElement.uncached { [weak self] completion in
        completion(self?.onRequest()?.children ?? [])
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
    onEnd(self)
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
  private var pending: Array<MenuItem>?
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

  func request() -> UIMenu? {
    if let pending {
      items = pending
      self.pending = nil
    } else {
      guard let entries = events.request(), !entries.isEmpty else { return nil }
      items = entries
    }
    isShowing = true
    return UIMenu(children: elements(-1))
  }

  func ended() {
    guard isShowing else { return }
    isShowing = false
    DispatchQueue.main.async { [weak self] in self?.events.dismissed() }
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
    guard let reply = events.select(MenuSelection(id: id)), reply.keep else {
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

  func show(items: Array<MenuItem>) {
    guard !isShowing else { return }
    pending = items
    open()
  }

  private func open() {
    DispatchQueue.main.async { [weak self] in
      guard let self, !isShowing, let anchor, let (_, view) = events.instance?.nativeAnchor(anchor) else { return }
      let container = Self.container(of: view)
      let button = readyButton()
      if button.superview !== container { container.addSubview(button) }
      button.frame = view.convert(view.bounds, to: container)
      button.performPrimaryAction()
    }
  }

  private func readyButton() -> MenuButton {
    if let button, !button.hasEnded { return button }
    let fresh = MenuButton(
      onRequest: { [weak self] in self?.request() },
      onEnd: { [weak self] ending in if self?.button === ending { self?.ended() } })
    button = fresh
    return fresh
  }

  func dismiss() {
    isShowing = false
    button?.contextMenuInteraction?.dismissMenu()
    if !isDropdown { ContextMenus.shared.dismissMenu() }
  }

  func userOpen() {
    open()
  }

  func userSelect(id: String, title: String) {
    select(id.isEmpty ? items.first { $0.title == title && $0.kind != "section" }?.id ?? "" : id)
  }

  func userDismiss() -> Bool {
    let wasShowing = isShowing
    dismiss()
    if wasShowing { events.dismissed() }
    return true
  }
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

  private func menu(_ configuration: UIContextMenuConfiguration) -> SnMenuView? {
    guard let id = configuration.identifier as? NSValue else { return nil }
    return menus.allObjects.first { NSValue(nonretainedObject: $0) == id }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard let view = interaction.view, let menu = menu(at: location, in: view) else { return nil }
    return UIContextMenuConfiguration(identifier: NSValue(nonretainedObject: menu), previewProvider: nil) {
      [weak menu] _ in menu?.request()
    }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    guard let view = menu(configuration)?.anchorView() else { return nil }
    return UITargetedPreview(view: view)
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    menu(configuration)?.ended()
  }
}
