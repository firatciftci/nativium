import UIKit

@MainActor final class BackSwipe {
  enum Action: Int32 {
    case none = 0
    case close = 1
    case history = 2
  }

  private unowned let owner: UIView
  private let back: (Bool) -> Bool
  private var snapshots: Dictionary<Int32, UIView> = [:]
  private var recorded: Array<Int32> = []
  private(set) var step: Int32 = -1
  private(set) var action = Action.none
  private var backdrop: UIView?
  private var dim: UIView?
  private var plate: UIView?
  private var movers: Array<UIView> = []
  private var size = CGSize.zero
  private var offset: CGFloat = 0
  private var target: Int32?
  private var isSettling = false
  private var isCommitted = false
  private var watchdog: DispatchWorkItem?
  private var warning: (any NSObjectProtocol)?

  static let parallax: CGFloat = 0.3
  static let dimming: CGFloat = 0.1
  static let kept = 6
  static let watchdogDelay: TimeInterval = 3

  init(owner: UIView, back: @escaping (Bool) -> Bool) {
    self.owner = owner
    self.back = back
    warning = NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.forget() }
    }
  }

  isolated deinit {
    if let warning { NotificationCenter.default.removeObserver(warning) }
  }

  var isActive: Bool { backdrop != nil }

  func report(step next: Int32, action raw: Int32) {
    action = Action(rawValue: raw) ?? .none
    guard next != step else { return }
    if step >= 0, !isActive, let snapshot = owner.snapshotView(afterScreenUpdates: false) {
      remember(snapshot, for: step)
    }
    step = next
    if next == target { isCommitted = true }
  }

  func begin() -> Bool {
    guard action == .history, !isActive, step > 0 else { return false }
    let bounds = owner.bounds
    size = bounds.size
    movers = owner.subviews
    let container = UIView(frame: bounds)
    container.isUserInteractionEnabled = false
    container.clipsToBounds = true
    let below = snapshots[step - 1] ?? blank(bounds)
    below.transform = .identity
    below.frame = bounds
    container.addSubview(below)
    let shade = UIView(frame: bounds)
    shade.backgroundColor = .black
    container.addSubview(shade)
    let page = UIView(frame: bounds)
    page.isUserInteractionEnabled = false
    page.backgroundColor = owner.backgroundColor
    page.layer.shadowColor = UIColor.black.cgColor
    page.layer.shadowOpacity = 0.2
    page.layer.shadowRadius = 10
    page.layer.shadowOffset = .zero
    page.layer.shadowPath = UIBezierPath(rect: bounds).cgPath
    owner.insertSubview(container, at: 0)
    owner.insertSubview(page, aboveSubview: container)
    movers.append(page)
    backdrop = container
    dim = shade
    plate = page
    target = step - 1
    isCommitted = false
    isSettling = false
    move(0)
    return true
  }

  func move(_ translation: CGFloat) {
    guard isActive, !isSettling else { return }
    offset = min(max(translation, 0), size.width)
    apply(offset)
  }

  func end(velocity: CGFloat) {
    guard isActive, !isSettling else { return }
    let progress = size.width > 0 ? offset / size.width : 0
    let isComplete = velocity > 250 || (velocity > -250 && progress > 0.5)
    settle(to: isComplete && back(true) ? size.width : 0, velocity: velocity)
  }

  func cancel() {
    guard isActive, !isSettling else { return }
    settle(to: 0, velocity: 0)
  }

  func didApply() {
    plate?.backgroundColor = owner.backgroundColor
    guard isActive, isSettling, offset >= size.width, isCommitted else { return }
    finish()
  }

  func layout() -> Bool {
    guard isActive else { return false }
    if owner.bounds.size != size { finish() }
    return isActive
  }

  private func settle(to destination: CGFloat, velocity: CGFloat) {
    isSettling = true
    let distance = destination - offset
    let relative = abs(distance) < 1 ? 0 : velocity / distance
    offset = destination
    UIView.animate(
      springDuration: 0.5, bounce: 0, initialSpringVelocity: relative, delay: 0, options: [.beginFromCurrentState],
      animations: { self.apply(destination) },
      completion: { _ in
        MainActor.assumeIsolated { self.settled() }
      })
  }

  private func settled() {
    guard isActive else { return }
    if offset < size.width || isCommitted {
      finish()
      return
    }
    let item = DispatchWorkItem { [weak self] in
      MainActor.assumeIsolated { self?.finish() }
    }
    watchdog = item
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.watchdogDelay, execute: item)
  }

  private func apply(_ x: CGFloat) {
    let width = max(size.width, 1)
    let progress = min(max(x / width, 0), 1)
    let shift = CGAffineTransform(translationX: x, y: 0)
    for view in movers { view.transform = shift }
    backdrop?.subviews.first?.transform = CGAffineTransform(translationX: -Self.parallax * width * (1 - progress), y: 0)
    dim?.alpha = Self.dimming * (1 - progress)
  }

  private func finish() {
    watchdog?.cancel()
    watchdog = nil
    for view in movers { view.transform = .identity }
    backdrop?.removeFromSuperview()
    plate?.removeFromSuperview()
    backdrop = nil
    dim = nil
    plate = nil
    movers = []
    target = nil
    isSettling = false
    isCommitted = false
    offset = 0
  }

  private func blank(_ bounds: CGRect) -> UIView {
    let view = UIView(frame: bounds)
    view.backgroundColor = owner.backgroundColor
    return view
  }

  private func remember(_ snapshot: UIView, for key: Int32) {
    snapshot.isUserInteractionEnabled = false
    snapshots[key] = snapshot
    recorded.removeAll { $0 == key }
    recorded.append(key)
    while recorded.count > Self.kept {
      snapshots[recorded.removeFirst()] = nil
    }
  }

  private func forget() {
    guard !isActive else { return }
    snapshots.removeAll()
    recorded.removeAll()
  }
}
