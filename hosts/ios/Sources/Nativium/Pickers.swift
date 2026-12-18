import NativiumEngine
import UIKit

@MainActor
final class ValuePicker: NSObject, UIPopoverPresentationControllerDelegate, UIColorPickerViewControllerDelegate {
  let type: String
  private let initial: String
  private let done: (String?) -> Void
  private var datePicker: UIDatePicker?
  private(set) var controller: UIViewController?
  private var isFinished = false

  private static let utc = TimeZone(identifier: "UTC") ?? .current

  private static var gregorian: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = utc
    return calendar
  }

  private static var weeks: Calendar {
    var calendar = Calendar(identifier: .iso8601)
    calendar.timeZone = utc
    return calendar
  }

  init(type: String, value: String, done: @escaping (String?) -> Void) {
    self.type = type
    initial = value
    self.done = done
  }

  func present(from presenter: UIViewController, in host: UIView, anchor: CGRect, low: String, high: String, step: String) {
    let controller = type == "color" ? colorController() : dateController(low: low, high: high, step: step)
    self.controller = controller
    if type != "color" {
      controller.modalPresentationStyle = .popover
      if let popover = controller.popoverPresentationController {
        popover.sourceView = host
        popover.sourceRect = anchor
        popover.permittedArrowDirections = [.up, .down]
        popover.delegate = self
      }
    } else {
      controller.sheetPresentationController?.detents = [.medium(), .large()]
      controller.presentationController?.delegate = self
    }
    presenter.present(controller, animated: true)
  }

  func complete(_ value: String?) {
    controller?.dismiss(animated: false)
    finish(value)
  }

  private func finish(_ value: String?) {
    guard !isFinished else { return }
    isFinished = true
    done(value == initial ? nil : value)
  }

  private func colorController() -> UIViewController {
    let picker = UIColorPickerViewController()
    picker.supportsAlpha = false
    picker.selectedColor = Self.color(initial)
    picker.delegate = self
    return picker
  }

  private func dateController(low: String, high: String, step: String) -> UIViewController {
    let picker = UIDatePicker()
    let locale = SNDateFormats.locale
    var calendar = Self.gregorian
    calendar.locale = locale
    picker.timeZone = Self.utc
    picker.calendar = type == "week" ? Self.weeks : calendar
    picker.locale = locale
    switch type {
    case "time":
      picker.datePickerMode = .time
      picker.preferredDatePickerStyle = .wheels
    case "month":
      picker.datePickerMode = .yearAndMonth
      picker.preferredDatePickerStyle = .wheels
    case "datetime-local":
      picker.datePickerMode = .dateAndTime
      picker.preferredDatePickerStyle = .inline
    default:
      picker.datePickerMode = .date
      picker.preferredDatePickerStyle = .inline
    }
    if let seconds = Double(step), seconds >= 60, seconds.truncatingRemainder(dividingBy: 60) == 0 {
      let minutes = Int(seconds / 60)
      if minutes < 60, 60 % minutes == 0 { picker.minuteInterval = minutes }
    }
    picker.minimumDate = parse(low)
    picker.maximumDate = parse(high)
    picker.date = parse(initial) ?? Self.today()
    datePicker = picker
    let controller = UIViewController()
    controller.view.addSubview(picker)
    picker.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([
      picker.leadingAnchor.constraint(equalTo: controller.view.leadingAnchor, constant: 8),
      picker.trailingAnchor.constraint(equalTo: controller.view.trailingAnchor, constant: -8),
      picker.topAnchor.constraint(equalTo: controller.view.topAnchor, constant: 8),
      picker.bottomAnchor.constraint(equalTo: controller.view.bottomAnchor, constant: -8),
    ])
    let size = picker.systemLayoutSizeFitting(UIView.layoutFittingCompressedSize)
    controller.preferredContentSize = CGSize(width: max(size.width, 280) + 16, height: size.height + 16)
    return controller
  }

  private static func today() -> Date {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .current
    let local = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: Date())
    return gregorian.date(from: local) ?? Date()
  }

  private func parse(_ text: String) -> Date? {
    guard !text.isEmpty else { return nil }
    if type == "week" {
      let parts = text.split(separator: "-W")
      guard parts.count == 2, let year = Int(parts[0]), let week = Int(parts[1]) else { return nil }
      return Self.weeks.date(from: DateComponents(weekday: 2, weekOfYear: week, yearForWeekOfYear: year))
    }
    let numbers = text.split(whereSeparator: { !$0.isNumber }).compactMap { Int($0) }
    var parts = DateComponents()
    switch type {
    case "time":
      guard numbers.count >= 2 else { return nil }
      parts.year = 2000
      parts.month = 1
      parts.day = 1
      parts.hour = numbers[0]
      parts.minute = numbers[1]
    case "month":
      guard numbers.count >= 2 else { return nil }
      parts.year = numbers[0]
      parts.month = numbers[1]
      parts.day = 1
    default:
      guard numbers.count >= 3 else { return nil }
      parts.year = numbers[0]
      parts.month = numbers[1]
      parts.day = numbers[2]
      if numbers.count >= 5 {
        parts.hour = numbers[3]
        parts.minute = numbers[4]
      }
    }
    return Self.gregorian.date(from: parts)
  }

  private func format(_ date: Date) -> String {
    if type == "week" {
      let parts = Self.weeks.dateComponents([.weekOfYear, .yearForWeekOfYear], from: date)
      return String(format: "%04d-W%02d", parts.yearForWeekOfYear ?? 0, parts.weekOfYear ?? 0)
    }
    let parts = Self.gregorian.dateComponents([.year, .month, .day, .hour, .minute], from: date)
    let day = String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    let time = String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    switch type {
    case "time": return time
    case "month": return String(day.prefix(7))
    case "datetime-local": return "\(day)T\(time)"
    default: return day
    }
  }

  private static func color(_ hex: String) -> UIColor {
    let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
    guard digits.count == 6, let value = UInt32(digits, radix: 16) else { return .black }
    return UIColor(
      red: CGFloat(value >> 16 & 0xff) / 255, green: CGFloat(value >> 8 & 0xff) / 255,
      blue: CGFloat(value & 0xff) / 255, alpha: 1)
  }

  private static func hex(_ color: UIColor) -> String {
    var (red, green, blue, alpha): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    color.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
    let channel = { (value: CGFloat) in Int((min(max(value, 0), 1) * 255).rounded()) }
    return String(format: "#%02x%02x%02x", channel(red), channel(green), channel(blue))
  }

  private var chosen: String? {
    if let datePicker { return format(datePicker.date) }
    if let picker = controller as? UIColorPickerViewController { return Self.hex(picker.selectedColor) }
    return nil
  }

  func adaptivePresentationStyle(for controller: UIPresentationController, traitCollection: UITraitCollection)
    -> UIModalPresentationStyle
  {
    .none
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(chosen)
  }

  func colorPickerViewControllerDidFinish(_ viewController: UIColorPickerViewController) {
    finish(chosen)
  }
}
