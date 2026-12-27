import AVFoundation
import AVKit
import Accelerate
import NativiumCore
import UIKit

private final class FullscreenPlayer: AVPlayerViewController {
  var onClose: () -> Void = {}

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isBeingDismissed || presentingViewController == nil { onClose() }
  }
}

final class SnMediaView: UIView, @MainActor AVPlayerViewControllerDelegate, SnMediaViewSpec {
  let player = AVPlayer()
  private let events: SnMediaEvents
  private let screen = AVPlayerViewController()
  private let posterView = UIImageView()
  private let cueOverlay = CueOverlay()
  private let stream = TrackRenderer()
  private var streamSize = CGSize.zero
  private let bar = UIStackView()
  private let toggle = UIButton(type: .system)
  private let slider = UISlider()
  private let clock = UILabel()
  private var output: AVPlayerItemVideoOutput?
  private var lastBuffer: CVPixelBuffer?
  private var turn = (angle: UInt32(0), isMirrored: false)
  private var source = ""
  private var blobLoader: BlobResourceLoader?
  private var posterTask: URLSessionDataTask?
  private var timeObserver: Any?
  private var observations: Array<NSKeyValueObservation> = []
  private var itemObservations: Array<NSKeyValueObservation> = []
  private var notices: Array<NSObjectProtocol> = []
  private var hasMetadata = false
  private var isSeeking = false
  private var isScrubbing = false
  private var reported = (time: 0.0, stamp: CACurrentMediaTime(), rate: 0.0)
  private var level = 0
  private weak var presented: FullscreenPlayer?
  private var sourcePlayer: SourcePlayer?
  private let picture = PictureInPictureSession()
  private var pictureLayer: AVPlayerLayer?
  private var sourceDuration = 0.0
  private var metrics = (total: 0, dropped: 0)
  private let tap = AudioTap()
  private var tapSource: UInt32 = 0

  var kind = "video" {
    didSet { layoutKind() }
  }

  var showsControls = false {
    didSet {
      screen.showsPlaybackControls = showsControls
      bar.isHidden = !showsControls || kind != "audio"
    }
  }

  var poster = "" {
    didSet {
      if poster != oldValue { loadPoster() }
    }
  }

  var showsPoster = true {
    didSet { posterView.isHidden = !showsPoster || posterView.image == nil }
  }

  var wantsPlaying = false {
    didSet {
      picture.invalidate()
      sourcePlayer?.wantsPlaying = wantsPlaying
      guard wantsPlaying != oldValue else { return }
      apply()
    }
  }

  var rate: Float = 1 {
    didSet {
      sourcePlayer?.rate = rate
      guard sourcePlayer == nil else { return }
      player.defaultRate = rate
      if wantsPlaying { player.rate = rate }
    }
  }

  var fit = "contain" {
    didSet {
      let gravity: AVLayerVideoGravity = fit == "fill" ? .resize : fit == "cover" ? .resizeAspectFill : .resizeAspect
      screen.videoGravity = gravity
      stream.layer.videoGravity = gravity
      sourcePlayer?.layer.videoGravity = gravity
      posterView.contentMode = fit == "fill" ? .scaleToFill : fit == "cover" ? .scaleAspectFill : .scaleAspectFit
      setNeedsLayout()
    }
  }

  var position: Array<Double> = [0.5, 0.5] {
    didSet { setNeedsLayout() }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let fitted = fittedVideo()
    screen.view.frame = fitted
    stream.place(in: fitted)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    sourcePlayer?.layer.frame = fitted
    pictureLayer?.frame = fitted
    CATransaction.commit()
  }

