package dev.nativium

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.ApplicationInfo
import android.graphics.Canvas
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import dev.nativium.specs.FrameLink
import dev.nativium.specs.FrameMessage
import dev.nativium.specs.SnFrameChanges
import dev.nativium.specs.SnFrameEvents
import dev.nativium.specs.SnFrameProps
import dev.nativium.specs.SnFrameViewSpec
import java.io.ByteArrayInputStream
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONTokener

private const val HANDLER = "nativium"
private val FRAMED_SCHEMES = setOf("http", "https", "about", "data", "blob", "javascript")

@SuppressLint("SetJavaScriptEnabled", "ViewConstructor", "JavascriptInterface")
internal class SnFrameView(context: Context, private val events: SnFrameEvents) : WebView(context), SnFrameViewSpec {
  private val main = Handler(Looper.getMainLooper())
  private val files = events.instance.nativeView?.appFiles
  var label = ""

  init {
    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    setBackgroundColor(Color.TRANSPARENT)
    isVerticalScrollBarEnabled = false
    isHorizontalScrollBarEnabled = false
    overScrollMode = OVER_SCROLL_NEVER
    settings.javaScriptEnabled = true
    settings.domStorageEnabled = true
    settings.mediaPlaybackRequiresUserGesture = true
    settings.setSupportMultipleWindows(true)
    CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
    if (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) setWebContentsDebuggingEnabled(true)
    addJavascriptInterface(Relay(), HANDLER)
    webViewClient = Navigation()
    webChromeClient = Windows()
  }

  private inner class Relay {
    @JavascriptInterface
    fun postMessage(text: String) {
      main.post { events.message(FrameMessage(text)) }
    }
  }

  private inner class Navigation : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      val url = request.url
      if (request.isForMainFrame) {
        events.navigate(FrameLink(url.toString()))
        return true
      }
      if (url.scheme?.lowercase() in FRAMED_SCHEMES) return false
      events.open(FrameLink(url.toString()))
      return true
    }

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
      val method = request.method
      if (method != "GET" && method != "HEAD") return null
      val asset = files?.asset(request.url.toString()) ?: return null
      val type = files.type(asset)
      val body = if (method == "HEAD") ByteArrayInputStream(ByteArray(0)) else context.assets.open(asset)
      return WebResourceResponse(type, null, 200, "OK", mapOf("Content-Type" to type), body)
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean = true
  }

  private inner class Windows : WebChromeClient() {
    override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
      val probe = WebView(view.context)
      probe.webViewClient =
        object : WebViewClient() {
          override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            events.open(FrameLink(request.url.toString()))
            main.post { probe.destroy() }
            return true
          }
        }
      (resultMsg.obj as WebViewTransport).webView = probe
      resultMsg.sendToTarget()
      return true
    }
  }

  override fun draw(canvas: Canvas) {
    if (width > 0 && height > 0) super.draw(canvas)
  }

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    AccessibilityNodeInfoCompat.wrap(info).containerTitle = label.ifEmpty { null }
  }

  override fun update(props: SnFrameProps, changed: SnFrameChanges) {
    if (changed.page) load(props.page)
  }

  private fun load(page: List<String>) {
    if (page.size < 2) return
    loadDataWithBaseURL(page[0], page[1], "text/html", "utf-8", null)
  }

  override fun run(script: String) {
    evaluateJavascript(script, null)
  }

  override suspend fun evaluate(script: String): String =
    suspendCancellableCoroutine { continuation ->
      evaluateJavascript(script) { result ->
        continuation.resume(runCatching { JSONTokener(result).nextValue() as? String }.getOrNull() ?: "")
      }
    }

  fun insert(text: String) {
    val keys = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD)
    for (char in text) {
      val mapped = keys.getEvents(charArrayOf(char))
      if (mapped == null) {
        dispatchKeyEvent(KeyEvent(SystemClock.uptimeMillis(), char.toString(), KeyCharacterMap.VIRTUAL_KEYBOARD, 0))
        continue
      }
      for (event in mapped) dispatchKeyEvent(event)
    }
  }

  override fun close() {
    stopLoading()
    removeJavascriptInterface(HANDLER)
    destroy()
  }
}
