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
  private val listeners = Listeners<PushDelivery>()

  public fun deliver(context: Context, subscription: String, payload: String) {
    if (listeners.isEmpty && ServiceWorkers.push(context.applicationContext, subscription, payload)) return
    val delivery = PushDelivery(id = UUID.randomUUID().toString(), subscription = subscription, payload = payload)
    main.post {
      val current = listeners.current
      if (current != null) current(delivery) else queue.add(delivery)
    }
  }

  internal fun listen(owner: Any, next: ((PushDelivery) -> Unit)?) {
    listeners.listen(owner, next)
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
      SnPushObservable.Received -> PushDeliveries.listen(this, if (active) ::emitReceived else null)
    }
  }

  override fun detach() {
    PushDeliveries.listen(this, null)
  }
}
