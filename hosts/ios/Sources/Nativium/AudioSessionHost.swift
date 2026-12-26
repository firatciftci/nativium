import AVFoundation

@MainActor enum AudioSessionPolicy {
  private(set) static var type = AudioSessionType.auto
  static var isInterrupted = false
  private static var owner = Owner()

  static func take(_ host: AudioSessionHost, _ next: AudioSessionType) {
    owner.take(host)
    type = next
  }

  static func leave(_ host: AudioSessionHost) {
    if owner.leave(host) { type = .auto }
  }

  static func activate(video: Bool) {
    let session = AVAudioSession.sharedInstance()
    switch type {
    case .auto, .playback, .transientSolo:
      try? session.setCategory(.playback, mode: video ? .moviePlayback : .default)
    case .transient:
      try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers, .duckOthers])
    case .ambient:
      try? session.setCategory(.ambient)
    case .playAndRecord:
      try? session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
    }
    try? session.setActive(true)
  }
}

final class AudioSessionHost: SnAudiosessionSpec {
  private var isWanted = false
  private var observer: NSObjectProtocol?

  isolated deinit {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    AudioSessionPolicy.leave(self)
  }

  func setType(type: AudioSessionType) throws {
    AudioSessionPolicy.take(self, type)
    if isWanted, !AudioSessionPolicy.isInterrupted { AudioSessionPolicy.activate(video: false) }
  }

  func setActive(isActive: Bool) throws {
    isWanted = isActive
    guard isActive else {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      emitState(AudioSessionChange(state: .inactive))
      return
    }
    if !AudioSessionPolicy.isInterrupted { AudioSessionPolicy.activate(video: false) }
    emitState(AudioSessionChange(state: AudioSessionPolicy.isInterrupted ? .interrupted : .active))
  }

  func observe(_ member: SnAudiosessionObservable, active: Bool) {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    guard active else { return }
    observer = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
    ) { [weak self] note in
      let began =
        (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
        == .began
      MainActor.assumeIsolated { self?.interrupted(began) }
    }
  }

  private func interrupted(_ began: Bool) {
    AudioSessionPolicy.isInterrupted = began
    guard isWanted else { return }
    if !began { AudioSessionPolicy.activate(video: false) }
    emitState(AudioSessionChange(state: began ? .interrupted : .active))
  }
}
