package dev.nativium

import android.os.Build
import android.view.HapticFeedbackConstants
import dev.nativium.specs.HapticImpactStyle
import dev.nativium.specs.HapticNotificationType
import dev.nativium.specs.SnHapticsSpec

internal class HapticsHost : SnHapticsSpec() {
  override fun impact(style: HapticImpactStyle) {
    perform(
      when (style) {
        HapticImpactStyle.Light, HapticImpactStyle.Soft -> HapticFeedbackConstants.KEYBOARD_TAP
        HapticImpactStyle.Medium -> HapticFeedbackConstants.VIRTUAL_KEY
        HapticImpactStyle.Heavy -> HapticFeedbackConstants.LONG_PRESS
        HapticImpactStyle.Rigid -> HapticFeedbackConstants.CONTEXT_CLICK
      },
    )
  }

  override fun notification(type: HapticNotificationType) {
    perform(
      when (type) {
        HapticNotificationType.Success ->
          if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
        HapticNotificationType.Warning, HapticNotificationType.Error ->
          if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
      },
    )
  }

  override fun selection() {
    perform(HapticFeedbackConstants.CLOCK_TICK)
  }

  private fun perform(constant: Int) {
    nativeView?.performHapticFeedback(constant)
  }
}
