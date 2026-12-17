// Generated from geolocation.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import androidx.annotation.Keep
import dev.nativium.BlobRef
import dev.nativium.DOMException
import dev.nativium.JSFunction
import dev.nativium.JSONValue
import dev.nativium.NativeModule
import dev.nativium.NativeNode
import dev.nativium.NativeObject
import dev.nativium.NativeReader
import dev.nativium.NativeRecord
import dev.nativium.NativeResult
import dev.nativium.NativeSurface
import dev.nativium.NativeViewInstance
import dev.nativium.NativeWriter
import dev.nativium.nativeEnum
import kotlinx.coroutines.flow.Flow

internal enum class GeolocationHostPermission(val value: String) {
  Geolocation("geolocation"),
}

internal enum class GeolocationHostPermissionState(val value: String) {
  Granted("granted"),
  Denied("denied"),
  Prompt("prompt"),
}

internal data class GeolocationReading(
  val latitude: Double,
  val longitude: Double,
  val altitude: Double? = null,
  val accuracy: Double,
  val altitudeAccuracy: Double? = null,
  val heading: Double? = null,
  val speed: Double? = null,
  val timestamp: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.latitude)
    w.f64(this.longitude)
    w.optional(this.altitude) { x1 -> this.f64(x1) }
    w.f64(this.accuracy)
    w.optional(this.altitudeAccuracy) { x1 -> this.f64(x1) }
    w.optional(this.heading) { x1 -> this.f64(x1) }
    w.optional(this.speed) { x1 -> this.f64(x1) }
    w.f64(this.timestamp)
  }

  companion object {
    fun read(r: NativeReader): GeolocationReading = GeolocationReading(latitude = r.f64(), longitude = r.f64(), altitude = r.optional { this.f64() }, accuracy = r.f64(), altitudeAccuracy = r.optional { this.f64() }, heading = r.optional { this.f64() }, speed = r.optional { this.f64() }, timestamp = r.f64())
  }
}

internal data class GeolocationFailure(
  val isDenied: Boolean,
  val message: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.bool(this.isDenied)
    w.string(this.message)
  }

  companion object {
    fun read(r: NativeReader): GeolocationFailure = GeolocationFailure(isDenied = r.bool(), message = r.string())
  }
}

internal enum class SnGeolocationObservable {
  Positioned,
  Failed,
}

internal abstract class SnGeolocationSpec : NativeModule("sn.geolocation", "5b5d4339aac25d15") {
  abstract fun start(isHighAccuracy: Boolean)

  abstract fun stop()

  /** The current state of one of the spec's permissions. */
  abstract suspend fun permissionState(name: GeolocationHostPermission): GeolocationHostPermissionState

  /** Asks the user for one of the spec's permissions and returns the new state. */
  abstract suspend fun requestPermission(name: GeolocationHostPermission): GeolocationHostPermissionState

  open fun observe(member: SnGeolocationObservable, active: Boolean) {}

  fun emitPositioned(detail: GeolocationReading) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(2, w)
  }

  fun emitFailed(detail: GeolocationFailure) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(3, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(Z)V", "()V", "", "", "(DI)V", "(DI)V")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      2 -> observe(SnGeolocationObservable.Positioned, active)
      3 -> observe(SnGeolocationObservable.Failed, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Boolean) {
    start(a0)
  }

  @Keep
  protected fun __sn1() {
    stop()
  }

  @Keep
  protected fun __sn4(call: Double, a0: Int) {
    nativeLaunch(call) {
      NativeResult.Number(permissionState(nativeEnum(GeolocationHostPermission.entries, a0)).ordinal.toDouble())
    }
  }

  @Keep
  protected fun __sn5(call: Double, a0: Int) {
    nativeLaunch(call) {
      NativeResult.Number(requestPermission(nativeEnum(GeolocationHostPermission.entries, a0)).ordinal.toDouble())
    }
  }
}
