import AVFoundation

final class SpeechHost: NSObject, SnSpeechSpec, AVSpeechSynthesizerDelegate {
  private let synthesizer = AVSpeechSynthesizer()
  private var spoken: [ObjectIdentifier: Double] = [:]
  private var observer: NSObjectProtocol?

  override init() {
    super.init()
    synthesizer.delegate = self
    synthesizer.usesApplicationAudioSession = false
  }

  isolated deinit {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    synthesizer.stopSpeaking(at: .immediate)
  }

  func voices() throws -> [SpeechVoice] {
    AVSpeechSynthesisVoice.speechVoices()
      .filter { !$0.voiceTraits.contains(.isPersonalVoice) }
      .map { SpeechVoice(voiceURI: $0.identifier, name: $0.name, lang: $0.language, isLocal: true, isDefault: true) }
  }

  func speak(request: SpeechRequest) throws {
    let utterance = AVSpeechUtterance(string: request.text)
    let rate = Float(request.rate)
    utterance.rate =
      rate < 1
      ? rate * AVSpeechUtteranceDefaultSpeechRate
      : AVSpeechUtteranceDefaultSpeechRate + (rate - 1) * (AVSpeechUtteranceMaximumSpeechRate - AVSpeechUtteranceDefaultSpeechRate)
    utterance.volume = Float(request.volume)
    utterance.pitchMultiplier = Float(request.pitch)
    let language = request.lang.isEmpty ? AVSpeechSynthesisVoice.currentLanguageCode() : request.lang
    utterance.voice =
      AVSpeechSynthesisVoice(identifier: request.voiceURI) ?? AVSpeechSynthesisVoice(language: language)
    spoken = [ObjectIdentifier(utterance): request.id]
    synthesizer.speak(utterance)
  }

  func stop() throws {
    spoken = [:]
    synthesizer.stopSpeaking(at: .immediate)
  }

  func pause() throws {
    synthesizer.pauseSpeaking(at: .immediate)
  }

  func resume() throws {
    synthesizer.continueSpeaking()
  }

  func observe(_ member: SnSpeechObservable, active: Bool) {
    guard member == .voicesChanged else { return }
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    guard active else { return }
    observer = NotificationCenter.default.addObserver(
      forName: AVSpeechSynthesizer.availableVoicesDidChangeNotification, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.emitVoicesChanged() }
    }
  }

  private nonisolated func report(_ utterance: AVSpeechUtterance, _ kind: SpeechProgressKind, _ range: NSRange? = nil) {
    let key = ObjectIdentifier(utterance)
    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        guard let self, let id = self.spoken[key] else { return }
        if kind == .end || kind == .error { self.spoken[key] = nil }
        self.emitProgress(
          SpeechProgress(
            id: id, kind: kind, charIndex: Double(range?.location ?? 0), charLength: Double(range?.length ?? 0)))
      }
    }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
    report(utterance, .start)
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    report(utterance, .end)
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didPause utterance: AVSpeechUtterance) {
    report(utterance, .pause)
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didContinue utterance: AVSpeechUtterance) {
    report(utterance, .resume)
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    report(utterance, .end)
  }

  nonisolated func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer, willSpeakRangeOfSpeechString characterRange: NSRange,
    utterance: AVSpeechUtterance
  ) {
    report(utterance, .word, characterRange)
  }
}
