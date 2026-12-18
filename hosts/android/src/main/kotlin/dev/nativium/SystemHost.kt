package dev.nativium

import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.LocaleList
import android.os.Looper
import android.webkit.WebView
import dev.nativium.specs.SnSystemObservable
import dev.nativium.specs.SnSystemSpec
import dev.nativium.specs.SystemVersion

internal class SystemHost : SnSystemSpec() {
  private val main = Handler(Looper.getMainLooper())
  private var online = true
  private var languages = LocaleList.getDefault().toLanguageTags()
  private var isWatching = false
  private val callback =
    object : ConnectivityManager.NetworkCallback() {
      override fun onCapabilitiesChanged(network: android.net.Network, capabilities: NetworkCapabilities) {
        val next = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        main.post { networkChanged(next) }
      }

      override fun onLost(network: android.net.Network) {
        main.post { networkChanged(false) }
      }
    }

  private val connectivity: ConnectivityManager?
    get() = context.getSystemService(ConnectivityManager::class.java)

  override fun version(): SystemVersion =
    SystemVersion(
      os = Build.VERSION.RELEASE,
      browser = WebView.getCurrentWebViewPackage()?.versionName,
      model = if (Build.VERSION.CODENAME == "REL") Build.MODEL else "",
    )

  override fun isOnline(): Boolean {
    val manager = connectivity
    online = manager?.getNetworkCapabilities(manager.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    return online
  }

  override fun wasDiscarded(): Boolean = Restoration.of(nativeView).let { window -> window.isDiscarded.also { window.isDiscarded = false } }

  override fun scale(): Double = (nativeView?.resources?.displayMetrics?.density ?: 1f).toDouble()

  override fun observe(member: SnSystemObservable, active: Boolean) {
    if (member != SnSystemObservable.Online || !active || isWatching) return
    isWatching = runCatching { connectivity?.registerDefaultNetworkCallback(callback) }.isSuccess
  }

  override fun detach() {
    if (isWatching) {
      val _ = runCatching { connectivity?.unregisterNetworkCallback(callback) }
    }
    isWatching = false
  }

  fun languagesChanged() {
    val next = LocaleList.getDefault().toLanguageTags()
    if (next == languages) return
    languages = next
    emitLanguages(next.split(","))
  }

  private fun networkChanged(next: Boolean) {
    if (next == online) return
    online = next
    emitOnline(next)
  }
}
