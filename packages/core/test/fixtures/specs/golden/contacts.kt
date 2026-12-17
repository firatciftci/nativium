// Generated from contacts.native.ts by Nativium. Edits are overwritten.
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

enum class ContactsPermission(val value: String) {
  Contacts("contacts"),
}

enum class ContactsPermissionState(val value: String) {
  Granted("granted"),
  Denied("denied"),
  Prompt("prompt"),
}

/** The user's contacts. */
abstract class ContactsSpec : NativeModule("Contacts", "d11855b9794c3413") {
  /** How many contacts the address book holds. */
  abstract suspend fun count(): Double

  /** The current state of one of the spec's permissions. */
  abstract suspend fun permissionState(name: ContactsPermission): ContactsPermissionState

  /** Asks the user for one of the spec's permissions and returns the new state. */
  abstract suspend fun requestPermission(name: ContactsPermission): ContactsPermissionState

  final override val nativeSignatures: Array<String> = arrayOf("(D)V", "(DI)V", "(DI)V")

  @Keep
  protected fun __sn0(call: Double) {
    nativeLaunch(call) {
      NativeResult.Number(count())
    }
  }

  @Keep
  protected fun __sn1(call: Double, a0: Int) {
    nativeLaunch(call) {
      NativeResult.Number(permissionState(nativeEnum(ContactsPermission.entries, a0)).ordinal.toDouble())
    }
  }

  @Keep
  protected fun __sn2(call: Double, a0: Int) {
    nativeLaunch(call) {
      NativeResult.Number(requestPermission(nativeEnum(ContactsPermission.entries, a0)).ordinal.toDouble())
    }
  }
}
