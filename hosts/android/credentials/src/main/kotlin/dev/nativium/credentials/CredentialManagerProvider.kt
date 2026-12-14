package dev.nativium.credentials

import android.app.Activity
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import androidx.credentials.exceptions.publickeycredential.GetPublicKeyCredentialDomException
import dev.nativium.CredentialsProvider
import dev.nativium.DOMException
import kotlinx.coroutines.awaitCancellation

public class CredentialManagerProvider : CredentialsProvider {
  override suspend fun isAvailable(activity: Activity): Boolean = true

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
    if (isConditional) awaitCancellation()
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

  private fun nameOf(type: String): String {
    val words = type.substringAfterLast(".TYPE_").split('_')
    return words.joinToString("") { word -> word.lowercase().replaceFirstChar { it.uppercase() } }
  }
}