  private func fittedVideo() -> CGRect {
    let size =
      sourcePlayer?.size ?? (stream.isAttached ? streamSize : player.currentItem?.presentationSize ?? .zero)
    guard size.width > 0, size.height > 0, bounds.width > 0, bounds.height > 0 else { return bounds }
    let contain = min(bounds.width / size.width, bounds.height / size.height)
    let scale: CGFloat
    switch fit {
    case "fill": return bounds
    case "cover": scale = max(bounds.width / size.width, bounds.height / size.height)
    case "none": scale = 1
    case "scale-down": scale = min(contain, 1)
    default: scale = contain
    }
    let drawn = CGSize(width: size.width * scale, height: size.height * scale)
    return CGRect(
      x: (bounds.width - drawn.width) * CGFloat(position.first ?? 0.5),
      y: (bounds.height - drawn.height) * CGFloat(position.count > 1 ? position[1] : 0.5),
      width: drawn.width, height: drawn.height)
  }

  init(events: SnMediaEvents) {
    self.events = events
    super.init(frame: .zero)
    clipsToBounds = true
    backgroundColor = .clear
    player.automaticallyWaitsToMinimizeStalling = true
    screen.player = player
    screen.delegate = self
    screen.showsPlaybackControls = false
    screen.allowsPictureInPicturePlayback = false
    screen.view.backgroundColor = .clear
    screen.view.frame = bounds
    addSubview(screen.view)
    layer.addSublayer(stream.layer)
    stream.onSize = { [weak self] size in
      self?.streamSize = size
      self?.setNeedsLayout()
    }
    posterView.frame = bounds
    posterView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    posterView.contentMode = .scaleAspectFit
    posterView.isHidden = true
    posterView.isUserInteractionEnabled = false
    addSubview(posterView)
    cueOverlay.frame = bounds
    cueOverlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(cueOverlay)
    buildBar()
    observePlayer()
    picture.onChange = { [weak self] active, size in
      self?.events.picture(MediaPicture(active: active, width: Double(size.width), height: Double(size.height)))
    }
    picture.onPlay = { [weak self] playing in
      self?.events.user(MediaAction(action: playing ? "play" : "pause"))
    }
    picture.isPaused = { [weak self] in !(self?.wantsPlaying ?? false) }
    picture.range = { [weak self] in
      let duration = self?.sourceDuration ?? 0
      guard duration.isFinite, duration > 0 else { return CMTimeRange(start: .negativeInfinity, duration: .positiveInfinity) }
      return CMTimeRange(start: .zero, duration: CMTime(seconds: duration, preferredTimescale: 600))
    }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    var responder = next
    while let current = responder, !(current is UIViewController) { responder = current.next }
    guard window != nil, screen.parent == nil, let parent = responder as? UIViewController else { return }
    parent.addChild(screen)
    screen.didMove(toParent: parent)
  }

