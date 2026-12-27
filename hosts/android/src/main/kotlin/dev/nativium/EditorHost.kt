package dev.nativium

import dev.nativium.specs.EditorInput
import dev.nativium.specs.EditorState
import dev.nativium.specs.EditorTraits
import dev.nativium.specs.SelectionView
import dev.nativium.specs.SnEditorSpec

internal class EditorHost : SnEditorSpec() {
  var unanswered = 0

  override fun focus(traits: EditorTraits, state: EditorState?) {
    nativeView?.editor?.begin(traits, state ?: EditorState(0.0, "", 0.0, 0.0, undo = false, redo = false))
  }

  override fun update(state: EditorState) {
    if (unanswered == 0) nativeView?.editor?.state(state)
  }

  override fun answer(state: EditorState?) {
    unanswered -= 1
    if (state != null && unanswered == 0) nativeView?.editor?.state(state)
  }

  override fun blur() {
    nativeView?.editor?.end()
  }

  override fun drive(input: EditorInput) {
    nativeView?.editor?.drive(input)
  }

  override fun showSelection(view: SelectionView?) {
    nativeView?.selection?.update(view)
  }
}
