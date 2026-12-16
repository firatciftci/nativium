package dev.nativium

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.audio.BaseAudioProcessor
import java.nio.ByteBuffer
import java.nio.ByteOrder

@OptIn(UnstableApi::class)
internal class AudioTap : BaseAudioProcessor() {
  @Volatile var source = 0

  @Volatile var gain = 1f

  private var samples = ShortArray(0)

  override fun onConfigure(format: AudioFormat): AudioFormat =
    if (format.encoding == C.ENCODING_PCM_16BIT) format else AudioFormat.NOT_SET

  override fun queueInput(inputBuffer: ByteBuffer) {
    val size = inputBuffer.remaining()
    if (size == 0) return
    val output = replaceOutputBuffer(size)
    val target = source
    if (target == 0) {
      output.put(inputBuffer)
      output.flip()
      return
    }
    val count = size / 2
    if (samples.size < count) samples = ShortArray(count)
    val shorts = inputBuffer.order(ByteOrder.nativeOrder()).asShortBuffer()
    val level = gain
    for (index in 0 until count) samples[index] = (shorts.get(index) * level).toInt().toShort()
    inputBuffer.position(inputBuffer.limit())
    val channels = inputAudioFormat.channelCount
    TrackBridge.pushAudio(target, samples, count / channels, channels, inputAudioFormat.sampleRate)
    for (index in 0 until size) output.put(0)
    output.flip()
  }
}
