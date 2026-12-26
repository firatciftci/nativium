import AVFoundation
import Nativium
import Speech

@MainActor
public func registerNativiumSpeech() {
  registerNativeModules(RecognitionHost.self)
}

private final class Sink: @unchecked Sendable {
  private let lock = NSLock()
  private var target: SFSpeechAudioBufferRecognitionRequest?

  func set(_ request: SFSpeechAudioBufferRecognitionRequest?) {
    lock.withLock { target = request }
  }

  func append(_ buffer: AVAudioPCMBuffer) {
    lock.withLock { target?.append(buffer) }
  }
}

final class RecognitionHost: NSObject, SnRecognitionSpec, SFSpeechRecognitionTaskDelegate {
  private static var owner: ObjectIdentifier?

  private var id = -1.0
  private var settings: RecognitionRequest?
  private var recognizer: SFSpeechRecognizer?
  private var engine: AVAudioEngine?
  private let sink = Sink()
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var rotating: Set<ObjectIdentifier> = []
  private var quiet: Task<Void, Never>?
  private var hasSound = false
  private var hasAudio = false

  override init() {
    super.init()
  }

  isolated deinit {
    task?.cancel()
    teardown()
  }

  func start(request: RecognitionRequest) throws {
    if id >= 0 {
      task?.cancel()
      finish(error: "aborted")
    }
    id = request.id
    settings = request
    let started = request.id
    Task { @MainActor in
      let isAllowed = await authorized()
      guard self.id == started else { return }
      guard isAllowed else { return finish(error: "not-allowed") }
      begin(request)
    }
  }

  func stop(id: Double) throws {
    guard id == self.id, let task else { return }
    quiet?.cancel()
    endSound()
    endAudio()
    request?.endAudio()
    task.finish()
  }

  func abort(id: Double) throws {
    guard id == self.id else { return }
    task?.cancel()
    finish(error: "aborted")
  }

  @concurrent func available(langs: [String], quality: RecognitionQuality) async throws -> RecognitionAvailability {
    for lang in langs {
      guard let recognizer = Self.recognizer(for: lang), recognizer.supportsOnDeviceRecognition else { return .unavailable }
    }
    return .available
  }

  @concurrent func install(langs: [String], quality: RecognitionQuality) async throws -> Bool {
    try await available(langs: langs, quality: quality) == .available
  }

  @concurrent func microphone(isAsking: Bool) async throws -> MicrophoneState {
    if isAsking, AVAudioApplication.shared.recordPermission == .undetermined {
      _ = await AVAudioApplication.requestRecordPermission()
    }
    switch AVAudioApplication.shared.recordPermission {
    case .granted: return .granted
    case .denied: return .denied
    case .undetermined: return .prompt
    @unknown default: return .prompt
    }
  }

