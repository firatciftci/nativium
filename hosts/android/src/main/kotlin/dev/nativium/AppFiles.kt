package dev.nativium

import android.webkit.MimeTypeMap
import java.util.concurrent.ConcurrentHashMap
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody

internal class AppFiles(private val source: BundleSource?, baseURL: String) : Interceptor {
  private val base = baseURL.toHttpUrlOrNull()
  private val known = ConcurrentHashMap<String, Boolean>()

  fun asset(url: String): String? {
    if (source == null || base == null) return null
    val target = url.toHttpUrlOrNull() ?: return null
    if (target.scheme != base.scheme || target.host != base.host || target.port != base.port) return null
    val path = target.pathSegments.filter { it.isNotEmpty() }.joinToString("/")
    if (path.isEmpty()) return null
    return path.takeIf { known.getOrPut(it) { source.exists(it) } }
  }

  fun bytes(path: String): ByteArray? = source?.open(path)

  fun type(asset: String): String =
    MimeTypeMap.getSingleton().getMimeTypeFromExtension(asset.substringAfterLast('.', "").lowercase())
      ?: "application/octet-stream"

  fun uri(url: String): String = asset(url)?.let { source?.uri(it) } ?: url

  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    val asset = if (request.method == "GET" || request.method == "HEAD") asset(request.url.toString()) else null
    val bytes = asset?.let(::bytes) ?: return chain.proceed(request)
    val type = type(asset)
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
