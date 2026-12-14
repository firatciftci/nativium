package dev.nativium.push

import android.content.Context
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dev.nativium.PushDeliveries
import dev.nativium.PushProvider
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

private object Installation {
  @Volatile var pending = CompletableDeferred<String>()
}

private suspend fun Task<Void>.finished() {
  suspendCancellableCoroutine { continuation ->
    addOnSuccessListener { continuation.resume(Unit) }
    addOnFailureListener { continuation.resumeWithException(it) }
  }
}

public class FcmProvider : PushProvider {
  override suspend fun register(context: Context): String {
    val app = FirebaseApp.initializeApp(context) ?: throw IllegalStateException("Firebase is not configured")
    val installation = Installation.pending
    FirebaseMessaging.getInstance().register().finished()
    return "fcm:${installation.await()}?project=${app.options.projectId ?: ""}"
  }

  override suspend fun unregister(context: Context) {
    FirebaseMessaging.getInstance().unregister().finished()
    Installation.pending = CompletableDeferred()
  }
}

public class NativiumMessagingService : FirebaseMessagingService() {
  override fun onRegistered(installationId: String) {
    if (!Installation.pending.complete(installationId)) Installation.pending = CompletableDeferred(installationId)
  }

  override fun onMessageReceived(message: RemoteMessage) {
    PushDeliveries.deliver(applicationContext, message.data["subscription"] ?: "", message.data["payload"] ?: "")
  }
}
