package dev.nativium

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.MGF1ParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.PSSParameterSpec
import java.security.spec.RSAKeyGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

internal object Subtle {
  private class Failure(val name: String) : Exception(name)

  private val random = SecureRandom()

  fun run(context: Context, op: String, args: Array<ByteArray>): Array<ByteArray> =
    try {
      arrayOf(byteArrayOf(0)) + dispatch(context, op, args)
    } catch (failure: Failure) {
      arrayOf(byteArrayOf(1), failure.name.toByteArray())
    } catch (_: Exception) {
      arrayOf(byteArrayOf(1), "OperationError".toByteArray())
    }

  private fun Array<ByteArray>.arg(index: Int): ByteArray = getOrNull(index) ?: throw Failure("OperationError")

  private fun Array<ByteArray>.text(index: Int): String = String(arg(index))

  private fun Array<ByteArray>.number(index: Int): Int = text(index).toInt()

  private fun hashSize(hash: String): Int = MessageDigest.getInstance(hash).digestLength

  private fun macName(hash: String): String = "Hmac" + hash.replace("-", "")

  private fun signatureName(hash: String, suffix: String): String = hash.replace("-", "") + "with" + suffix

  private fun hmac(hash: String, key: ByteArray, vararg parts: ByteArray): ByteArray {
    val mac = Mac.getInstance(macName(hash))
    mac.init(SecretKeySpec(if (key.isEmpty()) ByteArray(1) else key, mac.algorithm))
    for (part in parts) mac.update(part)
    return mac.doFinal()
  }

  private fun pbkdf2(hash: String, password: ByteArray, salt: ByteArray, iterations: Int, length: Int): ByteArray {
    if (iterations <= 0) throw Failure("OperationError")
    val mac = Mac.getInstance(macName(hash))
    mac.init(SecretKeySpec(if (password.isEmpty()) ByteArray(1) else password, mac.algorithm))
    val out = ByteArray(length)
    var block = 1
    var offset = 0
    while (offset < length) {
      mac.update(salt)
      var u = mac.doFinal(byteArrayOf((block ushr 24).toByte(), (block ushr 16).toByte(), (block ushr 8).toByte(), block.toByte()))
      val t = u.copyOf()
      repeat(iterations - 1) {
        u = mac.doFinal(u)
        for (index in t.indices) t[index] = (t[index].toInt() xor u[index].toInt()).toByte()
      }
      t.copyInto(out, offset, 0, minOf(t.size, length - offset))
      offset += t.size
      block++
    }
    return out
  }

  private fun hkdf(hash: String, key: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
    val prk = hmac(hash, salt, key)
    val out = ByteArray(length)
    var previous = ByteArray(0)
    var offset = 0
    var index = 1
    while (offset < length) {
      previous = hmac(hash, prk, previous, info, byteArrayOf(index.toByte()))
      previous.copyInto(out, offset, 0, minOf(previous.size, length - offset))
      offset += previous.size
      index++
    }
    return out
  }

  private fun aes(transformation: String, mode: Int, key: ByteArray, spec: java.security.spec.AlgorithmParameterSpec, data: ByteArray, ad: ByteArray? = null): ByteArray {
    val cipher = Cipher.getInstance(transformation)
    cipher.init(mode, SecretKeySpec(key, "AES"), spec)
    if (ad != null) cipher.updateAAD(ad)
    return cipher.doFinal(data)
  }

  private fun wrap(mode: Int, key: ByteArray, data: ByteArray): ByteArray {
    val cipher = Cipher.getInstance("AESWrap")
    return if (mode == Cipher.WRAP_MODE) {
      cipher.init(Cipher.WRAP_MODE, SecretKeySpec(key, "AES"))
      cipher.wrap(SecretKeySpec(data, "AES"))
    } else {
      cipher.init(Cipher.UNWRAP_MODE, SecretKeySpec(key, "AES"))
      cipher.unwrap(data, "AES", Cipher.SECRET_KEY).encoded
    }
  }

  private fun privateKey(type: String, der: ByteArray): PrivateKey = KeyFactory.getInstance(type).generatePrivate(PKCS8EncodedKeySpec(der))

  private fun publicKey(type: String, der: ByteArray): PublicKey = KeyFactory.getInstance(type).generatePublic(X509EncodedKeySpec(der))

  private fun curveBytes(key: ECKey): Int = (key.params.curve.field.fieldSize + 7) / 8

