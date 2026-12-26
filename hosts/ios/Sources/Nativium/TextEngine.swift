import CoreText
import NativiumCore
import UIKit

struct TextStyle: Hashable {
  var family: String
  var size: CGFloat
  var weight: UInt16
  var italic: Bool
  var letterSpacing: CGFloat
  var numeric: UInt8
  var features: String
  var language: String
  var presentation: String
  var caps: UInt8
  var capsSynthesis: Bool
  var adjust: String
  var synthesis: UInt8
  var shaping: String

  init(family: String, size: CGFloat, weight: UInt16, italic: Bool) {
    self.family = family
    self.size = size
    self.weight = weight
    self.italic = italic
    letterSpacing = 0
    numeric = 0
    features = ""
    language = ""
    presentation = ""
    caps = 0
    capsSynthesis = true
    adjust = ""
    synthesis = 0
    shaping = ""
  }

  init(_ font: SnFont) {
    family = String(font.family)
    size = CGFloat(font.size)
    weight = font.weight
    italic = font.italic
    letterSpacing = CGFloat(font.letter_spacing)
    numeric = font.numeric
    features = String(font.features)
    language = features.split(separator: ",").first { $0.hasPrefix("#") }.map { String($0.dropFirst()) } ?? ""
    presentation = features.split(separator: ",").first { $0.hasPrefix("%") }.map { String($0.dropFirst()) } ?? ""
    let directive = features.split(separator: ",").first { $0.hasPrefix("^") }
    caps = directive.flatMap { UInt8($0.dropFirst().filter(\.isNumber)) } ?? 0
    capsSynthesis = directive?.hasSuffix("!") != true
    adjust = features.split(separator: ",").first { $0.hasPrefix("@") }.map { String($0.dropFirst()) } ?? ""
    synthesis = features.split(separator: ",").first { $0.hasPrefix("~") }.flatMap { UInt8($0.dropFirst()) } ?? 0
    shaping = features.split(separator: ",").first { $0.hasPrefix("&") }.map { String($0.dropFirst()) } ?? ""
  }
}

private struct CapsRun {
  var upper: Bool
  var lower: Bool
  var synthetic: Bool
  var caps: UInt8
}

private struct Substitute: Hashable {
  var font: String
  var size: CGFloat
  var weight: UInt16
  var language: String
  var scalar: UInt32
}

private struct WebKey: Hashable {
  var face: ObjectIdentifier
  var style: TextStyle
}

final class TextEngine {
  var want: (WebFace) -> Void = { _ in }
  var scale: CGFloat = 1
  var thread = Thread.main
  var contentSize = UIContentSizeCategory.large {
    didSet {
      guard contentSize != oldValue else { return }
      fonts.removeAll()
      bolds.removeAll()
      fallbacks.removeAll()
    }
  }
  private var fonts: Dictionary<TextStyle, CTFont> = [:]
  private var webFonts: Dictionary<WebKey, CTFont> = [:]
  private var faces: Dictionary<String, Array<WebFace>> = [:]
  private var substitutes: Dictionary<Substitute, CTFont?> = [:]
  private var stubs: Dictionary<String, Bool> = [:]
  private var capsSupport: Dictionary<String, UInt8> = [:]
  private var bolds: Dictionary<TextStyle, Bool> = [:]
  private var fallbacks: Dictionary<TextStyle, Dictionary<String, CTFont>> = [:]
  private var familyLists: Dictionary<String, Array<String>> = [:]
  private(set) var all: Array<WebFace> = []
  private(set) var generation = 0

  func show(_ list: Array<WebFace>) {
    var previous: Dictionary<String, WebFace> = [:]
    for face in all { previous[face.identity] = face }
    all = list.enumerated().map { index, face in
      let kept = previous[face.identity] ?? face
      kept.index = index
      return kept
    }
    faces = Dictionary(grouping: all, by: \.family)
    reset()
  }

  func reset() {
    fonts = [:]
    bolds = [:]
    webFonts = [:]
    substitutes = [:]
    fallbacks = [:]
    generation += 1
  }

  func measure(_ text: SnStr, _ font: SnFont) -> SnMeasured {
    let style = TextStyle(font)
    let resolved = self.font(for: style)
    let (rawAscent, rawDescent, rawGap) = metrics(resolved)
    let ascent = rawAscent / scale
    let descent = rawDescent / scale
    let string = String(text)
    let built = string.isEmpty ? nil : line(string, style: style)
    let width = built.map { CTLineGetTypographicBounds($0, nil, nil, nil) } ?? 0
    let xHeight = CTFontGetXHeight(resolved)
    let isVertical = style.features.split(separator: ",").contains("vert=1")
    return SnMeasured(
      width: Float(width), ascent: Float(ascent), descent: Float(descent),
      line_height: Float(max(ascent + descent + rawGap / scale, contentHeight(resolved))),
      x_height: Float(xHeight),
      avg_char_width: Float(string.isEmpty ? averageWidth(resolved, fallback: xHeight) : 0),
      max_char_width: Float((CTFontGetAscent(resolved) * scale).rounded() / scale),
      vertical: Float(isVertical ? built.map { verticalAdvance($0, fallback: resolved) } ?? 0 : 0),
      float_ascent: Float(CTFontGetAscent(resolved) + (rawAscent - (CTFontGetAscent(resolved) * scale).rounded()) / scale), underline_position: Float(-CTFontGetUnderlinePosition(resolved)),
      underline_thickness: Float(CTFontGetUnderlineThickness(resolved)), cap_height: Float(CTFontGetCapHeight(resolved)),
      used: built.map { used(fonts($0, fallback: resolved)) } ?? (0, 0),
      typo: typo(built.map { fonts($0, fallback: resolved) } ?? [resolved]))
  }

