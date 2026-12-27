package dev.nativium

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.app.Dialog
import android.graphics.Bitmap
import android.net.Uri
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebView
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import dev.nativium.specs.SnIdentitySpec
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

private const val LOGIN_SCRIPT = """
(function () {
  var identity = window.NativiumIdentity;
  var post = function (message) { if (identity) identity.postMessage(JSON.stringify(message)); };
  var login = navigator.login || {};
  login.setStatus = function (status) { post({ status: String(status), around: Array.from(location.ancestorOrigins) }); return Promise.resolve(); };
  if (!navigator.login) Object.defineProperty(Navigator.prototype, "login", { get: function () { return login; }, configurable: true });
  var provider = window.IdentityProvider || function IdentityProvider() { throw new TypeError("Illegal constructor"); };
  provider.close = function () { post({ close: true }); };
  provider.resolve = function (token) {
    post({ token: String(token), close: true });
    return identity ? Promise.resolve() : Promise.reject(new DOMException("Not allowed to provide a token.", "NotAllowedError"));
  };
  window.IdentityProvider = provider;
})();
"""

public interface IdentitySheet {
  public fun show(activity: Activity, request: String, done: (Int) -> Unit): () -> Unit
}

internal class IdentityHost : SnIdentitySpec() {
  @Volatile private var cancelOpen: (() -> Unit)? = null

  private val sheet: IdentitySheet? =
    runCatching {
      Class.forName("dev.nativium.credentials.MaterialIdentitySheet").getDeclaredConstructor().newInstance() as IdentitySheet
    }.getOrNull()

  private fun dp(host: Context, value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), host.resources.displayMetrics).toInt()

  override suspend fun choose(request: String): Double {
    val sheet = sheet ?: return -1.0
    val result = CompletableDeferred<Int>()
    withContext(Dispatchers.Main) {
      val activity = activity ?: return@withContext result.complete(-1)
      val dismiss = sheet.show(activity, request) { result.complete(it) }
      cancelOpen = { activity.runOnUiThread(dismiss) }
    }
    val value = result.await()
    cancelOpen = null
    return value.toDouble()
  }

  @SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
  override suspend fun signIn(url: String): String {
    val result = CompletableDeferred<String>()
    withContext(Dispatchers.Main) {
      val statuses = JSONArray()
      var token = ""
      val answer = { JSONObject().put("statuses", statuses).put("token", token).toString() }
      val host = activity ?: return@withContext result.complete(answer())
      val dialog = Dialog(host, android.R.style.Theme_DeviceDefault_NoActionBar)
      dialog.window?.let { window ->
        WindowCompat.getInsetsController(window, window.decorView).apply {
          isAppearanceLightStatusBars = false
          isAppearanceLightNavigationBars = false
        }
      }
      val finish = {
        if (result.complete(answer())) {
          cancelOpen = null
          CookieManager.getInstance().flush()
          dialog.dismiss()
        }
      }
      val web = WebView(host)
      web.settings.javaScriptEnabled = true
      web.settings.domStorageEnabled = true
      CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
      val provider = Uri.parse(url)
      val origin = "${provider.scheme}://${provider.encodedAuthority?.substringAfterLast('@')}"
      if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
        WebViewCompat.addWebMessageListener(web, "NativiumIdentity", setOf(origin)) {
          _, sent, _, _, _ ->
          val message = runCatching { JSONObject(sent.data.orEmpty()) }.getOrNull() ?: return@addWebMessageListener
          if (message.has("status")) statuses.put(message)
          if (message.has("token")) token = message.optString("token")
          if (message.optBoolean("close")) finish()
        }
      }
      val isDocumentStart = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
      if (isDocumentStart) WebViewCompat.addDocumentStartJavaScript(web, LOGIN_SCRIPT, setOf("*"))
      val title = TextView(host).apply {
        text = provider.host
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.START
      }
      web.webViewClient =
        object : SurvivingWebViewClient({ finish() }) {
          override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            title.text = url?.let(Uri::parse)?.host
            if (!isDocumentStart) view.evaluateJavascript(LOGIN_SCRIPT, null)
          }
        }
      val column = LinearLayout(host).apply {
        orientation = LinearLayout.VERTICAL
        fitsSystemWindows = true
      }
      val bar = LinearLayout(host).apply {
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(host, 4), 0, dp(host, 16), 0)
      }
      bar.addView(
        ImageButton(host).apply {
          setImageResource(android.R.drawable.ic_menu_close_clear_cancel)
          background = null
          contentDescription = host.getString(android.R.string.cancel)
          setOnClickListener { finish() }
        },
        LinearLayout.LayoutParams(dp(host, 48), dp(host, 48)),
      )
      bar.addView(title)
      column.addView(bar)
      column.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
      dialog.setContentView(column)
      dialog.setOnDismissListener {
        web.destroy()
        finish()
      }
      cancelOpen = { host.runOnUiThread { finish() } }
      dialog.show()
      web.loadUrl(url)
    }
    return result.await()
  }

  override fun cancel() {
    cancelOpen?.invoke()
  }
}
