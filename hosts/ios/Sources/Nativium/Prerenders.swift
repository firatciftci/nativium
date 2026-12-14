import UIKit

@MainActor
@_spi(Dev) public final class Prerenders {
  private var views: [String: NativiumView] = [:]
  private weak var controller: UIViewController?
  private let make: (URL) -> NativiumView
  private let load: (NativiumView) -> Void
  private let discard: (NativiumView) -> Void

  public init(
    controller: UIViewController, make: @escaping (URL) -> NativiumView,
    load: @escaping (NativiumView) -> Void, discard: @escaping (NativiumView) -> Void = { _ in }
  ) {
    self.controller = controller
    self.make = make
    self.load = load
    self.discard = discard
  }

  private var active: NativiumView? { controller?.view as? NativiumView }

  public func attach(_ view: NativiumView) {
    view.onReload = { [weak self, weak view] in
      guard let self, let view else { return }
      guard view === active else {
        cancel(view)
        return
      }
      if !activate(view.url) { load(view) }
    }
    view.onPrerender = { [weak self, weak view] url in
      guard let self, let view, view === active else { return }
      start(url, beside: view)
    }
    view.onCancelPrerender = { [weak self, weak view] url in
      guard let self, let view, view === active || view.url == url else { return }
      if let found = views[url.absoluteString] { cancel(found) }
    }
  }

  private func start(_ url: URL, beside current: NativiumView) {
    let key = url.absoluteString
    guard views[key] == nil, let parent = current.superview else { return }
    let view = make(url)
    view.prerender()
    view.isHidden = true
    view.accessibilityElementsHidden = true
    view.frame = current.frame
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    parent.insertSubview(view, belowSubview: current)
    views[key] = view
    attach(view)
    load(view)
  }

  private func activate(_ url: URL?) -> Bool {
    let next = url.flatMap { views.removeValue(forKey: $0.absoluteString) }
    cancelAll()
    guard let next, let controller, let current = active else { return false }
    next.isHidden = false
    next.accessibilityElementsHidden = false
    current.flushStorage()
    controller.view = next
    next.activate()
    current.removeFromSuperview()
    discard(current)
    return true
  }

  private func cancel(_ view: NativiumView) {
    guard let key = views.first(where: { $0.value === view })?.key else { return }
    views[key] = nil
    view.removeFromSuperview()
    discard(view)
  }

  public func cancelAll() {
    let all = views.values
    views = [:]
    for view in all {
      view.removeFromSuperview()
      discard(view)
    }
  }
}
