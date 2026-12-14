import XCTest

private let typeNames = [
  "any", "other", "application", "group", "window", "sheet", "drawer", "alert", "dialog", "button",
  "radioButton", "radioGroup", "checkBox", "disclosureTriangle", "popUpButton", "comboBox", "menuButton",
  "toolbarButton", "popover", "keyboard", "key", "navigationBar", "tabBar", "tabGroup", "toolbar", "statusBar",
  "table", "tableRow", "tableColumn", "outline", "outlineRow", "browser", "collectionView", "slider",
  "pageIndicator", "progressIndicator", "activityIndicator", "segmentedControl", "picker", "pickerWheel", "switch",
  "toggle", "link", "image", "icon", "searchField", "scrollView", "scrollBar", "staticText", "textField",
  "secureTextField", "datePicker", "textView", "menu", "menuItem", "menuBar", "menuBarItem", "map", "webView",
  "incrementArrow", "decrementArrow", "timeline", "ratingIndicator", "valueIndicator", "splitGroup", "splitter",
  "relevanceIndicator", "colorWell", "helpTag", "matte", "dockItem", "ruler", "rulerMarker", "grid",
  "levelIndicator", "cell", "layoutArea", "layoutItem", "handle", "stepper", "tab", "touchBar", "statusItem",
]

@MainActor private func encode(_ node: XCUIElementSnapshot) -> Dictionary<String, Any> {
  let raw = Int(node.elementType.rawValue)
  let frame = node.frame
  var out: Dictionary<String, Any> = [
    "type": raw < typeNames.count ? typeNames[raw] : String(raw),
    "label": node.label,
    "frame": [frame.minX, frame.minY, frame.width, frame.height],
  ]
  if !node.identifier.isEmpty { out["identifier"] = node.identifier }
  if !node.title.isEmpty { out["title"] = node.title }
  if let value = node.value { out["value"] = "\(value)" }
  if let placeholder = node.placeholderValue, !placeholder.isEmpty { out["placeholder"] = placeholder }
  if !node.isEnabled { out["disabled"] = true }
  if node.isSelected { out["selected"] = true }
  if node.hasFocus { out["focused"] = true }
  if let object = node as? NSObject, object.responds(to: NSSelectorFromString("traits")),
    let traits = object.value(forKey: "traits") as? NSNumber
  {
    out["traits"] = traits.uint64Value
  }
  let children = node.children.map(encode)
  if !children.isEmpty { out["children"] = children }
  return out
}

private func send(_ url: URL, _ body: Data?) throws -> Data {
  var request = URLRequest(url: url, timeoutInterval: 900)
  if let body {
    request.httpMethod = "POST"
    request.httpBody = body
  }
  let done = DispatchSemaphore(value: 0)
  nonisolated(unsafe) var result: Result<Data, any Error> = .success(Data())
  URLSession.shared.dataTask(with: request) { data, _, error in
    result = error.map { .failure($0) } ?? .success(data ?? Data())
    done.signal()
  }.resume()
  done.wait()
  return try result.get()
}

final class SnapshotTests: XCTestCase {
  @MainActor
  func testSnapshots() throws {
    let server = try XCTUnwrap(ProcessInfo.processInfo.environment["SNAPSHOT_SERVER"], "SNAPSHOT_SERVER is not set")
    while true {
      let next = try send(try XCTUnwrap(URL(string: "\(server)/next")), nil)
      guard let request = try JSONSerialization.jsonObject(with: next) as? Dictionary<String, Any>,
        let bundle = request["bundle"] as? String, let key = request["key"] as? String
      else { return }
      var body: Dictionary<String, Any>
      do {
        let app = XCUIApplication(bundleIdentifier: bundle)
        if app.state != .runningForeground { app.activate() }
        body = encode(try app.snapshot())
      } catch {
        body = ["error": "\(error)"]
      }
      _ = try send(
        try XCTUnwrap(URL(string: "\(server)/snapshot/\(key)")), try JSONSerialization.data(withJSONObject: body))
    }
  }
}