  private fun unsigned(value: BigInteger, size: Int): ByteArray {
    val bytes = value.toByteArray()
    val trimmed = if (bytes.size > size) bytes.copyOfRange(bytes.size - size, bytes.size) else bytes
    return ByteArray(size - trimmed.size) + trimmed
  }

  private fun derLength(length: Int): ByteArray =
    if (length < 0x80) byteArrayOf(length.toByte()) else byteArrayOf(0x81.toByte(), length.toByte())

  private fun rawToDer(raw: ByteArray): ByteArray {
    val half = raw.size / 2
    val parts = listOf(raw.copyOfRange(0, half), raw.copyOfRange(half, raw.size)).map {
      val value = BigInteger(1, it).toByteArray()
      byteArrayOf(0x02) + derLength(value.size) + value
    }
    val body = parts[0] + parts[1]
    return byteArrayOf(0x30) + derLength(body.size) + body
  }

  private fun derToRaw(der: ByteArray, size: Int): ByteArray {
    var index = 2 + if (der[1].toInt() and 0x80 != 0) der[1].toInt() and 0x7f else 0
    val out = ByteArray(0).toMutableList()
    repeat(2) {
      val length = der[index + 1].toInt() and 0xff
      out += unsigned(BigInteger(1, der.copyOfRange(index + 2, index + 2 + length)), size).toList()
      index += 2 + length
    }
    return out.toByteArray()
  }

  private fun pss(hash: String, salt: Int): PSSParameterSpec = PSSParameterSpec(hash, "MGF1", MGF1ParameterSpec(hash), salt, 1)

  private fun oaep(mode: Int, hash: String, key: java.security.Key, label: ByteArray, data: ByteArray): ByteArray {
    val cipher = Cipher.getInstance("RSA/ECB/OAEPPadding")
    cipher.init(mode, key, OAEPParameterSpec(hash, "MGF1", MGF1ParameterSpec(hash), PSource.PSpecified(label)))
    return cipher.doFinal(data)
  }

  private fun flag(value: Boolean): Array<ByteArray> = arrayOf(byteArrayOf(if (value) 1 else 0))

  private fun verified(check: () -> Boolean): Array<ByteArray> = flag(try { check() } catch (_: Exception) { false })

  private const val SEAL_ALIAS = "nativium.seal"

