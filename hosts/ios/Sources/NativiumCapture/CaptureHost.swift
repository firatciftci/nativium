import AVFoundation
import CoreMedia
import CoreVideo
import Nativium
import NativiumCore

@MainActor
public func registerNativiumCapture() {
  registerNativeModules(CaptureHost.self)
}

final class CaptureHost: NSObject, SnCaptureSpec {
  private var isObserving = false
  private var observers: [NSObjectProtocol] = []

  override init() {
    super.init()
  }

  isolated deinit {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
  }

  private static func cameras() -> [AVCaptureDevice] {
    AVCaptureDevice.DiscoverySession(
      deviceTypes: [.builtInWideAngleCamera, .builtInUltraWideCamera, .builtInTelephotoCamera, .external],
      mediaType: .video, position: .unspecified
    ).devices
  }

  private static func microphones() -> [AVCaptureDevice] {
    AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone, .external], mediaType: .audio, position: .unspecified)
      .devices
  }

  func sources() throws -> [CaptureSource] {
    var list: [CaptureSource] = []
    for device in Self.microphones() {
      list.append(
        CaptureSource(
          kind: .audioinput, id: device.uniqueID, label: device.localizedName, group: device.uniqueID, facing: "",
          formats: [[48000, 1]]))
    }
    for device in Self.cameras() {
      var formats: [[Double]] = []
      for format in device.formats {
        let size = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
        let rate = format.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 30
        let entry = [Double(size.width), Double(size.height), rate]
        if !formats.contains(entry) { formats.append(entry) }
      }
      let facing =
        switch device.position {
        case .front: "user"
        case .back: "environment"
        default: ""
        }
      list.append(
        CaptureSource(
          kind: .videoinput, id: device.uniqueID, label: device.localizedName, group: "videoinput:\(device.uniqueID)", facing: facing,
          formats: formats))
    }
    return list
  }

  func `open`(id: String, request: CaptureRequest) throws -> Int {
    guard let device = AVCaptureDevice(uniqueID: id) else { return 0 }
    let session = CaptureSession(device: device, request: request)
    return Int(session.start())
  }

  @concurrent func permission(name: CapturePermission, isAsking: Bool) async throws -> CaptureState {
    let type: AVMediaType = name == .camera ? .video : .audio
    switch AVCaptureDevice.authorizationStatus(for: type) {
    case .authorized: return .granted
    case .notDetermined:
      guard isAsking else { return .prompt }
      return await AVCaptureDevice.requestAccess(for: type) ? .granted : .denied
    default: return .denied
    }
  }

  func observe(_ member: SnCaptureObservable, active: Bool) {
    guard member == .changed, active != isObserving else { return }
    isObserving = active
    if !active {
      for observer in observers { NotificationCenter.default.removeObserver(observer) }
      observers = []
      return
    }
    for name in [AVCaptureDevice.wasConnectedNotification, AVCaptureDevice.wasDisconnectedNotification] {
      observers.append(
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
          MainActor.assumeIsolated { self?.emitChanged(0) }
        })
    }
  }
}

