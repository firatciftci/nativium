import AVFoundation
import CoreMedia
import NativiumCore
import UIKit

private struct SourceFrame {
  let id: UInt32
  let format: Int
  let isSync: Bool
  let pts: Double
  let dts: Double
  let duration: Double
  let data: Data
}

@MainActor private final class SourceTrack {
  let renderer: any AVQueuedSampleBufferRendering
  let isVideo: Bool
  var formats: Dictionary<Int, CMFormatDescription> = [:]
  var sizes: Dictionary<Int, CGSize> = [:]
  var frames: Array<SourceFrame> = []
  var cursor = 0
  var tapCursor = 0
  var isStale = false

  init(renderer: any AVQueuedSampleBufferRendering, isVideo: Bool) {
    self.renderer = renderer
    self.isVideo = isVideo
  }

  func playableEnd(from time: Double) -> Double {
    var end = time
    for frame in frames.sorted(by: { $0.pts < $1.pts }) where frame.pts <= end + 0.1 && frame.pts + frame.duration > end {
      end = frame.pts + frame.duration
    }
    return end
  }

  var lastEnd: Double { frames.map { $0.pts + $0.duration }.max() ?? 0 }
}

@MainActor final class SourcePlayer {
  let layer = AVSampleBufferDisplayLayer()
  private let audio = AVSampleBufferAudioRenderer()
  private let clock = AVSampleBufferRenderSynchronizer()
  private var tracks: Dictionary<Int, SourceTrack> = [:]
  private var timer: Timer?
  private var lastReport = -1.0
  private var hasEnded = false
  private var isStalled = true
  var wantsPlaying = false {
    didSet { applyRate() }
  }
  var rate: Float = 1 {
    didSet { applyRate() }
  }
  var isEnded = false
  private(set) var decodedFrames = 0
  var onTime: (Double) -> Void = { _ in }
  var onSeeked: (Double) -> Void = { _ in }
  var onEnded: () -> Void = {}
  var onSize: (CGSize) -> Void = { _ in }
  private(set) var size = CGSize.zero
  private var converters: Dictionary<Int, AVAudioConverter> = [:]
  private var samples: Array<Int16> = []
  var tapSource: UInt32 = 0 {
    didSet {
      guard tapSource != oldValue else { return }
      audio.isMuted = isMuted || tapSource != 0
      rewindTap(to: time)
    }
  }
  var tapGain: Float = 1

