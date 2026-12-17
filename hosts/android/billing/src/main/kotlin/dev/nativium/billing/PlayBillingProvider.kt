package dev.nativium.billing

import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClient.ProductType
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingFlowParams.ProductDetailsParams
import com.android.billingclient.api.BillingFlowParams.ProductDetailsParams.SubscriptionProductReplacementParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.ConsumeParams
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import dev.nativium.BillingItem
import dev.nativium.BillingOrder
import dev.nativium.BillingProvider
import dev.nativium.BillingPurchase
import dev.nativium.DOMException
import java.math.BigDecimal
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellableContinuation
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

public class PlayBillingProvider : BillingProvider {
  private val connecting = Mutex()
  private var client: BillingClient? = null
  private var pending: CancellableContinuation<Pair<BillingResult, List<Purchase>?>>? = null

  override suspend fun isAvailable(context: Context): Boolean = runCatching { ready(context) }.isSuccess

  override suspend fun details(context: Context, itemIds: List<String>): List<BillingItem> {
    val found = query(ready(context), itemIds)
    return itemIds.mapNotNull { id -> found.firstOrNull { it.productId == id }?.let(::item) }
  }

  override suspend fun purchases(context: Context): List<BillingPurchase> {
    val billing = ready(context)
    return listOf(ProductType.INAPP, ProductType.SUBS).flatMap { type ->
      val (result, list) =
        suspendCancellableCoroutine { continuation ->
          billing.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(type).build()) { result, list ->
            continuation.resume(result to list)
          }
        }
      if (result.responseCode != BillingResponseCode.OK) throw failure(result)
      list.map { BillingPurchase(it.productsList.first().productId, it.purchaseToken) }
    }
  }

  override suspend fun consume(context: Context, purchaseToken: String) {
    val billing = ready(context)
    val result =
      suspendCancellableCoroutine { continuation ->
        billing.consumeAsync(ConsumeParams.newBuilder().setPurchaseToken(purchaseToken).build()) { result, _ ->
          continuation.resume(result)
        }
      }
    if (result.responseCode != BillingResponseCode.OK) throw failure(result)
  }

  override suspend fun purchase(activity: Activity, order: BillingOrder): String {
    val billing = ready(activity)
    val product =
      query(billing, listOf(order.itemId)).firstOrNull()
        ?: throw DOMException.abort("Play Billing did not find product.")
    val params = ProductDetailsParams.newBuilder().setProductDetails(product)
    product.subscriptionOfferDetails?.firstOrNull()?.let { params.setOfferToken(it.offerToken) }
    val mode = order.replacementMode?.let(::replacement)
    val oldItemId = order.oldItemId
    if (oldItemId != null && mode != null) {
      params.setSubscriptionProductReplacementParams(
        SubscriptionProductReplacementParams.newBuilder().setOldProductId(oldItemId).setReplacementMode(mode).build(),
      )
    }
    val flow = BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(params.build()))
    order.accountId?.let(flow::setObfuscatedAccountId)
    order.profileId?.let(flow::setObfuscatedProfileId)
    order.oldPurchaseToken?.let {
      flow.setSubscriptionUpdateParams(BillingFlowParams.SubscriptionUpdateParams.newBuilder().setOldPurchaseToken(it).build())
    }
    val (result, list) =
      withContext(Dispatchers.Main) {
        suspendCancellableCoroutine<Pair<BillingResult, List<Purchase>?>> { continuation ->
          pending?.cancel()
          pending = continuation
          continuation.invokeOnCancellation { if (pending === continuation) pending = null }
          val launched = billing.launchBillingFlow(activity, flow.build())
          if (launched.responseCode != BillingResponseCode.OK) {
            pending = null
            continuation.resume(launched to null)
          }
        }
      }
    return when (result.responseCode) {
      BillingResponseCode.OK -> list?.firstOrNull()?.purchaseToken ?: throw DOMException.abort("error")
      BillingResponseCode.USER_CANCELED -> throw DOMException.abort("Request cancelled")
      else -> throw DOMException.abort(code(result))
    }
  }

  private suspend fun ready(context: Context): BillingClient {
    try {
      context.packageManager.getPackageInfo(STORE, 0)
    } catch (_: PackageManager.NameNotFoundException) {
      throw DOMException.operation("clientAppUnavailable")
    }
    return connecting.withLock {
      val billing =
        client
          ?: BillingClient.newBuilder(context.applicationContext)
            .setListener { result, purchases ->
              val waiting = pending
              pending = null
              waiting?.resume(result to purchases)
            }.enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build()
            .also { client = it }
      if (!billing.isReady) {
        val result =
          suspendCancellableCoroutine { continuation ->
            billing.startConnection(
              object : BillingClientStateListener {
                override fun onBillingSetupFinished(result: BillingResult) {
                  if (continuation.isActive) continuation.resume(result)
                }

                override fun onBillingServiceDisconnected() {}
              },
            )
          }
        if (result.responseCode != BillingResponseCode.OK) throw failure(result)
      }
      billing
    }
  }

  private suspend fun query(billing: BillingClient, itemIds: List<String>): List<ProductDetails> =
    listOf(ProductType.INAPP, ProductType.SUBS).flatMap { type ->
      val params =
        QueryProductDetailsParams.newBuilder()
          .setProductList(
            itemIds.map { QueryProductDetailsParams.Product.newBuilder().setProductId(it).setProductType(type).build() },
          ).build()
      val (result, details) =
        suspendCancellableCoroutine { continuation ->
          billing.queryProductDetailsAsync(params) { result, found -> continuation.resume(result to found.productDetailsList) }
        }
      if (result.responseCode != BillingResponseCode.OK) throw failure(result)
      details
    }

  private fun item(details: ProductDetails): BillingItem {
    if (details.productType == ProductType.INAPP) {
      val offer = details.oneTimePurchaseOfferDetailsList?.firstOrNull()
      return BillingItem(
        itemId = details.productId,
        title = details.title,
        description = details.description,
        isSubscription = false,
        currency = offer?.priceCurrencyCode ?: "",
        value = price(offer?.priceAmountMicros ?: 0),
        subscriptionPeriod = "",
        freeTrialPeriod = "",
        introductoryCurrency = "",
        introductoryValue = "",
        introductoryPeriod = "",
        introductoryCycles = 0,
      )
    }
    val offers = details.subscriptionOfferDetails.orEmpty()
    val basePlan = offers.firstOrNull()?.basePlanId
    val offer = offers.firstOrNull { it.basePlanId == basePlan && !it.offerId.isNullOrEmpty() } ?: offers.firstOrNull()
    val phases = offer?.pricingPhases?.pricingPhaseList.orEmpty()
    val recurring = phases.lastOrNull()
    val earlier = phases.dropLast(1)
    val introductory = earlier.firstOrNull { it.priceAmountMicros > 0L }
    return BillingItem(
      itemId = details.productId,
      title = details.title,
      description = details.description,
      isSubscription = true,
      currency = recurring?.priceCurrencyCode ?: "",
      value = price(recurring?.priceAmountMicros ?: 0),
      subscriptionPeriod = recurring?.billingPeriod ?: "",
      freeTrialPeriod = earlier.firstOrNull { it.priceAmountMicros == 0L }?.billingPeriod ?: "",
      introductoryCurrency = introductory?.priceCurrencyCode ?: "",
      introductoryValue = introductory?.let { price(it.priceAmountMicros) } ?: "",
      introductoryPeriod = introductory?.billingPeriod ?: "",
      introductoryCycles = introductory?.billingCycleCount ?: 0,
    )
  }

  private fun price(micros: Long): String = BigDecimal.valueOf(micros, 6).toPlainString()

  private fun replacement(mode: String): Int? =
    when (mode) {
      "deferred" -> SubscriptionProductReplacementParams.ReplacementMode.DEFERRED
      "chargeProratedPrice", "immediateAndChargeProratedPrice" ->
        SubscriptionProductReplacementParams.ReplacementMode.CHARGE_PRORATED_PRICE
      "withoutProration", "immediateWithoutProration" -> SubscriptionProductReplacementParams.ReplacementMode.WITHOUT_PRORATION
      "withTimeProration", "immediateWithTimeProration" -> SubscriptionProductReplacementParams.ReplacementMode.WITH_TIME_PRORATION
      "chargeFullPrice", "immediateAndChargeFullPrice" -> SubscriptionProductReplacementParams.ReplacementMode.CHARGE_FULL_PRICE
      "keepExisting" -> SubscriptionProductReplacementParams.ReplacementMode.KEEP_EXISTING
      else -> null
    }

  private fun code(result: BillingResult): String =
    when (result.responseCode) {
      BillingResponseCode.ITEM_ALREADY_OWNED -> "itemAlreadyOwned"
      BillingResponseCode.ITEM_NOT_OWNED -> "itemNotOwned"
      BillingResponseCode.ITEM_UNAVAILABLE -> "itemUnavailable"
      BillingResponseCode.BILLING_UNAVAILABLE -> "clientAppUnavailable"
      else -> "error"
    }

  private fun failure(result: BillingResult): DOMException = DOMException.operation(code(result))

  private companion object {
    const val STORE = "com.android.vending"
  }
}
