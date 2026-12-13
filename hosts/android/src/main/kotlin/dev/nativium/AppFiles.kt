package dev.nativium

import android.content.res.AssetManager
import android.webkit.MimeTypeMap
import java.util.concurrent.ConcurrentHashMap
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody

internal class AppFiles(private val assets: AssetManager, baseURL: String, private val root: String?) : Interceptor {
  private val base = baseURL.toHttpUrlOrNull()
  private val known = ConcurrentHashMap<String, Boolean>()

  fun asset(url: String): String? {
    if (root == null || base == null) return null
    val target = url.toHttpUrlOrNull() ?: return null
    if (target.scheme != base.scheme || target.host != base.host || target.port != base.port) return null
    val path = target.pathSegments.filter { it.isNotEmpty() }.joinToString("/")
    if (path.isEmpty()) return null
    val asset = "$root/$path"
    return asset.takeIf { known.getOrPut(it) { runCatching { assets.open(it).close() }.isSuccess } }
  }

  fun bytes(path: String): ByteArray? =
    root?.let { runCatching { assets.open("$it/$path").use { stream -> stream.readBytes() } }.getOrNull() }

  fun type(asset: String): String =
    MimeTypeMap.getSingleton().getMimeTypeFromExtension(asset.substringAfterLast('.', "").lowercase())
      ?: "application/octet-stream"

  fun uri(url: String): String = asset(url)?.let { "file:///android_asset/$it" } ?: url

  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    val asset = if (request.method == "GET" || request.method == "HEAD") asset(request.url.toString()) else null
    if (asset == null) return chain.proceed(request)
    val type = type(asset)
    val bytes = assets.open(asset).use { it.readBytes() }
    return Response.Builder()
      .request(request)
      .protocol(Protocol.HTTP_1_1)
      .code(200)
      .message("OK")
      .header("content-type", type)
      .header("content-length", bytes.size.toString())
      .body(bytes.toResponseBody(type.toMediaType()))
      .build()
  }
}
