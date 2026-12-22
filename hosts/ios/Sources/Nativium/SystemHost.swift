import Network
import UIKit

final class SystemHost: SnSystemSpec {
  private var paths: NWPathMonitor?
  private var online = true
  private var locale: NSObjectProtocol?

  isolated deinit {
    paths?.cancel()
    if let locale { NotificationCenter.default.removeObserver(locale) }
  }

  func version() -> SystemVersion {
    let version = UIDevice.current.systemVersion.split(separator: ".")
    return SystemVersion(browser: "\(version.first ?? "0").\(version.count > 1 ? version[1] : "0")", model: "")
  }

  func isOnline() -> Bool {
    monitor().currentPath.status == .satisfied
  }

  func wasDiscarded() -> Bool {
    let window = Restoration.of(nativeView)
    defer { window.isDiscarded = false }
    return window.isDiscarded
  }

  func scale() -> Double {
    nativeView?.displayScale ?? 1
  }

  func observe(_ member: SnSystemObservable, active: Bool) {
    switch member {
    case .online:
      guard active else { return }
      online = isOnline()
    case .languages:
      if let locale { NotificationCenter.default.removeObserver(locale) }
      locale = nil
      guard active else { return }
      locale = NotificationCenter.default.addObserver(
        forName: NSLocale.currentLocaleDidChangeNotification, object: nil, queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated { self?.emitLanguages(Locale.preferredLanguages) }
      }
    case .scaled: break
    }
  }

  private func monitor() -> NWPathMonitor {
    if let paths { return paths }
    let monitor = NWPathMonitor()
    let first = DispatchSemaphore(value: 0)
    monitor.pathUpdateHandler = { [weak self] path in
      first.signal()
      let isOnline = path.status == .satisfied
      Task { @MainActor [weak self] in self?.networkChanged(isOnline) }
    }
    monitor.start(queue: DispatchQueue(label: "dev.nativium.network"))
    _ = first.wait(timeout: .now() + .milliseconds(250))
    paths = monitor
    return monitor
  }

  private func networkChanged(_ next: Bool) {
    guard next != online else { return }
    online = next
    emitOnline(next)
  }
}
