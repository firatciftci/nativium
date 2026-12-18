import Nativium
import UIKit

final class NavigationBarView: UIView, NvNavigationBarViewSpec, NativePresentingView {
  private let events: NvNavigationBarEvents
  private weak var controller: UIViewController?

  init(events: NvNavigationBarEvents) {
    self.events = events
    super.init(frame: .zero)
    isUserInteractionEnabled = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  func update(_ props: NvNavigationBarProps, changed: NvNavigationBarProps.Changed) {
    guard let controller = controller ?? events.instance?.nativeController() else { return }
    self.controller = controller
    let navigationItem = controller.navigationItem
    navigationItem.title = props.heading
    navigationItem.subtitle = props.subheading.isEmpty ? nil : props.subheading
    navigationItem.largeTitleDisplayMode = UINavigationItem.LargeTitleDisplayMode.never
    if changed.contains(.items) || changed.contains(.back) {
      var leading: [UIBarButtonItem] = []
      var trailing: [UIBarButtonItem] = []
      if props.back { leading.append(backItem()) }
      for each in props.items {
        if each.placement == "leading" { leading.append(barItem(each)) } else { trailing.append(barItem(each)) }
      }
      navigationItem.leftBarButtonItems = leading
      navigationItem.rightBarButtonItems = trailing.reversed()
    }
    controller.navigationController?.setNavigationBarHidden(false, animated: false)
  }

  private func backItem() -> UIBarButtonItem {
    let events = events
    let image = UIImage(systemName: "chevron.backward")
    let item = UIBarButtonItem(
      title: "Back", image: image, primaryAction: UIAction(title: "Back", image: image) { _ in events.back() })
    if #available(iOS 27.0, *) { item.visibilityPriority = .high }
    return item
  }

  private func barItem(_ each: BarItem) -> UIBarButtonItem {
    let events = events
    let id = each.id
    let image = each.symbol.isEmpty ? nil : UIImage(systemName: each.symbol)
    let item = UIBarButtonItem(
      title: each.title, image: image,
      primaryAction: UIAction(title: each.title, image: image) { _ in events.item(BarItemTap(id: id)) })
    item.isEnabled = !each.disabled
    item.accessibilityLabel = each.title
    if #available(iOS 27.0, *) {
      switch each.priority {
      case "high": item.visibilityPriority = .high
      case "low": item.visibilityPriority = .low
      default: item.visibilityPriority = .standard
      }
    }
    return item
  }

  func close() {
    guard let controller else { return }
    let navigationItem = controller.navigationItem
    navigationItem.title = nil
    navigationItem.subtitle = nil
    navigationItem.leftBarButtonItems = nil
    navigationItem.rightBarButtonItems = nil
    controller.navigationController?.setNavigationBarHidden(true, animated: false)
    self.controller = nil
  }
}
