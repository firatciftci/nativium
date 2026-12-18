package dev.nativium

import android.content.Intent
import android.os.Build

@DevApi
public object DeviceName {
  @Volatile private var launched: String? = null

  private val emulator: String by lazy {
    listOf("ro.boot.qemu.avd_name", "ro.kernel.qemu.avd_name").firstNotNullOfOrNull { property ->
      runCatching {
        ProcessBuilder("getprop", property).start().inputStream.bufferedReader().use { it.readText().trim() }
      }.getOrNull()?.ifEmpty { null }
    } ?: Build.MODEL
  }

  internal fun of(window: String): String {
    val device = launched ?: emulator
    return if (window == "main") device else "$device $window"
  }

  public fun take(intent: Intent) {
    intent.getStringExtra("nativiumDevice")?.ifEmpty { null }?.let { launched = it }
  }
}
