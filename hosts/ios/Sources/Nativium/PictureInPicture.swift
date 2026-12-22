import AVFoundation
import AVKit
import UIKit

@MainActor final class PictureInPictureSession: NSObject, @MainActor AVPictureInPictureControllerDelegate,
  @MainActor AVPictureInPictureSampleBufferPlaybackDelegate
{
  var onChange: (Bool, CGSize) -> Void = { _, _ in }
  var onPlay: (Bool) -> Void = { _ in }
  var isPaused: () -> Bool = { true }
  var range: () -> CMTimeRange = { .invalid }
  private var controller: AVPictureInPictureController?
  private var layer: CALayer?
  private var isStarting = false
  private var deadline: Timer?
  private var wantsActive = false
  private var size = CGSize.zero
  private var screen: UIScreen?
  private(set) var isActive = false

  static var isSupported: Bool { AVPictureInPictureController.isPictureInPictureSupported() }

  func start(playerLayer: AVPlayerLayer?, sampleLayer: AVSampleBufferDisplayLayer?, videoSize: CGSize, screen: UIScreen?) {
    self.screen = screen
    size = windowSize(videoSize)
    if isActive {
      onChange(true, size)
      return
    }
    wantsActive = true
    let target: CALayer? = sampleLayer ?? playerLayer
    if controller == nil || layer !== target {
      reset()
      let source: AVPictureInPictureController.ContentSource
      if let sampleLayer {
        source = .init(sampleBufferDisplayLayer: sampleLayer, playbackDelegate: self)
      } else if let playerLayer {
        source = .init(playerLayer: playerLayer)
      } else {
        fail()
        return
      }
      let made = AVPictureInPictureController(contentSource: source)
      made.delegate = self
      made.requiresLinearPlayback = false
      controller = made
      layer = target
    }
    AudioSessionPolicy.activate(video: true)
    deadline?.invalidate()
    deadline = Timer.scheduledTimer(withTimeInterval: 3, repeats: false) { [weak self] _ in
      Task { @MainActor in
        guard let self, self.wantsActive, !self.isActive else { return }
        self.fail()
      }
    }
    startIfPossible()
  }

  func stop() {
    wantsActive = false
    deadline?.invalidate()
    guard let controller, controller.isPictureInPictureActive else {
      if isActive {
        isActive = false
        onChange(false, .zero)
      }
      return
    }
    controller.stopPictureInPicture()
  }

  func invalidate() {
    controller?.invalidatePlaybackState()
  }

  func reset() {
    isStarting = false
    deadline?.invalidate()
    if controller?.isPictureInPictureActive == true { controller?.stopPictureInPicture() }
    controller = nil
    layer = nil
  }

  private func startIfPossible() {
    guard wantsActive, !isActive, !isStarting, let controller else { return }
    if controller.isPictureInPicturePossible { controller.startPictureInPicture() }
    Task { @MainActor [weak self] in
      try? await Task.sleep(for: .milliseconds(200))
      self?.startIfPossible()
    }
  }

  private func fail() {
    wantsActive = false
    isStarting = false
    deadline?.invalidate()
    onChange(false, .zero)
  }

  private func windowSize(_ video: CGSize) -> CGSize {
    let bounds = screen?.bounds ?? .zero
    let width = (min(bounds.width, bounds.height) * 0.6).rounded()
    guard video.width > 0, video.height > 0 else { return CGSize(width: width, height: (width * 9 / 16).rounded()) }
    return CGSize(width: width, height: (width * video.height / video.width).rounded())
  }

  func pictureInPictureControllerWillStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
    isStarting = true
  }

  func pictureInPictureControllerDidStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
    isStarting = false
    deadline?.invalidate()
    guard wantsActive else {
      pictureInPictureController.stopPictureInPicture()
      return
    }
    isActive = true
    onChange(true, size)
  }

  func pictureInPictureController(
    _ pictureInPictureController: AVPictureInPictureController,
    failedToStartPictureInPictureWithError error: any Error
  ) {
    isStarting = false
    fail()
  }

  func pictureInPictureControllerDidStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
    isStarting = false
    wantsActive = false
    guard isActive else { return }
    isActive = false
    onChange(false, .zero)
  }

  func pictureInPictureController(
    _ pictureInPictureController: AVPictureInPictureController,
    restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void
  ) {
    completionHandler(true)
  }

  func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, setPlaying playing: Bool) {
    onPlay(playing)
  }

  func pictureInPictureControllerTimeRangeForPlayback(_ pictureInPictureController: AVPictureInPictureController)
    -> CMTimeRange
  {
    range()
  }

  func pictureInPictureControllerIsPlaybackPaused(_ pictureInPictureController: AVPictureInPictureController) -> Bool {
    isPaused()
  }

  func pictureInPictureController(
    _ pictureInPictureController: AVPictureInPictureController,
    didTransitionToRenderSize newRenderSize: CMVideoDimensions
  ) {
    let scale = screen?.scale ?? 1
    let rendered = CGSize(
      width: (CGFloat(newRenderSize.width) / scale).rounded(), height: (CGFloat(newRenderSize.height) / scale).rounded())
    guard rendered.width > 0, rendered.height > 0, rendered != size else { return }
    size = rendered
    if isActive { onChange(true, size) }
  }

  func pictureInPictureController(
    _ pictureInPictureController: AVPictureInPictureController,
    skipByInterval skipInterval: CMTime,
    completion completionHandler: @escaping () -> Void
  ) {
    completionHandler()
  }
}
