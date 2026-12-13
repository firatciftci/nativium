package dev.nativium

import android.content.Context
import android.webkit.CookieManager
import androidx.webkit.CookieManagerCompat
import androidx.webkit.WebViewFeature
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

internal class Cookies(context: Context) : CookieJar {
  private val known = context.getSharedPreferences("nativium-cookies", Context.MODE_PRIVATE)
  private val manager: CookieManager by lazy { CookieManager.getInstance() }

  override fun loadForRequest(url: HttpUrl): List<Cookie> =
    pairs(url.toString()).mapNotNull { Cookie.parse(url, it) }

  override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
    for (cookie in cookies) {
      if (cookie.httpOnly) remember(cookie.name)
      manager.setCookie(url.toString(), cookie.toString())
    }
    manager.flush()
  }

  fun header(url: String): String {
    val isHidden = hidden(url)
    return pairs(url).filterNot { isHidden(it.substringBefore('=')) }.joinToString("; ")
  }

  fun set(url: String, line: String) {
    val cookie = url.toHttpUrlOrNull()?.let { Cookie.parse(it, line) } ?: return
    if (cookie.httpOnly || hidden(url)(cookie.name)) return
    manager.setCookie(url, cookie.toString())
    manager.flush()
  }

  private fun pairs(url: String): List<String> =
    manager.getCookie(url)?.split(';')?.map { it.trim() }?.filter { it.isNotEmpty() } ?: emptyList()

  private fun hidden(url: String): (String) -> Boolean {
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.GET_COOKIE_INFO)) return ::isRemembered
    val names =
      CookieManagerCompat.getCookieInfo(manager, url)
        .filter { info -> info.split(';').drop(1).any { it.trim().equals("HttpOnly", ignoreCase = true) } }
        .map { it.substringBefore('=').trim() }
        .toSet()
    return { it in names }
  }

  @Synchronized
  private fun remember(name: String) {
    val names = known.getStringSet(HTTP_ONLY, emptySet()) ?: emptySet()
    if (name !in names) known.edit().putStringSet(HTTP_ONLY, names + name).apply()
  }

  private fun isRemembered(name: String): Boolean = name in (known.getStringSet(HTTP_ONLY, emptySet()) ?: emptySet())

  private companion object {
    const val HTTP_ONLY = "httpOnly"
  }
}
