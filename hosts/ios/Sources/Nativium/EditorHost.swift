final class EditorHost: SnEditorSpec {
  private var unanswered = 0

  func edit(_ typed: Typed, _ send: (EditorHost) -> Void) {
    unanswered += 1
    emitTyped(typed)
    send(self)
  }

  func focus(traits: EditorTraits, state: EditorState?) {
    nativeView?.contentEditor.begin(traits, state ?? EditorState(number: 0, text: "", start: 0, end: 0, undo: false, redo: false))
  }

  func update(state: EditorState) {
    if unanswered == 0 { nativeView?.contentEditor.state(state) }
  }

  func answer(state: EditorState?) {
    unanswered -= 1
    if let state { update(state: state) }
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