  func carets(_ text: SnStr, _ font: SnFont, _ rtl: Bool, _ out: UnsafeMutableBufferPointer<Float>) {
    let string = String(text)
    let style = TextStyle(font)
    let shaped = attributed(string, style: style)
    let built = CTLineCreateWithAttributedString(shaped)
    let width = CTLineGetTypographicBounds(built, nil, nil, nil)
    let units = Array(string.utf16)
    for index in 0..<min(out.count, units.count + 1) {
      if shaped.length == units.count {
        let x = CTLineGetOffsetForStringIndex(built, index, nil)
        out[index] = Float(rtl ? width - x : x)
      } else if index > 0 {
        let prefix = String(decoding: units[0..<index], as: UTF16.self)
        out[index] = Float(CTLineGetTypographicBounds(line(prefix, style: style), nil, nil, nil))
      }
    }
  }

  private static let adjustedFamilies: Set<String> = ["times", "helvetica", "courier"]

  private func metrics(_ font: CTFont) -> (CGFloat, CGFloat, CGFloat) {
    var ascent = CTFontGetAscent(font)
    let descent = CTFontGetDescent(font)
    if Self.adjustedFamilies.contains((CTFontCopyFamilyName(font) as String).lowercased()),
      CTFontCopyAttribute(font, kCTFontURLAttribute) != nil
    {
      ascent += ((ascent + descent) * 0.15).rounded()
    }
    return (ascent.rounded() * scale, descent.rounded() * scale, CTFontGetLeading(font).rounded() * scale)
  }

  private func contentHeight(_ font: CTFont) -> CGFloat {
    guard CTFontGetLeading(font) < 0 else { return 0 }
    return ((CTFontGetAscent(font) + CTFontGetDescent(font)) * 64).rounded(.down) / 64
  }

  private func fonts(_ line: CTLine, fallback: CTFont) -> Array<CTFont> {
    var seen: Array<CTFont> = []
    for run in CTLineGetGlyphRuns(line) as? Array<CTRun> ?? [] {
      let attributes = CTRunGetAttributes(run) as NSDictionary
      let font = attributes[kCTFontAttributeName as String].map { $0 as! CTFont } ?? fallback
      if !seen.contains(where: { CFEqual($0, font) }) { seen.append(font) }
    }
    return seen
  }

  private func used(_ fonts: Array<CTFont>) -> (Float, Float) {
    var above: CGFloat = 0
    var below: CGFloat = 0
    for font in fonts {
      let (ascent, descent, gap) = metrics(font)
      let top = ascent + (gap / 2).rounded(.down)
      above = max(above, top / scale)
      below = max(below, (ascent + descent + gap - top) / scale)
    }
    return (Float(above), Float(below))
  }

  private func typo(_ fonts: Array<CTFont>) -> (Float, Float) {
    var above: CGFloat = 0
    var below: CGFloat = 0
    for font in fonts {
      let size = CTFontGetSize(font)
      var ratio = CTFontGetAscent(font) / max(CTFontGetAscent(font) + CTFontGetDescent(font), .leastNonzeroMagnitude)
      if let table = CTFontCopyTable(font, CTFontTableTag(kCTFontTableOS2), []) as Data?, table.count >= 72 {
        let ascender = CGFloat(Int16(bitPattern: UInt16(table[68]) << 8 | UInt16(table[69])))
        let descender = -CGFloat(Int16(bitPattern: UInt16(table[70]) << 8 | UInt16(table[71])))
        if ascender > 0, descender >= 0 { ratio = ascender / (ascender + descender) }
      }
      let em = (size * scale * 64).rounded() / 64
      let ascent = (ratio * size * scale * 64).rounded() / 64
      above = max(above, ascent / scale)
      below = max(below, (em - ascent) / scale)
    }
    return (Float(above), Float(below))
  }

  func verticalAdvance(_ text: String, style: TextStyle) -> CGFloat {
    var vertical = style
    if !vertical.features.split(separator: ",").contains("vert=1") {
      vertical.features = vertical.features.isEmpty ? "vert=1" : vertical.features + ",vert=1"
    }
    return verticalAdvance(line(text, style: vertical), fallback: font(for: vertical))
  }

