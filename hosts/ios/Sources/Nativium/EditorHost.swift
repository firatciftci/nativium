final class EditorHost: SnEditorSpec {
  func focus(traits: EditorTraits, state: EditorState?) {
    nativeView?.contentEditor.begin(traits, state ?? EditorState(text: "", start: 0, end: 0))
  }

  func update(state: EditorState) {
    nativeView?.contentEditor.state(state)
  }

  func blur() {
    nativeView?.editorBlurred()
  }

  func drive(input: EditorInput) {
    nativeView?.contentEditor.drive(input)
  }

  func showSelection(view: SelectionView?) {
    nativeView?.selectionOverlay.update(view)
  }
}
