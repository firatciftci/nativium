package dev.nativium

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.res.Configuration
import android.app.Dialog
import android.graphics.Bitmap
import android.util.TypedValue
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.button.MaterialButton
import com.google.android.material.R as Material
import dev.nativium.specs.SnIdentitySpec
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val LOGIN_SCRIPT = """
(function () {
  var post = function (message) { NativiumIdentity.post(JSON.stringify(message)); };
  var login = navigator.login || {};
  login.setStatus = function (status) { post({ status: String(status) }); return Promise.resolve(); };
  if (!navigator.login) Object.defineProperty(Navigator.prototype, "login", { get: function () { return login; }, configurable: true });
  var provider = window.IdentityProvider || function IdentityProvider() { throw new TypeError("Illegal constructor"); };
  provider.close = function () { post({ close: true }); };
  provider.resolve = function (token) { post({ token: String(token), close: true }); return Promise.resolve(); };
  window.IdentityProvider = provider;
})();
"""

internal class IdentityHost : SnIdentitySpec() {
  @Volatile private var cancelOpen: (() -> Unit)? = null

  private fun themed(host: Activity): Context {
    val isDark = (host.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    return ContextThemeWrapper(host, if (isDark) Material.style.Theme_Material3_Dark_NoActionBar else Material.style.Theme_Material3_Light_NoActionBar)
  }

  private fun dp(host: Context, value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), host.resources.displayMetrics).toInt()

  override suspend fun choose(request: String): Double {
    val result = CompletableDeferred<Int>()
    withContext(Dispatchers.Main) {
      val activity = activity ?: return@withContext result.complete(-1)
      val host = themed(activity)
      val sheet = JSONObject(request)
      val dialog = BottomSheetDialog(host)
      val finish = { value: Int ->
        if (result.complete(value)) {
          cancelOpen = null
          dialog.dismiss()
        }
      }
      val column = LinearLayout(host).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(host, 24), dp(host, 16), dp(host, 24), dp(host, 24))
      }
      column.addView(
        TextView(host).apply {
          text = sheet.optString("title")
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
          isAccessibilityHeading = true
          setPadding(0, 0, 0, dp(host, 12))
        },
      )
      val accounts = sheet.optJSONArray("accounts")
      for (index in 0 until (accounts?.length() ?: 0)) {
        val account = accounts?.optJSONObject(index) ?: continue
        val row = LinearLayout(host).apply {
          orientation = LinearLayout.VERTICAL
          isClickable = true
          isFocusable = true
          minimumHeight = dp(host, 56)
          gravity = Gravity.CENTER_VERTICAL
          setPadding(0, dp(host, 8), 0, dp(host, 8))
          val ripple = TypedValue()
          host.theme.resolveAttribute(android.R.attr.selectableItemBackground, ripple, true)
          setBackgroundResource(ripple.resourceId)
          setOnClickListener { finish(index) }
        }
        row.addView(TextView(host).apply { text = account.optString("name"); setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f) })
        val email = account.optString("email")
        if (email.isNotEmpty()) row.addView(TextView(host).apply { text = email; alpha = 0.7f })
        column.addView(row)
      }
      val message = sheet.optString("message")
      if (message.isNotEmpty()) column.addView(TextView(host).apply { text = message; setPadding(0, 0, 0, dp(host, 12)) })
      val login = sheet.optString("login")
      val primary = login.ifEmpty { sheet.optString("button") }
      if (primary.isNotEmpty()) {
        column.addView(
          MaterialButton(host).apply {
            text = primary
            isAllCaps = false
            setOnClickListener { finish(if (login.isEmpty()) 0 else -2) }
          },
          LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT),
        )
      }
      val disclosure = sheet.optString("disclosure")
      if (disclosure.isNotEmpty()) {
        column.addView(TextView(host).apply { text = disclosure; alpha = 0.7f; setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f); setPadding(0, dp(host, 12), 0, 0) })
      }
      dialog.setContentView(column)
      dialog.setOnCancelListener { finish(-1) }
      dialog.setOnDismissListener { result.complete(-1) }
      cancelOpen = { activity.runOnUiThread { finish(-1) } }
      dialog.show()
    }
    return result.await().toDouble()
  }

  @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
  override suspend fun signIn(url: String): String {
    val result = CompletableDeferred<Pair<String, String>>()
    withContext(Dispatchers.Main) {
      val host = activity ?: return@withContext result.complete("" to "")
      var status = ""
      var token = ""
      val dialog = Dialog(host, android.R.style.Theme_DeviceDefault_NoActionBar)
      val finish = {
        if (result.complete(status to token)) {
          cancelOpen = null
          CookieManager.getInstance().flush()
          dialog.dismiss()
        }
      }
      val web = WebView(host)
      web.settings.javaScriptEnabled = true
      web.settings.domStorageEnabled = true
      CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
      web.addJavascriptInterface(
        object {
          @JavascriptInterface
          fun post(text: String) {
            val message = runCatching { JSONObject(text) }.getOrNull() ?: return
            host.runOnUiThread {
              if (message.has("status")) status = message.optString("status")
              if (message.has("token")) token = message.optString("token")
              if (message.optBoolean("close")) finish()
            }
          }
        },
        "NativiumIdentity",
      )
      val isDocumentStart = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
      if (isDocumentStart) WebViewCompat.addDocumentStartJavaScript(web, LOGIN_SCRIPT, setOf("*"))
      web.webViewClient =
        object : WebViewClient() {
          override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            if (!isDocumentStart) view.evaluateJavascript(LOGIN_SCRIPT, null)
          }
        }
      val column = LinearLayout(host).apply { orientation = LinearLayout.VERTICAL }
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
      bar.addView(TextView(host).apply { text = android.net.Uri.parse(url).host; setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f) })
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
    val (status, token) = result.await()
    return JSONObject().put("status", status).put("token", token).toString()
  }

  override fun cancel() {
    cancelOpen?.invoke()
  }
}
