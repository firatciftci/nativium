package dev.nativium

import android.Manifest
import android.content.pm.PackageManager
import android.location.Criteria
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import dev.nativium.specs.GeolocationFailure
import dev.nativium.specs.GeolocationHostPermission
import dev.nativium.specs.GeolocationHostPermissionState
import dev.nativium.specs.GeolocationReading
import dev.nativium.specs.SnGeolocationSpec
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

internal class GeolocationHost : SnGeolocationSpec() {
  private val permissions = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
  private var listener: LocationListener? = null

  private val manager: LocationManager?
    get() = context.getSystemService(LocationManager::class.java)

  private fun isGranted(): Boolean =
    permissions.any { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

  override suspend fun permissionState(name: GeolocationHostPermission): GeolocationHostPermissionState {
    if (isGranted()) return GeolocationHostPermissionState.Granted
    val asked = context.getSharedPreferences("nativium.permissions", 0).getBoolean(name.value, false)
    val host = activity as? ComponentActivity
    val rationale = permissions.any { host?.shouldShowRequestPermissionRationale(it) == true }
    return if (!asked || rationale) GeolocationHostPermissionState.Prompt else GeolocationHostPermissionState.Denied
  }

  override suspend fun requestPermission(name: GeolocationHostPermission): GeolocationHostPermissionState {
    val host = activity as? ComponentActivity ?: return permissionState(name)
    withContext(Dispatchers.Main) {
      suspendCancellableCoroutine { done ->
        val key = "nativium.permission.${UUID.randomUUID()}"
        var launcher: ActivityResultLauncher<Array<String>>? = null
        launcher =
          host.activityResultRegistry.register(key, ActivityResultContracts.RequestMultiplePermissions()) {
            launcher?.unregister()
            done.resume(Unit)
          }
        launcher.launch(permissions)
      }
    }
    context.getSharedPreferences("nativium.permissions", 0).edit().putBoolean(name.value, true).apply()
    return permissionState(name)
  }

  override fun start(isHighAccuracy: Boolean) {
    stop()
    val manager = manager ?: return unavailable()
    val provider = provider(manager, isHighAccuracy) ?: return unavailable()
    val next = LocationListener { location -> nativeLatest { emitPositioned(reading(location)) } }
    try {
      manager.requestLocationUpdates(provider, 0L, 0f, next, Looper.getMainLooper())
      listener = next
      latest(manager)?.let { nativeLatest { emitPositioned(reading(it)) } }
    } catch (_: SecurityException) {
      emitFailed(GeolocationFailure(isDenied = true, message = "User denied Geolocation"))
    }
  }

  override fun stop() {
    val current = listener ?: return
    listener = null
    runCatching { manager }.getOrNull()?.removeUpdates(current)
  }

  override fun detach() = stop()

  private fun unavailable() = emitFailed(GeolocationFailure(isDenied = false, message = "Position update is unavailable"))

  private fun latest(manager: LocationManager): Location? =
    manager.getProviders(true).mapNotNull { manager.getLastKnownLocation(it) }.maxByOrNull { it.time }

  @Suppress("DEPRECATION")
  private fun provider(manager: LocationManager, isHighAccuracy: Boolean): String? {
    val criteria = Criteria()
    if (isHighAccuracy) criteria.accuracy = Criteria.ACCURACY_FINE
    return manager.getBestProvider(criteria, true)
  }

  private fun reading(location: Location) =
    GeolocationReading(
      latitude = location.latitude,
      longitude = location.longitude,
      altitude = if (location.hasAltitude()) location.altitude else null,
      accuracy = if (location.hasAccuracy()) location.accuracy.toDouble() else 0.0,
      altitudeAccuracy = if (location.hasVerticalAccuracy()) location.verticalAccuracyMeters.toDouble() else null,
      heading = if (location.hasBearing()) location.bearing.toDouble() else null,
      speed = if (location.hasSpeed()) location.speed.toDouble() else null,
      timestamp = location.time.toDouble(),
    )
}