final class CaptureSession: NSObject, @unchecked Sendable, AVCaptureVideoDataOutputSampleBufferDelegate,
  AVCaptureAudioDataOutputSampleBufferDelegate
{
  private let session = AVCaptureSession()
  private let device: AVCaptureDevice
  private let request: CaptureRequest
  private let queue = DispatchQueue(label: "dev.nativium.capture")
  private var source: UInt32 = 0
  private var rotation: AVCaptureDevice.RotationCoordinator?
  private var samples: [Int16] = []

  init(device: AVCaptureDevice, request: CaptureRequest) {
    self.device = device
    self.request = request
  }

  func start() -> UInt32 {
    guard let table = sn_media_tracks(), let input = try? AVCaptureDeviceInput(device: device) else { return 0 }
    session.beginConfiguration()
    guard session.canAddInput(input) else { return 0 }
    session.addInput(input)
    if device.hasMediaType(.video) {
      let output = AVCaptureVideoDataOutput()
      output.videoSettings = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
        kCVPixelBufferWidthKey as String: request.width,
        kCVPixelBufferHeightKey as String: request.height,
      ]
      output.alwaysDiscardsLateVideoFrames = true
      output.setSampleBufferDelegate(self, queue: queue)
      guard session.canAddOutput(output) else { return 0 }
      session.addOutput(output)
      configure()
      rotation = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: nil)
    } else {
      let output = AVCaptureAudioDataOutput()
      output.setSampleBufferDelegate(self, queue: queue)
      guard session.canAddOutput(output) else { return 0 }
      session.addOutput(output)
    }
    session.commitConfiguration()
    let context = Unmanaged.passRetained(self).toOpaque()
    source = table.pointee.source_create(
      device.hasMediaType(.video) ? 1 : 0,
      SnTrackSource(
        context: context,
        stop: { context in
          guard let context else { return }
          Unmanaged<CaptureSession>.fromOpaque(context).takeUnretainedValue().stop()
        },
        release: { context in
          guard let context else { return }
          Unmanaged<CaptureSession>.fromOpaque(context).release()
        }))
    let isTurned = Int((rotation?.videoRotationAngleForHorizonLevelCapture ?? 0).rounded()) % 180 != 0
    table.pointee.source_set_settings(
      source,
      SnTrackSettings(
        width: UInt32(isTurned ? request.height : request.width),
        height: UInt32(isTurned ? request.width : request.height), frame_rate: request.frameRate,
        sample_rate: UInt32(request.sampleRate), channel_count: UInt32(request.channelCount)))
    let track = table.pointee.track_create(source)
    queue.async { self.session.startRunning() }
    return track
  }

  private func configure() {
    let wanted = (Int32(request.width), Int32(request.height))
    let match = device.formats.first { format in
      let size = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
      return (size.width, size.height) == wanted
        && format.videoSupportedFrameRateRanges.contains { $0.maxFrameRate >= request.frameRate }
    }
    guard let match, (try? device.lockForConfiguration()) != nil else { return }
    device.activeFormat = match
    if request.frameRate > 0 {
      let duration = CMTime(value: 1000, timescale: CMTimeScale(request.frameRate * 1000))
      device.activeVideoMinFrameDuration = duration
      device.activeVideoMaxFrameDuration = duration
    }
    device.unlockForConfiguration()
  }

  func stop() {
    queue.async { self.session.stopRunning() }
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    guard let table = sn_media_tracks(), source != 0 else { return }
    let time = Int64(CMSampleBufferGetPresentationTimeStamp(buffer).seconds * 1_000_000)
    if let pixels = CMSampleBufferGetImageBuffer(buffer) {
      CVPixelBufferLockBaseAddress(pixels, .readOnly)
      defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
      let angle = UInt32((rotation?.videoRotationAngleForHorizonLevelCapture ?? 0).rounded()) % 360
      var frame = SnVideoFrame(
        format: 1, width: UInt32(CVPixelBufferGetWidth(pixels)), height: UInt32(CVPixelBufferGetHeight(pixels)),
        rotation: angle, timestamp_us: time,
        planes: (
          CVPixelBufferGetBaseAddressOfPlane(pixels, 0).map { UnsafePointer($0.assumingMemoryBound(to: UInt8.self)) },
          CVPixelBufferGetBaseAddressOfPlane(pixels, 1).map { UnsafePointer($0.assumingMemoryBound(to: UInt8.self)) }, nil
        ),
        strides: (
          Int32(CVPixelBufferGetBytesPerRowOfPlane(pixels, 0)), Int32(CVPixelBufferGetBytesPerRowOfPlane(pixels, 1)), 0
        ),
        handle: nil)
      table.pointee.source_push_video(source, &frame)
      return
    }
    guard let description = CMSampleBufferGetFormatDescription(buffer),
      let format = CMAudioFormatDescriptionGetStreamBasicDescription(description)?.pointee,
      let block = CMSampleBufferGetDataBuffer(buffer)
    else { return }
    var length = 0
    var pointer: UnsafeMutablePointer<CChar>?
    guard CMBlockBufferGetDataPointer(block, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &length, dataPointerOut: &pointer) == noErr,
      let pointer
    else { return }
    let channels = max(format.mChannelsPerFrame, 1)
    var samples: [Int16]
    if format.mFormatFlags & kAudioFormatFlagIsFloat != 0 && format.mBitsPerChannel == 32 {
      samples = pointer.withMemoryRebound(to: Float32.self, capacity: length / 4) { floats in
        UnsafeBufferPointer(start: floats, count: length / 4).map { Int16(max(-1, min(1, $0)) * 32767) }
      }
    } else if format.mBitsPerChannel == 16 {
      samples = pointer.withMemoryRebound(to: Int16.self, capacity: length / 2) { Array(UnsafeBufferPointer(start: $0, count: length / 2)) }
    } else {
      return
    }
    samples.withUnsafeBufferPointer { buffer in
      var frame = SnAudioFrame(
        samples: buffer.baseAddress, frames: UInt32(buffer.count) / channels, channels: channels,
        sample_rate: UInt32(format.mSampleRate), timestamp_us: time)
      table.pointee.source_push_audio(source, &frame)
    }
  }
}
