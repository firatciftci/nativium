import AVFoundation
import Accelerate
import CoreMedia
import CoreVideo
import NativiumCore
import UIKit

final class TrackRenderer: @unchecked Sendable {
  let layer = AVSampleBufferDisplayLayer()
  private nonisolated(unsafe) let renderer: AVSampleBufferVideoRenderer
  var onSize: (CGSize) -> Void = { _ in }
  private let lock = NSLock()
  private var size = CGSize.zero
  private var rotation: UInt32 = 0
  private var last: CVPixelBuffer?
  private var lastRotation: UInt32 = 0
  private var track: UInt32 = 0
  private var sink: UInt32 = 0

  var isAttached: Bool { track != 0 }

  @MainActor init() {
    renderer = layer.sampleBufferRenderer
    layer.videoGravity = .resizeAspect
    layer.backgroundColor = UIColor.clear.cgColor
  }

  func attach(_ next: UInt32) {
    guard next != track else { return }
    detach()
    guard next != 0, let table = sn_media_tracks() else { return }
    track = next
    let context = Unmanaged.passRetained(self).toOpaque()
    sink = table.pointee.track_add_sink(
      next,
      SnTrackSink(
        context: context,
        video: { context, frame in
          guard let context, let frame else { return }
          Unmanaged<TrackRenderer>.fromOpaque(context).takeUnretainedValue().render(frame.pointee)
        },
        audio: nil,
        event: nil,
        release: { context in
          guard let context else { return }
          Unmanaged<TrackRenderer>.fromOpaque(context).release()
        }))
  }

  func place(in rect: CGRect) {
    let isTurned = rotation == 90 || rotation == 270
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer.setAffineTransform(CGAffineTransform(rotationAngle: CGFloat(rotation) * .pi / 180))
    layer.bounds = CGRect(
      origin: .zero, size: isTurned ? CGSize(width: rect.height, height: rect.width) : rect.size)
    layer.position = CGPoint(x: rect.midX, y: rect.midY)
    CATransaction.commit()
  }

  func detach() {
    if track != 0, sink != 0, let table = sn_media_tracks() {
      table.pointee.track_remove_sink(track, sink)
    }
    track = 0
    sink = 0
    lock.lock()
    size = .zero
    last = nil
    lock.unlock()
    renderer.flush(removingDisplayedImage: true) {}
  }

  private func render(_ frame: SnVideoFrame) {
    guard let buffer = pixelBuffer(frame), let sample = sampleBuffer(buffer) else { return }
    let rotated = frame.rotation == 90 || frame.rotation == 270
    let next = CGSize(
      width: CGFloat(rotated ? frame.height : frame.width),
      height: CGFloat(rotated ? frame.width : frame.height))
    let angle = frame.rotation
    lock.lock()
    let isResized = next != size || angle != lastRotation
    size = next
    last = buffer
    lastRotation = angle
    lock.unlock()
    if renderer.status == .failed { renderer.flush() }
    renderer.enqueue(sample)
    guard isResized else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self, self.track != 0 else { return }
      self.rotation = angle
      self.onSize(next)
    }
  }

  private static let conversion: vImage_YpCbCrToARGB? = {
    var range = vImage_YpCbCrPixelRange(
      Yp_bias: 16, CbCr_bias: 128, YpRangeMax: 235, CbCrRangeMax: 240, YpMax: 235, YpMin: 16, CbCrMax: 240, CbCrMin: 16)
    var matrix = vImage_YpCbCrToARGBMatrix(Yp: 1, Cr_R: 1.402, Cr_G: -0.7141363, Cb_G: -0.3441363, Cb_B: 1.772)
    var info = vImage_YpCbCrToARGB()
    let status = vImageConvert_YpCbCrToARGB_GenerateConversion(
      &matrix, &range, &info, kvImage420Yp8_Cb8_Cr8, kvImageARGB8888, vImage_Flags(kvImageNoFlags))
    return status == kvImageNoError ? info : nil
  }()

  var latest: (buffer: CVPixelBuffer?, rotation: UInt32) {
    lock.lock()
    defer { lock.unlock() }
    return (last, lastRotation)
  }

  private func pixelBuffer(_ frame: SnVideoFrame) -> CVPixelBuffer? {
    if frame.format == 3, let handle = frame.handle {
      return Unmanaged<CVPixelBuffer>.fromOpaque(handle).takeUnretainedValue()
    }
    let width = Int(frame.width)
    let height = Int(frame.height)
    guard width > 0, height > 0 else { return nil }
    var created: CVPixelBuffer?
    let attributes = [kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any]()] as CFDictionary
    guard CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, attributes, &created) == kCVReturnSuccess,
      let buffer = created
    else { return nil }
    CVPixelBufferLockBaseAddress(buffer, [])
    defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { return nil }
    let rowBytes = CVPixelBufferGetBytesPerRow(buffer)
    var target = vImage_Buffer(
      data: base, height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: rowBytes)
    let planes = [frame.planes.0, frame.planes.1, frame.planes.2]
    let strides = [Int(frame.strides.0), Int(frame.strides.1), Int(frame.strides.2)]
    let order: Array<UInt8> = [3, 2, 1, 0]
    func plane(_ index: Int, _ planeWidth: Int, _ planeHeight: Int) -> vImage_Buffer? {
      guard let pointer = planes[index] else { return nil }
      return vImage_Buffer(
        data: UnsafeMutableRawPointer(mutating: pointer), height: vImagePixelCount(planeHeight),
        width: vImagePixelCount(planeWidth), rowBytes: strides[index])
    }
    let chromaWidth = (width + 1) / 2
    let chromaHeight = (height + 1) / 2
    switch frame.format {
    case 2:
      guard var source = plane(0, width, height) else { return nil }
      vImageCopyBuffer(&source, &target, 4, vImage_Flags(kvImageNoFlags))
    case 0:
      guard var info = Self.conversion, var y = plane(0, width, height), var u = plane(1, chromaWidth, chromaHeight),
        var v = plane(2, chromaWidth, chromaHeight)
      else { return nil }
      vImageConvert_420Yp8_Cb8_Cr8ToARGB8888(&y, &u, &v, &target, &info, order, 255, vImage_Flags(kvImageNoFlags))
    case 1:
      guard var info = Self.conversion, var y = plane(0, width, height), var uv = plane(1, chromaWidth, chromaHeight)
      else { return nil }
      vImageConvert_420Yp8_CbCr8ToARGB8888(&y, &uv, &target, &info, order, 255, vImage_Flags(kvImageNoFlags))
    default:
      var black: Array<UInt8> = [0, 0, 0, 255]
      vImageBufferFill_ARGB8888(&target, &black, vImage_Flags(kvImageNoFlags))
    }
    return buffer
  }

  private func sampleBuffer(_ buffer: CVPixelBuffer) -> CMSampleBuffer? {
    var format: CMVideoFormatDescription?
    guard CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: buffer, formatDescriptionOut: &format) == noErr,
      let format
    else { return nil }
    var timing = CMSampleTimingInfo(
      duration: .invalid, presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()), decodeTimeStamp: .invalid)
    var sample: CMSampleBuffer?
    guard CMSampleBufferCreateReadyWithImageBuffer(
      allocator: nil, imageBuffer: buffer, formatDescription: format, sampleTiming: &timing, sampleBufferOut: &sample) == noErr,
      let sample
    else { return nil }
    if let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true),
      CFArrayGetCount(attachments) > 0
    {
      let first = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: CFMutableDictionary.self)
      CFDictionarySetValue(
        first, Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(),
        Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
    }
    return sample
  }
}
