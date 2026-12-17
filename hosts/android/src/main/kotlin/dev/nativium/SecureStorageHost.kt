package dev.nativium

import android.content.Context
import android.app.KeyguardManager
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import dev.nativium.specs.SnSecureStorageSpec
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

internal class SecureStorageHost : SnSecureStorageSpec() {
  private companion object {
    const val KEYSTORE = "AndroidKeyStore"
    const val PLAIN = "nativium.secureStorage"
    const val PROTECTED = "nativium.secureStorage.biometric"
    const val AES = "AES/GCM/NoPadding"
    const val RSA = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding"
    val OAEP = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)
  }

  private val preferences: SharedPreferences by lazy {
    val origin = nativeView?.origin ?: context.packageName
    val digest = MessageDigest.getInstance("SHA-256").digest(origin.toByteArray())
    context.getSharedPreferences(
      "nativium-secure-${digest.take(12).joinToString("") { "%02x".format(it) }}",
      Context.MODE_PRIVATE,
    )
  }

  private val keyStore: KeyStore by lazy { KeyStore.getInstance(KEYSTORE).apply { load(null) } }

  override fun canAuthenticate(): Boolean =
    runCatching {
      when {
        Build.VERSION.SDK_INT >= 30 ->
          context.getSystemService(BiometricManager::class.java)
            .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS
        Build.VERSION.SDK_INT == 29 ->
          @Suppress("DEPRECATION")
          context.getSystemService(BiometricManager::class.java).canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS
        else ->
          context.packageManager.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT) &&
            context.getSystemService(KeyguardManager::class.java).isDeviceSecure
      }
    }.getOrDefault(false)

  override suspend fun set(key: String, value: String, isProtected: Boolean) {
    if (isProtected && !canAuthenticate()) {
      throw DOMException.notSupported("This device has no biometrics enrolled")
    }
    val entry =
      withContext(Dispatchers.IO) {
        val data = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val sealed = seal(if (isProtected) data else plainKey(), value)
        if (!isProtected) return@withContext "p:$sealed"
        val public =
          try {
            publicKey()
          } catch (error: java.security.GeneralSecurityException) {
            throw DOMException.notSupported(error.message ?: "This device has no biometrics enrolled")
          } catch (error: IllegalStateException) {
            throw DOMException.notSupported(error.message ?: "This device has no biometrics enrolled")
          }
        val cipher = Cipher.getInstance(RSA)
        cipher.init(Cipher.ENCRYPT_MODE, public, OAEP)
        "a:${encode(cipher.doFinal(data.encoded))}:$sealed"
      }
    if (!preferences.edit().putString(key, entry).commit()) throw DOMException.unknown("The value wasn't saved")
  }

  override suspend fun get(key: String, prompt: String): String? {
    val entry = preferences.getString(key, null) ?: return null
    val parts = entry.split(":")
    return when (parts.firstOrNull()) {
      "p" -> withContext(Dispatchers.IO) { open(plainKey(), parts[1], parts[2]) }
      "a" -> {
        val cipher =
          try {
            withContext(Dispatchers.IO) {
              val private = keyStore.getKey(PROTECTED, null) as? PrivateKey ?: throw KeyPermanentlyInvalidatedException()
              Cipher.getInstance(RSA).apply { init(Cipher.DECRYPT_MODE, private, OAEP) }
            }
          } catch (_: KeyPermanentlyInvalidatedException) {
            forgetProtected()
            return null
          }
        val unlocked = authenticate(cipher, prompt)
        withContext(Dispatchers.IO) {
          open(SecretKeySpec(unlocked.doFinal(decode(parts[1])), "AES"), parts[2], parts[3])
        }
      }
      else -> null
    }
  }

  override suspend fun delete(key: String) {
    preferences.edit().remove(key).commit()
  }

  private fun forgetProtected() {
    keyStore.deleteEntry(PROTECTED)
    val editor = preferences.edit()
    for ((key, value) in preferences.all) if (value is String && value.startsWith("a:")) editor.remove(key)
    editor.commit()
  }

  private suspend fun authenticate(cipher: Cipher, prompt: String): Cipher {
    val host = activity ?: throw DOMException.notAllowed("The app is not in front")
    return withContext(Dispatchers.Main) {
      suspendCancellableCoroutine { done ->
        val signal = CancellationSignal()
        done.invokeOnCancellation { signal.cancel() }
        val title = prompt.ifEmpty { host.applicationInfo.loadLabel(host.packageManager).toString() }
        BiometricPrompt.Builder(host)
          .setTitle(title)
          .setNegativeButton(host.getString(android.R.string.cancel), host.mainExecutor) { _, _ -> }
          .build()
          .authenticate(
            BiometricPrompt.CryptoObject(cipher),
            signal,
            host.mainExecutor,
            object : BiometricPrompt.AuthenticationCallback() {
              override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                val unlocked = result.cryptoObject?.cipher
                if (unlocked == null) {
                  done.resumeWithException(DOMException.notAllowed("Authentication failed"))
                } else {
                  done.resume(unlocked)
                }
              }

              override fun onAuthenticationError(code: Int, message: CharSequence) {
                if (done.isActive) done.resumeWithException(DOMException.notAllowed(message.toString()))
              }
            },
          )
      }
    }
  }

  private fun plainKey(): SecretKey {
    (keyStore.getKey(PLAIN, null) as? SecretKey)?.let { return it }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
    generator.init(
      KeyGenParameterSpec.Builder(PLAIN, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }

  private fun isUsable(): Boolean =
    try {
      val private = keyStore.getKey(PROTECTED, null) as? PrivateKey
      private != null && Cipher.getInstance(RSA).apply { init(Cipher.DECRYPT_MODE, private, OAEP) } != null
    } catch (_: KeyPermanentlyInvalidatedException) {
      forgetProtected()
      false
    }

  private fun publicKey(): java.security.PublicKey {
    val existing = if (isUsable()) keyStore.getCertificate(PROTECTED)?.publicKey else null
    val key =
      existing
        ?: KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE)
          .apply {
            initialize(
              KeyGenParameterSpec.Builder(PROTECTED, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(2048)
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(true)
                .build(),
            )
          }
          .generateKeyPair()
          .public
    return KeyFactory.getInstance(key.algorithm).generatePublic(X509EncodedKeySpec(key.encoded))
  }

  private fun seal(key: SecretKey, value: String): String {
    val cipher = Cipher.getInstance(AES)
    cipher.init(Cipher.ENCRYPT_MODE, key)
    return "${encode(cipher.iv)}:${encode(cipher.doFinal(value.toByteArray()))}"
  }

  private fun open(key: SecretKey, iv: String, data: String): String {
    val cipher = Cipher.getInstance(AES)
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, decode(iv)))
    return String(cipher.doFinal(decode(data)))
  }

  private fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

  private fun decode(text: String): ByteArray = Base64.decode(text, Base64.NO_WRAP)
}
