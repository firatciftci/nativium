// Generated from haptics.native.ts by Nativium. Edits are overwritten.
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

internal enum class HapticImpactStyle(val value: String) {
  Light("light"),
  Medium("medium"),
  Heavy("heavy"),
  Soft("soft"),
  Rigid("rigid"),
}

internal enum class HapticNotificationType(val value: String) {
  Success("success"),
  Warning("warning"),
  Error("error"),
}

internal abstract class SnHapticsSpec : NativeModule("sn.haptics", "cac555a4cce7f767") {
  abstract fun impact(style: HapticImpactStyle)

  abstract fun notification(type: HapticNotificationType)

  abstract fun selection()

  final override val nativeSignatures: Array<String> = arrayOf("(I)V", "(I)V", "()V")

  @Keep
  protected fun __sn0(a0: Int) {
    impact(nativeEnum(HapticImpactStyle.entries, a0))
  }

  @Keep
  protected fun __sn1(a0: Int) {
    notification(nativeEnum(HapticNotificationType.entries, a0))
  }

  @Keep
  protected fun __sn2() {
    selection()
  }
}
