package dev.nativium

import android.app.Activity
import dev.nativium.specs.SnAppReviewSpec

public interface ReviewProvider {
  public fun isAvailable(activity: Activity): Boolean

  public suspend fun request(activity: Activity)
}

internal class AppReviewHost : SnAppReviewSpec() {
  private val provider: ReviewProvider? =
    runCatching {
      Class.forName("dev.nativium.review.PlayReviewProvider").getDeclaredConstructor().newInstance() as ReviewProvider
    }.getOrNull()

  override fun canRequestReview(): Boolean {
    val host = activity ?: return provider != null
    return provider?.isAvailable(host) ?: false
  }

  override suspend fun requestReview() {
    val host = activity ?: return
    provider?.request(host)
  }
}
