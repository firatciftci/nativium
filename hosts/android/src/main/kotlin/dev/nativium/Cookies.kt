package dev.nativium

import android.content.Context
import android.webkit.CookieManager
import androidx.webkit.CookieManagerCompat
import androidx.webkit.WebViewFeature
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import org.json.JSONArray
import org.json.JSONObject
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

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
    val parts = line.split(';')
    if (parts.drop(1).any { it.trim().equals("HttpOnly", ignoreCase = true) }) return
    if (hidden(url)(parts.first().substringBefore('=', "").trim())) return
    manager.setCookie(url, line)
    manager.flush()
  }

  fun list(url: String): String {
    val items = JSONArray()
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.GET_COOKIE_INFO)) {
      val isHidden = hidden(url)
      for (pair in pairs(url)) {
        if (isHidden(pair.substringBefore('='))) continue
        items.put(item(pair).put("path", "/").put("secure", false).put("domain", JSONObject.NULL).put("expires", JSONObject.NULL))
      }
      return items.toString()
    }
    for (info in CookieManagerCompat.getCookieInfo(manager, url)) {
      val parts = info.split(';').map { it.trim() }
      val attributes = parts.drop(1).associate { it.substringBefore('=').lowercase() to it.substringAfter('=', "") }
      if ("httponly" in attributes) continue
      val entry =
        item(parts.first())
          .put("path", attributes["path"] ?: "/")
          .put("secure", "secure" in attributes)
          .put("domain", attributes["domain"]?.takeIf { it.startsWith('.') }?.drop(1) ?: JSONObject.NULL)
          .put("expires", attributes["expires"]?.let(::expiry) ?: JSONObject.NULL)
      attributes["samesite"]?.lowercase()?.takeIf { it in SAME_SITE }?.let { entry.put("sameSite", it) }
      items.put(entry)
    }
    return items.toString()
  }

  private fun item(pair: String): JSONObject =
    if ('=' in pair) JSONObject().put("name", pair.substringBefore('=')).put("value", pair.substringAfter('='))
    else JSONObject().put("name", "").put("value", pair)

  private fun expiry(value: String): Any =
    runCatching { ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli() }
      .getOrNull() ?: JSONObject.NULL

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
    val SAME_SITE = setOf("strict", "lax", "none")
  }
}
