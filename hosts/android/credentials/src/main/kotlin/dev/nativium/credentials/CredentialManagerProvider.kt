package dev.nativium.credentials

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Parcelable
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PendingGetCredentialRequest
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.pendingGetCredentialRequest
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import androidx.credentials.exceptions.publickeycredential.GetPublicKeyCredentialDomException
import com.google.android.gms.auth.api.phone.SmsRetriever
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Status
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import dev.nativium.CredentialsProvider
import dev.nativium.DOMException
import dev.nativium.PasskeyFields
import dev.nativium.PasskeyOffer
import dev.nativium.SmsOutcome
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

public class CredentialManagerProvider : CredentialsProvider {
  override suspend fun isAvailable(activity: Activity): Boolean = true

  override suspend fun googleIdToken(
    activity: Activity,
    clientId: String,
    nonce: String,
    isAutoSelect: Boolean,
    isAuthorizedOnly: Boolean,
  ): String {
    val option =
      GetGoogleIdOption.Builder()
        .setServerClientId(clientId)
        .setFilterByAuthorizedAccounts(isAuthorizedOnly)
        .setAutoSelectEnabled(isAutoSelect)
        .apply { if (nonce.isNotEmpty()) setNonce(nonce) }
        .build()
    val response =
      try {
        CredentialManager.create(activity).getCredential(activity, GetCredentialRequest(listOf(option)))
      } catch (error: GetCredentialException) {
        throw DOMException("NetworkError", error.message ?: "")
      }
    val credential = response.credential
    if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL)
      throw DOMException("NetworkError", "The provider returned no Google ID token")
    return GoogleIdTokenCredential.createFrom(credential.data).idToken
  }

  override suspend fun create(activity: Activity, request: String): String {
    try {
      val response =
        CredentialManager.create(activity).createCredential(activity, CreatePublicKeyCredentialRequest(request))
      return (response as? CreatePublicKeyCredentialResponse)?.registrationResponseJson
        ?: throw DOMException("NotAllowedError", "The provider returned no passkey")
    } catch (error: CreatePublicKeyCredentialDomException) {
      throw DOMException(nameOf(error.domError.type), error.message ?: "")
    } catch (error: CreateCredentialException) {
      throw DOMException("NotAllowedError", error.message ?: "")
    }
  }

  override suspend fun get(activity: Activity, request: String, isConditional: Boolean): String {
    if (isConditional) return conditional(activity, request)
    try {
      val response =
        CredentialManager.create(activity)
          .getCredential(activity, GetCredentialRequest(listOf(GetPublicKeyCredentialOption(request))))
      return (response.credential as? PublicKeyCredential)?.authenticationResponseJson
        ?: throw DOMException("NotAllowedError", "The provider returned no passkey")
    } catch (error: GetPublicKeyCredentialDomException) {
      throw DOMException(nameOf(error.domError.type), error.message ?: "")
    } catch (error: GetCredentialException) {
      throw DOMException("NotAllowedError", error.message ?: "")
    }
  }

  private suspend fun conditional(activity: Activity, request: String): String =
    withContext(Dispatchers.Main) {
      var offer: PasskeyOffer? = null
      try {
        suspendCancellableCoroutine { done ->
          val pending =
            PendingGetCredentialRequest(GetCredentialRequest(listOf(GetPublicKeyCredentialOption(request)))) { response ->
              val json = (response.credential as? PublicKeyCredential)?.authenticationResponseJson
              if (json != null && done.isActive) done.resume(json)
            }
          offer =
            PasskeyOffer({ it.pendingGetCredentialRequest = pending }, { it.pendingGetCredentialRequest = null }).also {
              PasskeyFields.offer(activity, it)
            }
        }
      } finally {
        offer?.let { PasskeyFields.withdraw(activity, it) }
      }
    }

  override suspend fun receiveSms(activity: Activity): SmsOutcome {
    val host = activity as? ComponentActivity ?: return SmsOutcome("unavailable", "")
    if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(host) != ConnectionResult.SUCCESS) {
      return SmsOutcome("unavailable", "")
    }
    return withContext(Dispatchers.Main) {
      var launcher: ActivityResultLauncher<Intent>? = null
      var receiver: BroadcastReceiver? = null
      try {
        suspendCancellableCoroutine { done ->
          val finish = { outcome: SmsOutcome -> if (done.isActive) done.resume(outcome) }
          val listener =
            object : BroadcastReceiver() {
              override fun onReceive(context: Context, intent: Intent) {
                if (intent.action != SmsRetriever.SMS_RETRIEVED_ACTION) return
                val status = parcelable(intent, SmsRetriever.EXTRA_STATUS, Status::class.java) ?: return
                when (status.statusCode) {
                  CommonStatusCodes.SUCCESS -> {
                    val consent = parcelable(intent, SmsRetriever.EXTRA_CONSENT_INTENT, Intent::class.java) ?: return
                    launcher?.unregister()
                    launcher =
                      host.activityResultRegistry.register(
                        "nativium.sms.${UUID.randomUUID()}",
                        ActivityResultContracts.StartActivityForResult(),
                      ) { result ->
                        val message = result.data?.getStringExtra(SmsRetriever.EXTRA_SMS_MESSAGE)
                        if (result.resultCode == Activity.RESULT_OK && message != null) {
                          finish(SmsOutcome("received", message))
                        } else {
                          finish(SmsOutcome("declined", ""))
                        }
                      }
                    launcher?.launch(consent)
                  }
                  CommonStatusCodes.TIMEOUT -> finish(SmsOutcome("timeout", ""))
                }
              }
            }
          val filter = IntentFilter(SmsRetriever.SMS_RETRIEVED_ACTION)
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            host.registerReceiver(listener, filter, SmsRetriever.SEND_PERMISSION, null, Context.RECEIVER_EXPORTED)
          } else {
            host.registerReceiver(listener, filter, SmsRetriever.SEND_PERMISSION, null)
          }
          receiver = listener
          SmsRetriever.getClient(host).startSmsUserConsent(null).addOnFailureListener {
            finish(SmsOutcome("unavailable", ""))
          }
        }
      } finally {
        receiver?.let { host.unregisterReceiver(it) }
        launcher?.unregister()
      }
    }
  }

  private fun <T : Parcelable> parcelable(intent: Intent, name: String, type: Class<T>): T? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(name, type)
    } else {
      @Suppress("DEPRECATION")
      intent.getParcelableExtra(name)
    }

  private fun nameOf(type: String): String {
    val words = type.substringAfterLast(".TYPE_").split('_')
    return words.joinToString("") { word -> word.lowercase().replaceFirstChar { it.uppercase() } }
  }
}
