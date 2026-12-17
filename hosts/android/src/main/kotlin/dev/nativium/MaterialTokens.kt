package dev.nativium

import android.content.Context
import android.graphics.Color
import android.view.ContextThemeWrapper
import com.google.android.material.color.DynamicColors
import com.google.android.material.color.MaterialColors
import androidx.appcompat.R as A
import com.google.android.material.R as M

internal object MaterialTokens {
  private val tokens =
    listOf(
      "primary" to A.attr.colorPrimary,
      "on-primary" to M.attr.colorOnPrimary,
      "primary-container" to M.attr.colorPrimaryContainer,
      "on-primary-container" to M.attr.colorOnPrimaryContainer,
      "primary-fixed" to M.attr.colorPrimaryFixed,
      "primary-fixed-dim" to M.attr.colorPrimaryFixedDim,
      "on-primary-fixed" to M.attr.colorOnPrimaryFixed,
      "on-primary-fixed-variant" to M.attr.colorOnPrimaryFixedVariant,
      "secondary" to M.attr.colorSecondary,
      "on-secondary" to M.attr.colorOnSecondary,
      "secondary-container" to M.attr.colorSecondaryContainer,
      "on-secondary-container" to M.attr.colorOnSecondaryContainer,
      "secondary-fixed" to M.attr.colorSecondaryFixed,
      "secondary-fixed-dim" to M.attr.colorSecondaryFixedDim,
      "on-secondary-fixed" to M.attr.colorOnSecondaryFixed,
      "on-secondary-fixed-variant" to M.attr.colorOnSecondaryFixedVariant,
      "tertiary" to M.attr.colorTertiary,
      "on-tertiary" to M.attr.colorOnTertiary,
      "tertiary-container" to M.attr.colorTertiaryContainer,
      "on-tertiary-container" to M.attr.colorOnTertiaryContainer,
      "tertiary-fixed" to M.attr.colorTertiaryFixed,
      "tertiary-fixed-dim" to M.attr.colorTertiaryFixedDim,
      "on-tertiary-fixed" to M.attr.colorOnTertiaryFixed,
      "on-tertiary-fixed-variant" to M.attr.colorOnTertiaryFixedVariant,
      "inverse-primary" to M.attr.colorPrimaryInverse,
      "error" to A.attr.colorError,
      "on-error" to M.attr.colorOnError,
      "error-container" to M.attr.colorErrorContainer,
      "on-error-container" to M.attr.colorOnErrorContainer,
      "background" to android.R.attr.colorBackground,
      "on-background" to M.attr.colorOnBackground,
      "surface" to M.attr.colorSurface,
      "on-surface" to M.attr.colorOnSurface,
      "surface-variant" to M.attr.colorSurfaceVariant,
      "on-surface-variant" to M.attr.colorOnSurfaceVariant,
      "surface-dim" to M.attr.colorSurfaceDim,
      "surface-bright" to M.attr.colorSurfaceBright,
      "surface-container-lowest" to M.attr.colorSurfaceContainerLowest,
      "surface-container-low" to M.attr.colorSurfaceContainerLow,
      "surface-container" to M.attr.colorSurfaceContainer,
      "surface-container-high" to M.attr.colorSurfaceContainerHigh,
      "surface-container-highest" to M.attr.colorSurfaceContainerHighest,
      "surface-tint" to A.attr.colorPrimary,
      "inverse-surface" to M.attr.colorSurfaceInverse,
      "inverse-on-surface" to M.attr.colorOnSurfaceInverse,
      "outline" to M.attr.colorOutline,
      "outline-variant" to M.attr.colorOutlineVariant,
      "shadow" to 0,
      "scrim" to 0,
    )

  fun sheet(context: Context): String {
    val light = themed(context, M.style.Theme_Material3_Light, M.style.ThemeOverlay_Material3_DynamicColors_Light)
    val dark = themed(context, M.style.Theme_Material3_Dark, M.style.ThemeOverlay_Material3_DynamicColors_Dark)
    return tokens.joinToString(";", ":root{", "}") { (name, attr) ->
      "--md-sys-color-$name:light-dark(${hex(color(light, attr))},${hex(color(dark, attr))})"
    }
  }

  private fun themed(context: Context, base: Int, overlay: Int): Context =
    DynamicColors.wrapContextIfAvailable(ContextThemeWrapper(context, base), overlay)

  private fun color(context: Context, attr: Int): Int =
    if (attr == 0) Color.BLACK else MaterialColors.getColor(context, attr, Color.BLACK)

  private fun hex(color: Int): String = "#%06x".format(color and 0xffffff)
}
