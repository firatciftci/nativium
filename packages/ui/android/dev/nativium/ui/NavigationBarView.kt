package dev.nativium.ui

import android.content.Context
import android.view.ContextThemeWrapper
import android.view.MenuItem
import android.view.View
import androidx.appcompat.graphics.drawable.DrawerArrowDrawable
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.color.MaterialColors
import dev.nativium.NativePresentingView
import dev.nativium.specs.BarItemTap
import dev.nativium.specs.NvNavigationBarChanges
import dev.nativium.specs.NvNavigationBarEvents
import dev.nativium.specs.NvNavigationBarProps
import dev.nativium.specs.NvNavigationBarViewSpec
import com.google.android.material.R as Material

class NavigationBarView(context: Context, private val events: NvNavigationBarEvents) :
  View(context),
  NvNavigationBarViewSpec,
  NativePresentingView {
  private var toolbar: MaterialToolbar? = null

  override fun update(props: NvNavigationBarProps, changed: NvNavigationBarChanges) {
    val toolbar = toolbar ?: makeToolbar()
    toolbar.title = props.heading
    toolbar.subtitle = props.subheading.ifEmpty { null }
    if (props.back) {
      if (toolbar.navigationIcon == null) {
        toolbar.navigationIcon = DrawerArrowDrawable(toolbar.context).apply { progress = 1f }
        toolbar.navigationContentDescription = "Back"
      }
    } else {
      toolbar.navigationIcon = null
    }
    val menu = toolbar.menu
    menu.clear()
    for (item in props.items) {
      val entry = menu.add(0, item.id, 0, item.title)
      entry.isEnabled = !item.disabled
      entry.setShowAsAction(
        when (item.priority) {
          "high" -> MenuItem.SHOW_AS_ACTION_ALWAYS
          "low" -> MenuItem.SHOW_AS_ACTION_NEVER
          else -> MenuItem.SHOW_AS_ACTION_IF_ROOM
        } or MenuItem.SHOW_AS_ACTION_WITH_TEXT,
      )
    }
  }

  private fun makeToolbar(): MaterialToolbar {
    val theme = context.resources.getIdentifier("Nativium.Toolbar", "style", context.packageName)
    val themed = ContextThemeWrapper(context, theme)
    val toolbar = MaterialToolbar(themed)
    toolbar.setBackgroundColor(MaterialColors.getColor(toolbar, Material.attr.colorSurface))
    toolbar.setNavigationOnClickListener { events.back() }
    toolbar.setOnMenuItemClickListener { item ->
      events.item(BarItemTap(item.itemId))
      true
    }
    this.toolbar = toolbar
    events.instance.nativeBar(0, toolbar)
    return toolbar
  }

  override fun close() {
    if (toolbar == null) return
    events.instance.nativeBar(0, null)
    toolbar = null
  }
}
