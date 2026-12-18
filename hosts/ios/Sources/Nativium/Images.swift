import ImageIO
import Nuke
import NativiumCore
import UIKit

final class Vector: Sendable {
  let data: Data
  let natural: CGSize
  let width: Float
  let height: Float
  let ratio: Float

  init?(_ data: Data) {
    var size = SnImageSize(natural_width: 0, natural_height: 0, width: 0, height: 0, ratio: 0)
    let isVector = data.withUnsafeBytes { bytes in
      sn_svg_size(bytes.baseAddress?.assumingMemoryBound(to: UInt8.self), bytes.count, &size)
    }
    guard isVector else { return nil }
    self.data = data
    natural = CGSize(width: CGFloat(size.natural_width), height: CGFloat(size.natural_height))
    width = size.width
    height = size.height
    ratio = size.ratio
  }

  func concrete(_ area: CGSize) -> CGSize {
    let width = width >= 0 ? CGFloat(width) : nil
    let height = height >= 0 ? CGFloat(height) : nil
    let ratio = ratio > 0 ? CGFloat(ratio) : nil
    switch (width, height, ratio) {
    case (let width?, let height?, _): return CGSize(width: width, height: height)
    case (let width?, nil, let ratio?): return CGSize(width: width, height: width / ratio)
    case (nil, let height?, let ratio?): return CGSize(width: height * ratio, height: height)
    case (let width?, nil, nil): return CGSize(width: width, height: area.height)
    case (nil, let height?, nil): return CGSize(width: area.width, height: height)
    case (nil, nil, let ratio?):
      return area.width / ratio > area.height
        ? CGSize(width: area.height * ratio, height: area.height) : CGSize(width: area.width, height: area.width / ratio)
    case (nil, nil, nil): return area
    }
  }

  static func pixels(_ length: CGFloat) -> Int {
    Int(min(4096, max(0, length.rounded(.up))))
  }

  func render(_ size: CGSize, pixels: CGSize) -> CGImage? {
    let pixelWidth = Self.pixels(pixels.width)
    let pixelHeight = Self.pixels(pixels.height)
    guard pixelWidth > 0, pixelHeight > 0, let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
    var pixels = Data(count: pixelWidth * pixelHeight * 4)
    let isDrawn = pixels.withUnsafeMutableBytes { target in
      data.withUnsafeBytes { source in
        sn_svg_render(
          source.baseAddress?.assumingMemoryBound(to: UInt8.self), source.count, Float(size.width),
          Float(size.height), UInt32(pixelWidth), UInt32(pixelHeight),
          target.baseAddress?.assumingMemoryBound(to: UInt8.self))
      }
    }
    guard isDrawn, let provider = CGDataProvider(data: pixels as CFData) else { return nil }
    return CGImage(
      width: pixelWidth, height: pixelHeight, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: pixelWidth * 4,
      space: space, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
      provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
  }
}

actor Downloads {
  static let shared = Downloads()
  private let cache: NSCache<NSURL, NSData> = {
    let cache = NSCache<NSURL, NSData>()
    cache.totalCostLimit = 32 * 1024 * 1024
    return cache
  }()
  private var flying: Dictionary<URL, Task<Data, Error>> = [:]

  func data(_ url: URL) async throws -> Data {
    if let cached = cache.object(forKey: url as NSURL) { return cached as Data }
    if let task = flying[url] { return try await task.value }
    let task = Task { try await Self.fetch(url) }
    flying[url] = task
    let result = await task.result
    flying[url] = nil
    let data = try result.get()
    cache.setObject(data as NSData, forKey: url as NSURL, cost: data.count)
    return data
  }

  private static func fetch(_ url: URL) async throws -> Data {
    guard url.scheme == "blob" else { return try await ImagePipeline.shared.data(for: ImageRequest(url: url)).0 }
    guard let entry = Blobs.read(url) else { throw URLError(.fileDoesNotExist) }
    return entry.data
  }
}

enum Picture {
  case bitmap(CGImage)
  case vector(Vector)
}

@MainActor
final class Images {
  private struct Source {
    var url: URL?
    var natural: CGSize?
    var vector: Vector?
    var load: Task<Void, Never>?
    var display: Task<Void, Never>?
    var isStarted = false
  }

