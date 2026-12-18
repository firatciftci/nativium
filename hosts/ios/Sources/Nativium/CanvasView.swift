import CoreText
import QuartzCore
import NativiumCore
import NativiumEngine
import UIKit

final class SnCanvasView: UIView, SnCanvasViewSpec {
  private let content = CALayer()
  private var surface: CALayer?
  private var pixels = CGSize.zero
  private var canvas = UInt32(0)
  private var version = UInt64(0)
  private var size = CGSize.zero
  private var buffer = Array<UInt8>()
  private var link: CADisplayLink?

  var isLive = false {
    didSet { updateLink() }
  }

  var fit = "fill" {
    didSet { setNeedsLayout() }
  }

  var position = [0.5, 0.5] {
    didSet { setNeedsLayout() }
  }

  var rendering = "auto" {
    didSet {
      let filter: CALayerContentsFilter = rendering == "pixelated" || rendering == "crisp-edges" ? .nearest : .linear
      content.magnificationFilter = filter
      content.minificationFilter = filter
      surface?.magnificationFilter = filter
      surface?.minificationFilter = filter
    }
  }

  init(events: SnCanvasEvents) {
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    clipsToBounds = true
    content.contentsGravity = .resize
    content.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull()]
    layer.addSublayer(content)
  }

  func update(_ props: SnCanvasProps, changed: SnCanvasProps.Changed) {
    if changed.contains(.live) { isLive = props.live }
    if changed.contains(.fit) { fit = props.fit }
    if changed.contains(.position) { position = props.position }
    if changed.contains(.rendering) { rendering = props.rendering }
    if !changed.isDisjoint(with: [.canvas, .gpu, .width, .height]) {
      pixels = CGSize(width: props.width, height: props.height)
      if changed.contains(.canvas) { detach() }
      if props.gpu { attach(UInt32(props.canvas)) } else { detach() }
      setNeedsLayout()
    }
    content.isHidden = props.direct && surface != nil
    if changed.contains(.canvas) { show(UInt32(props.canvas)) }
  }

  func close() {
    stop()
    detach()
  }

  func presented() {}

  private func attach(_ id: UInt32) {
    guard surface == nil else { return }
    let next = CALayer()
    next.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull(), "transform": NSNull()]
    next.contentsGravity = .resize
    next.magnificationFilter = content.magnificationFilter
    next.minificationFilter = content.minificationFilter
    layer.addSublayer(next)
    surface = next
    SNSetCanvasWindow(id, Unmanaged.passUnretained(next).toOpaque())
  }

  private func detach() {
    guard let current = surface else { return }
    SNSetCanvasWindow(canvas, nil)
    current.removeFromSuperlayer()
    surface = nil
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    updateLink()
    draw()
  }

  func show(_ id: UInt32) {
    canvas = id
    version = 0
    draw()
  }

  func stop() {
    link?.invalidate()
    link = nil
  }

  private func updateLink() {
    if isLive, window != nil {
      guard link == nil else { return }
      let next = CADisplayLink(target: self, selector: #selector(tick))
      next.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 60, preferred: 60)
      next.add(to: .main, forMode: .common)
      link = next
    } else {
      stop()
    }
  }

  @objc private func tick() {
    draw()
  }

  func draw() {
    guard canvas != 0 else { return }
    var info = SnCanvasInfo()
    guard sn_canvas_info(canvas, &info), info.version != version else { return }
    let width = Int(info.width)
    let height = Int(info.height)
    guard width > 0, height > 0 else {
      content.contents = nil
      version = info.version
      return
    }
    let length = width * height * 4
    if buffer.count != length { buffer = Array(repeating: 0, count: length) }
    let read = buffer.withUnsafeMutableBufferPointer { sn_canvas_read(canvas, $0.baseAddress, length) }
    guard read != 0 else { return }
    version = read
    guard let provider = CGDataProvider(data: Data(buffer) as CFData),
      let image = CGImage(
        width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
        space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: provider,
        decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    else { return }
    let resized = size != CGSize(width: width, height: height)
    size = CGSize(width: width, height: height)
    content.contents = image
    if resized { setNeedsLayout() }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    content.frame = fitted(bounds, size: size)
    guard let surface, pixels.width > 0, pixels.height > 0 else { return }
    let rect = fitted(bounds, size: pixels)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    surface.bounds = CGRect(origin: .zero, size: pixels)
    surface.position = CGPoint(x: rect.midX, y: rect.midY)
    surface.setAffineTransform(CGAffineTransform(scaleX: rect.width / pixels.width, y: rect.height / pixels.height))
    CATransaction.commit()
  }

  private func fitted(_ box: CGRect, size: CGSize) -> CGRect {
    guard size.width > 0, size.height > 0, box.width > 0, box.height > 0 else { return box }
    let contain = min(box.width / size.width, box.height / size.height)
    let drawn: CGSize
    switch fit {
    case "contain": drawn = CGSize(width: size.width * contain, height: size.height * contain)
    case "cover":
      let cover = max(box.width / size.width, box.height / size.height)
      drawn = CGSize(width: size.width * cover, height: size.height * cover)
    case "none": drawn = size
    case "scale-down":
      let scale = min(contain, 1)
      drawn = CGSize(width: size.width * scale, height: size.height * scale)
    default: drawn = box.size
    }
    let x = position.first ?? 0.5
    let y = position.count > 1 ? position[1] : 0.5
    return CGRect(
      x: box.minX + (box.width - drawn.width) * x, y: box.minY + (box.height - drawn.height) * y,
      width: drawn.width, height: drawn.height)
  }
}

