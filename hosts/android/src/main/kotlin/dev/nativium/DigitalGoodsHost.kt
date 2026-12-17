package dev.nativium

import android.app.Activity
import android.content.Context
import dev.nativium.specs.ItemKind
import dev.nativium.specs.ItemRecord
import dev.nativium.specs.PurchaseRecord
import dev.nativium.specs.PurchaseRequest
import dev.nativium.specs.SnDigitalGoodsSpec

public class BillingItem(
  public val itemId: String,
  public val title: String,
  public val description: String,
  public val isSubscription: Boolean,
  public val currency: String,
  public val value: String,
  public val subscriptionPeriod: String,
  public val freeTrialPeriod: String,
  public val introductoryCurrency: String,
  public val introductoryValue: String,
  public val introductoryPeriod: String,
  public val introductoryCycles: Int,
)

public class BillingPurchase(public val itemId: String, public val purchaseToken: String)

public class BillingOrder(
  public val itemId: String,
  public val oldItemId: String?,
  public val oldPurchaseToken: String?,
  public val replacementMode: String?,
  public val accountId: String?,
  public val profileId: String?,
)

public interface BillingProvider {
  public suspend fun isAvailable(context: Context): Boolean

  public suspend fun details(context: Context, itemIds: List<String>): List<BillingItem>

  public suspend fun purchases(context: Context): List<BillingPurchase>

  public suspend fun consume(context: Context, purchaseToken: String)

  public suspend fun purchase(activity: Activity, order: BillingOrder): String
}

internal class DigitalGoodsHost : SnDigitalGoodsSpec() {
  private val store: BillingProvider? =
    runCatching {
      Class.forName("dev.nativium.billing.PlayBillingProvider").getDeclaredConstructor().newInstance() as BillingProvider
    }.getOrNull()

  private fun required(): BillingProvider = store ?: throw DOMException.operation("clientAppUnavailable")

  override fun provider(): String = if (store == null) "" else "https://play.google.com/billing"

  override suspend fun isAvailable(): Boolean = store?.isAvailable(context) ?: false

  override suspend fun getDetails(itemIds: List<String>): List<ItemRecord> =
    required().details(context, itemIds).map { item ->
      ItemRecord(
        itemId = item.itemId,
        title = item.title,
        description = item.description,
        kind = if (item.isSubscription) ItemKind.Subscription else ItemKind.Product,
        currency = item.currency,
        value = item.value,
        subscriptionPeriod = item.subscriptionPeriod,
        freeTrialPeriod = item.freeTrialPeriod,
        introductoryCurrency = item.introductoryCurrency,
        introductoryValue = item.introductoryValue,
        introductoryPeriod = item.introductoryPeriod,
        introductoryCycles = item.introductoryCycles.toDouble(),
        iconURLs = emptyList(),
      )
    }

  override suspend fun listPurchases(): List<PurchaseRecord> =
    required().purchases(context).map { PurchaseRecord(itemId = it.itemId, purchaseToken = it.purchaseToken) }

  override suspend fun listPurchaseHistory(): List<PurchaseRecord> {
    required()
    return emptyList()
  }

  override suspend fun consume(purchaseToken: String) {
    required().consume(context, purchaseToken)
  }

  override suspend fun purchase(request: PurchaseRequest): String {
    val host = activity ?: throw DOMException.invalidState("The app is not in front")
    return try {
      required().purchase(
        host,
        BillingOrder(
          itemId = request.itemId,
          oldItemId = request.oldItemId,
          oldPurchaseToken = request.oldPurchaseToken,
          replacementMode = request.replacementMode,
          accountId = request.accountId,
          profileId = request.profileId,
        ),
      )
    } catch (error: DOMException) {
      throw if (error.name == "OperationError") DOMException.abort(error.message ?: "error") else error
    }
  }
}
