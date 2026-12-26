import CoreHaptics
import Network
import UIKit
import UserNotifications

open class NativiumHostController: UIViewController {
  @_spi(Dev) public var prerenders: Prerenders?
  private var orientationLock: UIInterfaceOrientationMask?
  private var orientationOwner = Owner()
  private var keepsOrientation = false
  var isImmersive = false
  var isCanvasDark = false

  func lockOrientation(_ mask: UIInterfaceOrientationMask, isResizable: Bool, for owner: DeviceHost) {
    orientationOwner.take(owner)
    setOrientation(mask, isResizable: isResizable)
  }

  func unlockOrientation(for owner: DeviceHost) {
    if orientationOwner.leave(owner) { setOrientation(nil) }
  }

  private func setOrientation(_ mask: UIInterfaceOrientationMask?, isResizable: Bool = false) {
    orientationLock = mask
    keepsOrientation = isResizable && mask != .all
    setNeedsUpdateOfSupportedInterfaceOrientations()
    setNeedsUpdateOfPrefersInterfaceOrientationLocked()
    guard let window = viewIfLoaded?.window, let scene = window.windowScene else { return }
    let wanted = mask ?? UIApplication.shared.supportedInterfaceOrientations(for: window)
    scene.requestGeometryUpdate(.iOS(interfaceOrientations: wanted)) { _ in }
  }

  override open func didReceiveMemoryWarning() {
    super.didReceiveMemoryWarning()
    prerenders?.cancelAll()
  }

  override open var supportedInterfaceOrientations: UIInterfaceOrientationMask {
    orientationLock ?? super.supportedInterfaceOrientations
  }

  override open var prefersInterfaceOrientationLocked: Bool {
    keepsOrientation || super.prefersInterfaceOrientationLocked
  }

  override open var prefersStatusBarHidden: Bool {
    isImmersive || super.prefersStatusBarHidden
  }

  override open var preferredStatusBarStyle: UIStatusBarStyle {
    isCanvasDark ? .lightContent : .darkContent
  }

  override open var prefersHomeIndicatorAutoHidden: Bool {
    isImmersive || super.prefersHomeIndicatorAutoHidden
  }
}

final class DeviceHost: SnDeviceSpec {
  private var engine: CHHapticEngine?
  private var player: CHHapticPatternPlayer?
  private var batteryObservers: [NSObjectProtocol] = []
  private var paths: NWPathMonitor?
  private var path: NWPath?
  private var lastNetwork: NetworkReading?
  private weak var locked: NativiumHostController?

  private var controller: NativiumHostController? {
    nativeView?.hostController as? NativiumHostController
  }

  isolated deinit {
    paths?.cancel()
    for observer in batteryObservers { NotificationCenter.default.removeObserver(observer) }
    try? player?.stop(atTime: CHHapticTimeImmediate)
    locked?.unlockOrientation(for: self)
  }

  func pictureInPicture() throws -> Bool {
    PictureInPictureSession.isSupported
  }

  func setBadge(count: Double?) throws {
    UNUserNotificationCenter.current().setBadgeCount(Int(count ?? 0)) { _ in }
  }