  private func verticalAdvance(_ line: CTLine, fallback: CTFont) -> CGFloat {
    var total: CGFloat = 0
    for run in CTLineGetGlyphRuns(line) as? Array<CTRun> ?? [] {
      let attributes = CTRunGetAttributes(run) as NSDictionary
      let font = attributes[kCTFontAttributeName as String].map { $0 as! CTFont } ?? fallback
      let count = CTRunGetGlyphCount(run)
      var glyphs = Array(repeating: CGGlyph(0), count: count)
      CTRunGetGlyphs(run, CFRange(location: 0, length: count), &glyphs)
      total += CTFontGetAdvancesForGlyphs(font, .vertical, &glyphs, nil, count)
    }
    return total
  }

  private func averageWidth(_ font: CTFont, fallback: CGFloat) -> CGFloat {
    if (CTFontCopyPostScriptName(font) as String).hasPrefix(".") { return 0 }
    guard let table = CTFontCopyTable(font, CTFontTableTag(kCTFontTableOS2), []) as Data?, table.count >= 4 else {
      return advance(font, of: 0x78) ?? fallback
    }
    let units = CGFloat(Int16(bitPattern: UInt16(table[2]) << 8 | UInt16(table[3])))
    return units * CTFontGetSize(font) / CGFloat(CTFontGetUnitsPerEm(font))
  }

  private func advance(_ font: CTFont, of unit: UniChar, _ orientation: CTFontOrientation = .horizontal) -> CGFloat? {
    var character = unit
    var glyph = CGGlyph(0)
    guard CTFontGetGlyphsForCharacters(font, &character, &glyph, 1), glyph != 0 else { return nil }
    return CTFontGetAdvancesForGlyphs(font, orientation, &glyph, nil, 1)
  }

  private func settled(_ style: TextStyle) -> TextStyle {
    guard !style.adjust.isEmpty else { return style }
    var plain = style
    plain.adjust = ""
    let parts = style.adjust.split(separator: ":")
    guard parts.count == 2, let metric = Int(parts[0]), let number = Double(parts[1]) else { return plain }
    let font = font(for: plain)
    let size = CTFontGetSize(font)
    guard size > 0 else { return plain }
    let measure: CGFloat =
      switch metric {
      case 0: CTFontGetXHeight(font)
      case 1: CTFontGetCapHeight(font)
      case 2: advance(font, of: 0x30) ?? size / 2
      case 3: advance(font, of: 0x6C34) ?? size
      default: advance(font, of: 0x6C34, .vertical) ?? size
      }
    if measure > 0 { plain.size = style.size * CGFloat(number) * size / measure }
    return plain
  }

  private func support(_ font: CTFont) -> UInt8 {
    let name = CTFontCopyPostScriptName(font) as String
    if let known = capsSupport[name] { return known }
    var bits: UInt8 = 0
    let tags = ["smcp", "c2sc", "pcap", "c2pc", "unic", "titl"]
    if let table = CTFontCopyTable(font, CTFontTableTag(kCTFontTableGSUB), []) as Data?, table.count >= 10 {
      let bytes = Array(table)
      let u16 = { (at: Int) in at + 1 < bytes.count ? Int(bytes[at]) << 8 | Int(bytes[at + 1]) : 0 }
      let list = u16(6)
      for index in 0..<u16(list) {
        let at = list + 2 + index * 6
        guard at + 4 <= bytes.count else { break }
        if let found = tags.firstIndex(of: String(decoding: bytes[at..<at + 4], as: UTF8.self)) { bits |= 1 << found }
      }
    } else {
      for feature in CTFontCopyFeatures(font) as? Array<Dictionary<String, Any>> ?? [] {
        let type = feature[kCTFontFeatureTypeIdentifierKey as String] as? Int
        let selectors = feature[kCTFontFeatureTypeSelectorsKey as String] as? Array<Dictionary<String, Any>> ?? []
        guard selectors.contains(where: { $0[kCTFontFeatureSelectorIdentifierKey as String] as? Int == 1 }) else { continue }
        if type == 37 { bits |= 1 }
        if type == 38 { bits |= 2 }
      }
    }
    capsSupport[name] = bits
    return bits
  }

  private static func plan(_ caps: UInt8, _ allowed: Bool, _ support: UInt8) -> (CapsRun, CapsRun)? {
    let has = { (bits: UInt8) in support & bits == bits }
    let full: Bool
    let fallback: Bool
    let lowerTo: Bool
    let upperTo: Bool
    switch caps {
    case 1: (full, fallback, lowerTo, upperTo) = (has(1), false, true, false)
    case 2: (full, fallback, lowerTo, upperTo) = (has(3), false, true, true)
    case 3: (full, fallback, lowerTo, upperTo) = (has(4), has(1), true, false)
    case 4: (full, fallback, lowerTo, upperTo) = (has(12), has(3), true, true)
    case 5: (full, fallback, lowerTo, upperTo) = (has(16), has(1), false, true)
    default: return nil
    }
    if full { return nil }
    let run = { (same: Bool) in
      CapsRun(
        upper: allowed && !same && !fallback && lowerTo, lower: allowed && same && fallback && caps == 5,
        synthetic: allowed && !fallback && (same ? upperTo : lowerTo),
        caps: !fallback ? 0 : caps == 4 ? 2 : caps == 3 || (caps == 5 && same) ? 1 : 0)
    }
    return (run(false), run(true))
  }

