package dev.nativium

import android.content.Context
import android.os.Handler
import android.os.Looper
import dev.nativium.specs.PushDelivery
import dev.nativium.specs.SnPushObservable
import dev.nativium.specs.SnPushSpec
import java.util.UUID

public interface PushProvider {
  public suspend fun register(context: Context): String

  public suspend fun unregister(context: Context)
}

public object PushDeliveries {
  private val main = Handler(Looper.getMainLooper())
  private val queue = mutableListOf<PushDelivery>()
  @Volatile private var listener: ((PushDelivery) -> Unit)? = null

  public fun deliver(context: Context, subscription: String, payload: String) {
    if (listener == null && ServiceWorkers.push(context.applicationContext, subscription, payload)) return
    val delivery = PushDelivery(id = UUID.randomUUID().toString(), subscription = subscription, payload = payload)
    main.post {
      val current = listener
      if (current != null) current(delivery) else queue.add(delivery)
    }
  }

  internal fun listen(next: ((PushDelivery) -> Unit)?) {
    listener = next
    if (next == null || queue.isEmpty()) return
    val pending = queue.toList()
    queue.clear()
    main.post { for (delivery in pending) next(delivery) }
  }
}

internal class PushHost : SnPushSpec() {
  private val provider: PushProvider? =
    runCatching {
      Class.forName("dev.nativium.push.FcmProvider").getDeclaredConstructor().newInstance() as PushProvider
    }.getOrNull()

  override suspend fun register(): String {
    val found = provider ?: throw DOMException.abort("No push service is linked")
    return found.register(context.applicationContext)
  }

  override suspend fun unregister() {
    provider?.unregister(context.applicationContext)
  }

  override fun finish(id: String) {}

  override fun observe(member: SnPushObservable, active: Boolean) {
    when (member) {
      SnPushObservable.Received -> PushDeliveries.listen(if (active) ::emitReceived else null)
    }
  }

  override fun detach() {
    PushDeliveries.listen(null)
  }
}
