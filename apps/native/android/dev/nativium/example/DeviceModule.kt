package dev.nativium.example

import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import dev.nativium.BlobRef
import dev.nativium.JSFunction
import dev.nativium.specs.DeviceObservable
import dev.nativium.specs.DeviceSpec
import dev.nativium.specs.DeviceTickDetail
import dev.nativium.specs.ImpactStyle
import dev.nativium.specs.ProbeSpec
import dev.nativium.specs.Roster
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

class DeviceModule : DeviceSpec() {
  private val handler = Handler(Looper.getMainLooper())
  private val producing = AtomicInteger()
  private var count = 0
  private var tapCount = 0
  private val tick =
    object : Runnable {
      override fun run() {
        count += 1
        emitTick(DeviceTickDetail(count))
        handler.postDelayed(this, 1000)
      }
    }

  override fun haptic(style: ImpactStyle) {
    val vibrator = context.getSystemService(Vibrator::class.java)
    val effect =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        VibrationEffect.createPredefined(
          when (style) {
            ImpactStyle.Heavy -> VibrationEffect.EFFECT_HEAVY_CLICK
            ImpactStyle.Medium -> VibrationEffect.EFFECT_CLICK
            ImpactStyle.Light -> VibrationEffect.EFFECT_TICK
          },
        )
      } else {
        VibrationEffect.createOneShot(20, VibrationEffect.DEFAULT_AMPLITUDE)
      }
    vibrator?.vibrate(effect)
    tapCount += 1
    tapsDidChange()
  }

  override fun model(): String = Build.MODEL

  override suspend fun battery(): Double {
    val battery = context.getSystemService(BatteryManager::class.java)
    return (battery?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: 0) / 100.0
  }

  override val taps: Int
    get() = tapCount

  override fun count(interval: Double): Flow<Int> =
    flow {
      producing.incrementAndGet()
      try {
        var value = 0
        while (true) {
          delay(interval.toLong())
          value += 1
          emit(value)
        }
      } finally {
        producing.decrementAndGet()
      }
    }

  override fun producers(): Int = producing.get()

  override suspend fun wait(ms: Double) {
    delay(ms.toLong())
  }

  override suspend fun steps(total: Int, step: JSFunction<Int, Int>): Int {
    var sum = 0
    for (index in 1..total) sum += step(index)
    return sum
  }

  override fun probes(): Int = Probe.live

  override fun same(probe: ProbeSpec): ProbeSpec = probe

  override fun team(roster: Roster): List<ProbeSpec> = listOf(roster.lead) + (1 until roster.size).map { Probe("member $it") }

  override fun stamp(file: BlobRef, `when`: java.util.Date, at: java.net.URI): BlobRef {
    val text = "${file.name ?: ""}|${file.data.size}|${file.type}|${`when`.time}|${at.host}"
    return BlobRef("text/plain", text.toByteArray())
  }

  override fun observe(member: DeviceObservable, active: Boolean) {
    if (member != DeviceObservable.Tick) return
    handler.removeCallbacks(tick)
    if (active) handler.postDelayed(tick, 1000)
  }
}