  private func synthesizeCaps(_ string: NSMutableAttributedString, style: TextStyle) -> Array<(Int, Int)> {
    let primary = font(for: style)
    var spans: Array<(NSRange, CTFont)> = []
    string.enumerateAttribute(.font, in: NSRange(location: 0, length: string.length)) { value, range, _ in
      spans.append((range, value.map { $0 as! CTFont } ?? primary))
    }
    let locale = Locale(identifier: style.language)
    var insertions: Array<(Int, Int)> = []
    for (span, face) in spans.reversed() {
      guard let plan = Self.plan(style.caps, style.capsSynthesis, support(face)) else { continue }
      var runs: Array<(NSRange, Bool)> = []
      var offset = span.location
      var same: Bool?
      for scalar in (string.string as NSString).substring(with: span).unicodeScalars {
        if scalar.properties.canonicalCombiningClass == .notReordered || same == nil {
          same = !scalar.properties.changesWhenUppercased
        }
        let length = scalar.utf16.count
        if let last = runs.last, last.1 == same {
          runs[runs.count - 1].0.length += length
        } else {
          runs.append((NSRange(location: offset, length: length), same ?? true))
        }
        offset += length
      }
      for (range, same) in runs.reversed() {
        let run = same ? plan.1 : plan.0
        var derived = style
        derived.caps = run.caps
        derived.capsSynthesis = false
        if run.synthetic { derived.size = (style.size * scale * 0.7).rounded() / scale }
        string.addAttribute(.font, value: face == primary ? font(for: derived) : derive(face, derived), range: range)
        guard run.upper || run.lower else { continue }
        let part = (string.string as NSString).substring(with: range)
        let whole = run.upper ? part.uppercased(with: locale) : part.lowercased(with: locale)
        if whole.utf16.count == range.length {
          string.replaceCharacters(in: range, with: whole)
          continue
        }
        var mapped = ""
        var at = range.location
        for scalar in part.unicodeScalars {
          let one = String(scalar)
          let changed = run.upper ? one.uppercased(with: locale) : one.lowercased(with: locale)
          at += one.utf16.count
          if changed.utf16.count != one.utf16.count { insertions.append((at, changed.utf16.count - one.utf16.count)) }
          mapped += changed
        }
        string.replaceCharacters(in: range, with: mapped)
      }
    }
    return insertions
  }

  private func derive(_ face: CTFont, _ style: TextStyle) -> CTFont {
    var matrix = CTFontGetMatrix(face)
    let descriptor = UIFontDescriptor(fontAttributes: [.featureSettings: Self.features(style, family: "")])
    return CTFontCreateCopyWithAttributes(face, style.size, &matrix, descriptor as CTFontDescriptor)
  }

  func line(_ text: String, style: TextStyle, wordSpacing: CGFloat = 0, rtl: Bool = false) -> CTLine {
    CTLineCreateWithAttributedString(attributed(text, style: style, wordSpacing: wordSpacing, rtl: rtl))
  }

