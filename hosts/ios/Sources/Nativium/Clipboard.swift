import UIKit
import UniformTypeIdentifiers

enum Clipboard {
  struct Entry {
    let type: String
    let data: Data
  }

  private static let customMap = "org.w3.web-custom-format.map"

  private static func identifier(_ type: String) -> String? {
    switch type {
    case "text/plain": UTType.utf8PlainText.identifier
    case "text/html": UTType.html.identifier
    case "image/png": UTType.png.identifier
    case "image/svg+xml": UTType.svg.identifier
    default: nil
    }
  }

  static func write(_ entries: Array<Entry>) {
    var item: Dictionary<String, Any> = [:]
    var custom: Dictionary<String, String> = [:]
    for entry in entries {
      if let identifier = identifier(entry.type) {
        item[identifier] = entry.type.hasPrefix("text/") ? String(decoding: entry.data, as: UTF8.self) : entry.data
      } else if entry.type.hasPrefix("web ") {
        let identifier = "org.w3.web-custom-format.type-\(custom.count)"
        custom[entry.type] = identifier
        item[identifier] = entry.data
      }
    }
    if !custom.isEmpty, let map = try? JSONSerialization.data(withJSONObject: custom) {
      item[customMap] = map
    }
    UIPasteboard.general.setItems(item.isEmpty ? [] : [item])
  }

  private static func data(_ value: Any?) -> Data? {
    if let data = value as? Data { return data }
    if let text = value as? String { return Data(text.utf8) }
    if let url = value as? URL { return Data(url.absoluteString.utf8) }
    return nil
  }

  static func entries(_ pasteboard: UIPasteboard = .general) -> Array<Entry> {
    guard let item = pasteboard.items.first else { return [] }
    var entries: Array<Entry> = []
    let text =
      data(item[UTType.utf8PlainText.identifier]) ?? data(item[UTType.plainText.identifier])
      ?? data(item[UTType.url.identifier])
    if let text, !text.isEmpty { entries.append(Entry(type: "text/plain", data: text)) }
    if let html = data(item[UTType.html.identifier]), !html.isEmpty {
      entries.append(Entry(type: "text/html", data: html))
    }
    if let png = data(item[UTType.png.identifier]) {
      entries.append(Entry(type: "image/png", data: png))
    } else if pasteboard.hasImages, let png = pasteboard.image?.pngData() {
      entries.append(Entry(type: "image/png", data: png))
    }
    if let svg = data(item[UTType.svg.identifier]) {
      entries.append(Entry(type: "image/svg+xml", data: svg))
    }
    if let map = data(item[customMap]),
      let custom = try? JSONSerialization.jsonObject(with: map) as? Dictionary<String, String>
    {
      for (type, identifier) in custom.sorted(by: { $0.value < $1.value }) {
        if let value = data(item[identifier]) { entries.append(Entry(type: type, data: value)) }
      }
    }
    return entries
  }

  static func read(_ completion: @escaping @MainActor (Array<Entry>?) -> Void) {
    let pasteboard = UIPasteboard.general
    let hasContent = pasteboard.numberOfItems > 0
    DispatchQueue.global(qos: .userInitiated).async {
      let found = entries(pasteboard)
      let isDenied = hasContent && found.isEmpty
      Task { @MainActor in completion(isDenied ? nil : found) }
    }
  }

  static func pasteValue() -> String {
    let items: Array<Dictionary<String, String>> = entries().map { entry in
      entry.type.hasPrefix("text/")
        ? ["type": entry.type, "text": String(decoding: entry.data, as: UTF8.self)]
        : ["type": entry.type, "base64": entry.data.base64EncodedString()]
    }
    guard let json = try? JSONSerialization.data(withJSONObject: items) else { return "[]" }
    return String(decoding: json, as: UTF8.self)
  }
}
