package dev.nativium

import android.content.res.Configuration
import android.os.Build
import android.view.InputDevice

internal class Pointers(val hover: Boolean, val coarse: Boolean, val anyHover: Boolean, val anyFine: Boolean) {
  companion object {
    fun of(configuration: Configuration): Pointers {
      val desk = configuration.uiMode and Configuration.UI_MODE_TYPE_MASK == Configuration.UI_MODE_TYPE_DESK
      var coarse = false
      var fine = false
      var hovers = false
      for (id in InputDevice.getDeviceIds()) {
        val device = InputDevice.getDevice(id) ?: continue
        if (device.isVirtual || !device.isEnabled) continue
        val sources = device.sources
        val mouseLike =
          has(sources, InputDevice.SOURCE_MOUSE) ||
            has(sources, InputDevice.SOURCE_TOUCHPAD) ||
            has(sources, InputDevice.SOURCE_TRACKBALL)
        if (mouseLike || has(sources, InputDevice.SOURCE_STYLUS)) fine = true
        if (has(sources, InputDevice.SOURCE_TOUCHSCREEN)) coarse = true
        if (mouseLike && isRealPointer(device, sources, desk)) hovers = true
      }
      val primaryCoarse = coarse || !fine
      return Pointers(hover = !primaryCoarse && hovers, coarse = primaryCoarse, anyHover = hovers, anyFine = fine)
    }

    private fun has(sources: Int, source: Int) = sources and source == source

    private fun isRealPointer(device: InputDevice, sources: Int, desk: Boolean): Boolean =
      when {
        desk -> true
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> device.isExternal
        else -> !has(sources, InputDevice.SOURCE_TOUCHSCREEN)
      }
  }
}