  func attributed(
    _ text: String, style raw: TextStyle, wordSpacing: CGFloat = 0, rtl: Bool = false, gaps: Array<(Int, CGFloat)> = []
  ) -> NSAttributedString {
    let style = settled(raw)
    var attributes: Dictionary<NSAttributedString.Key, Any> = [
      .font: font(for: style),
      NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String): true,
    ]
    if style.letterSpacing != 0 { attributes[.kern] = style.letterSpacing }
    let language = style.shaping.isEmpty ? style.language : style.shaping
    if !language.isEmpty { attributes[NSAttributedString.Key(kCTLanguageAttributeName as String)] = language }
    if emboldens(style) {
      let device = style.size * scale
      let ratio = device <= 9 ? 1.0 / 24 : device >= 36 ? 1.0 / 32 : 1.0 / 24 + (device - 9) / 27 * (1.0 / 32 - 1.0 / 24)
      attributes[NSAttributedString.Key(kCTStrokeWidthAttributeName as String)] = -ratio * 100
    }
    let presented = textPresentation(text, style.presentation)
    let string = NSMutableAttributedString(
      string: rtl ? "\u{202E}\(presented)\u{202C}" : presented, attributes: attributes)
    if !faces.isEmpty { fallBack(string, style: style) }
    let insertions = style.caps != 0 && style.caps != 6 ? synthesizeCaps(string, style: style) : []
    if presented.utf8.contains(where: { $0 >= 0x80 }) { repair(string, style: style) }
    if wordSpacing != 0 {
      let characters = string.string as NSString
      for index in 0..<characters.length {
        let unit = characters.character(at: index)
        guard unit == 0x20 || unit == 0xA0 else { continue }
        string.addAttribute(.kern, value: style.letterSpacing + wordSpacing, range: NSRange(location: index, length: 1))
      }
    }
    if !gaps.isEmpty, presented.utf16.count == text.utf16.count {
      let characters = string.string as NSString
      let shift = rtl ? 1 : 0
      for (offset, gap) in gaps where offset > 0 {
        var at = offset + shift
        for (end, extra) in insertions where end <= offset + shift { at += extra }
        guard at <= characters.length else { continue }
        let range = characters.rangeOfComposedCharacterSequence(at: at - 1)
        string.addAttribute(.kern, value: style.letterSpacing + gap, range: range)
      }
    }
    return string
  }

  private func textPresentation(_ text: String, _ presentation: String) -> String {
    let forced = presentation == "text"
    let selector: Unicode.Scalar = presentation == "emoji" ? "\u{FE0F}" : "\u{FE0E}"
    let wants = { (scalar: Unicode.Scalar) in
      scalar.properties.isEmoji && !scalar.isASCII && (forced || !scalar.properties.isEmojiPresentation)
    }
    guard text.unicodeScalars.contains(where: wants) else { return text }
    var scalars = String.UnicodeScalarView()
    let source = Array(text.unicodeScalars)
    for (index, scalar) in source.enumerated() {
      scalars.append(scalar)
      let next = index + 1 < source.count ? source[index + 1].value : 0
      let previous = index > 0 ? source[index - 1].value : 0
      if wants(scalar), previous != 0x200D, next != 0xFE0E, next != 0xFE0F, next != 0x20E3,
        !(0x1F3FB...0x1F3FF).contains(next), next != 0x200D
      {
        scalars.append(selector)
      }
    }
    return String(scalars)
  }

  func font(for style: TextStyle) -> CTFont {
    if !style.adjust.isEmpty { return font(for: settled(style)) }
    var key = style
    key.letterSpacing = 0
    if let font = fonts[key] { return font }
    let font = resolve(key)
    fonts[key] = font
    return font
  }

  private func emboldens(_ style: TextStyle) -> Bool {
    guard style.weight >= 600, style.synthesis & 1 == 0 else { return false }
    var key = style
    key.letterSpacing = 0
    if let known = bolds[key] { return known }
    let font = font(for: style)
    let traits = CTFontCopyTraits(font) as NSDictionary
    let name = CTFontCopyPostScriptName(font) as String
    let face = all.first { face in face.descriptor.flatMap { CTFontDescriptorCopyAttribute($0, kCTFontNameAttribute) as? String } == name }
    let light = face.map { $0.weight.upperBound < 600 } ?? (((traits[kCTFontWeightTrait] as? NSNumber)?.doubleValue ?? 0) < 0.3)
    bolds[key] = light
    return light
  }

  private static func oblique(_ font: CTFont) -> CTFont {
    var matrix = CGAffineTransform(a: 1, b: 0, c: 0.25, d: 1, tx: 0, ty: 0)
    return CTFontCreateCopyWithAttributes(font, 0, &matrix, nil)
  }

  private static let quoted = CharacterSet.whitespaces.union(CharacterSet(charactersIn: "\"'"))

  private func families(_ style: TextStyle) -> Array<String> {
    if let known = familyLists[style.family] { return known }
    let names = style.family.split(separator: ",").map { $0.trimmingCharacters(in: Self.quoted).lowercased() }
    familyLists[style.family] = names
    return names
  }

  private func segment(_ family: String, _ style: TextStyle) -> Array<WebFace>? {
    guard let candidates = faces[family], !candidates.isEmpty else { return nil }
    let usable = candidates.filter { !$0.isFailed }
    let stretch = Self.axes(style).first { $0.tag == Self.wdth }?.value ?? 100
    let ranked = usable.map { ($0, $0.rank(weight: CGFloat(style.weight), italic: style.italic, stretch: stretch)) }
    guard let best = ranked.min(by: { $0.1 < $1.1 })?.0 else { return [] }
    return usable.filter { $0.weight == best.weight && $0.stretch == best.stretch && $0.style == best.style }.reversed()
  }

  private func webFont(_ face: WebFace, _ style: TextStyle) -> CTFont? {
    guard let descriptor = face.descriptor(palette: Self.palette(style, family: face.family)) else {
      want(face)
      return nil
    }
    var key = style
    key.letterSpacing = 0
    let cacheKey = WebKey(face: ObjectIdentifier(face), style: key)
    if let font = webFonts[cacheKey] { return font }
    let weight = min(max(CGFloat(style.weight), face.weight.lowerBound), face.weight.upperBound)
    let wght: UInt32 = 0x7767_6874
    var varied = CTFontDescriptorCreateCopyWithVariation(descriptor, wght as CFNumber, weight)
    for axis in Self.axes(style) {
      let value = axis.tag == Self.wdth ? min(max(axis.value, face.stretch.lowerBound), face.stretch.upperBound) : axis.value
      varied = CTFontDescriptorCreateCopyWithVariation(varied, axis.tag as CFNumber, value)
    }
    let features = Self.features(style, family: face.family)
    if !features.isEmpty {
      varied = (varied as UIFontDescriptor).addingAttributes([.featureSettings: features]) as CTFontDescriptor
    }
    let upright = CTFontCreateWithFontDescriptor(Self.optical(varied as UIFontDescriptor, style) as CTFontDescriptor, style.size, nil)
    let font = style.italic && face.style == 0 && style.synthesis & 2 == 0 ? Self.oblique(upright) : upright
    webFonts[cacheKey] = font
    return font
  }

  private func web(_ family: String, _ style: TextStyle, covering scalar: UInt32, text: String? = nil) -> CTFont? {
    for face in segment(family, style) ?? [] where face.covers(scalar) {
      guard let font = webFont(face, style) else { continue }
      guard let text else { return font }
      let units = Array(text.utf16)
      var glyphs = Array(repeating: CGGlyph(0), count: units.count)
      if CTFontGetGlyphsForCharacters(font, units, &glyphs, units.count) { return font }
    }
    return nil
  }

  private func fallBack(_ string: NSMutableAttributedString, style: TextStyle) {
    let names = families(style)
    guard names.contains(where: { faces[$0] != nil }) else { return }
    let primary = font(for: style)
    var key = style
    key.letterSpacing = 0
    var installed: Dictionary<String, CTFont?> = [:]
    var known = fallbacks.removeValue(forKey: key) ?? [:]
    defer { fallbacks[key] = known }
    let text = string.string as NSString
    text.enumerateSubstrings(in: NSRange(location: 0, length: text.length), options: .byComposedCharacterSequences) {
      cluster, range, _, _ in
      guard let cluster, let scalar = cluster.unicodeScalars.first?.value else { return }
      if let font = known[cluster] {
        if font != primary { string.addAttribute(.font, value: font, range: range) }
        return
      }
      var chosen: CTFont?
      for name in names {
        if self.faces[name] != nil {
          if let font = self.web(name, style, covering: scalar, text: cluster) {
            chosen = font
            break
          }
        } else {
          let found =
            installed[name]
            ?? self.system(name, style).map { UIFont(descriptor: Self.varied($0, style), size: style.size) as CTFont }
          installed[name] = found
          if let found {
            chosen = found
            break
          }
        }
      }
      let font = chosen ?? UIFont(descriptor: Self.times(Self.weight(style.weight)), size: style.size) as CTFont
      known[cluster] = font
      if font != primary { string.addAttribute(.font, value: font, range: range) }
    }
  }

  private func repair(_ string: NSMutableAttributedString, style: TextStyle) {
    let text = string.string as NSString
    var missing: Array<NSRange> = []
    for run in CTLineGetGlyphRuns(CTLineCreateWithAttributedString(string)) as? Array<CTRun> ?? [] {
      let count = CTRunGetGlyphCount(run)
      var glyphs = Array(repeating: CGGlyph(0), count: count)
      var indices = Array(repeating: CFIndex(0), count: count)
      CTRunGetGlyphs(run, CFRange(location: 0, length: count), &glyphs)
      CTRunGetStringIndices(run, CFRange(location: 0, length: count), &indices)
      let font = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName as String].map { $0 as! CTFont }
      let stub = font.map(isStub) ?? false
      for (glyph, index) in zip(glyphs, indices) where glyph == 0 || stub {
        let range = text.rangeOfComposedCharacterSequence(at: index)
        if missing.last != range { missing.append(range) }
      }
    }
    for range in missing {
      let cluster = text.substring(with: range)
      guard let scalar = cluster.unicodeScalars.first, !Self.invisible(scalar) else { continue }
      let primary = string.attribute(.font, at: range.location, effectiveRange: nil).map { $0 as! CTFont } ?? font(for: style)
      let key = Substitute(font: CTFontCopyPostScriptName(primary) as String, size: style.size, weight: style.weight, language: style.language, scalar: scalar.value)
      let found = substitutes[key] ?? substitute(cluster, primary, style)
      substitutes[key] = found
      if let found { string.addAttribute(.font, value: found, range: range) }
    }
  }

  private static func invisible(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.properties.generalCategory {
    case .control, .format, .spaceSeparator, .lineSeparator, .paragraphSeparator: true
    default: scalar.properties.isDefaultIgnorableCodePoint
    }
  }

  private func substitute(_ cluster: String, _ primary: CTFont, _ style: TextStyle) -> CTFont? {
    let languages = style.language.isEmpty ? Locale.preferredLanguages : [style.language]
    let units = Array(cluster.utf16)
    let covers = { (font: CTFont) -> Bool in
      var glyphs = Array(repeating: CGGlyph(0), count: units.count)
      return CTFontGetGlyphsForCharacters(font, units, &glyphs, units.count) && !glyphs.contains(0) && !self.isStub(font)
    }
    let cascade = CTFontCopyDefaultCascadeListForLanguages(primary, languages as CFArray) as? Array<CTFontDescriptor> ?? []
    for descriptor in cascade {
      let font = CTFontCreateWithFontDescriptor(descriptor, style.size, nil)
      if covers(font) { return font }
    }
    let weight = Self.weight(style.weight)
    for family in languages.compactMap(Self.hanFamily) + Self.hanFamilies {
      let descriptor = UIFontDescriptor(fontAttributes: [.family: family, .traits: [UIFontDescriptor.TraitKey.weight: weight]])
      let font = CTFontCreateWithFontDescriptor(descriptor as CTFontDescriptor, style.size, nil)
      if covers(font) { return font }
    }
    return nil
  }

  private func isStub(_ font: CTFont) -> Bool {
    let name = CTFontCopyPostScriptName(font) as String
    if let known = stubs[name] { return known }
    let graphics = CTFontCopyGraphicsFont(font, nil)
    let stub = (0..<min(CTFontGetGlyphCount(font), 8)).contains {
      (graphics.name(for: CGGlyph($0)) as String?)?.hasPrefix("lastresort") == true
    }
    stubs[name] = stub
    return stub
  }

  static let installedFamilies = Dictionary(
    UIFont.familyNames.map { ($0.lowercased(), $0) }, uniquingKeysWith: { first, _ in first })
  private static let hanFamilies = ["PingFang SC", "Hiragino Sans", "Apple SD Gothic Neo", "PingFang TC", "PingFang HK"]

  private static func hanFamily(_ language: String) -> String? {
    let parts = language.lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" })
    switch parts.first {
    case "ja": return "Hiragino Sans"
    case "ko": return "Apple SD Gothic Neo"
    case "zh":
      if parts.contains("hant") || parts.contains("tw") { return "PingFang TC" }
      if parts.contains("hk") || parts.contains("mo") { return "PingFang HK" }
      return "PingFang SC"
    default: return nil
    }
  }

  private static let textStyles = Dictionary(
    uniqueKeysWithValues: [
      "Headline", "Body", "Subhead", "Footnote", "Caption1", "Caption2", "ShortHeadline", "ShortBody", "ShortSubhead",
      "ShortFootnote", "ShortCaption1", "TallBody", "Title0", "Title1", "Title2", "Title3", "Title4",
    ].map { ("uictfonttextstyle\($0.lowercased())", "UICTFontTextStyle\($0)") })

  private static func named(_ family: String, _ weight: UIFont.Weight) -> UIFontDescriptor {
    UIFontDescriptor(fontAttributes: [
      .family: family,
      .traits: [UIFontDescriptor.TraitKey.weight: weight],
    ])
  }

  private static func times(_ weight: UIFont.Weight) -> UIFontDescriptor {
    named("Times New Roman", weight)
  }

  private func system(_ family: String, _ style: TextStyle) -> UIFontDescriptor? {
    let weight = Self.weight(style.weight)
    switch family {
    case "system-ui", "-apple-system", "blinkmacsystemfont", "ui-sans-serif":
      return UIFont.systemFont(ofSize: style.size, weight: weight).fontDescriptor
    case "sans-serif":
      return Self.named("Helvetica", weight)
    case "serif", "times", "times new roman":
      return Self.times(weight)
    case "monospace":
      return Self.named("Courier", weight)
    case "cursive":
      return Self.named("Snell Roundhand", weight)
    case "fantasy":
      return Self.named("Papyrus", weight)
    case "ui-serif":
      return UIFont.systemFont(ofSize: style.size, weight: weight).fontDescriptor.withDesign(.serif)
    case "ui-monospace":
      return UIFont.monospacedSystemFont(ofSize: style.size, weight: weight).fontDescriptor
    case "ui-rounded":
      return UIFont.systemFont(ofSize: style.size, weight: weight).fontDescriptor.withDesign(.rounded)
    case _ where Self.textStyles[family] != nil:
      let traits = UITraitCollection(preferredContentSizeCategory: contentSize)
      let descriptor = UIFontDescriptor.preferredFontDescriptor(
        withTextStyle: UIFont.TextStyle(rawValue: Self.textStyles[family] ?? ""), compatibleWith: traits)
      guard style.weight >= 550 else { return descriptor }
      return descriptor.withSymbolicTraits(descriptor.symbolicTraits.union(.traitBold)) ?? descriptor
    default:
      guard let installed = Self.installedFamilies[family] else { return nil }
      return UIFontDescriptor(fontAttributes: [
        .family: installed,
        .traits: [UIFontDescriptor.TraitKey.weight: weight],
      ])
    }
  }

  private func resolve(_ style: TextStyle) -> CTFont {
    var descriptor: UIFontDescriptor?
    var matched = ""
    for family in families(style) {
      if faces[family] != nil {
        if let font = web(family, style, covering: 0x20) { return font }
        continue
      }
      descriptor = system(family, style)
      if descriptor != nil {
        matched = family
        break
      }
    }
    var resolved = descriptor ?? Self.times(Self.weight(style.weight))
    var slanted = false
    if style.italic {
      if let italic = resolved.withSymbolicTraits(resolved.symbolicTraits.union(.traitItalic)) {
        resolved = italic
      } else {
        slanted = style.synthesis & 2 == 0
      }
    }
    let features = Self.features(style, family: matched)
    if !features.isEmpty {
      resolved = resolved.addingAttributes([.featureSettings: features])
    }
    let font = UIFont(descriptor: Self.varied(resolved, style), size: style.size) as CTFont
    return slanted ? Self.oblique(font) : font
  }

  private static func palette(_ style: TextStyle, family: String) -> String {
    let entries = style.features.split(separator: ",")
    guard let entry = entries.first(where: { $0.hasPrefix("*\(family):") }) ?? entries.first(where: { $0.hasPrefix("*:") }),
      let colon = entry.firstIndex(of: ":")
    else { return "" }
    return String(entry[entry.index(after: colon)...])
  }

  private static let wdth: UInt32 = 0x7764_7468

  private static func axes(_ style: TextStyle) -> Array<(tag: UInt32, value: CGFloat)> {
    var axes: Array<(tag: UInt32, value: CGFloat)> = []
    for setting in style.features.split(separator: ",") {
      let parts = setting.split(separator: ":")
      guard parts.count == 2, parts[0].utf8.count == 4, let value = Double(parts[1]) else { continue }
      var tag: UInt32 = 0
      for byte in parts[0].utf8 {
        tag = tag << 8 | UInt32(byte)
      }
      axes.append((tag, CGFloat(value)))
    }
    return axes
  }

  private static func optical(_ descriptor: UIFontDescriptor, _ style: TextStyle) -> UIFontDescriptor {
    guard style.features.split(separator: ",").contains("opsz:none") else { return descriptor }
    return descriptor.addingAttributes([UIFontDescriptor.AttributeName(rawValue: kCTFontOpticalSizeAttribute as String): "none"])
  }

  private static func varied(_ descriptor: UIFontDescriptor, _ style: TextStyle) -> UIFontDescriptor {
    let axes = axes(style)
    guard !axes.isEmpty else { return optical(descriptor, style) }
    var variation: Dictionary<NSNumber, CGFloat> = [:]
    for axis in axes {
      variation[NSNumber(value: axis.tag)] = axis.value
    }
    let attribute = UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String)
    return optical(descriptor.addingAttributes([attribute: variation]), style)
  }

  private static func features(_ style: TextStyle, family: String) -> Array<Dictionary<UIFontDescriptor.FeatureKey, Any>> {
    var settings: Array<(String, Int)> = Self.capsFeatures(style.caps).map { ($0, 1) }
    for (bit, tag) in [(1, "lnum"), (2, "onum"), (4, "pnum"), (8, "tnum"), (16, "zero"), (32, "frac"), (64, "afrc"), (128, "ordn")] where style.numeric & UInt8(bit) != 0 {
      settings.append((tag, 1))
    }
    for feature in style.features.split(separator: ",") where !feature.hasPrefix("$") && !feature.hasPrefix("*") {
      let parts = feature.split(separator: "=")
      guard parts.count == 2, let value = Int(parts[1]) else { continue }
      settings.append((String(parts[0]), value))
    }
    let prefix = "$\(family):"
    for entry in style.features.split(separator: ",") where entry.hasPrefix(prefix) {
      for feature in entry.dropFirst(prefix.count).split(separator: ";") {
        let parts = feature.split(separator: "=")
        guard parts.count == 2, let value = Int(parts[1]) else { continue }
        settings.append((String(parts[0]), value))
      }
    }
    return settings.map { tag, value in
      [
        UIFontDescriptor.FeatureKey(kCTFontOpenTypeFeatureTag as String): tag,
        UIFontDescriptor.FeatureKey(kCTFontOpenTypeFeatureValue as String): value,
      ]
    }
  }

  private static func capsFeatures(_ caps: UInt8) -> Array<String> {
    switch caps {
    case 1: ["smcp"]
    case 2: ["c2sc", "smcp"]
    case 3: ["pcap"]
    case 4: ["c2pc", "pcap"]
    case 5: ["unic"]
    case 6: ["titl"]
    default: []
    }
  }

  private static func weight(_ css: UInt16) -> UIFont.Weight {
    switch css {
    case ..<150: .ultraLight
    case ..<250: .thin
    case ..<350: .light
    case ..<450: .regular
    case ..<550: .medium
    case ..<650: .semibold
    case ..<750: .bold
    case ..<850: .heavy
    default: .black
    }
  }
}

extension String {
  init(_ text: SnStr) {
    guard let pointer = text.ptr, text.len > 0 else {
      self = ""
      return
    }
    self = String(decoding: UnsafeBufferPointer(start: pointer, count: text.len), as: UTF8.self)
  }
}
