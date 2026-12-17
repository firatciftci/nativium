// Generated from background-fetch.native.ts by Nativium. Edits are overwritten.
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

internal data class BackgroundFetchDownload(
  val url: String,
  val method: String,
  val headers: List<List<String>>,
  val body: ByteArray? = null,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.url)
    w.string(this.method)
    w.array(this.headers) { x1 -> this.array(x1) { x2 -> this.string(x2) } }
    w.optional(this.body) { x1 -> this.buffer(x1) }
  }

  companion object {
    fun read(r: NativeReader): BackgroundFetchDownload = BackgroundFetchDownload(url = r.string(), method = r.string(), headers = r.array { this.array { this.string() } }, body = r.optional { this.buffer() })
  }
}

internal data class BackgroundFetchJob(
  val key: String,
  val title: String,
  val icon: String,
  val downloadTotal: Double,
  val requests: List<BackgroundFetchDownload>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.key)
    w.string(this.title)
    w.string(this.icon)
    w.f64(this.downloadTotal)
    w.array(this.requests) { x1 -> x1.write(this) }
  }

  companion object {
    fun read(r: NativeReader): BackgroundFetchJob = BackgroundFetchJob(key = r.string(), title = r.string(), icon = r.string(), downloadTotal = r.f64(), requests = r.array { BackgroundFetchDownload.read(this) })
  }
}

internal data class BackgroundFetchOutcome(
  val status: Double,
  val url: String,
  val headers: List<List<String>>,
  val error: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.status)
    w.string(this.url)
    w.array(this.headers) { x1 -> this.array(x1) { x2 -> this.string(x2) } }
    w.string(this.error)
  }

  companion object {
    fun read(r: NativeReader): BackgroundFetchOutcome = BackgroundFetchOutcome(status = r.f64(), url = r.string(), headers = r.array { this.array { this.string() } }, error = r.string())
  }
}

internal data class BackgroundFetchState(
  val key: String,
  val downloaded: Double,
  val uploaded: Double,
  val isFinished: Boolean,
  val failure: String,
  val outcomes: List<BackgroundFetchOutcome>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.key)
    w.f64(this.downloaded)
    w.f64(this.uploaded)
    w.bool(this.isFinished)
    w.string(this.failure)
    w.array(this.outcomes) { x1 -> x1.write(this) }
  }

  companion object {
    fun read(r: NativeReader): BackgroundFetchState = BackgroundFetchState(key = r.string(), downloaded = r.f64(), uploaded = r.f64(), isFinished = r.bool(), failure = r.string(), outcomes = r.array { BackgroundFetchOutcome.read(this) })
  }
}

internal enum class SnBackgroundFetchObservable {
  Progressed,
  Clicked,
}

internal abstract class SnBackgroundFetchSpec : NativeModule("sn.backgroundFetch", "50e0b1fbbfd60834") {
  abstract suspend fun start(job: BackgroundFetchJob)

  abstract fun abort(key: String)

  abstract suspend fun states(): List<BackgroundFetchState>

  abstract suspend fun body(key: String, index: Double): ByteArray

  abstract fun update(key: String, title: String, icon: String)

  abstract fun discard(key: String)

  open fun observe(member: SnBackgroundFetchObservable, active: Boolean) {}

  fun emitProgressed(detail: BackgroundFetchState) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(6, w)
  }

  fun emitClicked(detail: String) {
    val w = nativeWriter()
    try {
      w.string(detail)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(7, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(D)V", "(Ljava/lang/String;)V", "(D)V", "(DLjava/lang/String;D)V", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V", "(Ljava/lang/String;)V", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      6 -> observe(SnBackgroundFetchObservable.Progressed, active)
      7 -> observe(SnBackgroundFetchObservable.Clicked, active)
    }
  }

  @Keep
  protected fun __sn0(call: Double) {
    val r = nativeReader()
    val a0 = BackgroundFetchJob.read(r)
    nativeLaunch(call) {
      start(a0)
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn1(a0: String) {
    abort(a0)
  }

  @Keep
  protected fun __sn2(call: Double) {
    nativeLaunch(call) {
      val value = states()
      val w = nativeWriter()
      w.array(value) { x1 -> x1.write(this) }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn3(call: Double, a0: String, a1: Double) {
    nativeLaunch(call) {
      val value = body(a0, a1)
      val w = nativeWriter()
      w.buffer(value)
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn4(a0: String, a1: String, a2: String) {
    update(a0, a1, a2)
  }

  @Keep
  protected fun __sn5(a0: String) {
    discard(a0)
  }
}