  init() {
    layer.videoGravity = .resizeAspect
    layer.backgroundColor = UIColor.clear.cgColor
    clock.addRenderer(layer.sampleBufferRenderer)
    clock.addRenderer(audio)
    timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.tick() }
    }
  }

  var time: Double {
    let now = clock.currentTime()
    return now.isNumeric ? now.seconds : 0
  }

  var volume: Float {
    get { audio.volume }
    set { audio.volume = newValue }
  }

  var isMuted = false {
    didSet { audio.isMuted = isMuted || tapSource != 0 }
  }

  private func track(_ id: Int, isVideo: Bool) -> SourceTrack {
    if let found = tracks[id] { return found }
    let renderer: any AVQueuedSampleBufferRendering = isVideo ? layer.sampleBufferRenderer : audio
    let made = SourceTrack(renderer: renderer, isVideo: isVideo)
    tracks[id] = made
    renderer.requestMediaDataWhenReady(on: .main) { [weak self] in
      MainActor.assumeIsolated { self?.feed(id) }
    }
    return made
  }

  func format(track id: Int, format: Int, described: MediaSourceFormat) {
    let isVideo = described.kind == "video"
    let owner = track(id, isVideo: isVideo)
    guard let description = Self.description(described) else { return }
    owner.formats[format] = description
    if isVideo { owner.sizes[format] = CGSize(width: described.width, height: described.height) }
  }

  func frames(track id: Int, packed: RawSpan) {
    guard let owner = tracks[id] else { return }
    let bytes = packed.withUnsafeBytes { Data($0) }
    guard bytes.count >= 8 else { return }
    let count = Int(bytes.loadLittle(UInt32.self, at: 0))
    var payload = 8 + 40 * count
    for index in 0..<count {
      let at = 8 + index * 40
      let size = Int(bytes.loadLittle(UInt32.self, at: at + 12))
      guard payload + size <= bytes.count else { break }
      let frame = SourceFrame(
        id: bytes.loadLittle(UInt32.self, at: at),
        format: Int(bytes.loadLittle(UInt32.self, at: at + 4)),
        isSync: bytes.loadLittle(UInt32.self, at: at + 8) == 1,
        pts: bytes.loadDouble(at: at + 16),
        dts: bytes.loadDouble(at: at + 24),
        duration: bytes.loadDouble(at: at + 32),
        data: bytes.subdata(in: payload..<(payload + size)))
      payload += size
      insert(frame, into: owner)
    }
    settle()
  }

  func remove(track id: Int, ids: RawSpan) {
    guard let owner = tracks[id] else { return }
    var removed = Set<UInt32>()
    ids.withUnsafeBytes { raw in
      for index in 0..<(raw.count / 4) {
        removed.insert(raw.loadUnaligned(fromByteOffset: index * 4, as: UInt32.self).littleEndian)
      }
    }
    var kept: Array<SourceFrame> = []
    var cursor = owner.cursor
    var tapCursor = owner.tapCursor
    for (index, frame) in owner.frames.enumerated() {
      if removed.contains(frame.id) {
        if index < owner.tapCursor { tapCursor -= 1 }
        if index < owner.cursor { owner.isStale = true }
        if index < owner.cursor { cursor -= 1 }
        continue
      }
      kept.append(frame)
    }
    owner.frames = kept
    owner.cursor = max(0, min(cursor, kept.count))
    owner.tapCursor = max(0, min(tapCursor, kept.count))
    settle()
  }

  private func insert(_ frame: SourceFrame, into owner: SourceTrack) {
    var index = owner.frames.count
    if let last = owner.frames.last, frame.dts < last.dts {
      index = owner.frames.firstIndex { $0.dts > frame.dts } ?? owner.frames.count
    }
    owner.frames.insert(frame, at: index)
    if index < owner.tapCursor { owner.tapCursor += 1 }
    if index < owner.cursor {
      owner.cursor += 1
      if frame.pts + frame.duration > time { owner.isStale = true }
    }
  }

  private func settle() {
    for (id, owner) in tracks {
      if owner.isStale { restart(owner, at: time) }
      feed(id)
    }
    tick()
  }

  private func restart(_ owner: SourceTrack, at target: Double) {
    owner.isStale = false
    owner.renderer.flush()
    if !owner.isVideo { rewindTap(to: target) }
    if owner.isVideo {
      let start = owner.frames.lastIndex { $0.isSync && $0.pts <= target + 1e-6 }
      owner.cursor = start ?? (owner.frames.firstIndex { $0.pts + $0.duration > target } ?? owner.frames.count)
    } else {
      owner.cursor = owner.frames.firstIndex { $0.pts + $0.duration > target + 1e-6 } ?? owner.frames.count
    }
  }

  private func feed(_ id: Int) {
    guard let owner = tracks[id] else { return }
    let now = time
    while owner.renderer.isReadyForMoreMediaData, owner.cursor < owner.frames.count {
      let frame = owner.frames[owner.cursor]
      owner.cursor += 1
      guard let buffer = sample(frame, owner, hidden: owner.isVideo && frame.pts + frame.duration <= now) else { continue }
      owner.renderer.enqueue(buffer)
      if owner.isVideo { decodedFrames += 1 }
      if owner.isVideo, let size = owner.sizes[frame.format], size != self.size {
        self.size = size
        onSize(size)
      }
    }
  }

  private func sample(_ frame: SourceFrame, _ owner: SourceTrack, hidden: Bool) -> CMSampleBuffer? {
    guard let description = owner.formats[frame.format] else { return nil }
    var block: CMBlockBuffer?
    let length = frame.data.count
    guard
      CMBlockBufferCreateWithMemoryBlock(
        allocator: kCFAllocatorDefault, memoryBlock: nil, blockLength: length, blockAllocator: kCFAllocatorDefault,
        customBlockSource: nil, offsetToData: 0, dataLength: length, flags: kCMBlockBufferAssureMemoryNowFlag,
        blockBufferOut: &block) == noErr, let block
    else { return nil }
    let copied = frame.data.withUnsafeBytes { raw in
      CMBlockBufferReplaceDataBytes(with: raw.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: length)
    }
    guard copied == noErr else { return nil }
    let pts = CMTime(seconds: frame.pts, preferredTimescale: 90_000)
    var buffer: CMSampleBuffer?
    if owner.isVideo {
      var timing = CMSampleTimingInfo(
        duration: CMTime(seconds: frame.duration, preferredTimescale: 90_000), presentationTimeStamp: pts,
        decodeTimeStamp: CMTime(seconds: frame.dts, preferredTimescale: 90_000))
      var sampleSize = length
      CMSampleBufferCreateReady(
        allocator: kCFAllocatorDefault, dataBuffer: block, formatDescription: description, sampleCount: 1,
        sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleSizeEntryCount: 1, sampleSizeArray: &sampleSize,
        sampleBufferOut: &buffer)
    } else {
      var packet = AudioStreamPacketDescription(mStartOffset: 0, mVariableFramesInPacket: 0, mDataByteSize: UInt32(length))
      CMAudioSampleBufferCreateReadyWithPacketDescriptions(
        allocator: kCFAllocatorDefault, dataBuffer: block, formatDescription: description, sampleCount: 1,
        presentationTimeStamp: pts, packetDescriptions: &packet, sampleBufferOut: &buffer)
    }
    guard let buffer else { return nil }
    if owner.isVideo, let attachments = CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: true),
      CFArrayGetCount(attachments) > 0
    {
      let entry = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: CFMutableDictionary.self)
      if !frame.isSync {
        CFDictionarySetValue(
          entry, Unmanaged.passUnretained(kCMSampleAttachmentKey_NotSync).toOpaque(),
          Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
      }
      if hidden {
        CFDictionarySetValue(
          entry, Unmanaged.passUnretained(kCMSampleAttachmentKey_DoNotDisplay).toOpaque(),
          Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
      }
    }
    return buffer
  }

  private static func description(_ described: MediaSourceFormat) -> CMFormatDescription? {
    var description: CMFormatDescription?
    if described.kind == "video" {
      let isHevc = described.codec.hasPrefix("hvc1") || described.codec.hasPrefix("hev1")
      let atoms: NSDictionary = [isHevc ? "hvcC" : "avcC": described.config]
      let extensions: NSDictionary = [kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms: atoms]
      CMVideoFormatDescriptionCreate(
        allocator: kCFAllocatorDefault, codecType: isHevc ? kCMVideoCodecType_HEVC : kCMVideoCodecType_H264,
        width: Int32(described.width), height: Int32(described.height), extensions: extensions,
        formatDescriptionOut: &description)
      return description
    }
    guard described.codec.hasPrefix("mp4a"), described.config.count > 4 else { return nil }
    let isHighEfficiency = described.codec.hasSuffix(".5") || described.codec.hasSuffix(".29")
    var stream = AudioStreamBasicDescription(
      mSampleRate: described.rate, mFormatID: kAudioFormatMPEG4AAC, mFormatFlags: 0, mBytesPerPacket: 0,
      mFramesPerPacket: isHighEfficiency ? 2048 : 1024, mBytesPerFrame: 0, mChannelsPerFrame: UInt32(described.channels),
      mBitsPerChannel: 0, mReserved: 0)
    let cookie = described.config.dropFirst(4)
    cookie.withUnsafeBytes { raw in
      _ = CMAudioFormatDescriptionCreate(
        allocator: kCFAllocatorDefault, asbd: &stream, layoutSize: 0, layout: nil, magicCookieSize: raw.count,
        magicCookie: raw.baseAddress, extensions: nil, formatDescriptionOut: &description)
    }
    return description
  }

  func seek(_ target: Double) {
    hasEnded = false
    clock.setRate(0, time: CMTime(seconds: target, preferredTimescale: 90_000))
    isStalled = true
    for (id, owner) in tracks {
      restart(owner, at: target)
      feed(id)
    }
    lastReport = -1
    DispatchQueue.main.async { [weak self] in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.onSeeked(target)
        self.tick()
      }
    }
  }

  private func canPlay(at now: Double) -> Bool {
    guard !tracks.isEmpty else { return false }
    for owner in tracks.values where owner.playableEnd(from: now) <= now + 0.02 {
      if isEnded, now >= owner.lastEnd - 0.02 { continue }
      return false
    }
    return true
  }

  private func applyRate() {
    let now = time
    let shouldRun = wantsPlaying && !hasEnded && canPlay(at: now)
    isStalled = !shouldRun
    if shouldRun { AudioSessionPolicy.activate(video: true) }
    let target: Float = shouldRun ? rate : 0
    if clock.rate != target { clock.setRate(target, time: clock.currentTime()) }
  }

  private func rewindTap(to target: Double) {
    for converter in converters.values { converter.reset() }
    for owner in tracks.values where !owner.isVideo {
      owner.tapCursor = owner.frames.firstIndex { $0.pts + $0.duration > target + 1e-6 } ?? owner.frames.count
    }
  }

  private func pushTap(until end: Double) {
    guard tapSource != 0, let table = sn_media_tracks() else { return }
    let start = time - 0.05
    for owner in tracks.values where !owner.isVideo {
      while owner.tapCursor < owner.frames.count, owner.frames[owner.tapCursor].pts < end {
        let frame = owner.frames[owner.tapCursor]
        owner.tapCursor += 1
        if frame.pts + frame.duration < start { continue }
        guard let decoded = decode(frame, owner), decoded.frameLength > 0,
          let data = decoded.int16ChannelData?[0]
        else { continue }
        let channels = Int(decoded.format.channelCount)
        let count = Int(decoded.frameLength) * channels
        samples.removeAll(keepingCapacity: true)
        for index in 0..<count { samples.append(Int16(max(-32768, min(32767, Float(data[index]) * tapGain)))) }
        samples.withUnsafeBufferPointer { pointer in
          var pushed = SnAudioFrame(
            samples: pointer.baseAddress, frames: decoded.frameLength, channels: UInt32(channels),
            sample_rate: UInt32(decoded.format.sampleRate), timestamp_us: Int64(frame.pts * 1_000_000))
          table.pointee.source_push_audio(tapSource, &pushed)
        }
      }
    }
  }

  private func decode(_ frame: SourceFrame, _ owner: SourceTrack) -> AVAudioPCMBuffer? {
    guard let description = owner.formats[frame.format] else { return nil }
    let input = AVAudioFormat(cmAudioFormatDescription: description)
    let converter: AVAudioConverter
    if let found = converters[frame.format] {
      converter = found
    } else {
      guard
        let output = AVAudioFormat(
          commonFormat: .pcmFormatInt16, sampleRate: input.sampleRate, channels: input.channelCount, interleaved: true),
        let made = AVAudioConverter(from: input, to: output)
      else { return nil }
      converters[frame.format] = made
      converter = made
    }
    let packet = AVAudioCompressedBuffer(format: input, packetCapacity: 1, maximumPacketSize: frame.data.count)
    frame.data.withUnsafeBytes { raw in
      packet.data.copyMemory(from: raw.baseAddress!, byteCount: raw.count)
    }
    packet.byteLength = UInt32(frame.data.count)
    packet.packetCount = 1
    packet.packetDescriptions?.pointee = AudioStreamPacketDescription(
      mStartOffset: 0, mVariableFramesInPacket: 0, mDataByteSize: UInt32(frame.data.count))
    guard let decoded = AVAudioPCMBuffer(pcmFormat: converter.outputFormat, frameCapacity: 4096) else { return nil }
    var isGiven = false
    converter.convert(to: decoded, error: nil) { _, status in
      if isGiven {
        status.pointee = .noDataNow
        return nil
      }
      isGiven = true
      status.pointee = .haveData
      return packet
    }
    return decoded
  }

  private func tick() {
    let now = time
    if clock.rate != 0 { pushTap(until: now + 0.15) }
    if isEnded, !hasEnded, !tracks.isEmpty, now >= (tracks.values.map(\.lastEnd).max() ?? 0) - 0.02, wantsPlaying {
      hasEnded = true
      applyRate()
      onTime(now)
      onEnded()
      return
    }
    applyRate()
    if abs(now - lastReport) >= 0.25 || (clock.rate == 0 && now != lastReport) {
      lastReport = now
      onTime(now)
    }
  }

  func close() {
    timer?.invalidate()
    timer = nil
    clock.setRate(0, time: .zero)
    for owner in tracks.values {
      owner.renderer.stopRequestingMediaData()
      owner.renderer.flush()
    }
    tracks = [:]
    layer.removeFromSuperlayer()
  }
}

extension Data {
  fileprivate func loadLittle<T: FixedWidthInteger>(_: T.Type, at offset: Int) -> T {
    withUnsafeBytes { T(littleEndian: $0.loadUnaligned(fromByteOffset: offset, as: T.self)) }
  }

  fileprivate func loadDouble(at offset: Int) -> Double {
    Double(bitPattern: loadLittle(UInt64.self, at: offset))
  }
}