  func vibrate(pattern: [Double]) throws {
    try? player?.stop(atTime: CHHapticTimeImmediate)
    player = nil
    guard !pattern.isEmpty, CHHapticEngine.capabilitiesForHardware().supportsHaptics else { return }
    var events: [CHHapticEvent] = []
    var time = 0.0
    for (index, duration) in pattern.enumerated() {
      let seconds = duration / 1000
      if index % 2 == 0, seconds > 0 {
        events.append(
          CHHapticEvent(
            eventType: .hapticContinuous,
            parameters: [
              CHHapticEventParameter(parameterID: .hapticIntensity, value: 1),
              CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.5),
            ], relativeTime: time, duration: seconds))
      }
      time += seconds
    }
    guard !events.isEmpty else { return }
    do {
      let engine = try self.engine ?? CHHapticEngine()
      self.engine = engine
      try engine.start()
      let player = try engine.makePlayer(with: CHHapticPattern(events: events, parameters: []))
      try player.start(atTime: CHHapticTimeImmediate)
      self.player = player
    } catch {
      engine = nil
    }
  }

  func keepAwake(isAwake: Bool) throws {
    UIApplication.shared.isIdleTimerDisabled = isAwake
  }

  func fullscreen(isActive: Bool, hasNavigation: Bool) throws {
    guard let controller else { return }
    controller.isImmersive = isActive
    controller.setNeedsStatusBarAppearanceUpdate()
    controller.setNeedsUpdateOfHomeIndicatorAutoHidden()
  }

  func orientation() throws -> OrientationReading {
    switch nativeView?.window?.windowScene?.effectiveGeometry.interfaceOrientation ?? .portrait {
    case .portraitUpsideDown: OrientationReading(type: "portrait-secondary", angle: 180)
    case .landscapeRight: OrientationReading(type: "landscape-primary", angle: 90)
    case .landscapeLeft: OrientationReading(type: "landscape-secondary", angle: 270)
    default: OrientationReading(type: "portrait-primary", angle: 0)
    }
  }

  @MainActor func lockOrientation(type: String) async throws {
    let mask: UIInterfaceOrientationMask =
      switch type {
      case "any": .all
      case "portrait-secondary": .portraitUpsideDown
      case "landscape-primary": .landscapeRight
      case "landscape-secondary": .landscapeLeft
      case "portrait": [.portrait, .portraitUpsideDown]
      case "landscape": .landscape
      default: .portrait
      }
    guard let window = nativeView?.window, let controller else { throw Self.cannotLock }
    let isResizable = Self.isResizable(window)
    guard !UIApplication.shared.supportedInterfaceOrientations(for: window).intersection(mask).isEmpty,
      !isResizable || mask.contains(Self.current(window))
    else { throw Self.cannotLock }
    locked = controller
    controller.lockOrientation(mask, isResizable: isResizable, for: self)
  }

  func unlockOrientation() throws {
    locked?.unlockOrientation(for: self)
    locked = nil
  }

  private static var cannotLock: DOMError {
    .notSupported("screen.orientation.lock() is not available on this device.")
  }

  @MainActor private static func isResizable(_ window: UIWindow) -> Bool {
    window.traitCollection.userInterfaceIdiom == .pad
      && Bundle.main.object(forInfoDictionaryKey: "UIRequiresFullScreen") as? Bool != true
  }

  @MainActor private static func current(_ window: UIWindow) -> UIInterfaceOrientationMask {
    let orientation = window.windowScene?.effectiveGeometry.interfaceOrientation ?? .portrait
    return UIInterfaceOrientationMask(rawValue: 1 << orientation.rawValue)
  }

  func battery() throws -> BatteryReading {
    let device = UIDevice.current
    device.isBatteryMonitoringEnabled = true
    let level = device.batteryLevel < 0 ? 1 : Double(device.batteryLevel)
    return switch device.batteryState {
    case .full: BatteryReading(charging: true, chargingTime: 0, dischargingTime: .infinity, level: level)
    case .charging: BatteryReading(charging: true, chargingTime: .infinity, dischargingTime: .infinity, level: level)
    case .unplugged: BatteryReading(charging: false, chargingTime: .infinity, dischargingTime: .infinity, level: level)
    default: BatteryReading(charging: true, chargingTime: 0, dischargingTime: .infinity, level: 1)
    }
  }

  func network() throws -> NetworkReading {
    reading(monitor().currentPath)
  }

  func observe(_ member: SnDeviceObservable, active: Bool) {
    switch member {
    case .batteryChanged:
      for observer in batteryObservers { NotificationCenter.default.removeObserver(observer) }
      batteryObservers = []
      guard active else { return }
      UIDevice.current.isBatteryMonitoringEnabled = true
      batteryObservers = [UIDevice.batteryLevelDidChangeNotification, UIDevice.batteryStateDidChangeNotification]
        .map { name in
          NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
              guard let self, let reading = try? self.battery() else { return }
              self.emitBatteryChanged(reading)
            }
          }
        }
    case .networkChanged:
      guard active else { return }
      lastNetwork = reading(monitor().currentPath)
    }
  }

  private func monitor() -> NWPathMonitor {
    if let paths { return paths }
    let monitor = NWPathMonitor()
    let first = DispatchSemaphore(value: 0)
    monitor.pathUpdateHandler = { [weak self] path in
      first.signal()
      Task { @MainActor [weak self] in self?.pathChanged(path) }
    }
    monitor.start(queue: DispatchQueue(label: "dev.nativium.device.network"))
    _ = first.wait(timeout: .now() + .milliseconds(250))
    paths = monitor
    return monitor
  }

  private func pathChanged(_ path: NWPath) {
    let next = reading(path)
    guard next != lastNetwork else { return }
    lastNetwork = next
    emitNetworkChanged(next)
  }

  private func reading(_ path: NWPath) -> NetworkReading {
    let type =
      path.status != .satisfied ? "none"
      : path.usesInterfaceType(.wifi) ? "wifi"
      : path.usesInterfaceType(.wiredEthernet) ? "ethernet"
      : path.usesInterfaceType(.cellular) ? "cellular"
      : path.availableInterfaces.isEmpty ? "unknown" : "other"
    let (rtt, downlink): (Double, Double) =
      switch type {
      case "none": (0, 0)
      case "wifi": (116, 2.342)
      case "ethernet": (90, 1.785)
      case "cellular": (137, 1.708)
      default: (115, 1.004)
      }
    return NetworkReading(
      type: type, rtt: rtt, downlink: downlink, downlinkMax: type == "none" ? 0 : .infinity,
      saveData: path.isConstrained)
  }
}
