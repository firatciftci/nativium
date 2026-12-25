package dev.nativium

import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper
import dev.nativium.specs.SensorKind
import dev.nativium.specs.SensorSample
import dev.nativium.specs.SnSensorsSpec
import kotlin.math.sqrt

internal class SensorsHost : SnSensorsSpec() {
  private val main = Handler(Looper.getMainLooper())
  private val listeners = mutableMapOf<SensorKind, SensorEventListener>()

  private val manager: SensorManager?
    get() = context.getSystemService(SensorManager::class.java)

  private fun sensorType(kind: SensorKind): Int =
    when (kind) {
      SensorKind.Accelerometer -> Sensor.TYPE_ACCELEROMETER
      SensorKind.LinearAcceleration -> Sensor.TYPE_LINEAR_ACCELERATION
      SensorKind.Gravity -> Sensor.TYPE_GRAVITY
      SensorKind.Gyroscope -> Sensor.TYPE_GYROSCOPE
      SensorKind.AbsoluteOrientation -> Sensor.TYPE_ROTATION_VECTOR
      SensorKind.RelativeOrientation -> Sensor.TYPE_GAME_ROTATION_VECTOR
    }

  override fun has(kind: SensorKind): Boolean = manager?.getDefaultSensor(sensorType(kind)) != null

  override fun start(kind: SensorKind, frequency: Double) {
    stop(kind)
    val manager = manager ?: return
    val sensor = manager.getDefaultSensor(sensorType(kind)) ?: return
    val isQuaternion = kind == SensorKind.AbsoluteOrientation || kind == SensorKind.RelativeOrientation
    val listener =
      object : SensorEventListener {
        override fun onSensorChanged(event: SensorEvent) {
          val values = event.values
          val x = values[0].toDouble()
          val y = values[1].toDouble()
          val z = values[2].toDouble()
          val w =
            when {
              !isQuaternion -> 0.0
              values.size > 3 -> values[3].toDouble()
              else -> sqrt((1 - x * x - y * y - z * z).coerceAtLeast(0.0))
            }
          nativeLatest(kind.name) { emitSampled(SensorSample(kind = kind, x = x, y = y, z = z, w = w)) }
        }

        override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) = Unit
      }
    manager.registerListener(listener, sensor, (1_000_000 / frequency).toInt(), main)
    listeners[kind] = listener
  }

  override fun stop(kind: SensorKind) {
    val listener = listeners.remove(kind) ?: return
    manager?.unregisterListener(listener)
  }

  override fun detach() {
    val manager = runCatching { manager }.getOrNull()
    for (listener in listeners.values) manager?.unregisterListener(listener)
    listeners.clear()
  }
}