  private fun sealKey(context: Context): ByteArray {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val wrapping = (store.getKey(SEAL_ALIAS, null) as SecretKey?) ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
      init(
        KeyGenParameterSpec.Builder(SEAL_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .setKeySize(256)
          .build(),
      )
      generateKey()
    }
    val file = File(context.noBackupFilesDir, SEAL_ALIAS)
    if (file.exists()) {
      val stored = file.readBytes()
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, wrapping, GCMParameterSpec(128, stored.copyOfRange(0, 12)))
      return cipher.doFinal(stored, 12, stored.size - 12)
    }
    val key = ByteArray(32).also(random::nextBytes)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, wrapping)
    file.writeBytes(cipher.iv + cipher.doFinal(key))
    return key
  }

  private fun dispatch(context: Context, op: String, a: Array<ByteArray>): Array<ByteArray> =
    when (op) {
      "seal-key" -> arrayOf(sealKey(context))
      "digest" -> arrayOf(MessageDigest.getInstance(a.text(0)).digest(a.arg(1)))
      "hmac" -> arrayOf(hmac(a.text(0), a.arg(1), a.arg(2)))
      "pbkdf2" -> arrayOf(pbkdf2(a.text(0), a.arg(1), a.arg(2), a.number(3), a.number(4)))
      "hkdf" -> arrayOf(hkdf(a.text(0), a.arg(1), a.arg(2).let { if (it.isEmpty()) ByteArray(hashSize(a.text(0))) else it }, a.arg(3), a.number(4)))
      "aes-cbc-encrypt" -> arrayOf(aes("AES/CBC/PKCS5Padding", Cipher.ENCRYPT_MODE, a.arg(0), IvParameterSpec(a.arg(1)), a.arg(2)))
      "aes-cbc-decrypt" -> {
        if (a.arg(2).isEmpty() || a.arg(2).size % 16 != 0) throw Failure("OperationError")
        arrayOf(aes("AES/CBC/PKCS5Padding", Cipher.DECRYPT_MODE, a.arg(0), IvParameterSpec(a.arg(1)), a.arg(2)))
      }
      "aes-ctr" -> arrayOf(aes("AES/CTR/NoPadding", Cipher.ENCRYPT_MODE, a.arg(0), IvParameterSpec(a.arg(1)), a.arg(2)))
      "aes-gcm-encrypt" -> arrayOf(aes("AES/GCM/NoPadding", Cipher.ENCRYPT_MODE, a.arg(0), GCMParameterSpec(128, a.arg(1)), a.arg(3), a.arg(2)))
      "aes-gcm-decrypt" -> arrayOf(aes("AES/GCM/NoPadding", Cipher.DECRYPT_MODE, a.arg(0), GCMParameterSpec(128, a.arg(1)), a.arg(3), a.arg(2)))
      "aes-kw-wrap" -> arrayOf(wrap(Cipher.WRAP_MODE, a.arg(0), a.arg(1)))
      "aes-kw-unwrap" -> arrayOf(wrap(Cipher.UNWRAP_MODE, a.arg(0), a.arg(1)))
      "ec-generate" -> {
        val name = when (a.text(0)) {
          "P-256" -> "secp256r1"
          "P-384" -> "secp384r1"
          "P-521" -> "secp521r1"
          else -> throw Failure("NotSupportedError")
        }
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec(name)) }.generateKeyPair()
        arrayOf(pair.private.encoded, pair.public.encoded)
      }
      "ecdsa-sign" -> {
        val key = privateKey("EC", a.arg(1))
        val signer = Signature.getInstance(signatureName(a.text(0), "ECDSA"))
        signer.initSign(key)
        signer.update(a.arg(2))
        arrayOf(derToRaw(signer.sign(), curveBytes(key as ECKey)))
      }
      "ecdsa-verify" -> verified {
        val key = publicKey("EC", a.arg(1))
        val verifier = Signature.getInstance(signatureName(a.text(0), "ECDSA"))
        verifier.initVerify(key)
        verifier.update(a.arg(2))
        verifier.verify(rawToDer(a.arg(3)))
      }
      "ecdh" -> {
        val agreement = KeyAgreement.getInstance("ECDH")
        agreement.init(privateKey("EC", a.arg(0)))
        agreement.doPhase(publicKey("EC", a.arg(1)), true)
        arrayOf(agreement.generateSecret())
      }
      "rsa-generate" -> {
        val generator = KeyPairGenerator.getInstance("RSA")
        generator.initialize(RSAKeyGenParameterSpec(a.number(0), BigInteger(1, a.arg(1))))
        val pair = generator.generateKeyPair()
        arrayOf(pair.private.encoded, pair.public.encoded)
      }
      "rsassa-sign" -> {
        val signer = Signature.getInstance(signatureName(a.text(0), "RSA"))
        signer.initSign(privateKey("RSA", a.arg(1)))
        signer.update(a.arg(2))
        arrayOf(signer.sign())
      }
      "rsassa-verify" -> verified {
        val verifier = Signature.getInstance(signatureName(a.text(0), "RSA"))
        verifier.initVerify(publicKey("RSA", a.arg(1)))
        verifier.update(a.arg(2))
        verifier.verify(a.arg(3))
      }
      "rsa-pss-sign" -> {
        val signer = Signature.getInstance(signatureName(a.text(0), "RSA/PSS"))
        signer.initSign(privateKey("RSA", a.arg(1)))
        signer.setParameter(pss(a.text(0), a.number(2)))
        signer.update(a.arg(3))
        arrayOf(signer.sign())
      }
      "rsa-pss-verify" -> verified {
        val verifier = Signature.getInstance(signatureName(a.text(0), "RSA/PSS"))
        verifier.initVerify(publicKey("RSA", a.arg(1)))
        verifier.setParameter(pss(a.text(0), a.number(2)))
        verifier.update(a.arg(3))
        verifier.verify(a.arg(4))
      }
      "rsa-oaep-encrypt" -> arrayOf(oaep(Cipher.ENCRYPT_MODE, a.text(0), publicKey("RSA", a.arg(1)), a.arg(2), a.arg(3)))
      "rsa-oaep-decrypt" -> arrayOf(oaep(Cipher.DECRYPT_MODE, a.text(0), privateKey("RSA", a.arg(1)), a.arg(2), a.arg(3)))
      else -> throw Failure("NotSupportedError:$op")
    }
}
