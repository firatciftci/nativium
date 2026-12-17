// Generated from audio-session.native.ts by Nativium. Edits are overwritten.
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

internal enum class AudioSessionType(val value: String) {
  Auto("auto"),
  Playback("playback"),
  Transient("transient"),
  TransientSolo("transient-solo"),
  Ambient("ambient"),
  PlayAndRecord("play-and-record"),
}

internal enum class AudioSessionState(val value: String) {
  Inactive("inactive"),
  Active("active"),
  Interrupted("interrupted"),
}

internal data class AudioSessionChange(
  val state: AudioSessionState,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.u8(this.state.ordinal)
  }

  companion object {
    fun read(r: NativeReader): AudioSessionChange = AudioSessionChange(state = nativeEnum(AudioSessionState.entries, r.u8()))
  }
}

internal enum class SnAudiosessionObservable {
  State,
}

internal abstract class SnAudiosessionSpec : NativeModule("sn.audiosession", "c7ec4532502946f5") {
  abstract fun setType(type: AudioSessionType)

  abstract fun setActive(isActive: Boolean)

  open fun observe(member: SnAudiosessionObservable, active: Boolean) {}

  fun emitState(detail: AudioSessionChange) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(2, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(I)V", "(Z)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      2 -> observe(SnAudiosessionObservable.State, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Int) {
    setType(nativeEnum(AudioSessionType.entries, a0))
  }

  @Keep
  protected fun __sn1(a0: Boolean) {
    setActive(a0)
  }
}