  private func buildBar() {
    toggle.setImage(UIImage(systemName: "play.fill"), for: .normal)
    toggle.addAction(UIAction { [weak self] _ in self?.togglePressed() }, for: .touchUpInside)
    slider.addAction(UIAction { [weak self] _ in self?.sliderMoved() }, for: .valueChanged)
    slider.addAction(UIAction { [weak self] _ in self?.sliderReleased() }, for: [.touchUpInside, .touchUpOutside])
    clock.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
    clock.text = "0:00 / 0:00"
    bar.axis = .horizontal
    bar.spacing = 8
    bar.alignment = .center
    bar.isLayoutMarginsRelativeArrangement = true
    bar.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12)
    bar.backgroundColor = .secondarySystemBackground
    bar.layer.cornerRadius = 27
    for item in [toggle, slider, clock] as Array<UIView> { bar.addArrangedSubview(item) }
    bar.frame = bounds
    bar.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    bar.isHidden = true
    addSubview(bar)
  }

  private func layoutKind() {
    screen.view.isHidden = kind == "audio"
    bar.isHidden = !showsControls || kind != "audio"
  }

  private func observePlayer() {
    observations = [
      player.observe(\.rate, options: [.new]) { [weak self] _, _ in
        Task { @MainActor in self?.rateChanged() }
      },
      player.observe(\.volume, options: [.new]) { [weak self] _, _ in
        Task { @MainActor in self?.volumeChanged() }
      },
      player.observe(\.isMuted, options: [.new]) { [weak self] _, _ in
        Task { @MainActor in self?.volumeChanged() }
      },
    ]
    timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 4), queue: .main) {
      [weak self] time in
      MainActor.assumeIsolated { self?.tick(time) }
    }
  }

  private func observe(_ item: AVPlayerItem) {
    itemObservations = [
      item.observe(\.status, options: [.new]) { [weak self] _, _ in
        Task { @MainActor in self?.statusChanged() }
      },
      item.observe(\.loadedTimeRanges, options: [.new]) { [weak self] _, _ in
        Task { @MainActor in self?.rangesChanged() }
      },
      item.observe(\.isPlaybackLikelyToKeepUp, options: [.new]) { [weak self] _, _ in
        Task { @MainActor in self?.bufferChanged() }
      },
      item.observe(\.isPlaybackBufferEmpty, options: [.new]) { [weak self] _, _ in
        Task { @MainActor in self?.bufferChanged() }
      },
    ]
    let center = NotificationCenter.default
    for notice in notices { center.removeObserver(notice) }
    notices = [
      center.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) {
        [weak self] _ in
        MainActor.assumeIsolated { self?.reachedEnd() }
      },
      center.addObserver(forName: AVPlayerItem.timeJumpedNotification, object: item, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.jumped() }
      },
      center.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification, object: item, queue: .main) {
        [weak self] _ in
        MainActor.assumeIsolated { self?.failedToEnd() }
      },
    ]
  }

  private func failedToEnd() {
    events.error(MediaFailure(code: 2, message: "MEDIA_ERR_NETWORK"))
  }

  func update(_ props: SnMediaProps, changed: SnMediaProps.Changed) {
    if changed.contains(.kind) { kind = props.kind }
    if changed.contains(.controls) { showsControls = props.controls }
    if changed.contains(.poster) { poster = props.poster }
    if changed.contains(.showPoster) { showsPoster = props.showPoster }
    if changed.contains(.source) {
      picture.stop()
      picture.reset()
      attachSource(props.source)
    }
    if changed.contains(.sourceDuration) {
      sourceDuration = props.sourceDuration
      picture.invalidate()
    }
    if changed.contains(.muted) {
      player.isMuted = props.muted
      sourcePlayer?.isMuted = props.muted
    }
    if changed.contains(.volume) {
      player.volume = Float(props.volume)
      sourcePlayer?.volume = Float(props.volume)
    }
    if changed.contains(.tap) || changed.contains(.muted) || changed.contains(.volume) {
      let wasTapped = tapSource != 0
      tapSource = UInt32(truncatingIfNeeded: props.tap)
      tap.set(source: tapSource, gain: props.muted ? 0 : Float(props.volume))
      sourcePlayer?.tapSource = tapSource
      sourcePlayer?.tapGain = props.muted ? 0 : Float(props.volume)
      if !wasTapped, tapSource != 0, let item = player.currentItem { tap.attach(to: item) }
    }
    if changed.contains(.source) || changed.contains(.sourceEnded) { sourcePlayer?.isEnded = props.sourceEnded }
    if changed.contains(.rate) { rate = Float(props.rate) }
    if changed.contains(.fit) { fit = props.fit }
    if changed.contains(.position) { position = props.position }
    if changed.contains(.src) { load(props.src) }
    if changed.contains(.track) {
      streamSize = .zero
      stream.attach(UInt32(truncatingIfNeeded: props.track))
      setNeedsLayout()
    }
    if changed.contains(.playing) { wantsPlaying = props.playing }
    if changed.contains(.cues) { cueOverlay.cues = props.cues }
  }

  private func attachSource(_ id: Int) {
    sourcePlayer?.close()
    sourcePlayer = nil
    guard id != 0 else { return }
    let source = SourcePlayer()
    source.layer.videoGravity = screen.videoGravity
    source.isMuted = player.isMuted
    source.volume = player.volume
    source.rate = rate
    source.tapSource = tapSource
    source.tapGain = player.isMuted ? 0 : player.volume
    metrics = (total: 0, dropped: 0)
    source.onTime = { [weak self] time in self?.moved(to: time) }
    source.onSeeked = { [weak self] time in self?.events.seeked(MediaTime(time: time)) }
    source.onEnded = { [weak self] in self?.events.ended() }
    source.onSize = { [weak self] _ in self?.setNeedsLayout() }
    layer.insertSublayer(source.layer, above: screen.view.layer)
    sourcePlayer = source
    source.wantsPlaying = wantsPlaying
    setNeedsLayout()
  }

  func sourceFormat(track: Int, format: Int, described: MediaSourceFormat) {
    sourcePlayer?.format(track: track, format: format, described: described)
  }

  func sourceFrames(track: Int, packed: RawSpan) {
    sourcePlayer?.frames(track: track, packed: packed)
  }

  func sourceRemove(track: Int, ids: RawSpan) {
    sourcePlayer?.remove(track: track, ids: ids)
  }

  private func load(_ src: String) {
    guard src != source else { return }
    source = src
    hasMetadata = false
    reported = (0, CACurrentMediaTime(), 0)
    level = 0
    lastBuffer = nil
    itemObservations = []
    guard !src.isEmpty, let url = URL(string: src) else {
      player.replaceCurrentItem(with: nil)
      return
    }
    let item: AVPlayerItem
    if let entry = Blobs.read(url) {
      let asset = AVURLAsset(url: url)
      let loader = BlobResourceLoader(entry: entry)
      asset.resourceLoader.setDelegate(loader, queue: loader.queue)
      blobLoader = loader
      item = AVPlayerItem(asset: asset)
    } else {
      blobLoader = nil
      item = AVPlayerItem(url: resolved(url))
    }
    let video = AVPlayerItemVideoOutput(pixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ])
    item.add(video)
    output = video
    observe(item)
    if tapSource != 0 { tap.attach(to: item) }
    player.replaceCurrentItem(with: item)
  }

  private func statusChanged() {
    guard let item = player.currentItem else { return }
    switch item.status {
    case .readyToPlay:
      guard !hasMetadata else { return }
      hasMetadata = true
      turn = Self.turn(of: item)
      let duration = item.duration
      let size = item.presentationSize
      events.metadata(
        MediaMetadata(
          duration: duration.isIndefinite ? 0 : duration.seconds, live: duration.isIndefinite,
          width: Double(size.width), height: Double(size.height)))
      rangesChanged()
      bufferChanged()
      apply()
      setNeedsLayout()
    case .failed:
      let error = item.error as NSError?
      let code = hasMetadata ? (error?.domain == NSURLErrorDomain ? 2 : 3) : 4
      events.error(MediaFailure(code: code, message: error?.localizedDescription ?? "MEDIA_ELEMENT_ERROR: Format error"))
    default:
      break
    }
  }

  private func ranges(_ list: Array<NSValue>) -> Array<Array<Double>> {
    list.map { value in
      let range = value.timeRangeValue
      return [range.start.seconds, range.end.seconds]
    }
  }

  private func rangesChanged() {
    guard let item = player.currentItem, hasMetadata else { return }
    let loaded = ranges(item.loadedTimeRanges)
    let duration = item.duration.seconds
    let isDone = loaded.contains { $0[0] <= 0.05 && $0[1] >= duration - 0.05 }
    let detail = MediaBuffered(buffered: loaded, seekable: ranges(item.seekableTimeRanges), done: isDone)
    events.instance?.nativeLatest { events.buffered(detail) }
  }

  private func bufferChanged() {
    guard let item = player.currentItem, hasMetadata else { return }
    let next = item.isPlaybackLikelyToKeepUp || item.isPlaybackBufferFull ? 4 : item.isPlaybackBufferEmpty ? 2 : 3
    guard next != level else { return }
    level = next
    events.ready(MediaLevel(level: next))
  }

  private func apply() {
    if wantsPlaying, source.isEmpty { AudioSessionPolicy.activate(video: kind == "video") }
    guard hasMetadata else { return }
    if wantsPlaying {
      AudioSessionPolicy.activate(video: kind == "video")
      player.playImmediately(atRate: rate)
    } else {
      player.pause()
    }
    updateBar()
  }

  private var isAtEnd: Bool {
    guard let item = player.currentItem, item.duration.isNumeric else { return false }
    return item.currentTime().seconds >= item.duration.seconds - 0.05
  }

  private func rateChanged() {
    updateBar()
    guard hasMetadata, !isSeeking else { return }
    if player.rate == 0, wantsPlaying, !isAtEnd, player.timeControlStatus == .paused {
      wantsPlaying = false
      events.user(MediaAction(action: "pause"))
    } else if player.rate > 0, !wantsPlaying {
      wantsPlaying = true
      events.user(MediaAction(action: "play"))
    }
  }

  private func volumeChanged() {
    events.volume(MediaVolume(volume: Double(player.volume), muted: player.isMuted))
  }

  private func tick(_ time: CMTime) {
    guard hasMetadata, !isSeeking else { return }
    reported = (time.seconds, CACurrentMediaTime(), Double(player.rate))
    moved(to: time.seconds)
    updateBar()
  }

  private func moved(to time: Double) {
    events.instance?.nativeLatest { events.time(MediaTime(time: time)) }
  }

  private func reachedEnd() {
    events.ended()
  }

  private func jumped() {
    guard hasMetadata, !isSeeking else { return }
    let time = player.currentTime().seconds
    let expected = reported.time + (CACurrentMediaTime() - reported.stamp) * reported.rate
    reported = (time, CACurrentMediaTime(), Double(player.rate))
    guard abs(time - expected) > 0.5 else { return }
    events.seek(MediaTime(time: time))
    events.seeked(MediaTime(time: time))
  }

  func seek(time: Double) {
    if let sourcePlayer {
      sourcePlayer.seek(time)
      return
    }
    isSeeking = true
    let target = CMTime(seconds: time, preferredTimescale: 600)
    player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] isFinished in
      Task { @MainActor in
        guard let self, isFinished else { return }
        self.isSeeking = false
        self.reported = (self.player.currentTime().seconds, CACurrentMediaTime(), Double(self.player.rate))
        self.events.seeked(MediaTime(time: self.player.currentTime().seconds))
        self.level = 0
        self.bufferChanged()
        self.apply()
      }
    }
  }

  func fullscreen(isActive: Bool) {
    if !isActive {
      presented?.dismiss(animated: true)
      return
    }
    guard presented == nil, kind == "video", let parent = events.instance?.nativeView?.presenter() else { return }
    let full = FullscreenPlayer()
    full.player = player
    full.modalPresentationStyle = .fullScreen
    full.onClose = { [weak self] in
      self?.screen.player = self?.player
      self?.events.fullscreen(MediaFullscreen(active: false))
    }
    presented = full
    parent.present(full, animated: true) { [weak self] in
      self?.events.fullscreen(MediaFullscreen(active: true))
    }
  }

  private static func turn(of item: AVPlayerItem) -> (angle: UInt32, isMirrored: Bool) {
    let track = item.tracks.lazy.compactMap(\.assetTrack).first { $0.mediaType == .video }
    guard let matrix = track?.value(forKey: "preferredTransform") as? CGAffineTransform else { return (0, false) }
    let isMirrored = matrix.a * matrix.d < matrix.b * matrix.c
    let side: CGFloat = isMirrored ? -1 : 1
    let quarters = (atan2(side * matrix.b, side * matrix.a) / (.pi / 2)).rounded()
    return (UInt32(quarters * 90 + 360) % 360, isMirrored)
  }

  func frame(previous: Int) -> MediaFrame? {
    let id = UInt32(previous)
    var rotation: UInt32 = 0
    var isMirrored = false
    if stream.isAttached {
      (lastBuffer, rotation) = stream.latest
    } else if let output, let item = player.currentItem {
      (rotation, isMirrored) = turn
      let time = item.currentTime()
      if output.hasNewPixelBuffer(forItemTime: time),
        let buffer = output.copyPixelBuffer(forItemTime: time, itemTimeForDisplay: nil)
      {
        lastBuffer = buffer
      }
    }
    guard let buffer = lastBuffer, CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_32BGRA else { return nil }
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { return nil }
    let width = CVPixelBufferGetWidth(buffer)
    let height = CVPixelBufferGetHeight(buffer)
    let stride = CVPixelBufferGetBytesPerRow(buffer)
    var pixels = Array<UInt8>(repeating: 0, count: width * height * 4)
    let stored = pixels.withUnsafeMutableBytes { target -> UInt32 in
      var source = vImage_Buffer(data: base, height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: stride)
      var destination = vImage_Buffer(
        data: target.baseAddress, height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: width * 4)
      if isMirrored {
        vImageHorizontalReflect_ARGB8888(&source, &destination, vImage_Flags(kvImageNoFlags))
        source = destination
      }
      let order: Array<UInt8> = [2, 1, 0, 3]
      vImagePermuteChannels_ARGB8888(&source, &destination, order, vImage_Flags(kvImageNoFlags))
      return sn_canvas_put_frame(id, UInt32(width), UInt32(height), rotation, target.baseAddress, width * 4)
    }
    let isTurned = rotation == 90 || rotation == 270
    return stored == 0 ? nil : MediaFrame(id: Int(stored), width: isTurned ? height : width, height: isTurned ? width : height)
  }

  private func loadPoster() {
    posterTask?.cancel()
    posterView.image = nil
    posterView.isHidden = true
    guard !poster.isEmpty, let url = URL(string: poster) else { return }
    let scale = traitCollection.displayScale
    let task = URLSession.shared.dataTask(with: resolved(url)) { [weak self] data, _, _ in
      guard let data, let picture = Self.picture(data, scale: scale) else { return }
      Task { @MainActor in
        guard let self, self.poster == url.absoluteString else { return }
        self.posterView.image = picture.image
        self.posterView.isHidden = !self.showsPoster
        self.events.poster(MediaPoster(width: picture.natural.width, height: picture.natural.height))
      }
    }
    posterTask = task
    task.resume()
  }

  private func resolved(_ url: URL) -> URL {
    events.instance?.nativeView?.bundled(url) ?? url
  }

  private nonisolated static func picture(_ data: Data, scale: CGFloat) -> (image: UIImage, natural: CGSize)? {
    if let image = UIImage(data: data) {
      return (image, CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale))
    }
    guard let vector = Vector(data),
      let image = vector.render(
        vector.natural, pixels: CGSize(width: vector.natural.width * scale, height: vector.natural.height * scale))
    else { return nil }
    return (UIImage(cgImage: image, scale: scale, orientation: .up), vector.natural)
  }


  private func togglePressed() {
    wantsPlaying.toggle()
    events.user(MediaAction(action: wantsPlaying ? "play" : "pause"))
  }

  private func sliderMoved() {
    guard let item = player.currentItem, item.duration.isNumeric else { return }
    isScrubbing = true
    let time = Double(slider.value) * item.duration.seconds
    clock.text = "\(Self.format(time)) / \(Self.format(item.duration.seconds))"
  }

  private func sliderReleased() {
    guard let item = player.currentItem, item.duration.isNumeric else { return }
    isScrubbing = false
    let time = Double(slider.value) * item.duration.seconds
    events.seek(MediaTime(time: time))
    seek(time: time)
  }

  private func updateBar() {
    guard kind == "audio" else { return }
    toggle.setImage(UIImage(systemName: wantsPlaying ? "pause.fill" : "play.fill"), for: .normal)
    guard !isScrubbing, let item = player.currentItem, item.duration.isNumeric, item.duration.seconds > 0 else { return }
    let time = player.currentTime().seconds
    slider.value = Float(time / item.duration.seconds)
    clock.text = "\(Self.format(time)) / \(Self.format(item.duration.seconds))"
  }

  private static func format(_ seconds: Double) -> String {
    let whole = Int(max(0, seconds.isFinite ? seconds : 0))
    return String(format: "%d:%02d", whole / 60, whole % 60)
  }

  func playerViewController(
    _ playerViewController: AVPlayerViewController,
    willBeginFullScreenPresentationWithAnimationCoordinator coordinator: any UIViewControllerTransitionCoordinator
  ) {
    events.fullscreen(MediaFullscreen(active: true))
  }

  func playerViewController(
    _ playerViewController: AVPlayerViewController,
    willEndFullScreenPresentationWithAnimationCoordinator coordinator: any UIViewControllerTransitionCoordinator
  ) {
    coordinator.animate(alongsideTransition: nil) { [weak self] context in
      guard !context.isCancelled else { return }
      self?.events.fullscreen(MediaFullscreen(active: false))
    }
  }

  func pictureInPicture(isActive: Bool) throws {
    guard isActive else {
      picture.stop()
      return
    }
    if let sourcePlayer {
      picture.start(playerLayer: nil, sampleLayer: sourcePlayer.layer, videoSize: sourcePlayer.size, screen: window?.windowScene?.screen)
    } else if stream.isAttached {
      picture.start(playerLayer: nil, sampleLayer: stream.layer, videoSize: streamSize, screen: window?.windowScene?.screen)
    } else {
      picture.start(playerLayer: playerLayer(), sampleLayer: nil, videoSize: player.currentItem?.presentationSize ?? .zero, screen: window?.windowScene?.screen)
    }
  }

  private func playerLayer() -> AVPlayerLayer {
    if let pictureLayer { return pictureLayer }
    let made = AVPlayerLayer(player: player)
    made.videoGravity = .resizeAspect
    made.frame = fittedVideo()
    layer.insertSublayer(made, below: screen.view.layer)
    pictureLayer = made
    return made
  }

  private var renderer: AVSampleBufferVideoRenderer? {
    sourcePlayer?.layer.sampleBufferRenderer ?? (stream.isAttached ? stream.layer.sampleBufferRenderer : nil)
  }

  private func refreshMetrics() {
    renderer?.loadVideoPerformanceMetrics { [weak self] found in
      guard let found else { return }
      let counts = (total: found.totalNumberOfFrames, dropped: found.numberOfDroppedFrames)
      Task { @MainActor in self?.metrics = counts }
    }
  }

  func quality() throws -> MediaQuality {
    if renderer != nil {
      refreshMetrics()
      let total = max(sourcePlayer?.decodedFrames ?? 0, metrics.total)
      return MediaQuality(total: total, dropped: min(metrics.dropped, total))
    }
    guard let item = player.currentItem else { return MediaQuality(total: 0, dropped: 0) }
    let rate = item.tracks.first { $0.assetTrack?.mediaType == .video }?.currentVideoFrameRate ?? 0
    let shown = Int((item.currentTime().seconds * Double(rate)).rounded(.down))
    var dropped = 0
    for event in item.accessLog()?.events ?? [] where event.numberOfDroppedVideoFrames > 0 {
      dropped += event.numberOfDroppedVideoFrames
    }
    return MediaQuality(total: max(0, shown) + dropped, dropped: dropped)
  }

  func close() {
    picture.stop()
    picture.reset()
    pictureLayer?.removeFromSuperlayer()
    pictureLayer = nil
    sourcePlayer?.close()
    sourcePlayer = nil
    stream.detach()
    posterTask?.cancel()
    presented?.dismiss(animated: false)
    player.pause()
    player.replaceCurrentItem(with: nil)
    if let timeObserver { player.removeTimeObserver(timeObserver) }
    timeObserver = nil
    observations = []
    itemObservations = []
    for notice in notices { NotificationCenter.default.removeObserver(notice) }
    notices = []
    screen.willMove(toParent: nil)
    screen.removeFromParent()
  }
}