  nonisolated static let broken: CGImage? = {
    guard let url = URL(string: String(sn_broken_image())), let data = try? Data(contentsOf: url),
      let source = CGImageSourceCreateWithData(data as CFData, nil)
    else { return nil }
    return CGImageSourceCreateImageAtIndex(source, 0, nil)
  }()

  var deliver: ((Array<NSNumber>) -> Void)?
  var backgroundLoaded: ((URL) -> Void)?
  var displayed: (() -> Void)?
  var measured: ((UInt32) -> Void)?
  private var loading: Set<URL> = []
  private var failed: Set<URL> = []
  private var rendering: Set<String> = []
  private var sources: Dictionary<UInt32, Source> = [:]
  private var pending: Array<NSNumber> = []
  private var isScheduled = false
  private var displaying = 0
  private var measuring = 0
  private let pipeline = ImagePipeline.shared
  private let vectors = NSCache<NSURL, Vector>()
  private let uprights = NSCache<NSURL, CGImage>()
  private let rasters: NSCache<NSString, CGImage> = {
    let cache = NSCache<NSString, CGImage>()
    cache.totalCostLimit = 64 * 1024 * 1024
    return cache
  }()
  private let latest = NSCache<NSURL, CGImage>()

  var count: Int { sources.count }

  var isSettled: Bool { displaying == 0 && measuring == 0 && loading.isEmpty && rendering.isEmpty }

  private static func request(_ url: URL) -> ImageRequest {
    ImageRequest(id: url.absoluteString) { try await Downloads.shared.data(url) }
  }

  private static func key(_ url: URL, _ size: CGSize, _ pixels: CGSize) -> String {
    "\(url.absoluteString)#\(size.width)x\(size.height)@\(Vector.pixels(pixels.width))x\(Vector.pixels(pixels.height))"
  }

  static func budget(for screen: UIScreen) {
    guard let cache = ImagePipeline.shared.configuration.imageCache as? ImageCache else { return }
    let bounds = screen.nativeBounds
    cache.costLimit = 2 * Int(bounds.width * bounds.height) * 4
    cache.entryCostLimit = 0.5
  }

  var cacheBytes: Int { (pipeline.configuration.imageCache as? ImageCache)?.totalCost ?? 0 }

  var cacheLimit: Int { (pipeline.configuration.imageCache as? ImageCache)?.costLimit ?? 0 }

  func source(_ id: UInt32, url: URL?, eager: Bool) {
    remove(id)
    sources[id] = Source(url: url)
    if eager { start(id) }
  }

  func startAll() {
    for id in Array(sources.keys) { start(id) }
  }

  func remove(_ id: UInt32) {
    guard let source = sources.removeValue(forKey: id) else { return }
    source.load?.cancel()
    source.display?.cancel()
  }

  func removeAll() {
    for id in Array(sources.keys) { remove(id) }
    pending = []
  }

  func show(_ id: UInt32, in view: NodeView, rect: CGRect, scale: CGFloat) {
    guard var source = sources[id] else { return }
    if !source.isStarted { start(id) }
    source = sources[id] ?? source
    guard let url = source.url, let natural = source.natural, rect.width > 0, rect.height > 0 else { return }
    if let vector = source.vector {
      showVector(vector, id: id, url: url, in: view, size: rect.size, scale: scale)
      return
    }
    let factor = max(rect.width * scale / natural.width, rect.height * scale / natural.height)
    let longest = max(natural.width, natural.height)
    let pixels = min(longest, (longest * factor / 32).rounded(.up) * 32)
    let key = "\(url.absoluteString)#\(Int(pixels))"
    guard view.imageKey != key else { return }
    view.imageKey = key
    var request = Self.request(url)
    request.thumbnail = ImageRequest.ThumbnailOptions(maxPixelSize: pixels)
    source.display?.cancel()
    if let cached = pipeline.cache[request]?.image.cgImage {
      view.showImage(cached)
      source.display = nil
      sources[id] = source
      return
    }
    view.showImage(nil)
    displaying += 1
    source.display = Task { [weak self, weak view, pipeline] in
      defer { self?.displaying -= 1 }
      guard let image = try? await pipeline.image(for: request), !Task.isCancelled, let view, view.imageKey == key
      else { return }
      view.showImage(image.cgImage)
      self?.displayed?()
    }
    sources[id] = source
  }

