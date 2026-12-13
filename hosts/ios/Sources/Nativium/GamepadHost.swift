import CoreHaptics
import GameController

private let slotCount = 8
private let standardButtonCount = 17
private let hapticSharpness: Float = 1

@MainActor
private final class Rumble {
  private var engine: CHHapticEngine?
  private var player: CHHapticPatternPlayer?

  init(_ haptics: GCDeviceHaptics, _ locality: GCHapticsLocality) {
    guard let engine = haptics.createEngine(withLocality: locality) else { return }
    engine.playsHapticsOnly = true
    engine.isAutoShutdownEnabled = false
    engine.stoppedHandler = { [weak engine] reason in
      if reason != .gameControllerDisconnect { try? engine?.start() }
    }
    engine.resetHandler = { [weak engine] in try? engine?.start() }
    self.engine = engine
  }

  func start() -> Bool {
    guard let engine else { return true }
    return (try? engine.start()) != nil
  }

  func update(_ intensity: Double) {
    guard let engine else { return }
    let value = Float(min(max(intensity, 0), 1))
    if value == 0 {
      try? player?.stop(atTime: 0)
      player = nil
      return
    }
    let isNew = player == nil
    if isNew {
      let event = CHHapticEvent(
        eventType: .hapticContinuous,
        parameters: [
          CHHapticEventParameter(parameterID: .hapticIntensity, value: 1),
          CHHapticEventParameter(parameterID: .hapticSharpness, value: hapticSharpness),
        ],
        relativeTime: 0,
        duration: TimeInterval(GCHapticDurationInfinite))
      guard let pattern = try? CHHapticPattern(events: [event], parameters: []) else { return }
      player = try? engine.makePlayer(with: pattern)
    }
    guard let player else { return }
    do {
      try player.sendParameters(
        [
          CHHapticDynamicParameter(parameterID: .hapticIntensityControl, value: value, relativeTime: 0),
          CHHapticDynamicParameter(parameterID: .hapticSharpnessControl, value: hapticSharpness, relativeTime: 0),
        ],
        atTime: 0)
      if isNew { try player.start(atTime: 0) }
    } catch {
      try? player.stop(atTime: 0)
      self.player = nil
    }
  }

  func stop() {
    engine?.stop(completionHandler: nil)
  }
}

@MainActor
private final class Pad {
  let controller: GCController
  let vibration: GamepadVibration
  private var left: Rumble?
  private var right: Rumble?
  private var leftTrigger: Rumble?
  private var rightTrigger: Rumble?
  private var fallback: Rumble?
  private var isStarted = false

  init(_ controller: GCController) {
    self.controller = controller
    guard let haptics = controller.haptics else {
      vibration = .none
      return
    }
    let localities = haptics.supportedLocalities
    let hasTriggers = localities.contains(.leftTrigger) && localities.contains(.rightTrigger)
    let hasHandles = localities.contains(.leftHandle) && localities.contains(.rightHandle)
    vibration = hasTriggers ? .triggerRumble : .dualRumble
    if !hasHandles && !hasTriggers {
      fallback = Rumble(haptics, .default)
      return
    }
    if hasHandles {
      left = Rumble(haptics, .leftHandle)
      right = Rumble(haptics, .rightHandle)
    }
    if hasTriggers {
      leftTrigger = Rumble(haptics, .leftTrigger)
      rightTrigger = Rumble(haptics, .rightTrigger)
    }
  }

  private var rumbles: [Rumble] { [left, right, leftTrigger, rightTrigger, fallback].compactMap { $0 } }

  func vibrate(strong: Double, weak: Double, leftTrigger leftValue: Double, rightTrigger rightValue: Double) {
    if !isStarted { isStarted = rumbles.allSatisfy { $0.start() } }
    left?.update(strong)
    right?.update(weak)
    leftTrigger?.update(leftValue)
    rightTrigger?.update(rightValue)
    fallback?.update(min(max(strong + weak, 0), 1))
  }

  func shutDown() {
    for rumble in rumbles { rumble.stop() }
  }

