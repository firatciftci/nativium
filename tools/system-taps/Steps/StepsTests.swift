import XCTest

@MainActor private var springboard: XCUIApplication { XCUIApplication(bundleIdentifier: "com.apple.springboard") }

@MainActor private func labeled(_ scope: XCUIElement, _ label: String) -> XCUIElement {
  scope.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
}

@MainActor private func containing(_ scope: XCUIElement, _ text: String) -> XCUIElement {
  scope.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
}

@MainActor private func alertButton(_ label: String, wait: Double) -> XCUIElement? {
  let end = Date().addingTimeInterval(wait)
  repeat {
    for alert in [springboard.alerts.firstMatch, springboard.sheets.firstMatch] where alert.exists {
      let button = alert.buttons[label]
      if button.exists { return button }
    }
    Thread.sleep(forTimeInterval: 0.5)
  } while Date() < end
  return nil
}

@MainActor private func icon(_ name: String) -> XCUIElement? {
  XCUIDevice.shared.press(.home)
  Thread.sleep(forTimeInterval: 1)
  XCUIDevice.shared.press(.home)
  Thread.sleep(forTimeInterval: 1)
  for _ in 0..<12 {
    let found = springboard.icons[name]
    if found.exists && found.isHittable { return found }
    springboard.swipeLeft()
    Thread.sleep(forTimeInterval: 0.8)
  }
  return nil
}

@MainActor private func openNotifications() {
  let top = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.005))
  top.press(forDuration: 0.1, thenDragTo: springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.7)))
}

@MainActor private func missingTop(_ title: String, among texts: Array<String>, wait: Double) -> String? {
  openNotifications()
  let known = NSCompoundPredicate(orPredicateWithSubpredicates: texts.map { NSPredicate(format: "label CONTAINS[c] %@", $0) })
  let end = Date().addingTimeInterval(wait)
  var found: Array<XCUIElementSnapshot> = []
  repeat {
    found = springboard.descendants(matching: .any).matching(known).allElementsBoundByIndex
      .filter { $0.elementType != .icon }
      .compactMap { try? $0.snapshot() }
      .sorted { $0.frame.minY < $1.frame.minY }
    if found.first?.label.contains(title) == true { return nil }
    Thread.sleep(forTimeInterval: 1)
  } while Date() < end
  let list = found.map { "\($0.elementType.rawValue) \($0.identifier) \"\($0.label)\" at \(Int($0.frame.minY))" }
  let cells = springboard.descendants(matching: .any).matching(identifier: "NotificationCell").count
  return "the newest notification isn't \(title), and the screen shows \(list.isEmpty ? "none" : list.joined(separator: " / ")) among \(cells) notifications of every app"
}

@MainActor private func notification(_ title: String) -> XCUIElement? {
  openNotifications()
  let cell = containing(springboard, title)
  return cell.waitForExistence(timeout: 10) ? cell : nil
}

@MainActor private func runStep(_ step: Dictionary<String, Any>) -> String? {
  let op = step["op"] as? String ?? ""
  let wait = step["wait"] as? Double ?? 20
  switch op {
  case "tap":
    guard let bundle = step["app"] as? String, let label = step["label"] as? String else { return "tap needs app and label" }
    let app = XCUIApplication(bundleIdentifier: bundle)
    app.activate()
    let element = labeled(app, label)
    guard element.waitForExistence(timeout: wait) else { return "\(bundle) shows nothing labeled \(label) (state \(app.state.rawValue)): \(app.debugDescription.split(separator: "\n").joined(separator: " / "))" }
    element.tap()
  case "alert":
    let label = step["button"] as? String ?? "Allow"
    if let button = alertButton(label, wait: wait) {
      button.tap()
    } else if step["optional"] as? Bool != true {
      return "no system alert with a \(label) button"
    }
  case "home":
    XCUIDevice.shared.press(.home)
  case "quit":
    guard let bundle = step["app"] as? String else { return "quit needs app" }
    XCUIApplication(bundleIdentifier: bundle).terminate()
  case "icon":
    guard let name = step["name"] as? String else { return "icon needs name" }
    guard let found = icon(name) else { return "no Home Screen icon named \(name)" }
    found.tap()
  case "notification":
    guard let title = step["title"] as? String else { return "notification needs title" }
    guard let cell = notification(title) else { return "no notification titled \(title)" }
    cell.tap()
  case "top":
    guard let title = step["title"] as? String, let texts = step["among"] as? Array<String> else { return "top needs title and among" }
    if let failure = missingTop(title, among: texts, wait: wait) { return failure }
  case "wait":
    Thread.sleep(forTimeInterval: wait)
  default:
    return "unknown step \(op)"
  }
  Thread.sleep(forTimeInterval: step["settle"] as? Double ?? 1)
  return nil
}

final class StepsTests: XCTestCase {
  @MainActor
  func testSteps() throws {
    let text = try XCTUnwrap(ProcessInfo.processInfo.environment["NATIVIUM_STEPS"], "NATIVIUM_STEPS is not set")
    let steps = try XCTUnwrap(
      try JSONSerialization.jsonObject(with: Data(text.utf8)) as? Array<Dictionary<String, Any>>,
      "NATIVIUM_STEPS is not a list of steps")
    for (index, step) in steps.enumerated() {
      if let failure = runStep(step) {
        XCTFail("step \(index + 1) (\(step["op"] as? String ?? "?")): \(failure)")
        return
      }
    }
  }
}
