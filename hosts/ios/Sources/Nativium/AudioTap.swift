import AVFoundation
import MediaToolbox
import NativiumCore
import os

final class AudioTap: @unchecked Sendable {
  private let state = OSAllocatedUnfairLock(initialState: (source: UInt32(0), gain: Float(1)))
  private var format = AudioStreamBasicDescription()
  private var samples: Array<Int16> = []

  func set(source: UInt32, gain: Float) {
    state.withLock { $0 = (source, gain) }
  }

  @MainActor
  func attach(to item: AVPlayerItem) {
    Task { @MainActor [weak item] in
      guard let item, let track = try? await item.asset.loadTracks(withMediaType: .audio).first else { return }
      var callbacks = MTAudioProcessingTapCallbacks(
        version: kMTAudioProcessingTapCallbacksVersion_0,
        clientInfo: Unmanaged.passRetained(self).toOpaque(),
        init: { _, clientInfo, storage in storage.pointee = clientInfo },
        finalize: { tap in Unmanaged<AudioTap>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).release() },
        prepare: { tap, _, format in AudioTap.of(tap).format = format.pointee },
        unprepare: nil,
        process: { tap, frames, _, buffers, framesOut, flagsOut in
          guard MTAudioProcessingTapGetSourceAudio(tap, frames, buffers, flagsOut, nil, framesOut) == noErr else { return }
          AudioTap.of(tap).process(UnsafeMutableAudioBufferListPointer(buffers), frames: Int(framesOut.pointee))
        }
      )
      var created: MTAudioProcessingTap?
      guard
        MTAudioProcessingTapCreate(kCFAllocatorDefault, &callbacks, kMTAudioProcessingTapCreationFlag_PostEffects, &created)
          == noErr,
        let created
      else { return }
      let parameters = AVMutableAudioMixInputParameters(track: track)
      parameters.audioTapProcessor = created
      let mix = AVMutableAudioMix()
      mix.inputParameters = [parameters]
      item.audioMix = mix
    }
  }

  private static func of(_ tap: MTAudioProcessingTap) -> AudioTap {
    Unmanaged<AudioTap>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
  }

  private func process(_ buffers: UnsafeMutableAudioBufferListPointer, frames: Int) {
    let (source, gain) = state.withLock { $0 }
    guard source != 0, frames > 0, format.mFormatID == kAudioFormatLinearPCM,
      format.mFormatFlags & kAudioFormatFlagIsFloat != 0, format.mBitsPerChannel == 32
    else { return }
    let isInterleaved = format.mFormatFlags & kAudioFormatFlagIsNonInterleaved == 0
    let channels = Int(format.mChannelsPerFrame)
    let planes = buffers.map { $0.mData?.assumingMemoryBound(to: Float.self) }
    samples.removeAll(keepingCapacity: true)
    for frame in 0..<frames {
      for channel in 0..<channels {
        let value = isInterleaved ? planes[0]?[frame * channels + channel] : planes[channel]?[frame]
        samples.append(Int16(max(-1, min(1, (value ?? 0) * gain)) * 32767))
      }
    }
    for buffer in buffers {
      if let data = buffer.mData { memset(data, 0, Int(buffer.mDataByteSize)) }
    }
    guard let table = sn_media_tracks() else { return }
    let rate = UInt32(format.mSampleRate)
    samples.withUnsafeBufferPointer { pointer in
      var frame = SnAudioFrame(
        samples: pointer.baseAddress,
        frames: UInt32(frames),
        channels: UInt32(channels),
        sample_rate: rate,
        timestamp_us: 0
      )
      table.pointee.source_push_audio(source, &frame)
    }
  }
}