  func state(index: Int) -> GamepadState? {
    guard let gamepad = controller.extendedGamepad else { return nil }
    func button(_ input: GCControllerButtonInput?) -> GamepadButtonState {
      GamepadButtonState(value: Double(input?.value ?? 0), pressed: input?.isPressed ?? false)
    }
    var buttons = [
      gamepad.buttonA, gamepad.buttonB, gamepad.buttonX, gamepad.buttonY,
      gamepad.leftShoulder, gamepad.rightShoulder, gamepad.leftTrigger, gamepad.rightTrigger,
      gamepad.buttonOptions, gamepad.buttonMenu, gamepad.leftThumbstickButton, gamepad.rightThumbstickButton,
      gamepad.dpad.up, gamepad.dpad.down, gamepad.dpad.left, gamepad.dpad.right, gamepad.buttonHome,
    ].map(button)
    let extra: GCControllerButtonInput? =
      switch gamepad {
      case let xbox as GCXboxGamepad: xbox.buttonShare
      case let dualSense as GCDualSenseGamepad: dualSense.touchpadButton
      case let dualShock as GCDualShockGamepad: dualShock.touchpadButton
      default: nil
      }
    if let extra { buttons.append(button(extra)) }
    return GamepadState(
      index: index,
      id: "\(controller.vendorName ?? "Unknown") (STANDARD GAMEPAD)",
      isStandard: true,
      axes: [
        Double(gamepad.leftThumbstick.xAxis.value), Double(-gamepad.leftThumbstick.yAxis.value),
        Double(gamepad.rightThumbstick.xAxis.value), Double(-gamepad.rightThumbstick.yAxis.value),
      ],
      buttons: buttons,
      vibration: vibration)
  }
}

final class GamepadHost: SnGamepadSpec {
  private var slots = [Pad?](repeating: nil, count: slotCount)
  private var observers: [NSObjectProtocol] = []
  private var isObserving = false
  private var isPending = false

  isolated deinit {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    for pad in slots { pad?.shutDown() }
  }

  private func start() {
    guard observers.isEmpty else { return }
    #if DEBUG
      VirtualGamepad.install()
    #endif
    let center = NotificationCenter.default
    observers = [NSNotification.Name.GCControllerDidConnect, .GCControllerDidDisconnect].map { name in
      center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.reconcile() }
      }
    }
    reconcile()
  }

  private func reconcile() {
    let controllers = GCController.controllers()
    for case let pad? in slots where !controllers.contains(where: { $0 === pad.controller }) {
      disconnect(pad.controller)
    }
    for controller in controllers { connect(controller) }
  }

  private func connect(_ controller: GCController) {
    guard let gamepad = controller.extendedGamepad,
      !slots.contains(where: { $0?.controller === controller }),
      let index = slots.firstIndex(where: { $0 == nil })
    else { return }
    slots[index] = Pad(controller)
    gamepad.valueChangedHandler = { [weak self] _, _ in
      MainActor.assumeIsolated { self?.changed() }
    }
    changed()
  }

  private func disconnect(_ controller: GCController) {
    guard let index = slots.firstIndex(where: { $0?.controller === controller }) else { return }
    slots[index]?.shutDown()
    slots[index] = nil
    changed()
  }

  private func changed() {
    guard isObserving, !isPending else { return }
    isPending = true
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isPending else { return }
      self.emitChanged(0)
    }
  }

  func activate(isActive: Bool) throws {
    start()
  }

  func sample() throws -> [GamepadState] {
    start()
    isPending = false
    return slots.enumerated().compactMap { index, pad in pad?.state(index: index) }
  }

  func vibrate(index: Int, strong: Double, weak: Double, leftTrigger: Double, rightTrigger: Double) throws {
    guard slots.indices.contains(index), let pad = slots[index] else { return }
    pad.vibrate(strong: strong, weak: weak, leftTrigger: leftTrigger, rightTrigger: rightTrigger)
  }

  func observe(_ member: SnGamepadObservable, active: Bool) {
    isObserving = active
    if active { start() }
  }
}
