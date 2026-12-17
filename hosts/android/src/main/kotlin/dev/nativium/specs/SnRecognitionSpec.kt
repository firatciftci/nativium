// Generated from recognition.native.ts by Nativium. Edits are overwritten.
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

internal enum class RecognitionQuality(val value: String) {
  Command("command"),
  Dictation("dictation"),
  Conversation("conversation"),
}

internal enum class RecognitionAvailability(val value: String) {
  Unavailable("unavailable"),
  Downloadable("downloadable"),
  Downloading("downloading"),
  Available("available"),
}

internal enum class MicrophoneState(val value: String) {
  Granted("granted"),
  Denied("denied"),
  Prompt("prompt"),
}

internal enum class RecognitionStage(val value: String) {
  Start("start"),
  Audiostart("audiostart"),
  Soundstart("soundstart"),
  Soundend("soundend"),
  Audioend("audioend"),
  Result("result"),
  Error("error"),
  End("end"),
}

internal data class RecognitionPhrase(
  val phrase: String,
  val boost: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.phrase)
    w.f64(this.boost)
  }

  companion object {
    fun read(r: NativeReader): RecognitionPhrase = RecognitionPhrase(phrase = r.string(), boost = r.f64())
  }
}

internal data class RecognitionRequest(
  val id: Double,
  val lang: String,
  val isContinuous: Boolean,
  val hasInterimResults: Boolean,
  val maxAlternatives: Double,
  val isLocal: Boolean,
  val hasPunctuation: Boolean,
  val quality: RecognitionQuality,
  val phrases: List<RecognitionPhrase>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.id)
    w.string(this.lang)
    w.bool(this.isContinuous)
    w.bool(this.hasInterimResults)
    w.f64(this.maxAlternatives)
    w.bool(this.isLocal)
    w.bool(this.hasPunctuation)
    w.u8(this.quality.ordinal)
    w.array(this.phrases) { x1 -> x1.write(this) }
  }

  companion object {
    fun read(r: NativeReader): RecognitionRequest = RecognitionRequest(id = r.f64(), lang = r.string(), isContinuous = r.bool(), hasInterimResults = r.bool(), maxAlternatives = r.f64(), isLocal = r.bool(), hasPunctuation = r.bool(), quality = nativeEnum(RecognitionQuality.entries, r.u8()), phrases = r.array { RecognitionPhrase.read(this) })
  }
}

internal data class RecognitionAlternative(
  val transcript: String,
  val confidence: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.transcript)
    w.f64(this.confidence)
  }

  companion object {
    fun read(r: NativeReader): RecognitionAlternative = RecognitionAlternative(transcript = r.string(), confidence = r.f64())
  }
}

internal data class RecognitionResult(
  val isFinal: Boolean,
  val alternatives: List<RecognitionAlternative>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.bool(this.isFinal)
    w.array(this.alternatives) { x1 -> x1.write(this) }
  }

  companion object {
    fun read(r: NativeReader): RecognitionResult = RecognitionResult(isFinal = r.bool(), alternatives = r.array { RecognitionAlternative.read(this) })
  }
}

internal data class RecognitionUpdate(
  val id: Double,
  val stage: RecognitionStage,
  val error: String,
  val results: List<RecognitionResult>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.id)
    w.u8(this.stage.ordinal)
    w.string(this.error)
    w.array(this.results) { x1 -> x1.write(this) }
  }

  companion object {
    fun read(r: NativeReader): RecognitionUpdate = RecognitionUpdate(id = r.f64(), stage = nativeEnum(RecognitionStage.entries, r.u8()), error = r.string(), results = r.array { RecognitionResult.read(this) })
  }
}

internal enum class SnRecognitionObservable {
  Update,
}

internal abstract class SnRecognitionSpec : NativeModule("sn.recognition", "c811da737302852b") {
  abstract fun start(request: RecognitionRequest)

  abstract fun stop(id: Double)

  abstract fun abort(id: Double)

  abstract suspend fun available(langs: List<String>, quality: RecognitionQuality): RecognitionAvailability

  abstract suspend fun install(langs: List<String>, quality: RecognitionQuality): Boolean

  abstract suspend fun microphone(isAsking: Boolean): MicrophoneState

  open fun observe(member: SnRecognitionObservable, active: Boolean) {}

  fun emitUpdate(detail: RecognitionUpdate) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(6, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("()V", "(D)V", "(D)V", "(DI)V", "(DI)V", "(DZ)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      6 -> observe(SnRecognitionObservable.Update, active)
    }
  }

  @Keep
  protected fun __sn0() {
    val r = nativeReader()
    val a0 = RecognitionRequest.read(r)
    start(a0)
  }

  @Keep
  protected fun __sn1(a0: Double) {
    stop(a0)
  }

  @Keep
  protected fun __sn2(a0: Double) {
    abort(a0)
  }

  @Keep
  protected fun __sn3(call: Double, a1: Int) {
    val r = nativeReader()
    val a0 = r.array { this.string() }
    nativeLaunch(call) {
      NativeResult.Number(available(a0, nativeEnum(RecognitionQuality.entries, a1)).ordinal.toDouble())
    }
  }

  @Keep
  protected fun __sn4(call: Double, a1: Int) {
    val r = nativeReader()
    val a0 = r.array { this.string() }
    nativeLaunch(call) {
      NativeResult.Bool(install(a0, nativeEnum(RecognitionQuality.entries, a1)))
    }
  }

  @Keep
  protected fun __sn5(call: Double, a0: Boolean) {
    nativeLaunch(call) {
      NativeResult.Number(microphone(a0).ordinal.toDouble())
    }
  }
}