  private func authorized() async -> Bool {
    if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
      await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
        SFSpeechRecognizer.requestAuthorization { _ in done.resume() }
      }
    }
    return SFSpeechRecognizer.authorizationStatus() == .authorized
  }

  nonisolated private static func recognizer(for lang: String) -> SFSpeechRecognizer? {
    guard !lang.isEmpty else { return SFSpeechRecognizer() }
    let wanted = Locale(identifier: lang).identifier(.bcp47).lowercased()
    guard
      let locale = SFSpeechRecognizer.supportedLocales().first(where: {
        $0.identifier(.bcp47).lowercased() == wanted
      })
    else { return nil }
    return SFSpeechRecognizer(locale: locale)
  }

  private func begin(_ settings: RecognitionRequest) {
    guard let recognizer = Self.recognizer(for: settings.lang) else { return finish(error: "language-not-supported") }
    guard recognizer.isAvailable else { return finish(error: "service-not-allowed") }
    if settings.isLocal, !recognizer.supportsOnDeviceRecognition { return finish(error: "language-not-supported") }
    emit(.start)
    let session = AVAudioSession.sharedInstance()
    let engine = AVAudioEngine()
    self.engine = engine
    do {
      try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .mixWithOthers])
      try session.setActive(true)
      Self.owner = ObjectIdentifier(self)
      let input = engine.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0 else { return finish(error: "audio-capture") }
      let sink = sink
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { @Sendable buffer, _ in
        sink.append(buffer)
      }
      engine.prepare()
      try engine.start()
    } catch {
      return finish(error: "audio-capture")
    }
    self.recognizer = recognizer
    recognizer.queue = .main
    hasAudio = true
    emit(.audiostart)
    listen()
    wait(seconds: 5)
  }

  private func listen() {
    guard let recognizer, let settings else { return }
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
    request.shouldReportPartialResults = true
    request.taskHint = .dictation
    request.addsPunctuation = settings.hasPunctuation
    request.contextualStrings = settings.phrases.map(\.phrase)
    self.request = request
    sink.set(request)
    task = recognizer.recognitionTask(with: request, delegate: self)
  }

  private func wait(seconds: Double) {
    quiet?.cancel()
    quiet = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .seconds(seconds))
      guard !Task.isCancelled, let self else { return }
      self.silent()
    }
  }

  private func silent() {
    guard id >= 0, let task else { return }
    guard hasSound else {
      if settings?.isContinuous == true { return }
      task.cancel()
      return finish(error: "no-speech")
    }
    guard settings?.isContinuous == true else {
      try? stop(id: id)
      return
    }
    rotating.insert(ObjectIdentifier(task))
    endSound()
    request?.endAudio()
    task.finish()
    listen()
  }

  private func emit(_ stage: RecognitionStage, error: String = "", results: [RecognitionResult] = []) {
    emitUpdate(RecognitionUpdate(id: id, stage: stage, error: error, results: results))
  }

  private func endSound() {
    guard hasSound else { return }
    hasSound = false
    emit(.soundend)
  }

  private func endAudio() {
    stopEngine()
    guard hasAudio else { return }
    hasAudio = false
    emit(.audioend)
  }

  private func finish(error: String?) {
    guard id >= 0 else { return teardown() }
    endSound()
    endAudio()
    if let error { emit(.error, error: error) }
    emit(.end)
    id = -1
    teardown()
  }

  private func stopEngine() {
    sink.set(nil)
    guard let engine else { return }
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    self.engine = nil
    let session = AVAudioSession.sharedInstance()
    guard Self.owner == ObjectIdentifier(self), session.category == .playAndRecord,
      session.categoryOptions.contains(.mixWithOthers)
    else { return }
    Self.owner = nil
    try? session.setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func teardown() {
    quiet?.cancel()
    quiet = nil
    stopEngine()
    request = nil
    task = nil
    recognizer = nil
    rotating = []
    hasSound = false
    hasAudio = false
  }

  private func isOurs(_ task: ObjectIdentifier) -> Bool {
    task == self.task.map(ObjectIdentifier.init) || rotating.contains(task)
  }

  private func isCurrent(_ task: ObjectIdentifier) -> Bool {
    task == self.task.map(ObjectIdentifier.init)
  }

  private func results(_ alternatives: [RecognitionAlternative], isFinal: Bool) -> [RecognitionResult] {
    let limit = max(Int(settings?.maxAlternatives ?? 1), 1)
    return [RecognitionResult(isFinal: isFinal, alternatives: Array(alternatives.prefix(limit)))]
  }

  nonisolated private static func alternatives(_ transcriptions: [SFTranscription]) -> [RecognitionAlternative] {
    transcriptions.map { transcription in
      RecognitionAlternative(
        transcript: transcription.formattedString,
        confidence: Double(transcription.segments.map(\.confidence).max() ?? 0))
    }
  }

  nonisolated func speechRecognitionTask(
    _ task: SFSpeechRecognitionTask, didHypothesizeTranscription transcription: SFTranscription
  ) {
    let key = ObjectIdentifier(task)
    let heard = Self.alternatives([transcription])
    MainActor.assumeIsolated {
      guard isCurrent(key) else { return }
      if !hasSound {
        hasSound = true
        emit(.soundstart)
      }
      wait(seconds: 1.5)
      if settings?.hasInterimResults == true {
        emit(.result, results: results(heard, isFinal: false))
      }
    }
  }

  nonisolated func speechRecognitionTask(
    _ task: SFSpeechRecognitionTask, didFinishRecognition recognitionResult: SFSpeechRecognitionResult
  ) {
    let key = ObjectIdentifier(task)
    let isCanceling = task.state == .canceling
    let heard = Self.alternatives(recognitionResult.transcriptions)
    MainActor.assumeIsolated {
      guard isOurs(key), !isCanceling else { return }
      emit(.result, results: results(heard, isFinal: true))
      if isCurrent(key), settings?.isContinuous != true { try? stop(id: id) }
    }
  }

  nonisolated func speechRecognitionTask(_ task: SFSpeechRecognitionTask, didFinishSuccessfully successfully: Bool) {
    let key = ObjectIdentifier(task)
    let code = (task.error as NSError?)?.code
    MainActor.assumeIsolated {
      if rotating.remove(key) != nil { return }
      guard isCurrent(key) else { return }
      finish(error: successfully ? nil : code == 1110 ? "no-speech" : "aborted")
    }
  }

  nonisolated func speechRecognitionTaskWasCancelled(_ task: SFSpeechRecognitionTask) {
    let key = ObjectIdentifier(task)
    MainActor.assumeIsolated {
      guard isCurrent(key) else { return }
      finish(error: nil)
    }
  }
}