  private func showVector(_ vector: Vector, id: UInt32, url: URL, in view: NodeView, size: CGSize, scale: CGFloat) {
    let pixels = CGSize(width: size.width * scale, height: size.height * scale)
    let key = Self.key(url, size, pixels)
    guard view.imageKey != key else { return }
    view.imageKey = key
    sources[id]?.display?.cancel()
    sources[id]?.display = nil
    if let cached = rasters.object(forKey: key as NSString) {
      view.showImage(cached)
      return
    }
    displaying += 1
    sources[id]?.display = Task { [weak self, weak view] in
      defer { self?.displaying -= 1 }
      guard let image = await Self.render(vector, size, pixels), !Task.isCancelled else { return }
      self?.store(image, key: key, url: url)
      guard let view, view.imageKey == key else { return }
      view.showImage(image)
      self?.displayed?()
    }
  }

  func background(_ url: URL) -> Picture? {
    if let vector = vectors.object(forKey: url as NSURL) { return .vector(vector) }
    let request = Self.request(url)
    if let cached = pipeline.cache[request]?.image, let image = upright(cached, url: url) { return .bitmap(image) }
    guard !loading.contains(url), !failed.contains(url) else { return nil }
    loading.insert(url)
    Task { [weak self, pipeline] in
      var vector: Vector?
      var isLoaded = false
      if let data = try? await Downloads.shared.data(url) {
        vector = await Self.vector(of: data)
        isLoaded = vector != nil
        if !isLoaded { isLoaded = (try? await pipeline.image(for: request)) != nil }
      }
      guard let self else { return }
      self.loading.remove(url)
      if let vector { self.vectors.setObject(vector, forKey: url as NSURL) }
      if !isLoaded { self.failed.insert(url) }
      self.backgroundLoaded?(url)
    }
    return nil
  }

  func unoriented(_ url: URL) -> CGImage? {
    pipeline.cache[Self.request(url)]?.image.cgImage
  }

  private func upright(_ image: UIImage, url: URL) -> CGImage? {
    guard let raw = image.cgImage, image.imageOrientation != .up else { return image.cgImage }
    if let cached = uprights.object(forKey: url as NSURL) { return cached }
    let isTurned = [.left, .right, .leftMirrored, .rightMirrored].contains(image.imageOrientation)
    let size = isTurned ? CGSize(width: raw.height, height: raw.width) : CGSize(width: raw.width, height: raw.height)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let drawn = UIGraphicsImageRenderer(size: size, format: format).image { _ in
      UIImage(cgImage: raw, scale: 1, orientation: image.imageOrientation).draw(in: CGRect(origin: .zero, size: size))
    }.cgImage
    if let drawn { uprights.setObject(drawn, forKey: url as NSURL) }
    return drawn
  }

  func didFail(_ url: URL) -> Bool {
    failed.contains(url)
  }

  func raster(_ vector: Vector, url: URL, size: CGSize, scale: CGFloat) -> (image: CGImage?, isReady: Bool) {
    raster(vector, url: url, size: size, pixels: CGSize(width: size.width * scale, height: size.height * scale))
  }

