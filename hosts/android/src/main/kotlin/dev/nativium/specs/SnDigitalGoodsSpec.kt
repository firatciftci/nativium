// Generated from digital-goods.native.ts by Nativium. Edits are overwritten.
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

internal enum class ItemKind(val value: String) {
  Product("product"),
  Subscription("subscription"),
  Unknown("unknown"),
}

internal data class ItemRecord(
  val itemId: String,
  val title: String,
  val description: String,
  val kind: ItemKind,
  val currency: String,
  val value: String,
  val subscriptionPeriod: String,
  val freeTrialPeriod: String,
  val introductoryCurrency: String,
  val introductoryValue: String,
  val introductoryPeriod: String,
  val introductoryCycles: Double,
  val iconURLs: List<String>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.itemId)
    w.string(this.title)
    w.string(this.description)
    w.u8(this.kind.ordinal)
    w.string(this.currency)
    w.string(this.value)
    w.string(this.subscriptionPeriod)
    w.string(this.freeTrialPeriod)
    w.string(this.introductoryCurrency)
    w.string(this.introductoryValue)
    w.string(this.introductoryPeriod)
    w.f64(this.introductoryCycles)
    w.array(this.iconURLs) { x1 -> this.string(x1) }
  }

  companion object {
    fun read(r: NativeReader): ItemRecord = ItemRecord(itemId = r.string(), title = r.string(), description = r.string(), kind = nativeEnum(ItemKind.entries, r.u8()), currency = r.string(), value = r.string(), subscriptionPeriod = r.string(), freeTrialPeriod = r.string(), introductoryCurrency = r.string(), introductoryValue = r.string(), introductoryPeriod = r.string(), introductoryCycles = r.f64(), iconURLs = r.array { this.string() })
  }
}

internal data class PurchaseRecord(
  val itemId: String,
  val purchaseToken: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.itemId)
    w.string(this.purchaseToken)
  }

  companion object {
    fun read(r: NativeReader): PurchaseRecord = PurchaseRecord(itemId = r.string(), purchaseToken = r.string())
  }
}

internal data class PurchaseRequest(
  val itemId: String,
  val oldItemId: String? = null,
  val oldPurchaseToken: String? = null,
  val replacementMode: String? = null,
  val accountId: String? = null,
  val profileId: String? = null,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.itemId)
    w.optional(this.oldItemId) { x1 -> this.string(x1) }
    w.optional(this.oldPurchaseToken) { x1 -> this.string(x1) }
    w.optional(this.replacementMode) { x1 -> this.string(x1) }
    w.optional(this.accountId) { x1 -> this.string(x1) }
    w.optional(this.profileId) { x1 -> this.string(x1) }
  }

  companion object {
    fun read(r: NativeReader): PurchaseRequest = PurchaseRequest(itemId = r.string(), oldItemId = r.optional { this.string() }, oldPurchaseToken = r.optional { this.string() }, replacementMode = r.optional { this.string() }, accountId = r.optional { this.string() }, profileId = r.optional { this.string() })
  }
}

internal abstract class SnDigitalGoodsSpec : NativeModule("sn.digitalGoods", "02bf4db079482740") {
  abstract fun provider(): String

  abstract suspend fun isAvailable(): Boolean

  abstract suspend fun getDetails(itemIds: List<String>): List<ItemRecord>

  abstract suspend fun listPurchases(): List<PurchaseRecord>

  abstract suspend fun listPurchaseHistory(): List<PurchaseRecord>

  abstract suspend fun consume(purchaseToken: String)

  abstract suspend fun purchase(request: PurchaseRequest): String

  final override val nativeSignatures: Array<String> = arrayOf("()Ljava/lang/String;", "(D)V", "(D)V", "(D)V", "(D)V", "(DLjava/lang/String;)V", "(D)V")

  @Keep
  protected fun __sn0(): String {
    return provider()
  }

  @Keep
  protected fun __sn1(call: Double) {
    nativeLaunch(call) {
      NativeResult.Bool(isAvailable())
    }
  }

  @Keep
  protected fun __sn2(call: Double) {
    val r = nativeReader()
    val a0 = r.array { this.string() }
    nativeLaunch(call) {
      val value = getDetails(a0)
      val w = nativeWriter()
      w.array(value) { x1 -> x1.write(this) }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn3(call: Double) {
    nativeLaunch(call) {
      val value = listPurchases()
      val w = nativeWriter()
      w.array(value) { x1 -> x1.write(this) }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn4(call: Double) {
    nativeLaunch(call) {
      val value = listPurchaseHistory()
      val w = nativeWriter()
      w.array(value) { x1 -> x1.write(this) }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn5(call: Double, a0: String) {
    nativeLaunch(call) {
      consume(a0)
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn6(call: Double) {
    val r = nativeReader()
    val a0 = PurchaseRequest.read(r)
    nativeLaunch(call) {
      NativeResult.Text(purchase(a0))
    }
  }
}
