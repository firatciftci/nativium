import CoreText
import NativiumCore
import UIKit

enum LocalFonts {
  private static let lock = NSLock()
  nonisolated(unsafe) private static var index: Dictionary<String, String>?

  static let lookup: SnLocalFontLookup = { name in
    LocalFonts.postscriptName(String(name)) != nil
  }

  static func find(_ name: String) -> CTFontDescriptor? {
    postscriptName(name).map { CTFontDescriptorCreateWithNameAndSize($0 as CFString, 0) }
  }

  private static func postscriptName(_ name: String) -> String? {
    lock.lock()
    defer { lock.unlock() }
    if index == nil { index = build() }
    let key = fold(name)
    if let found = index?[key] { return found }
    let font = CTFontCreateWithName(name as CFString, 0, nil)
    let postscript = CTFontCopyPostScriptName(font) as String
    guard fold(postscript) == key || fold(CTFontCopyFullName(font) as String) == key else { return nil }
    index?[key] = postscript
    return postscript
  }

  private static func fold(_ name: String) -> String {
    name.trimmingCharacters(in: .whitespaces).lowercased()
  }

  private static func build() -> Dictionary<String, String> {
    var names: Dictionary<String, String> = [:]
    let collection = CTFontCollectionCreateFromAvailableFonts(nil)
    let descriptors = CTFontCollectionCreateMatchingFontDescriptors(collection) as? Array<CTFontDescriptor> ?? []
    for descriptor in descriptors {
      guard let postscript = CTFontDescriptorCopyAttribute(descriptor, kCTFontNameAttribute) as? String else { continue }
      let full = CTFontCopyFullName(CTFontCreateWithFontDescriptor(descriptor, 0, nil)) as String
      for name in [postscript, full] where names[fold(name)] == nil {
        names[fold(name)] = postscript
      }
    }
    return names
  }
}

final class WebFace: @unchecked Sendable {
  enum State {
    case idle, loading, failed
    case loaded(CTFontDescriptor)
  }

  let family: String
  let sources: Array<(url: String, format: String, local: Bool)>
  let weight: ClosedRange<CGFloat>
  let stretch: ClosedRange<CGFloat>
  let style: UInt8
  let ranges: Array<ClosedRange<UInt32>>
  private let lock = NSLock()
  private var loadedIndex = 0
  private var loadedState = State.idle
  private var loadedData: Data?
  private var palettes: Dictionary<String, CTFontDescriptor> = [:]

  var index: Int {
    get { lock.withLock { loadedIndex } }
    set { lock.withLock { loadedIndex = newValue } }
  }

  var state: State {
    get { lock.withLock { loadedState } }
    set { lock.withLock { loadedState = newValue } }
  }

  var data: Data? {
    get { lock.withLock { loadedData } }
    set { lock.withLock { loadedData = newValue } }
  }

  init(_ face: SnFontFace) {
    family = String(face.family).lowercased()
    sources = UnsafeBufferPointer(start: face.sources, count: face.source_count).map {
      (String($0.url), String($0.format).lowercased(), $0.local)
    }
    weight = CGFloat(face.weight.0)...CGFloat(max(face.weight.0, face.weight.1))
    stretch = CGFloat(face.stretch.0)...CGFloat(max(face.stretch.0, face.stretch.1))
    style = face.style
    let bounds = UnsafeBufferPointer(start: face.ranges, count: face.range_count * 2)
    ranges = stride(from: 0, to: bounds.count, by: 2).map { bounds[$0]...max(bounds[$0], bounds[$0 + 1]) }
  }

  var identity: String {
    "\(family)|\(sources.map(\.url))|\(weight)|\(stretch)|\(style)|\(ranges)"
  }

  var descriptor: CTFontDescriptor? {
    if case .loaded(let descriptor) = state { return descriptor }
    return nil
  }

  func descriptor(palette program: String) -> CTFontDescriptor? {
    guard let base = descriptor else { return nil }
    guard !program.isEmpty, let data else { return base }
    if let known = lock.withLock({ palettes[program] }) { return known }
    let made = Self.paletted(data, program).flatMap { CTFontManagerCreateFontDescriptorFromData($0 as CFData) } ?? base
    lock.withLock { palettes[program] = made }
    return made
  }

  private static func paletted(_ data: Data, _ program: String) -> Data? {
    var bytes = Array(data)
    let u32 = { (at: Int) -> Int in
      at + 4 <= bytes.count ? Int(bytes[at]) << 24 | Int(bytes[at + 1]) << 16 | Int(bytes[at + 2]) << 8 | Int(bytes[at + 3]) : -1
    }
    let start = u32(0) == 0x7474_6366 ? u32(12) : 0
    guard start >= 0, start + 6 <= bytes.count else { return nil }
    let tables = Int(bytes[start + 4]) << 8 | Int(bytes[start + 5])
    guard let record = (0..<tables).map({ start + 12 + 16 * $0 }).first(where: { u32($0) == 0x4350_414C }) else { return nil }
    let offset = u32(record + 8)
    let length = u32(record + 12)
    guard offset >= 0, length > 0, offset + length <= bytes.count else { return nil }
    let table = Array(bytes[offset..<offset + length])
    let text = Array(program.utf8)
    var colors = Array(repeating: UInt32(0), count: 65536)
    let count = text.withUnsafeBufferPointer { text in
      table.withUnsafeBufferPointer { table in
        sn_font_palette(SnStr(ptr: text.baseAddress, len: text.count), table.baseAddress, table.count, &colors, colors.count)
      }
    }
    guard count > 0 else { return nil }
    let big16 = { (value: Int) in [UInt8(value >> 8 & 255), UInt8(value & 255)] }
    var cpal: Array<UInt8> = [0, 0] + big16(count) + [0, 1] + big16(count) + [0, 0, 0, 14, 0, 0]
    for color in colors[0..<count] {
      cpal += [UInt8(color >> 8 & 255), UInt8(color >> 16 & 255), UInt8(color >> 24 & 255), UInt8(color & 255)]
    }
    let aligned = (bytes.count + 3) & ~3
    bytes += Array(repeating: 0, count: aligned - bytes.count)
    bytes += cpal
    for (index, value) in [aligned, cpal.count].enumerated() {
      for shift in 0..<4 { bytes[record + 8 + index * 4 + shift] = UInt8(value >> (24 - 8 * shift) & 255) }
    }
    return Data(bytes)
  }

