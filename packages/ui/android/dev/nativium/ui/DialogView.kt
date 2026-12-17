package dev.nativium.ui

import android.content.Context
import android.view.View
import dev.nativium.NativeFrameObserver
import dev.nativium.NativePresentingView
import dev.nativium.specs.DialogDetentChange
import dev.nativium.specs.DialogRequest
import dev.nativium.specs.NvDialogChanges
import dev.nativium.specs.NvDialogEvents
import dev.nativium.specs.NvDialogProps
import dev.nativium.specs.NvDialogViewSpec

class DialogView(context: Context, private val events: NvDialogEvents) : View(context), NvDialogViewSpec, NativeFrameObserver, NativePresentingView {
  private var presentation: Presentation? = null

  override fun update(props: NvDialogProps, changed: NvDialogChanges) {
    val next =
      PresentationProps(
        detents = props.detents.map { Detent(it.height, it.fraction) },
        selected = props.selected,
        fade = props.fade,
        grabber = props.grabber,
        modal = props.modal,
        dismissible = props.dismissible,
        backdrop = props.backdrop,
      )
    val current = presentation
    if (current != null) {
      if (props.presented) current.update(next) else current.close()
      return
    }
    if (!props.presented) return
    val surface = props.content ?: return
    val events = events
    val request = { reason: String -> events.dismissRequest(DialogRequest(reason)) ?: true }
    val dismissed = {
      close()
      events.dismissed()
    }
    presentation =
      if (props.kind == "sheet") {
        Sheet(surface, next, events.instance, request, dismissed) { events.detent(DialogDetentChange(it)) }
      } else {
        Card(surface, next, events.instance, request, dismissed)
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
