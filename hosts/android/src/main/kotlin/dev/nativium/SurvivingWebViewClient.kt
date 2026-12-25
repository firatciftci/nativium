package dev.nativium

import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import android.webkit.WebViewClient

internal open class SurvivingWebViewClient(private val gone: () -> Unit = {}) : WebViewClient() {
  override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
    gone()
    return true
  }
}
