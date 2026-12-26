package dev.nativium

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.Surface
import android.view.WindowManager
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import dev.nativium.specs.BatteryReading
import dev.nativium.specs.NetworkReading
import dev.nativium.specs.OrientationReading
import dev.nativium.specs.SnDeviceObservable
import dev.nativium.specs.SnDeviceSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal class DeviceHost : SnDeviceSpec() {
  private var isLocked = false
  private var isAwake = false
  private var batteryReceiver: BroadcastReceiver? = null
  private var lastNetwork: NetworkReading? = null
  private var isWatchingNetwork = false
  private val networkCallback =
    object : ConnectivityManager.NetworkCallback() {
      override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
        nativeMain { networkChanged() }
      }

      override fun onLost(network: Network) {
        nativeMain { networkChanged() }
      }
    }

  private val connectivity: ConnectivityManager?
    get() = context.getSystemService(ConnectivityManager::class.java)

  private val vibrator: Vibrator?
    get() =
      if (Build.VERSION.SDK_INT >= 31) context.getSystemService(VibratorManager::class.java)?.defaultVibrator
      else @Suppress("DEPRECATION") context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator

  override fun setBadge(count: Double?) = Unit

  override fun vibrate(pattern: List<Double>) {
    if (nativeView == null) return
    val vibrator = vibrator ?: return
    vibrating.take(this)
    vibrator.cancel()
    if (pattern.isEmpty() || !vibrator.hasVibrator()) return
    val timings = LongArray(pattern.size + 1)
    for ((index, duration) in pattern.withIndex()) timings[index + 1] = duration.toLong()
    val _ = runCatching { vibrator.vibrate(VibrationEffect.createWaveform(timings, -1)) }
  }

  override fun pictureInPicture(): Boolean =
    Build.VERSION.SDK_INT >= 30 &&
      context.packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE)

  override fun keepAwake(isAwake: Boolean) {
    val window = activity?.window ?: return
    this.isAwake = isAwake
    if (isAwake) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
  }

  override fun fullscreen(isActive: Boolean, hasNavigation: Boolean) {
    val window = activity?.window ?: return
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.show(WindowInsetsCompat.Type.systemBars())
    if (!isActive) {
      (activity as? NativiumActivity)?.takeIf { it.isFullscreenApp }?.hideSystemBars()
      return
    }
    controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    controller.hide(if (hasNavigation) WindowInsetsCompat.Type.statusBars() else WindowInsetsCompat.Type.systemBars())
  }

  override fun orientation(): OrientationReading {
    val view = nativeView
    @Suppress("DEPRECATION")
    val rotation = view?.display?.rotation ?: Surface.ROTATION_0
    val isTall = (view?.rootView?.height ?: 1) >= (view?.rootView?.width ?: 0)
    val isTurned = rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270
    val isPortraitNatural = isTall != isTurned
    val angle = rotation * 90.0
    val type =
      when (rotation) {
        Surface.ROTATION_0 -> if (isPortraitNatural) "portrait-primary" else "landscape-primary"
        Surface.ROTATION_90 -> if (isPortraitNatural) "landscape-primary" else "portrait-secondary"
        Surface.ROTATION_180 -> if (isPortraitNatural) "portrait-secondary" else "landscape-secondary"
        else -> if (isPortraitNatural) "landscape-secondary" else "portrait-primary"
      }
    return OrientationReading(type = type, angle = angle)
  }

  override suspend fun lockOrientation(type: String) {
    withContext(Dispatchers.Main) {
      val activity = activity ?: throw DOMException.notSupported("screen.orientation.lock() is not available on this device.")
      activity.requestedOrientation =
        when (type) {
          "any" -> ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR
          "portrait-primary", "natural" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
          "portrait-secondary" -> ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT
          "landscape-primary" -> ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
          "landscape-secondary" -> ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE
          "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
          else -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
      isLocked = true
    }
  }

  override fun unlockOrientation() {
    if (!isLocked) return
    isLocked = false
    activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
  }

  override fun battery(): BatteryReading {
    val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
      ?: return BatteryReading(charging = true, chargingTime = 0.0, dischargingTime = Double.POSITIVE_INFINITY, level = 1.0)
    val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
    val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
    val isCharging = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
    val isFull = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1) == BatteryManager.BATTERY_STATUS_FULL
    val remaining = context.getSystemService(BatteryManager::class.java)?.computeChargeTimeRemaining() ?: -1
    val chargingTime =
      when {
        !isCharging -> Double.POSITIVE_INFINITY
        isFull -> 0.0
        remaining > 0 -> Math.round(remaining / 1000.0).toDouble()
        else -> Double.POSITIVE_INFINITY
      }
    return BatteryReading(
      charging = isCharging,
      chargingTime = chargingTime,
      dischargingTime = Double.POSITIVE_INFINITY,
      level = if (level >= 0 && scale > 0) level.toDouble() / scale else 1.0,
    )
  }

  override fun network(): NetworkReading {
    val manager = connectivity
    val capabilities = manager?.getNetworkCapabilities(manager.activeNetwork)
    val type =
      when {
        capabilities == null -> "none"
        capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
        capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
        capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
        capabilities.hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH) -> "bluetooth"
        capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "other"
        else -> "unknown"
      }
    val (rtt, downlink) =
      when (type) {
        "none" -> 0.0 to 0.0
        "wifi" -> 116.0 to 2.342
        "ethernet" -> 90.0 to 1.785
        "cellular" -> 137.0 to 1.708
        "bluetooth" -> 385.0 to 0.476
        else -> 115.0 to 1.004
      }
    return NetworkReading(
      type = type,
      rtt = rtt,
      downlink = downlink,
      downlinkMax = if (type == "none") 0.0 else Double.POSITIVE_INFINITY,
      saveData = manager?.restrictBackgroundStatus == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED,
    )
  }

  override fun observe(member: SnDeviceObservable, active: Boolean) {
    when (member) {
      SnDeviceObservable.BatteryChanged -> {
        batteryReceiver?.let { val _ = runCatching { context.unregisterReceiver(it) } }
        batteryReceiver = null
        if (!active) return
        val receiver =
          object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
              emitBatteryChanged(battery())
            }
          }
        context.registerReceiver(receiver, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        batteryReceiver = receiver
      }
      SnDeviceObservable.NetworkChanged -> {
        if (!active || isWatchingNetwork) return
        lastNetwork = network()
        isWatchingNetwork = runCatching { connectivity?.registerDefaultNetworkCallback(networkCallback) }.isSuccess
      }
    }
  }

  override fun detach() {
    batteryReceiver?.let { val _ = runCatching { context.unregisterReceiver(it) } }
    batteryReceiver = null
    if (isWatchingNetwork) { val _ = runCatching { connectivity?.unregisterNetworkCallback(networkCallback) } }
    isWatchingNetwork = false
  }

  override fun leave() {
    unlockOrientation()
    if (isAwake) keepAwake(false)
    if (vibrating.leave(this)) vibrator?.cancel()
  }

  private fun networkChanged() {
    val next = network()
    if (next == lastNetwork) return
    lastNetwork = next
    emitNetworkChanged(next)
  }

  private companion object {
    val vibrating = Owner()
  }
}
