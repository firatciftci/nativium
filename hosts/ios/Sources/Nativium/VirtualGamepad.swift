#if DEBUG
  import GameController

  @MainActor
  enum VirtualGamepad {
    private static var controller: GCVirtualController?
    private static var isInstalled = false

    static func install() {
      guard !isInstalled else { return }
      isInstalled = true
      let center = CFNotificationCenterGetDarwinNotifyCenter()
      for name in [
        "dev.nativium.gamepad.connect", "dev.nativium.gamepad.disconnect", "dev.nativium.gamepad.press",
        "dev.nativium.gamepad.release",
      ] {
        CFNotificationCenterAddObserver(
          center, nil,
          { _, _, name, _, _ in
            let action = (name?.rawValue as String?)?.split(separator: ".").last.map(String.init) ?? ""
            DispatchQueue.main.async { MainActor.assumeIsolated { VirtualGamepad.run(action) } }
          }, name as CFString, nil, .deliverImmediately)
      }
    }

    private static func run(_ action: String) {
      if action == "press" || action == "release" {
        controller?.setValue(action == "press" ? 1 : 0, forButtonElement: GCInputButtonA)
        return
      }
      if action == "connect" {
        guard controller == nil else { return }
        let configuration = GCVirtualController.Configuration()
        configuration.elements = [
          GCInputLeftThumbstick, GCInputRightThumbstick, GCInputButtonA, GCInputButtonB, GCInputButtonX,
          GCInputButtonY, GCInputLeftShoulder, GCInputRightShoulder, GCInputLeftTrigger, GCInputRightTrigger,
        ]
        let created = GCVirtualController(configuration: configuration)
        controller = created
        created.connect()
      } else {
        controller?.disconnect()
        controller = nil
      }
    }
  }
#endif
