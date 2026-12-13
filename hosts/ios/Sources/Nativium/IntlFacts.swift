import Foundation
import NativiumEngine

enum IntlFacts {
  static func install(files: URL?) {
    if let files { SNIntlData.gapPack = files.appending(path: "intl/ios.gaps").path }
    guard SNIntlData.facts == nil else { return }
    SNIntlData.facts = { kind, identifier, request in
      data(kind, Locale(identifier: identifier), request)
    }
  }

  private static func data(_ kind: String, _ locale: Locale, _ request: [String: Any]) -> String? {
    switch kind {
    case "ListFormat": json(lists(locale))
    case "RelativeTimeFormat": json(relative(locale, samples(request["samples"])))
    case "NumberFormat": numbers(locale, request).flatMap(json)
    case "currency": currency(locale, request).flatMap(json)
    case "unit": unit(locale, request).flatMap(json)
    case "DisplayNames": names(locale, request)
    default: nil
    }
  }

  private static func json(_ value: Any) -> String? {
    guard value is String || value is NSNull || JSONSerialization.isValidJSONObject(value),
      let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
    else { return nil }
    return String(data: data, encoding: .utf8)
  }

  private static func samples(_ value: Any?) -> [(String, Double)] {
    guard let samples = value as? [String: Any] else { return [] }
    return samples.compactMap { key, value in (value as? NSNumber).map { (key, $0.doubleValue) } }
      .sorted { $0.0 < $1.0 }
  }

  private static func decimals(_ locale: Locale) -> NumberFormatter {
    let formatter = NumberFormatter()
    formatter.locale = locale
    formatter.numberStyle = .decimal
    return formatter
  }

  private static func text(_ formatter: NumberFormatter, _ value: Double) -> String {
    formatter.string(from: NSNumber(value: value)) ?? ""
  }

  private static func withNumber(_ text: String, _ number: String) -> String? {
    guard !number.isEmpty, let range = text.range(of: number) else { return nil }
    return text.replacingCharacters(in: range, with: "{0}")
  }

  private static func isDigit(_ character: Character) -> Bool {
    character.unicodeScalars.allSatisfy { $0.properties.generalCategory == .decimalNumber }
  }

  private static func sampled(_ text: String, _ number: String) -> String? {
    withNumber(text, number) ?? (text.contains(where: isDigit) ? nil : text)
  }

  private static func listPatterns(_ raw: ([String]) -> String) -> [String: String] {
    func format(_ items: [String]) -> String { raw(items).filter { $0 != "\u{2068}" && $0 != "\u{2069}" } }
    let three = format(["{0}", "{1}", "{2}"])
    let four = format(["{0}", "{1}", "{2}", "{3}"])
    guard let one = three.range(of: "{1}"), let two = three.range(of: "{2}"),
      let second = four.range(of: "{1}"), let third = four.range(of: "{2}")
    else { return [:] }
    return [
      "pair": format(["{0}", "{1}"]),
      "start": String(three[..<one.lowerBound]) + "{1}",
      "middle": "{0}" + four[second.upperBound..<third.lowerBound] + "{1}",
      "end": "{0}" + three[one.upperBound..<two.lowerBound] + "{1}" + three[two.upperBound...],
    ]
  }

