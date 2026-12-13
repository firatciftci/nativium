final class ClipboardHost: SnClipboardSpec {
  func write(items: [ClipboardItem]) {
    Clipboard.write(items.map { Clipboard.Entry(type: $0.type, data: $0.data) })
  }

  @MainActor func read() async -> [ClipboardItem]? {
    await withCheckedContinuation { continuation in
      Clipboard.read { entries in
        continuation.resume(returning: entries?.map { ClipboardItem(type: $0.type, data: $0.data) })
      }
    }
  }
}
