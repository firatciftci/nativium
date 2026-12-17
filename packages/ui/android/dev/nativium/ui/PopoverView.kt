package dev.nativium.ui

import android.content.Context
import android.view.View
import dev.nativium.NativeFrameObserver
import dev.nativium.NativePresentingView
import dev.nativium.specs.NvPopoverChanges
import dev.nativium.specs.NvPopoverEvents
import dev.nativium.specs.NvPopoverProps
import dev.nativium.specs.NvPopoverViewSpec
import dev.nativium.specs.PopoverRequest

class PopoverView(context: Context, private val events: NvPopoverEvents) : View(context), NvPopoverViewSpec, NativeFrameObserver, NativePresentingView {
  private var presentation: Presentation? = null

  override fun update(props: NvPopoverProps, changed: NvPopoverChanges) {
    val next =
      PresentationProps(
        haptic = props.haptic,
        anchor = props.anchor,
        side = props.side,
        align = props.align,
        sideOffset = props.sideOffset,
        alignOffset = props.alignOffset,
      )
    val current = presentation
    if (current != null) {
      if (props.presented) current.update(next) else current.close()
      return
    }
    if (!props.presented) return
    val surface = props.content ?: return
    val events = events
    presentation =
      Popover(surface, next, events.instance, { events.dismissRequest(PopoverRequest(it)) ?: true }) {
        close()
        events.dismissed()
      }
  }

  override fun nativeFrame() {
    presentation?.frame()
  }

  override fun close() {
    presentation?.destroy()
    presentation = null
  }

  override fun userDismiss(reason: String): Boolean = presentation?.userDismiss(reason) ?: false
}