  private static func lists(_ locale: Locale) -> [String: Any] {
    let types: [(String, ListFormatStyle<StringStyle, [String]>.ListType)] = [("conjunction", .and), ("disjunction", .or)]
    let widths: [(String, ListFormatStyle<StringStyle, [String]>.Width)] = [
      ("long", .standard), ("short", .short), ("narrow", .narrow),
    ]
    var out: [String: Any] = [:]
    for (type, listType) in types {
      var entry: [String: Any] = [:]
      for (width, size) in widths {
        entry[width] = listPatterns { $0.formatted(.list(type: listType, width: size).locale(locale)) }
      }
      out[type] = entry
    }
    var units: [String: Any] = [:]
    for (width, style) in durationStyles {
      let parts: [Calendar.Component] = [.day, .hour, .minute, .second]
      let formatter = durations(locale, style, parts)
      let patterns = listPatterns { items in
        let used = Array(parts.suffix(items.count))
        var components = DateComponents()
        for part in used { components.setValue(5, for: part) }
        guard var rest = formatter.string(from: components)?[...] else { return "" }
        var text = ""
        for (index, part) in used.enumerated() {
          var single = DateComponents()
          single.setValue(5, for: part)
          guard let item = formatter.string(from: single), let range = rest.range(of: item) else { return "" }
          text += rest[..<range.lowerBound] + items[index]
          rest = rest[range.upperBound...]
        }
        return text + rest
      }
      if patterns.values.allSatisfy({ $0.contains("{0}") && $0.contains("{1}") }) { units[width] = patterns }
    }
    if units.count == durationStyles.count { out["unit"] = units }
    return out
  }

  private static let durationStyles: [(String, DateComponentsFormatter.UnitsStyle)] = [
    ("long", .full), ("short", .short), ("narrow", .abbreviated),
  ]

  private static func durations(
    _ locale: Locale, _ style: DateComponentsFormatter.UnitsStyle, _ units: [Calendar.Component]
  ) -> DateComponentsFormatter {
    var calendar = Calendar(identifier: .gregorian)
    calendar.locale = locale
    let formatter = DateComponentsFormatter()
    formatter.calendar = calendar
    formatter.unitsStyle = style
    formatter.allowedUnits = NSCalendar.Unit(units.map(calendarUnit))
    formatter.zeroFormattingBehavior = .dropAll
    return formatter
  }

  private static let relativeUnits: [(String, Calendar.Component)] = [
    ("second", .second), ("minute", .minute), ("hour", .hour), ("day", .day),
    ("week", .weekOfMonth), ("month", .month), ("year", .year),
  ]

  private static func relative(_ locale: Locale, _ samples: [(String, Double)]) -> [String: Any] {
    let numbers = decimals(locale)
    let styles: [(String, RelativeDateTimeFormatter.UnitsStyle)] = [("", .full), ("-short", .short), ("-narrow", .abbreviated)]
    let integers = samples.filter { $0.1.rounded() == $0.1 }
    var out: [String: Any] = ["nu": locale.numberingSystem.identifier]
    for (suffix, style) in styles {
      let numeric = RelativeDateTimeFormatter()
      numeric.locale = locale
      numeric.unitsStyle = style
      numeric.dateTimeStyle = .numeric
      let named = RelativeDateTimeFormatter()
      named.locale = locale
      named.unitsStyle = style
      named.dateTimeStyle = .named
      for (name, component) in relativeUnits {
        func components(_ value: Int) -> DateComponents {
          var parts = DateComponents()
          parts.setValue(value, for: component)
          return parts
        }
        var future: [String: String] = [:]
        var past: [String: String] = [:]
        for (category, sample) in integers {
          let value = Int(sample)
          let number = text(numbers, sample)
          future[category] = sampled(numeric.localizedString(from: components(value)), number)
          if value != 0 { past[category] = sampled(numeric.localizedString(from: components(-value)), number) }
        }
        var entry: [String: Any] = ["future": future, "past": past]
        for offset in -2...2 {
          let word = named.localizedString(from: components(offset))
          if word != numeric.localizedString(from: components(offset)) { entry[String(offset)] = word }
        }
        out[name + suffix] = entry
      }
    }
    return out
  }

  private static func numberLocale(_ locale: Locale, _ nu: String?) -> Locale? {
    guard let nu, !nu.isEmpty else { return locale }
    guard Locale.NumberingSystem.availableNumberingSystems.contains(Locale.NumberingSystem(nu)) else { return nil }
    var components = Locale.Components(locale: locale)
    components.numberingSystem = Locale.NumberingSystem(nu)
    return Locale(components: components)
  }

