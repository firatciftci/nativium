import CoreLocation
import Nativium

@MainActor
public func registerNativiumGeolocation() {
  registerNativeModules(GeolocationHost.self)
}

final class GeolocationHost: NSObject, SnGeolocationSpec, CLLocationManagerDelegate {
  private let manager = CLLocationManager()
  private var isRunning = false
  private var asking: [CheckedContinuation<Void, Never>] = []

  override init() {
    super.init()
    manager.delegate = self
  }

  isolated deinit {
    manager.stopUpdatingLocation()
  }

  func permissionState(name: GeolocationHostPermission) async -> GeolocationHostPermissionState {
    await currentState()
  }

  func requestPermission(name: GeolocationHostPermission) async -> GeolocationHostPermissionState {
    await ask()
    return await currentState()
  }

  private func currentState() -> GeolocationHostPermissionState {
    switch manager.authorizationStatus {
    case .authorizedAlways, .authorizedWhenInUse: .granted
    case .notDetermined: .prompt
    default: .denied
    }
  }

  private func ask() async {
    guard manager.authorizationStatus == .notDetermined else { return }
    await withCheckedContinuation { done in
      asking.append(done)
      manager.requestWhenInUseAuthorization()
    }
  }

  func start(isHighAccuracy: Bool) throws {
    manager.desiredAccuracy = isHighAccuracy ? kCLLocationAccuracyBest : kCLLocationAccuracyHundredMeters
    if isRunning { return }
    isRunning = true
    manager.startUpdatingLocation()
  }

  func stop() throws {
    isRunning = false
    manager.stopUpdatingLocation()
  }

  nonisolated func locationManagerDidChangeAuthorization(_ changed: CLLocationManager) {
    MainActor.assumeIsolated {
      guard self.manager.authorizationStatus != .notDetermined else { return }
      let waiting = asking
      asking = []
      for done in waiting { done.resume() }
    }
  }

  nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard let location = locations.last else { return }
    let reading = GeolocationReading(
      latitude: location.coordinate.latitude,
      longitude: location.coordinate.longitude,
      altitude: location.verticalAccuracy >= 0 ? location.altitude : nil,
      accuracy: location.horizontalAccuracy,
      altitudeAccuracy: location.verticalAccuracy >= 0 ? location.verticalAccuracy : nil,
      heading: location.course >= 0 ? location.course : nil,
      speed: location.speed >= 0 ? location.speed : nil,
      timestamp: location.timestamp.timeIntervalSince1970 * 1000)
    MainActor.assumeIsolated {
      if isRunning { nativeLatest { emitPositioned(reading) } }
    }
  }

  nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
    let code = (error as? CLError)?.code
    guard code != .locationUnknown else { return }
    MainActor.assumeIsolated {
      guard isRunning else { return }
      if code == .denied {
        emitFailed(GeolocationFailure(isDenied: true, message: "User denied Geolocation"))
      } else {
        emitFailed(GeolocationFailure(isDenied: false, message: "Position update is unavailable"))
      }
    }
  }
}
