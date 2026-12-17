// Generated from apple-sign-in.native.ts by Nativium. Edits are overwritten.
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

internal data class AppleSignInRecord(
  val code: String,
  val idToken: String,
  val state: String,
  val email: String,
  val givenName: String,
  val familyName: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.code)
    w.string(this.idToken)
    w.string(this.state)
    w.string(this.email)
    w.string(this.givenName)
    w.string(this.familyName)
  }

  companion object {
    fun read(r: NativeReader): AppleSignInRecord = AppleSignInRecord(code = r.string(), idToken = r.string(), state = r.string(), email = r.string(), givenName = r.string(), familyName = r.string())
  }
}

internal data class AppleSignInRequest(
  val scopes: List<String>,
  val state: String,
  val nonce: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.array(this.scopes) { x1 -> this.string(x1) }
    w.string(this.state)
    w.string(this.nonce)
  }

  companion object {
    fun read(r: NativeReader): AppleSignInRequest = AppleSignInRequest(scopes = r.array { this.string() }, state = r.string(), nonce = r.string())
  }
}

internal abstract class SnAppleSignInSpec : NativeModule("sn.appleSignIn", "c1008e5d024e8c43") {
  abstract suspend fun signInWithApple(request: AppleSignInRequest): AppleSignInRecord

  abstract fun cancel()

  final override val nativeSignatures: Array<String> = arrayOf("(D)V", "()V")

  @Keep
  protected fun __sn0(call: Double) {
    val r = nativeReader()
    val a0 = AppleSignInRequest.read(r)
    nativeLaunch(call) {
      val value = signInWithApple(a0)
      val w = nativeWriter()
      value.write(w)
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn1() {
    cancel()
  }
}
