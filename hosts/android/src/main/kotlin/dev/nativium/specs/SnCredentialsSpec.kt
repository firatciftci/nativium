// Generated from credentials.native.ts by Nativium. Edits are overwritten.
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

internal enum class OtpStatus(val value: String) {
  Received("received"),
  Declined("declined"),
  Timeout("timeout"),
  Unavailable("unavailable"),
}

internal data class OtpReceipt(
  val status: OtpStatus,
  val message: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.u8(this.status.ordinal)
    w.string(this.message)
  }

  companion object {
    fun read(r: NativeReader): OtpReceipt = OtpReceipt(status = nativeEnum(OtpStatus.entries, r.u8()), message = r.string())
  }
}

internal abstract class SnCredentialsSpec : NativeModule("sn.credentials", "7e04773c80375e34") {
  abstract suspend fun isAvailable(): Boolean

  abstract suspend fun create(request: String): String

  abstract suspend fun get(request: String): String

  abstract fun cancel()

  abstract suspend fun googleIdToken(clientId: String, nonce: String, isAutoSelect: Boolean, isAuthorizedOnly: Boolean): String

  abstract suspend fun receiveOtp(): OtpReceipt

  abstract fun stopOtp()

  final override val nativeSignatures: Array<String> = arrayOf("(D)V", "(DLjava/lang/String;)V", "(DLjava/lang/String;)V", "()V", "(DLjava/lang/String;Ljava/lang/String;ZZ)V", "(D)V", "()V")

  @Keep
  protected fun __sn0(call: Double) {
    nativeLaunch(call) {
      NativeResult.Bool(isAvailable())
    }
  }

  @Keep
  protected fun __sn1(call: Double, a0: String) {
    nativeLaunch(call) {
      NativeResult.Text(create(a0))
    }
  }

  @Keep
  protected fun __sn2(call: Double, a0: String) {
    nativeLaunch(call) {
      NativeResult.Text(get(a0))
    }
  }

  @Keep
  protected fun __sn3() {
    cancel()
  }

  @Keep
  protected fun __sn4(call: Double, a0: String, a1: String, a2: Boolean, a3: Boolean) {
    nativeLaunch(call) {
      NativeResult.Text(googleIdToken(a0, a1, a2, a3))
    }
  }

  @Keep
  protected fun __sn5(call: Double) {
    nativeLaunch(call) {
      val value = receiveOtp()
      val w = nativeWriter()
      value.write(w)
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn6() {
    stopOtp()
  }
}