  private static func compactPattern(_ text: String, _ digits: Int) -> String {
    text.components(separatedBy: "{0}").map { affix in
      affix.map { isDigit($0) || ".,#%\u{2030}\u{00A4}+-;".contains($0) ? "'\($0)'" : String($0) }.joined()
    }.joined(separator: String(repeating: "0", count: digits))
  }

  private static func compactPatterns(_ locale: Locale, _ request: [[String: Any]]) -> [String: Any] {
    let plain = decimals(locale)
    plain.usesGroupingSeparator = false
    let style = FloatingPointFormatStyle<Double>.number.notation(.compactName).locale(locale)
    var out: [String: Any] = [:]
    for power in 3...14 {
      let magnitude = pow(10.0, Double(power))
      let whole = style.format(magnitude)
      let digits = (1...4).reversed().first { count in
        let shown = text(plain, pow(10.0, Double(count - 1)))
        guard let range = whole.range(of: shown) else { return false }
        return !whole.replacingCharacters(in: range, with: "").contains(where: isDigit)
      }
      var forms: [String: String] = [:]
      if let digits, whole != text(decimals(locale), magnitude), whole != text(plain, magnitude) {
        let samples = request.indices.contains(digits - 1) ? IntlFacts.samples(request[digits - 1]) : []
        for (category, sample) in samples {
          let formatted = style.format(sample * pow(10.0, Double(power - digits + 1)))
          forms[category] = withNumber(formatted, text(plain, sample)).map { compactPattern($0, digits) }
        }
        if forms["other"] == nil {
          forms["other"] = withNumber(whole, text(plain, pow(10.0, Double(digits - 1)))).map { compactPattern($0, digits) }
        }
      } else {
        forms["other"] = "0"
      }
      out[String(Int64(magnitude))] = forms
    }
    return out
  }

