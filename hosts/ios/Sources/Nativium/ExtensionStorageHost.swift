import Foundation
import WidgetKit

final class ExtensionStorageHost: SnExtensionStorageSpec {
  private static let group =
    Bundle.main.object(forInfoDictionaryKey: "nativiumAppGroup") as? String
    ?? "group.\(Bundle.main.bundleIdentifier ?? "app")"

  private let defaults = UserDefaults(suiteName: group) ?? .standard

  func get(key: String) throws -> JSONValue {
    switch defaults.object(forKey: key) {
    case let text as String:
      return .string(text)
    case let number as NSNumber where CFGetTypeID(number) == CFBooleanGetTypeID():
      return .bool(number.boolValue)
    case let number as NSNumber:
      return .number(number.doubleValue)
    default:
      return .null
    }
  }

  func set(key: String, value: JSONValue) throws {
    switch value {
    case .string(let text):
      defaults.set(text, forKey: key)
    case .bool(let flag):
      defaults.set(flag, forKey: key)
    case .number(let number):
      if number.rounded() == number, abs(number) <= 9_007_199_254_740_991 {
        defaults.set(Int(number), forKey: key)
      } else {
        defaults.set(number, forKey: key)
      }
    default:
      return
    }
  }

  func delete(key: String) throws {
    defaults.removeObject(forKey: key)
  }

  func keys() throws -> [String] {
    defaults.persistentDomain(forName: Self.group).map { Array($0.keys).sorted() } ?? []
  }

  func reloadWidgets(kind: String) throws {
    if kind.isEmpty {
      WidgetCenter.shared.reloadAllTimelines()
    } else {
      WidgetCenter.shared.reloadTimelines(ofKind: kind)
    }
  }
}
