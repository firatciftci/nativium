import Accelerate
import AVFoundation
import CoreMedia
import CoreVideo
import Nativium
import NativiumCore
import Synchronization
import UIKit

@MainActor
public func registerNativiumCapture() {
  registerNativeModules(CaptureHost.self)
}

final class CaptureHost: NSObject, SnCaptureSpec {
  private var isObserving = false
  private var observers: [NSObjectProtocol] = []
  private var sessions: [Int: WeakSession] = [:]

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
    let track = Int(session.start(in: nativeRoot))
    if track != 0 { sessions[track] = WeakSession(session: session) }
    return track
  }

  func reconfigure(track: Int, request: CaptureRequest) throws -> Bool {
    guard let session = sessions[track]?.session else { return false }
    session.reconfigure(request)
    return true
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

struct WeakSession {
  weak var session: CaptureSession?
}

final class CaptureSession: NSObject, @unchecked Sendable, AVCaptureVideoDataOutputSampleBufferDelegate,
  AVCaptureAudioDataOutputSampleBufferDelegate
{
  private let session = AVCaptureSession()
  private let device: AVCaptureDevice
  private var request: CaptureRequest
  private var scaled: [UInt8] = []
  private let queue = DispatchQueue(label: "dev.nativium.capture")
  private var source: UInt32 = 0
  private var coordinator: AVCaptureDevice.RotationCoordinator?
  private var observation: NSKeyValueObservation?
  private var wasTurned = false
  private let angle = Atomic<UInt32>(0)
  private var samples: [Int16] = []

  init(device: AVCaptureDevice, request: CaptureRequest) {
    self.device = device
    self.request = request
  }

  @MainActor func start(in view: UIView?) -> UInt32 {
    guard let table = sn_media_tracks(), let input = try? AVCaptureDeviceInput(device: device) else { return 0 }
    session.beginConfiguration()
    guard session.canAddInput(input) else { return 0 }
    session.addInput(input)
    if device.hasMediaType(.video) {
      let output = AVCaptureVideoDataOutput()
      output.videoSettings = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
      ]
      output.alwaysDiscardsLateVideoFrames = true
      output.setSampleBufferDelegate(self, queue: queue)
      guard session.canAddOutput(output) else { return 0 }
      session.addOutput(output)
      configure()
      follow(view, from: output.connection(with: .video)?.videoRotationAngle ?? 0)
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
        stop: { @Sendable context in
          guard let context else { return }
          Unmanaged<CaptureSession>.fromOpaque(context).takeUnretainedValue().stop()
        },
        release: { @Sendable context in
          guard let context else { return }
          Unmanaged<CaptureSession>.fromOpaque(context).release()
        }))
    publish(table, request)
    let track = table.pointee.track_create(source)
    queue.async { self.session.startRunning() }
    return track
  }

  @MainActor private func follow(_ view: UIView?, from start: CGFloat) {
    let coordinator = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: view?.layer)
    self.coordinator = coordinator
    turn(
      view?.window == nil
        ? coordinator.videoRotationAngleForHorizonLevelCapture : coordinator.videoRotationAngleForHorizonLevelPreview,
      from: start)
    observation = coordinator.observe(\.videoRotationAngleForHorizonLevelPreview, options: .new) { [weak self, weak view] _, change in
      MainActor.assumeIsolated {
        guard let angle = change.newValue, view?.window != nil else { return }
        self?.turn(angle, from: start)
      }
    }
  }

  private func turn(_ next: CGFloat, from start: CGFloat) {
    angle.store(UInt32((next - start + 360).rounded()) % 360, ordering: .relaxed)
  }

  private func publish(_ table: UnsafePointer<SnMediaTracks>, _ request: CaptureRequest) {
    let isTurned = angle.load(ordering: .relaxed) % 180 != 0
    table.pointee.source_set_settings(
      source,
      SnTrackSettings(
        width: UInt32(isTurned ? request.height : request.width),
        height: UInt32(isTurned ? request.width : request.height), frame_rate: request.frameRate,
        sample_rate: UInt32(request.sampleRate), channel_count: UInt32(request.channelCount)))
  }

  func reconfigure(_ next: CaptureRequest) {
    guard let table = sn_media_tracks() else { return }
    publish(table, next)
    queue.async {
      let previous = self.request
      self.request = next
      guard let table = sn_media_tracks() else { return }
      self.publish(table, next)
      guard (previous.sourceWidth, previous.sourceHeight, previous.frameRate) != (next.sourceWidth, next.sourceHeight, next.frameRate)
      else { return }
      self.session.beginConfiguration()
      self.configure()
      self.session.commitConfiguration()
    }
  }

  private func configure() {
    let wanted =
      request.sourceWidth > 0
      ? (Int32(request.sourceWidth), Int32(request.sourceHeight)) : (Int32(request.width), Int32(request.height))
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
      let angle = angle.load(ordering: .relaxed)
      let isTurned = angle % 180 != 0
      if isTurned != wasTurned {
        wasTurned = isTurned
        publish(table, request)
      }
      guard let luma = CVPixelBufferGetBaseAddressOfPlane(pixels, 0), let chroma = CVPixelBufferGetBaseAddressOfPlane(pixels, 1)
      else { return }
      let width = CVPixelBufferGetWidth(pixels)
      let height = CVPixelBufferGetHeight(pixels)
      let lumaStride = CVPixelBufferGetBytesPerRowOfPlane(pixels, 0)
      let chromaStride = CVPixelBufferGetBytesPerRowOfPlane(pixels, 1)
      let outWidth = request.width > 0 ? request.width : width
      let outHeight = request.height > 0 ? request.height : height
      if outWidth == width && outHeight == height {
        var frame = SnVideoFrame(
          format: 1, width: UInt32(width), height: UInt32(height), rotation: angle, timestamp_us: time,
          planes: (
            UnsafePointer(luma.assumingMemoryBound(to: UInt8.self)), UnsafePointer(chroma.assumingMemoryBound(to: UInt8.self)),
            nil
          ),
          strides: (Int32(lumaStride), Int32(chromaStride), 0), handle: nil)
        table.pointee.source_push_video(source, &frame)
        return
      }
      var cropWidth = width
      var cropHeight = height
      if width * outHeight > height * outWidth { cropWidth = height * outWidth / outHeight } else {
        cropHeight = width * outHeight / outWidth
      }
      let left = (width - cropWidth) / 2 & ~1
      let top = (height - cropHeight) / 2 & ~1
      let chromaWidth = (outWidth + 1) / 2
      let chromaHeight = (outHeight + 1) / 2
      let lumaSize = outWidth * outHeight
      let needed = lumaSize + chromaWidth * chromaHeight * 2
      if scaled.count != needed { scaled = [UInt8](repeating: 0, count: needed) }
      scaled.withUnsafeMutableBytes { out in
        guard let base = out.baseAddress else { return }
        var fromLuma = vImage_Buffer(
          data: luma + top * lumaStride + left, height: vImagePixelCount(cropHeight), width: vImagePixelCount(cropWidth),
          rowBytes: lumaStride)
        var toLuma = vImage_Buffer(
          data: base, height: vImagePixelCount(outHeight), width: vImagePixelCount(outWidth), rowBytes: outWidth)
        vImageScale_Planar8(&fromLuma, &toLuma, nil, vImage_Flags(kvImageNoFlags))
        var fromChroma = vImage_Buffer(
          data: chroma + top / 2 * chromaStride + left, height: vImagePixelCount(cropHeight / 2),
          width: vImagePixelCount(cropWidth / 2), rowBytes: chromaStride)
        var toChroma = vImage_Buffer(
          data: base + lumaSize, height: vImagePixelCount(chromaHeight), width: vImagePixelCount(chromaWidth),
          rowBytes: chromaWidth * 2)
        vImageScale_CbCr8(&fromChroma, &toChroma, nil, vImage_Flags(kvImageNoFlags))
        var frame = SnVideoFrame(
          format: 1, width: UInt32(outWidth), height: UInt32(outHeight), rotation: angle, timestamp_us: time,
          planes: (
            UnsafePointer(base.assumingMemoryBound(to: UInt8.self)),
            UnsafePointer((base + lumaSize).assumingMemoryBound(to: UInt8.self)), nil
          ),
          strides: (Int32(outWidth), Int32(chromaWidth * 2), 0), handle: nil)
        table.pointee.source_push_video(source, &frame)
      }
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
