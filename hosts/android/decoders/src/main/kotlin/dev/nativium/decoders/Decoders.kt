package dev.nativium.decoders

import android.os.Handler
import android.view.Surface
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.decoder.VideoDecoderOutputBuffer
import androidx.media3.decoder.av1.Libdav1dVideoRenderer
import androidx.media3.decoder.vp9.LibvpxVideoRenderer
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.video.VideoDecoderOutputBufferRenderer
import androidx.media3.exoplayer.video.VideoRendererEventListener
import java.nio.ByteBuffer

private const val MAX_DROPPED_FRAMES = 50

@OptIn(UnstableApi::class)
public object Decoders {
  init {
    System.loadLibrary("nativium_video")
  }

  @JvmStatic
  public fun renderers(joining: Long, handler: Handler, listener: VideoRendererEventListener): List<Renderer> =
    listOf(VpxRenderer(joining, handler, listener), Dav1dRenderer(joining, handler, listener))

  @JvmStatic
  @JvmName("drawFrame")
  internal external fun drawFrame(
    surface: Surface,
    y: ByteBuffer,
    u: ByteBuffer,
    v: ByteBuffer,
    yStride: Int,
    uvStride: Int,
    width: Int,
    height: Int,
    colorspace: Int,
  )
}

@OptIn(UnstableApi::class)
private class SurfaceFrames(val surface: Surface) : VideoDecoderOutputBufferRenderer {
  override fun setOutputBuffer(outputBuffer: VideoDecoderOutputBuffer) {
    val planes = outputBuffer.yuvPlanes
    val strides = outputBuffer.yuvStrides
    if (planes != null && strides != null && surface.isValid) {
      Decoders.drawFrame(surface, planes[0], planes[1], planes[2], strides[0], strides[1], outputBuffer.width, outputBuffer.height, outputBuffer.colorspace)
    }
    outputBuffer.release()
  }
}

private class FrameOutputs {
  private var last: SurfaceFrames? = null

  fun wrap(output: Any?): Any? {
    if (output !is Surface) return output
    val current = last
    if (current != null && current.surface === output) return current
    return SurfaceFrames(output).also { last = it }
  }
}

@OptIn(UnstableApi::class)
private class VpxRenderer(joining: Long, handler: Handler, listener: VideoRendererEventListener) :
  LibvpxVideoRenderer(joining, handler, listener, MAX_DROPPED_FRAMES) {
  private val outputs = FrameOutputs()

  override fun handleMessage(messageType: Int, message: Any?) {
    super.handleMessage(messageType, if (messageType == Renderer.MSG_SET_VIDEO_OUTPUT) outputs.wrap(message) else message)
  }
}

@OptIn(UnstableApi::class)
private class Dav1dRenderer(joining: Long, handler: Handler, listener: VideoRendererEventListener) :
  Libdav1dVideoRenderer(joining, handler, listener, MAX_DROPPED_FRAMES) {
  private val outputs = FrameOutputs()

  override fun handleMessage(messageType: Int, message: Any?) {
    super.handleMessage(messageType, if (messageType == Renderer.MSG_SET_VIDEO_OUTPUT) outputs.wrap(message) else message)
  }
}
