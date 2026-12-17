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

internal data class ContactAddressRecord(
  val city: String,
  val country: String,
  val dependentLocality: String,
  val organization: String,
  val phone: String,
  val postalCode: String,
  val recipient: String,
  val region: String,
  val sortingCode: String,
  val addressLine: List<String>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.city)
    w.string(this.country)
    w.string(this.dependentLocality)
    w.string(this.organization)
    w.string(this.phone)
    w.string(this.postalCode)
    w.string(this.recipient)
    w.string(this.region)
    w.string(this.sortingCode)
    w.array(this.addressLine) { x1 -> this.string(x1) }
  }

  companion object {
    fun read(r: NativeReader): ContactAddressRecord = ContactAddressRecord(city = r.string(), country = r.string(), dependentLocality = r.string(), organization = r.string(), phone = r.string(), postalCode = r.string(), recipient = r.string(), region = r.string(), sortingCode = r.string(), addressLine = r.array { this.string() })
  }
}

internal data class ContactRecord(
  val name: List<String>,
  val email: List<String>,
  val tel: List<String>,
  val address: List<ContactAddressRecord>,
  val icon: List<BlobRef>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.array(this.name) { x1 -> this.string(x1) }
    w.array(this.email) { x1 -> this.string(x1) }
    w.array(this.tel) { x1 -> this.string(x1) }
    w.array(this.address) { x1 -> x1.write(this) }
    w.array(this.icon) { x1 -> this.blob(x1) }
  }

  companion object {
    fun read(r: NativeReader): ContactRecord = ContactRecord(name = r.array { this.string() }, email = r.array { this.string() }, tel = r.array { this.string() }, address = r.array { ContactAddressRecord.read(this) }, icon = r.array { this.blob() })
  }
}

internal data class ContactsRequest(
  val isMultiple: Boolean,
  val hasNames: Boolean,
  val hasEmails: Boolean,
  val hasNumbers: Boolean,
  val hasAddresses: Boolean,
  val hasIcons: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.bool(this.isMultiple)
    w.bool(this.hasNames)
    w.bool(this.hasEmails)
    w.bool(this.hasNumbers)
    w.bool(this.hasAddresses)
    w.bool(this.hasIcons)
  }

  companion object {
    fun read(r: NativeReader): ContactsRequest = ContactsRequest(isMultiple = r.bool(), hasNames = r.bool(), hasEmails = r.bool(), hasNumbers = r.bool(), hasAddresses = r.bool(), hasIcons = r.bool())
  }
}

internal abstract class SnContactsSpec : NativeModule("sn.contacts", "fb9cb43373d0b277") {
  abstract suspend fun select(request: ContactsRequest): List<ContactRecord>?

  abstract fun complete(contacts: List<ContactRecord>?): Boolean

  final override val nativeSignatures: Array<String> = arrayOf("(D)V", "()Z")

  @Keep
  protected fun __sn0(call: Double) {
    val r = nativeReader()
    val a0 = ContactsRequest.read(r)
    nativeLaunch(call) {
      val value = select(a0)
      val w = nativeWriter()
      w.optional(value) { x1 -> this.array(x1) { x2 -> x2.write(this) } }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn1(): Boolean {
    val r = nativeReader()
    val a0 = r.optional { this.array { ContactRecord.read(this) } }
    return complete(a0)
  }
}
