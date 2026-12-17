// Generated from crash-reports.native.ts by Nativium. Edits are overwritten.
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

internal enum class CrashReason(val value: String) {
  Empty(""),
  Oom("oom"),
  Unresponsive("unresponsive"),
}

internal data class CrashRecord(
  val reason: CrashReason,
  val visible: Boolean,
  val url: String,
  val data: String,
  val time: Double,
  val trace: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.u8(this.reason.ordinal)
    w.bool(this.visible)
    w.string(this.url)
    w.string(this.data)
    w.f64(this.time)
    w.string(this.trace)
  }

  companion object {
    fun read(r: NativeReader): CrashRecord = CrashRecord(reason = nativeEnum(CrashReason.entries, r.u8()), visible = r.bool(), url = r.string(), data = r.string(), time = r.f64(), trace = r.string())
  }
}

internal abstract class SnCrashReportsSpec : NativeModule("sn.crashReports", "91f00c9184ed43f5") {
  abstract fun remember(url: String, data: String)

  abstract suspend fun takeCrashes(): List<CrashRecord>

  final override val nativeSignatures: Array<String> = arrayOf("(Ljava/lang/String;Ljava/lang/String;)V", "(D)V")

  @Keep
  protected fun __sn0(a0: String, a1: String) {
    remember(a0, a1)
  }

  @Keep
  protected fun __sn1(call: Double) {
    nativeLaunch(call) {
      val value = takeCrashes()
      val w = nativeWriter()
      w.array(value) { x1 -> x1.write(this) }
      NativeResult.Bytes(w.bytes())
    }
  }
}