enum CanvasText {
  nonisolated(unsafe) static weak var engine: TextEngine?
  nonisolated(unsafe) static weak var drawing: TextEngine?
  nonisolated(unsafe) private static var isInstalled = false

  @MainActor static func install(_ next: TextEngine, drawing: TextEngine) {
    engine = next
    self.drawing = drawing
    guard !isInstalled else { return }
    isInstalled = true
    sn_canvas_set_text(callback, nil)
    sn_set_local_fonts(LocalFonts.lookup)
  }

  private static let callback: SnTextPath = { _, text, font, rtl, sink in
    guard let font else { return SnMeasured() }
    return CanvasText.run(String(text), font.pointee, rtl: rtl, sink: sink)
  }

  private static func fallback(_ style: TextStyle) -> CTFont {
    let name = style.family.split(separator: ",").first.map {
      $0.trimmingCharacters(in: .whitespaces.union(CharacterSet(charactersIn: "\"'")))
    }
    let weight = UIFont.Weight(rawValue: (CGFloat(style.weight) - 400) / 500)
    let system = UIFont.systemFont(ofSize: style.size, weight: weight)
    guard let name, let installed = TextEngine.installedFamilies[name.lowercased()] else { return system }
    return CTFontCreateWithName(installed as CFString, style.size, nil)
  }

  private static func line(_ text: String, _ style: TextStyle, rtl: Bool) -> (CTLine, CTFont) {
    let wrapped = rtl ? "\u{202B}\(text)\u{202C}" : text
    if let engine, Thread.current === engine.thread {
      return (engine.line(wrapped, style: style), engine.font(for: style))
    }
    let font = fallback(style)
    var attributes: Dictionary<NSAttributedString.Key, Any> = [.font: font]
    if style.letterSpacing != 0 { attributes[.kern] = style.letterSpacing }
    let string = NSAttributedString(string: wrapped, attributes: attributes)
    return (CTLineCreateWithAttributedString(string), font)
  }

  static func run(_ text: String, _ font: SnFont, rtl: Bool, sink: OpaquePointer?) -> SnMeasured {
    let style = TextStyle(font)
    let (line, primary) = line(text, style, rtl: rtl)
    let width = text.isEmpty ? 0 : CTLineGetTypographicBounds(line, nil, nil, nil)
    if let sink, !text.isEmpty {
      for run in CTLineGetGlyphRuns(line) as? Array<CTRun> ?? [] {
        let attributes = CTRunGetAttributes(run) as NSDictionary
        let runFont = attributes[kCTFontAttributeName as String].map { $0 as! CTFont } ?? primary
        let count = CTRunGetGlyphCount(run)
        var glyphs = Array(repeating: CGGlyph(0), count: count)
        var positions = Array(repeating: CGPoint.zero, count: count)
        CTRunGetGlyphs(run, CFRange(location: 0, length: count), &glyphs)
        CTRunGetPositions(run, CFRange(location: 0, length: count), &positions)
        for index in 0..<count {
          var transform = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: positions[index].x, ty: -positions[index].y)
          guard let path = CTFontCreatePathForGlyph(runFont, glyphs[index], &transform) else { continue }
          emit(path, into: sink)
        }
      }
    }
    return SnMeasured(
      width: Float(width), ascent: Float(CTFontGetAscent(primary)), descent: Float(CTFontGetDescent(primary)),
      line_height: Float(CTFontGetAscent(primary) + CTFontGetDescent(primary)),
      x_height: Float(CTFontGetXHeight(primary)), avg_char_width: 0, max_char_width: 0, vertical: 0, float_ascent: 0,
      underline_position: 0, underline_thickness: 0, cap_height: Float(CTFontGetCapHeight(primary)), used: (0, 0), typo: (0, 0))
  }

  private static func emit(_ path: CGPath, into sink: OpaquePointer) {
    path.applyWithBlock { element in
      let points = element.pointee.points
      switch element.pointee.type {
      case .moveToPoint: sn_path_move(sink, Float(points[0].x), Float(points[0].y))
      case .addLineToPoint: sn_path_line(sink, Float(points[0].x), Float(points[0].y))
      case .addQuadCurveToPoint:
        sn_path_quad(sink, Float(points[0].x), Float(points[0].y), Float(points[1].x), Float(points[1].y))
      case .addCurveToPoint:
        sn_path_cubic(
          sink, Float(points[0].x), Float(points[0].y), Float(points[1].x), Float(points[1].y), Float(points[2].x),
          Float(points[2].y))
      case .closeSubpath: sn_path_close(sink)
      @unknown default: break
      }
    }
  }
}