  var status: UInt8 {
    switch state {
    case .idle: 0
    case .loading: 1
    case .loaded: 2
    case .failed: 3
    }
  }

  var isFailed: Bool {
    if case .failed = state { return true }
    return false
  }

  func covers(_ scalar: UInt32) -> Bool {
    ranges.contains { $0.contains(scalar) }
  }

  func rank(weight desired: CGFloat, italic: Bool, stretch wanted: CGFloat) -> (CGFloat, Int, CGFloat) {
    let narrower = wanted - stretch.upperBound
    let wider = stretch.lowerBound - wanted
    let stretchRank: CGFloat =
      if stretch.contains(wanted) {
        0
      } else if wanted <= 100 {
        narrower > 0 ? narrower : 1000 + wider
      } else {
        wider > 0 ? wider : 1000 + narrower
      }
    let styleRank: Int =
      if italic { [2, 0, 1][Int(min(style, 2))] } else { [0, 2, 1][Int(min(style, 2))] }
    if weight.contains(desired) { return (stretchRank, styleRank, 0) }
    let below = desired - weight.upperBound
    let above = weight.lowerBound - desired
    let distance: CGFloat =
      if desired < 400 {
        below > 0 ? below : 1000 + above
      } else if desired > 500 {
        above > 0 ? above : 1000 + below
      } else if above > 0, weight.lowerBound <= 500 {
        above
      } else if below > 0 {
        500 + below
      } else {
        1000 + above
      }
    return (stretchRank, styleRank, distance)
  }
}

private let supportedFormats: Set<String> = [
  "", "woff", "woff2", "truetype", "opentype", "woff-variations", "woff2-variations", "truetype-variations",
  "opentype-variations",
]

@MainActor
final class FontLoader {
  var decode: (Data) -> Data = { $0 }
  var onLoad: () -> Void = {}
  var onStatus: (WebFace) -> Void = { _ in }
  var local: (URL) -> URL? = { _ in nil }
  var allows: (String, String) -> Bool = { _, _ in true }
  private let base: URL?
  private var isScheduled = false

  init(base: URL?) {
    self.base = base
  }

  func load(_ face: WebFace) {
    guard case .idle = face.state else { return }
    face.state = .loading
    onStatus(face)
    attempt(face, from: 0)
  }

  private func attempt(_ face: WebFace, from index: Int) {
    guard index < face.sources.count else {
      face.state = .failed
      loaded(face)
      return
    }
    let source = face.sources[index]
    if source.local {
      if let descriptor = LocalFonts.find(source.url) {
        face.state = .loaded(descriptor)
        loaded(face)
      } else {
        attempt(face, from: index + 1)
      }
      return
    }
    if source.url.hasPrefix("nativium-font:") {
      guard let data = Self.scriptData(source.url) else { return }
      if let descriptor = CTFontManagerCreateFontDescriptorFromData(data as CFData) {
        face.state = .loaded(descriptor)
        face.data = data
        loaded(face)
      } else {
        attempt(face, from: index + 1)
      }
      return
    }
    guard supportedFormats.contains(source.format),
      let remote = URL(string: source.url, relativeTo: base)?.absoluteURL,
      allows("font-src", remote.absoluteString)
    else {
      attempt(face, from: index + 1)
      return
    }
    let url = local(remote) ?? remote
    URLSession.shared.dataTask(with: url) { data, response, _ in
      let status = (response as? HTTPURLResponse)?.statusCode ?? 200
      let body = (200..<300).contains(status) ? data : nil
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          let decoded = body.map(self.decode)
          if let decoded, !decoded.isEmpty,
            let descriptor = CTFontManagerCreateFontDescriptorFromData(decoded as CFData)
          {
            face.state = .loaded(descriptor)
            face.data = decoded
            self.loaded(face)
          } else {
            self.attempt(face, from: index + 1)
          }
        }
      }
    }.resume()
  }

  private static func scriptData(_ url: String) -> Data? {
    var address = url
    return address.withUTF8 { bytes -> Data? in
      let key = SnStr(ptr: bytes.baseAddress, len: bytes.count)
      let size = sn_font_data(key, nil, 0)
      guard size > 0 else { return nil }
      var data = Data(count: size)
      let copied = data.withUnsafeMutableBytes { sn_font_data(key, $0.baseAddress?.assumingMemoryBound(to: UInt8.self), size) }
      return copied == size ? data : nil
    }
  }

  private func loaded(_ face: WebFace) {
    onStatus(face)
    guard !isScheduled else { return }
    isScheduled = true
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        self.isScheduled = false
        self.onLoad()
      }
    }
  }
}
