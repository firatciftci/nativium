// Generated from speech.native.ts by Nativium. Edits are overwritten.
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

internal enum class SpeechProgressKind(val value: String) {
  Start("start"),
  End("end"),
  Error("error"),
  Word("word"),
  Sentence("sentence"),
  Pause("pause"),
  Resume("resume"),
}

internal data class SpeechVoice(
  val voiceURI: String,
  val name: String,
  val lang: String,
  val isLocal: Boolean,
  val isDefault: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.voiceURI)
    w.string(this.name)
    w.string(this.lang)
    w.bool(this.isLocal)
    w.bool(this.isDefault)
  }

  companion object {
    fun read(r: NativeReader): SpeechVoice = SpeechVoice(voiceURI = r.string(), name = r.string(), lang = r.string(), isLocal = r.bool(), isDefault = r.bool())
  }
}

internal data class SpeechRequest(
  val id: Double,
  val text: String,
  val lang: String,
  val voiceURI: String,
  val volume: Double,
  val rate: Double,
  val pitch: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.id)
    w.string(this.text)
    w.string(this.lang)
    w.string(this.voiceURI)
    w.f64(this.volume)
    w.f64(this.rate)
    w.f64(this.pitch)
  }

  companion object {
    fun read(r: NativeReader): SpeechRequest = SpeechRequest(id = r.f64(), text = r.string(), lang = r.string(), voiceURI = r.string(), volume = r.f64(), rate = r.f64(), pitch = r.f64())
  }
}

internal data class SpeechProgress(
  val id: Double,
  val kind: SpeechProgressKind,
  val charIndex: Double,
  val charLength: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.id)
    w.u8(this.kind.ordinal)
    w.f64(this.charIndex)
    w.f64(this.charLength)
  }

  companion object {
    fun read(r: NativeReader): SpeechProgress = SpeechProgress(id = r.f64(), kind = nativeEnum(SpeechProgressKind.entries, r.u8()), charIndex = r.f64(), charLength = r.f64())
  }
}

internal enum class SnSpeechObservable {
  VoicesChanged,
  Progress,
}

internal abstract class SnSpeechSpec : NativeModule("sn.speech", "ea5d1558b8d4af8a") {
  abstract fun voices(): List<SpeechVoice>

  abstract fun speak(request: SpeechRequest)

  abstract fun stop()

  abstract fun pause()

  abstract fun resume()

  open fun observe(member: SnSpeechObservable, active: Boolean) {}

  fun emitVoicesChanged() {
    nativeEmit(5, null)
  }

  fun emitProgress(detail: SpeechProgress) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(6, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("()[B", "()V", "()V", "()V", "()V", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      5 -> observe(SnSpeechObservable.VoicesChanged, active)
      6 -> observe(SnSpeechObservable.Progress, active)
    }
  }

  @Keep
  protected fun __sn0(): ByteArray {
    val value = voices()
    val w = nativeWriter()
    w.array(value) { x1 -> x1.write(this) }
    return w.bytes()
  }

  @Keep
  protected fun __sn1() {
    val r = nativeReader()
    val a0 = SpeechRequest.read(r)
    speak(a0)
  }

  @Keep
  protected fun __sn2() {
    stop()
  }

  @Keep
  protected fun __sn3() {
    pause()
  }

  @Keep
  protected fun __sn4() {
    resume()
  }
}
