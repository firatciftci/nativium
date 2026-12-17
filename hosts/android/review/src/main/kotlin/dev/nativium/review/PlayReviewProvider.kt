package dev.nativium.review

import android.app.Activity
import android.content.pm.PackageManager
import com.google.android.gms.tasks.Task
import com.google.android.play.core.review.ReviewManagerFactory
import dev.nativium.ReviewProvider
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

public class PlayReviewProvider : ReviewProvider {
  override fun isAvailable(activity: Activity): Boolean =
    try {
      activity.packageManager.getPackageInfo("com.android.vending", 0)
      true
    } catch (_: PackageManager.NameNotFoundException) {
      false
    }

  override suspend fun request(activity: Activity) {
    val manager = ReviewManagerFactory.create(activity)
    val info = settle(manager.requestReviewFlow()) ?: return
    settle(manager.launchReviewFlow(activity, info))
  }

  private suspend fun <T> settle(task: Task<T>): T? =
    suspendCancellableCoroutine { continuation ->
      task.addOnCompleteListener { done -> continuation.resume(if (done.isSuccessful) done.result else null) }
    }
}
