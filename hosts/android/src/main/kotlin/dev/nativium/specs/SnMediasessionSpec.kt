// Generated from media-session.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import androidx.annotation.Keep
import dev.nativium.BlobRef
import dev.nativium.DOMException
import dev.nativium.JSFunction
import dev.nativium.JSONValue
import dev.nativium.NativeModule
import dev.nativium.NativeNode
import dev.nativium.NativeObject
import dev.nativium.NativeReader
import dev.nativium.NativeRecord
import dev.nativium.NativeResult
import dev.nativium.NativeSurface
import dev.nativium.NativeViewInstance
import dev.nativium.NativeWriter
import dev.nativium.nativeEnum
import kotlinx.coroutines.flow.Flow

internal data class MediaSessionImage(
  val src: String,
  val sizes: String,
  val type: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.src)
    w.string(this.sizes)
    w.string(this.type)
  }

  companion object {
    fun read(r: NativeReader): MediaSessionImage = MediaSessionImage(src = r.string(), sizes = r.string(), type = r.string())
  }
}

internal data class MediaSessionState(
  val isActive: Boolean,
  val isPlaying: Boolean,
  val title: String,
  val artist: String,
  val album: String,
  val artwork: List<MediaSessionImage>,
  val actions: List<String>,
  val duration: Double,
  val position: Double,
  val rate: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.bool(this.isActive)
    w.bool(this.isPlaying)
    w.string(this.title)
    w.string(this.artist)
    w.string(this.album)
    w.array(this.artwork) { x1 -> x1.write(this) }
    w.array(this.actions) { x1 -> this.string(x1) }
    w.f64(this.duration)
    w.f64(this.position)
    w.f64(this.rate)
  }

  companion object {
    fun read(r: NativeReader): MediaSessionState = MediaSessionState(isActive = r.bool(), isPlaying = r.bool(), title = r.string(), artist = r.string(), album = r.string(), artwork = r.array { MediaSessionImage.read(this) }, actions = r.array { this.string() }, duration = r.f64(), position = r.f64(), rate = r.f64())
  }
}

internal data class MediaSessionCommand(
  val action: String,
  val seekTime: Double,
  val seekOffset: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.action)
    w.f64(this.seekTime)
    w.f64(this.seekOffset)
  }

  companion object {
    fun read(r: NativeReader): MediaSessionCommand = MediaSessionCommand(action = r.string(), seekTime = r.f64(), seekOffset = r.f64())
  }
}

internal enum class SnMediasessionObservable {
  Action,
}

internal abstract class SnMediasessionSpec : NativeModule("sn.mediasession", "0182e4c6ce14a07b") {
  abstract fun update(state: MediaSessionState)

  open fun observe(member: SnMediasessionObservable, active: Boolean) {}

  fun emitAction(detail: MediaSessionCommand) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(1, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("()V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      1 -> observe(SnMediasessionObservable.Action, active)
    }
  }

  @Keep
  protected fun __sn0() {
    val r = nativeReader()
    val a0 = MediaSessionState.read(r)
    update(a0)
  }
}