  func raster(_ vector: Vector, url: URL, size: CGSize, pixels: CGSize) -> (image: CGImage?, isReady: Bool) {
    let key = Self.key(url, size, pixels)
    if let cached = rasters.object(forKey: key as NSString) { return (cached, true) }
    let fallback = latest.object(forKey: url as NSURL)
    guard size.width > 0, size.height > 0 else { return (nil, true) }
    guard !rendering.contains(key) else { return (fallback, false) }
    rendering.insert(key)
    Task { [weak self] in
      let image = await Self.render(vector, size, pixels)
      guard let self else { return }
      self.rendering.remove(key)
      guard let image else { return }
      self.store(image, key: key, url: url)
      self.backgroundLoaded?(url)
    }
    return (fallback, false)
  }

  private func store(_ image: CGImage, key: String, url: URL) {
    rasters.setObject(image, forKey: key as NSString, cost: image.bytesPerRow * image.height)
    latest.setObject(image, forKey: url as NSURL)
  }

  func hide(_ id: UInt32) {
    sources[id]?.display?.cancel()
    sources[id]?.display = nil
  }

  private func start(_ id: UInt32) {
    guard var source = sources[id], !source.isStarted else { return }
    source.isStarted = true
    guard let url = source.url else {
      sources[id] = source
      finish(id, nil, vector: nil)
      return
    }
    measuring += 1
    source.load = Task { [weak self] in
      defer { self?.measuring -= 1 }
      let measured: (size: CGSize, vector: Vector?, orientation: UInt32)?
      do {
        let data = try await Downloads.shared.data(url)
        measured = await Self.measure(data)
      } catch {
        measured = nil
      }
      guard !Task.isCancelled, let self, self.sources[id]?.url == url else { return }
      self.sources[id]?.natural = measured?.size
      self.sources[id]?.vector = measured?.vector
      if let vector = measured?.vector { self.vectors.setObject(vector, forKey: url as NSURL) }
      self.finish(id, measured?.size, vector: measured?.vector, orientation: measured?.orientation ?? 1)
      if measured != nil { self.measured?(id) }
    }
    sources[id] = source
  }

  private func finish(_ id: UInt32, _ size: CGSize?, vector: Vector?, orientation: UInt32 = 1) {
    pending.append(contentsOf: [
      NSNumber(value: id), NSNumber(value: Double(size?.width ?? -1)), NSNumber(value: Double(size?.height ?? -1)),
      NSNumber(value: vector?.width ?? -1), NSNumber(value: vector?.height ?? -1), NSNumber(value: vector?.ratio ?? -1),
      NSNumber(value: orientation),
    ])
    guard !isScheduled else { return }
    isScheduled = true
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(16)) { [weak self] in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.isScheduled = false
        let results = self.pending
        self.pending = []
        if !results.isEmpty { self.deliver?(results) }
      }
    }
  }

  @concurrent
  private nonisolated static func render(_ vector: Vector, _ size: CGSize, _ pixels: CGSize) async -> CGImage? {
    vector.render(size, pixels: pixels)
  }

  @concurrent
  private nonisolated static func vector(of data: Data) async -> Vector? {
    Vector(data)
  }

  @concurrent
  private nonisolated static func measure(_ data: Data) async -> (size: CGSize, vector: Vector?, orientation: UInt32)? {
    if let vector = Vector(data) { return (vector.natural, vector, 1) }
    return naturalSize(of: data).map { ($0.size, nil, $0.orientation) }
  }

  private nonisolated static func naturalSize(of data: Data) -> (size: CGSize, orientation: UInt32)? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? Dictionary<CFString, Any>,
      let width = properties[kCGImagePropertyPixelWidth] as? CGFloat,
      let height = properties[kCGImagePropertyPixelHeight] as? CGFloat, width > 0, height > 0
    else { return nil }
    let orientation = properties[kCGImagePropertyOrientation] as? UInt32 ?? 1
    return (
      orientation >= 5 ? CGSize(width: height, height: width) : CGSize(width: width, height: height), orientation
    )
  }
}
