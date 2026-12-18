package dev.nativium

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.View
import dev.nativium.specs.OtpReceipt
import dev.nativium.specs.OtpStatus
import dev.nativium.specs.SnCredentialsSpec
import kotlin.coroutines.coroutineContext
import kotlinx.coroutines.Job
import java.util.Collections
import java.util.WeakHashMap
import org.json.JSONObject

public interface CredentialsProvider {
  public suspend fun isAvailable(activity: Activity): Boolean

  public suspend fun create(activity: Activity, request: String): String

  public suspend fun get(activity: Activity, request: String, isConditional: Boolean): String

  public suspend fun receiveSms(activity: Activity): SmsOutcome

  public suspend fun googleIdToken(
    activity: Activity,
    clientId: String,
    nonce: String,
    isAutoSelect: Boolean,
    isAuthorizedOnly: Boolean,
  ): String
}

public class PasskeyOffer(public val attach: (View) -> Unit, public val detach: (View) -> Unit)

public object PasskeyFields {
  private val fields: MutableSet<View> = Collections.newSetFromMap(WeakHashMap())
  private val offers = WeakHashMap<Activity, PasskeyOffer>()

  private fun windowOf(view: View): Activity? {
    var current: Context? = view.context
    while (current is ContextWrapper) {
      if (current is Activity) return current
      current = current.baseContext
    }
    return null
  }

  private fun fieldsIn(activity: Activity): List<View> = fields.filter { windowOf(it) === activity }

  internal fun mark(view: View, isPasskey: Boolean) {
    if (isPasskey == view in fields) return
    val offer = windowOf(view)?.let { offers[it] }
    if (isPasskey) {
      fields.add(view)
      offer?.attach?.invoke(view)
    } else {
      fields.remove(view)
      offer?.detach?.invoke(view)
    }
  }

  public fun offer(activity: Activity, next: PasskeyOffer) {
    offers[activity]?.let { previous -> fieldsIn(activity).forEach(previous.detach) }
    offers[activity] = next
    fieldsIn(activity).forEach(next.attach)
  }

  public fun withdraw(activity: Activity, previous: PasskeyOffer) {
    if (offers[activity] !== previous) return
    fieldsIn(activity).forEach(previous.detach)
    offers.remove(activity)
  }
}

public class SmsOutcome(public val status: String, public val message: String)

internal class CredentialsHost : SnCredentialsSpec() {
  private val provider: CredentialsProvider? =
    runCatching {
      Class.forName("dev.nativium.credentials.CredentialManagerProvider").getDeclaredConstructor().newInstance()
        as CredentialsProvider
    }.getOrNull()

  override suspend fun isAvailable(): Boolean {
    val host = activity ?: return false
    return provider?.isAvailable(host) ?: false
  }

  @Volatile private var running: Job? = null

  override suspend fun create(request: String): String {
    val json = JSONObject(request)
    return track { linked().create(present(), json.getJSONObject("publicKey").toString()) }
  }

  override suspend fun get(request: String): String {
    val json = JSONObject(request)
    val isConditional = json.optString("mediation") == "conditional"
    return track { linked().get(present(), json.getJSONObject("publicKey").toString(), isConditional) }
  }

  override fun cancel() {
    running?.cancel()
  }

  override suspend fun googleIdToken(clientId: String, nonce: String, isAutoSelect: Boolean, isAuthorizedOnly: Boolean): String =
    track { linked().googleIdToken(present(), clientId, nonce, isAutoSelect, isAuthorizedOnly) }

  @Volatile private var listening: Job? = null

  override suspend fun receiveOtp(): OtpReceipt {
    val host = activity
    val linked = provider
    if (host == null || linked == null) return OtpReceipt(OtpStatus.Unavailable, "")
    listening?.cancel()
    listening = coroutineContext[Job]
    val outcome = linked.receiveSms(host)
    val status = OtpStatus.entries.firstOrNull { it.value == outcome.status } ?: OtpStatus.Unavailable
    return OtpReceipt(status, outcome.message)
  }

  override fun stopOtp() {
    listening?.cancel()
    listening = null
  }

  private suspend fun track(body: suspend () -> String): String {
    running?.cancel()
    running = coroutineContext[Job]
    return body()
  }

  private fun linked(): CredentialsProvider =
    provider ?: throw DOMException("NotSupportedError", "No credential provider is linked")

  private fun present(): Activity = activity ?: throw DOMException("NotAllowedError", "The app is not in front")
}