  private static func trimmed(_ text: String) -> String {
    text.trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: "\u{200E}\u{200F}\u{061C}")))
  }

  private static func currencyName(
    _ locale: Locale, _ code: String, _ value: Double,
    _ presentation: CurrencyFormatStyleConfiguration.Presentation
  ) -> (String, String)? {
    let precision = NumberFormatStyleConfiguration.Precision.fractionLength(0...2)
    let formatted = FloatingPointFormatStyle<Double>.Currency(code: code, locale: locale)
      .presentation(presentation).precision(precision).format(value)
    let number = FloatingPointFormatStyle<Double>(locale: locale).precision(precision).format(value)
    guard let pattern = withNumber(formatted, number) else { return nil }
    let name = trimmed(pattern.replacingOccurrences(of: "{0}", with: ""))
    guard !name.isEmpty, let range = pattern.range(of: name) else { return nil }
    return (name, pattern.replacingCharacters(in: range, with: "{1}"))
  }

  private static func numbers(_ base: Locale, _ request: [String: Any]) -> [String: Any]? {
    guard let locale = numberLocale(base, request["nu"] as? String) else { return nil }
    let decimal = decimals(locale)
    func formatter(_ style: NumberFormatter.Style) -> NumberFormatter {
      let formatter = NumberFormatter()
      formatter.locale = locale
      formatter.numberStyle = style
      return formatter
    }
    let accounting = formatter(.currencyAccounting)
    let negative = accounting.negativeFormat ?? ""
    let positive = accounting.positiveFormat ?? ""
    var symbols: [String: Any] = [
      "decimal": decimal.decimalSeparator ?? ".",
      "group": decimal.groupingSeparator ?? ",",
      "list": ";",
      "percentSign": decimal.percentSymbol ?? "%",
      "plusSign": decimal.plusSign ?? "+",
      "minusSign": decimal.minusSign ?? "-",
      "exponential": decimal.exponentSymbol ?? "E",
      "perMille": decimal.perMillSymbol ?? "‰",
      "nan": decimal.notANumberSymbol ?? "NaN",
    ]
    symbols["infinity"] = decimal.positiveInfinitySymbol.filter { !"+\u{200E}\u{200F}\u{061C}".contains($0) && !$0.isWhitespace }
    func signed(_ pattern: String, _ formatter: NumberFormatter) -> String {
      let marks = pattern.prefix { "\u{200E}\u{200F}\u{061C}".contains($0) }
      guard !marks.isEmpty, !pattern.contains(";"),
        let negative = formatter.string(from: -1), !negative.hasPrefix(formatter.minusSign)
      else { return pattern }
      return pattern + ";" + marks + "-" + pattern.dropFirst(marks.count)
    }
    let percent = formatter(.percent)
    let currency = formatter(.currency)
    var out: [String: Any] = [
      "nu": locale.numberingSystem.identifier,
      "symbols": symbols,
      "decimal": signed(decimal.positiveFormat ?? "#,##0.###", decimal),
      "percent": signed(percent.positiveFormat ?? "#,##0%", percent),
      "currency": signed(currency.positiveFormat ?? "¤#,##0.00", currency),
      "accounting": signed(
        negative.isEmpty || negative == positive || negative == "-" + positive ? positive : positive + ";" + negative,
        accounting),
      "minimumGroupingDigits": text(decimal, 1000).allSatisfy(isDigit) && !text(decimal, 10000).allSatisfy(isDigit) ? 2 : 1,
      "short": compactPatterns(locale, request["compact"] as? [[String: Any]] ?? []),
    ]
    if let found = currencyName(locale, "EUR", 2, .fullName) { out["unitPattern"] = found.1 }
    return out
  }

  private static func currency(_ locale: Locale, _ request: [String: Any]) -> [String: Any]? {
    guard let code = request["code"] as? String, code.count == 3 else { return nil }
    var names: [String: String] = [:]
    for (category, sample) in samples(request["samples"]) {
      names[category] = currencyName(locale, code, sample, .fullName)?.0
    }
    var out: [String: Any] = ["symbol": currencyName(locale, code, 1, .standard)?.0 ?? code, "displayName": names]
    if let narrow = currencyName(locale, code, 1, .narrow)?.0 { out["narrow"] = narrow }
    return out
  }

  private static let units: [String: Dimension] = [
    "acre": UnitArea.acres, "hectare": UnitArea.hectares,
    "bit": UnitInformationStorage.bits, "byte": UnitInformationStorage.bytes,
    "kilobit": UnitInformationStorage.kilobits, "kilobyte": UnitInformationStorage.kilobytes,
    "megabit": UnitInformationStorage.megabits, "megabyte": UnitInformationStorage.megabytes,
    "gigabit": UnitInformationStorage.gigabits, "gigabyte": UnitInformationStorage.gigabytes,
    "terabit": UnitInformationStorage.terabits, "terabyte": UnitInformationStorage.terabytes,
    "petabyte": UnitInformationStorage.petabytes,
    "celsius": UnitTemperature.celsius, "fahrenheit": UnitTemperature.fahrenheit,
    "degree": UnitAngle.degrees,
    "centimeter": UnitLength.centimeters, "foot": UnitLength.feet, "inch": UnitLength.inches,
    "kilometer": UnitLength.kilometers, "meter": UnitLength.meters, "mile": UnitLength.miles,
    "mile-scandinavian": UnitLength.scandinavianMiles, "millimeter": UnitLength.millimeters, "yard": UnitLength.yards,
    "fluid-ounce": UnitVolume.fluidOunces, "gallon": UnitVolume.gallons, "liter": UnitVolume.liters,
    "milliliter": UnitVolume.milliliters,
    "gram": UnitMass.grams, "kilogram": UnitMass.kilograms, "ounce": UnitMass.ounces, "pound": UnitMass.pounds,
    "stone": UnitMass.stones,
    "hour": UnitDuration.hours, "minute": UnitDuration.minutes, "second": UnitDuration.seconds,
    "millisecond": UnitDuration.milliseconds, "microsecond": UnitDuration.microseconds,
    "nanosecond": UnitDuration.nanoseconds,
    "kilometer-per-hour": UnitSpeed.kilometersPerHour, "meter-per-second": UnitSpeed.metersPerSecond,
    "mile-per-hour": UnitSpeed.milesPerHour, "mile-per-gallon": UnitFuelEfficiency.milesPerGallon,
  ]

  private static func calendarUnit(_ component: Calendar.Component) -> NSCalendar.Unit {
    switch component {
    case .year: .year
    case .month: .month
    case .weekOfMonth: .weekOfMonth
    case .day: .day
    case .hour: .hour
    case .minute: .minute
    default: .second
    }
  }

  private static let calendarUnits: [String: Calendar.Component] = [
    "day": .day, "week": .weekOfMonth, "month": .month, "year": .year,
  ]

  private static func calendarUnit(_ locale: Locale, _ component: Calendar.Component, _ request: [String: Any]) -> [String: Any] {
    let numbers = decimals(locale)
    var out: [String: Any] = [:]
    for (width, style) in durationStyles {
      let formatter = durations(locale, style, [component])
      var forms: [String: String] = [:]
      for (category, sample) in samples(request["samples"]) where sample > 0 && sample.rounded() == sample {
        var components = DateComponents()
        components.setValue(Int(sample), for: component)
        if let text = formatter.string(from: components) { forms[category] = sampled(text, IntlFacts.text(numbers, sample)) }
      }
      out[width] = forms
    }
    return out
  }

  private static func unit(_ locale: Locale, _ request: [String: Any]) -> [String: Any]? {
    if let name = request["unit"] as? String, let component = calendarUnits[name] {
      return calendarUnit(locale, component, request)
    }
    guard let name = request["unit"] as? String, let unit = units[name] else { return nil }
    let numbers = decimals(locale)
    let widths: [(String, Formatter.UnitStyle)] = [("long", .long), ("short", .medium), ("narrow", .short)]
    var out: [String: Any] = [:]
    for (width, style) in widths {
      let formatter = MeasurementFormatter()
      formatter.locale = locale
      formatter.unitOptions = .providedUnit
      formatter.unitStyle = style
      formatter.numberFormatter = numbers
      var forms: [String: String] = [:]
      for (category, sample) in samples(request["samples"]) {
        forms[category] = sampled(formatter.string(from: Measurement(value: sample, unit: unit)), text(numbers, sample))
      }
      out[width] = forms
    }
    return out
  }

  private static let calendarKeys = ["gregory": "gregorian", "ethioaa": "ethiopic-amete-alem"]

  private static func names(_ locale: Locale, _ request: [String: Any]) -> String? {
    guard let type = request["type"] as? String else { return "{}" }
    let code = request["code"] as? String ?? ""
    let style = request["style"] as? String ?? "long"
    let names = locale as NSLocale
    let name: String?
    switch (type, style) {
    case ("currency", "short"):
      guard code.count == 3 else { return "null" }
      name = currencyName(locale, code, 1, .standard)?.0
    case ("currency", "narrow"):
      guard code.count == 3 else { return "null" }
      name = currencyName(locale, code, 1, .narrow)?.0
    case (_, "long") where type != "dateTimeField":
      switch type {
      case "language":
        name = code.contains("-")
          ? names.displayName(forKey: .identifier, value: code)
          : names.localizedString(forLanguageCode: code)
      case "region": name = names.localizedString(forCountryCode: code)
      case "script": name = names.displayName(forKey: .scriptCode, value: code)
      case "currency": name = names.localizedString(forCurrencyCode: code)
      case "calendar": name = names.displayName(forKey: .calendar, value: calendarKeys[code] ?? code)
      case "variant": name = names.displayName(forKey: .variantCode, value: code)
      default: name = nil
      }
    default: return ""
    }
    return json(name ?? NSNull())
  }

}
