package dev.nativium

import android.content.Context
import android.os.Handler
import androidx.annotation.OptIn
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.AudioTrackAudioOutputProvider
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil
import androidx.media3.exoplayer.video.VideoRendererEventListener
import java.lang.reflect.Method

private val BUNDLED_DECODERS = setOf(MimeTypes.VIDEO_VP9, MimeTypes.VIDEO_AV1)

@OptIn(UnstableApi::class)
private val bundledRenderers: Method? =
  runCatching {
    Class.forName("dev.nativium.decoders.Decoders")
      .getMethod("renderers", Long::class.javaPrimitiveType, Handler::class.java, VideoRendererEventListener::class.java)
  }.getOrNull()

@OptIn(UnstableApi::class)
private fun isSoftwareCodec(info: MediaCodecInfo): Boolean {
  val name = info.name.lowercase()
  return !info.hardwareAccelerated || info.softwareOnly || name.startsWith("omx.google.") || name.startsWith("c2.android.") || name.contains(".sw.dec")
}

@OptIn(UnstableApi::class)
internal class ChromiumRenderers(
  context: Context,
  failed: Set<String>,
  private val tap: AudioTap,
) : DefaultRenderersFactory(context) {
  init {
    setEnableDecoderFallback(true)
    setMediaCodecSelector { mimeType, requiresSecureDecoder, requiresTunnelingDecoder ->
      val infos = MediaCodecUtil.getDecoderInfos(mimeType, requiresSecureDecoder, requiresTunnelingDecoder).filter { it.name !in failed }
      val isBundled = bundledRenderers != null && mimeType in BUNDLED_DECODERS && !requiresSecureDecoder
      infos.filter { !isBundled || !isSoftwareCodec(it) }.sortedBy { if (isSoftwareCodec(it)) 1 else 0 }
    }
  }

  override fun buildAudioSink(
    context: Context,
    enableFloatOutput: Boolean,
    enableAudioOutputPlaybackParams: Boolean,
  ): AudioSink =
    DefaultAudioSink.Builder(context)
      .setEnableAudioOutputPlaybackParameters(enableAudioOutputPlaybackParams)
      .setAudioProcessors(arrayOf(tap))
      .setAudioOutputProvider(
        AudioTrackAudioOutputProvider.Builder(context)
          .setAudioTrackBufferSizeProvider { minimum, encoding, mode, frameSize, rate, bitrate, speed ->
            if (tap.source != 0) {
              minimum * 2
            } else {
              DefaultAudioSink.AudioTrackBufferSizeProvider.DEFAULT.getBufferSizeInBytes(
                minimum,
                encoding,
                mode,
                frameSize,
                rate,
                bitrate,
                speed,
              )
            }
          }
          .build(),
      )
      .build()

  override fun buildVideoRenderers(
    context: Context,
    extensionRendererMode: Int,
    mediaCodecSelector: MediaCodecSelector,
    enableDecoderFallback: Boolean,
    eventHandler: Handler,
    eventListener: VideoRendererEventListener,
    allowedVideoJoiningTimeMs: Long,
    out: ArrayList<Renderer>,
  ) {
    super.buildVideoRenderers(context, extensionRendererMode, mediaCodecSelector, enableDecoderFallback, eventHandler, eventListener, allowedVideoJoiningTimeMs, out)
    val bundled = bundledRenderers?.invoke(null, allowedVideoJoiningTimeMs, eventHandler, eventListener) as? List<*>
    out += bundled.orEmpty().filterIsInstance<Renderer>()
  }
}
