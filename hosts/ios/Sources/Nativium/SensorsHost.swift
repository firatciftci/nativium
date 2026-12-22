import CoreMotion

private let standardGravity = 9.80665

private struct Quaternion {
  var x: Double
  var y: Double
  var z: Double
  var w: Double

  static func around(x: Double = 0, y: Double = 0, z: Double = 0, angle: Double) -> Quaternion {
    let sine = sin(angle / 2)
    return Quaternion(x: x * sine, y: y * sine, z: z * sine, w: cos(angle / 2))
  }

  static func * (p: Quaternion, q: Quaternion) -> Quaternion {
    Quaternion(
      x: p.w * q.x + p.x * q.w + p.y * q.z - p.z * q.y,
      y: p.w * q.y - p.x * q.z + p.y * q.w + p.z * q.x,
      z: p.w * q.z + p.x * q.y - p.y * q.x + p.z * q.w,
      w: p.w * q.w - p.x * q.x - p.y * q.y - p.z * q.z)
  }
}

final class SensorsHost: SnSensorsSpec {
  private let manager = CMMotionManager()
  private var frequencies: [SensorKind: Double] = [:]
  private var frame: CMAttitudeReferenceFrame?

  isolated deinit {
    manager.stopAccelerometerUpdates()
    manager.stopDeviceMotionUpdates()
  }

  func has(kind: SensorKind) throws -> Bool {
    switch kind {
    case .accelerometer: manager.isAccelerometerAvailable
    case .absoluteOrientation:
      manager.isDeviceMotionAvailable
        && CMMotionManager.availableAttitudeReferenceFrames().contains(.xMagneticNorthZVertical)
    default: manager.isDeviceMotionAvailable
    }
  }

  func start(kind: SensorKind, frequency: Double) throws {
    frequencies[kind] = frequency
    update()
  }

  func stop(kind: SensorKind) throws {
    frequencies[kind] = nil
    update()
  }

  private func update() {
    if let rate = frequencies[.accelerometer] {
      manager.accelerometerUpdateInterval = 1 / rate
      if !manager.isAccelerometerActive {
        manager.startAccelerometerUpdates(to: .main) { [weak self] data, _ in
          guard let acceleration = data?.acceleration else { return }
          let (x, y, z) = (acceleration.x, acceleration.y, acceleration.z)
          MainActor.assumeIsolated {
            self?.emit(.accelerometer, x: -x * standardGravity, y: -y * standardGravity, z: -z * standardGravity)
          }
        }
      }
    } else if manager.isAccelerometerActive {
      manager.stopAccelerometerUpdates()
    }
    guard let rate = frequencies.filter({ $0.key != .accelerometer }).values.max() else {
      manager.stopDeviceMotionUpdates()
      frame = nil
      return
    }
    manager.deviceMotionUpdateInterval = 1 / rate
    let wanted: CMAttitudeReferenceFrame =
      frequencies[.absoluteOrientation] == nil ? .xArbitraryZVertical : .xMagneticNorthZVertical
    if manager.isDeviceMotionActive, frame == wanted { return }
    manager.stopDeviceMotionUpdates()
    frame = wanted
    manager.startDeviceMotionUpdates(using: wanted, to: .main) { [weak self] motion, _ in
      guard let motion else { return }
      let user = motion.userAcceleration
      let gravity = motion.gravity
      let rotation = motion.rotationRate
      let attitude =
        Quaternion.around(z: 1, angle: motion.attitude.yaw) * Quaternion.around(x: 1, angle: motion.attitude.pitch)
        * Quaternion.around(y: 1, angle: motion.attitude.roll)
      MainActor.assumeIsolated {
        guard let self else { return }
        let g = standardGravity
        self.emit(.linearAcceleration, x: -user.x * g, y: -user.y * g, z: -user.z * g)
        self.emit(.gravity, x: -gravity.x * g, y: -gravity.y * g, z: -gravity.z * g)
        self.emit(.gyroscope, x: rotation.x, y: rotation.y, z: rotation.z)
        self.emit(.relativeOrientation, attitude)
        self.emit(.absoluteOrientation, Quaternion.around(z: 1, angle: .pi / 2) * attitude)
      }
    }
  }

  private func emit(_ kind: SensorKind, x: Double, y: Double, z: Double) {
    guard frequencies[kind] != nil else { return }
    nativeLatest(kind.rawValue) { emitSampled(SensorSample(kind: kind, x: x, y: y, z: z, w: 0)) }
  }

  private func emit(_ kind: SensorKind, _ q: Quaternion) {
    guard frequencies[kind] != nil else { return }
    nativeLatest(kind.rawValue) { emitSampled(SensorSample(kind: kind, x: q.x, y: q.y, z: q.z, w: q.w)) }
  }
}
