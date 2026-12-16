import NativiumCore
import UIKit

struct SvgGradient {
  var radial: Bool
  var start: CGPoint
  var end: CGPoint
  var startRadius: CGFloat
  var radius: CGFloat
  var transform: CGAffineTransform
  var gradient: CGGradient?
  var spread: UInt8
  var colors: Array<CGColor>
  var locations: Array<CGFloat>

  func spreading(over box: CGRect) -> (CGGradient, CGFloat, CGFloat)? {
    guard spread != 0, colors.count > 1, let space = CGColorSpace(name: CGColorSpace.extendedSRGB) else { return nil }
    let corners = [
      CGPoint(x: box.minX, y: box.minY), CGPoint(x: box.maxX, y: box.minY), CGPoint(x: box.minX, y: box.maxY),
      CGPoint(x: box.maxX, y: box.maxY),
    ]
    var low: CGFloat = 0
    var high: CGFloat = 1
    if radial {
      let growth = radius - startRadius - hypot(end.x - start.x, end.y - start.y)
      let far = corners.map { hypot($0.x - start.x, $0.y - start.y) }.max() ?? 0
      high = growth > 1e-3 ? ((far + startRadius) / growth).rounded(.up) : 64
    } else {
      let dx = end.x - start.x
      let dy = end.y - start.y
      let length = dx * dx + dy * dy
      guard length > 1e-9 else { return nil }
      let ts = corners.map { (($0.x - start.x) * dx + ($0.y - start.y) * dy) / length }
      low = (ts.min() ?? 0).rounded(.down)
      high = (ts.max() ?? 1).rounded(.up)
    }
    low = max(low, -256)
    high = min(max(high, 1), low + 512)
    var spreadColors: Array<CGColor> = []
    var spreadLocations: Array<CGFloat> = []
    let span = high - low
    for period in Int(low)..<Int(high) {
      let flipped = spread == 1 && period % 2 != 0
      let order = flipped ? Array(colors.indices.reversed()) : Array(colors.indices)
      for index in order {
        let local = flipped ? 1 - locations[index] : locations[index]
        spreadColors.append(colors[index])
        spreadLocations.append((CGFloat(period) - low + local) / span)
      }
    }
    guard let gradient = CGGradient(colorsSpace: space, colors: spreadColors as CFArray, locations: spreadLocations)
    else { return nil }
    return (gradient, low, high)
  }
}

enum SvgPaint {
  case none
  case color(CGColor?)
  case gradient(SvgGradient)
  case pattern(CGImage, CGAffineTransform)
}

enum SvgCommand {
  case fill(CGPath, CGAffineTransform, SvgPaint, evenOdd: Bool, aliased: Bool)
  case stroke(CGPath, CGAffineTransform, SvgPaint, width: CGFloat, cap: CGLineCap, join: CGLineJoin, miter: CGFloat, dashes: Array<CGFloat>, phase: CGFloat, aliased: Bool)
  case push(opacity: CGFloat, clip: CGPath?)
  case pop
  case image(CGImage?, CGRect)
  case picture(String, CGRect, CGAffineTransform, align: UInt8, slice: Bool, pixelated: Bool)
  case text(String, TextStyle, CGPoint, CGAffineTransform, fill: SvgPaint, stroke: SvgPaint, width: CGFloat)
}

struct SvgPicture {
  let image: CGImage
  let isVector: Bool
}

struct SvgDrawing {
  var key: UInt64
  var commands: Array<SvgCommand>

  init(_ svg: SnSvg) {
    key = svg.key
    commands = UnsafeBufferPointer(start: svg.commands, count: svg.count).map(Self.command)
  }

  private static func affine(_ value: (Float, Float, Float, Float, Float, Float)) -> CGAffineTransform {
    CGAffineTransform(
      a: CGFloat(value.0), b: CGFloat(value.1), c: CGFloat(value.2), d: CGFloat(value.3), tx: CGFloat(value.4),
      ty: CGFloat(value.5))
  }

  private static func path(_ shape: SnSvgPath, transformed: Bool) -> CGPath {
    let path = CGMutablePath()
    let verbs = UnsafeBufferPointer(start: shape.verbs, count: shape.verb_count)
    let points = UnsafeBufferPointer(start: shape.points, count: shape.point_count * 2)
    var index = 0
    func next() -> CGPoint {
      defer { index += 2 }
      return CGPoint(x: CGFloat(points[index]), y: CGFloat(points[index + 1]))
    }
    for verb in verbs {
      switch verb {
      case 0: path.move(to: next())
      case 1: path.addLine(to: next())
      case 2:
        let control = next()
        path.addQuadCurve(to: next(), control: control)
      case 3:
        let first = next()
        let second = next()
        path.addCurve(to: next(), control1: first, control2: second)
      default: path.closeSubpath()
      }
    }
    guard transformed else { return path }
    var transform = affine(shape.transform)
    return path.copy(using: &transform) ?? path
  }

  private static func paint(_ paint: SnSvgPaint) -> SvgPaint {
    switch paint.kind {
    case 1: return .color(paint.color.cgColor)
    case 2, 3:
      let stops = UnsafeBufferPointer(start: paint.stops, count: paint.stop_count)
      let space = CGColorSpace(name: CGColorSpace.extendedSRGB)
      let colors = stops.map { stop in
        stop.color.cgColor ?? CGColor(srgbRed: CGFloat(stop.color.r), green: CGFloat(stop.color.g), blue: CGFloat(stop.color.b), alpha: 0)
      }
      let locations = stops.map { CGFloat($0.offset) }
      let gradient = space.flatMap { CGGradient(colorsSpace: $0, colors: colors as CFArray, locations: locations) }
      return .gradient(
        SvgGradient(
          radial: paint.kind == 3, start: CGPoint(x: CGFloat(paint.start.0), y: CGFloat(paint.start.1)),
          end: CGPoint(x: CGFloat(paint.end.0), y: CGFloat(paint.end.1)), startRadius: CGFloat(paint.start_radius),
          radius: CGFloat(paint.radius), transform: affine(paint.transform), gradient: gradient, spread: paint.spread,
          colors: colors, locations: locations))
    case 4:
      guard let tile = image(paint.pixels, width: paint.pixel_width, height: paint.pixel_height) else { return .none }
      return .pattern(tile, affine(paint.transform))
    default: return .none
    }
  }

  private static func command(_ command: SnSvgCommand) -> SvgCommand {
    switch command.kind {
    case 0:
      return .fill(
        path(command.path, transformed: false), affine(command.path.transform), paint(command.paint),
        evenOdd: command.path.rule & 1 == 1, aliased: command.path.rule & 2 == 2)
    case 1:
      let dashes = UnsafeBufferPointer(start: command.dashes, count: command.dash_count).map { CGFloat($0) }
      return .stroke(
        path(command.path, transformed: false), affine(command.path.transform), paint(command.paint),
        width: CGFloat(command.width), cap: [.butt, .round, .square][Int(min(command.cap, 2))],
        join: [.miter, .round, .bevel][Int(min(command.join, 2))], miter: CGFloat(command.miter), dashes: dashes,
        phase: CGFloat(command.dash_offset), aliased: command.path.rule & 2 == 2)
    case 6:
      let bytes = UnsafeBufferPointer(start: command.text, count: command.text_len)
      return .text(
        String(decoding: bytes, as: UTF8.self), TextStyle(command.font),
        CGPoint(x: CGFloat(command.rect.0), y: CGFloat(command.rect.1)), affine(command.path.transform),
        fill: paint(command.paint), stroke: paint(command.stroke_paint), width: CGFloat(command.width))
    case 5:
      let rect = CGRect(
        x: CGFloat(command.rect.0), y: CGFloat(command.rect.1), width: CGFloat(command.rect.2),
        height: CGFloat(command.rect.3))
      let bytes = UnsafeBufferPointer(start: command.text, count: command.text_len)
      return .picture(
        String(decoding: bytes, as: UTF8.self), rect, affine(command.path.transform), align: command.align,
        slice: command.slice, pixelated: command.path.rule & 2 == 2)
    case 4:
      let rect = CGRect(
        x: CGFloat(command.rect.0), y: CGFloat(command.rect.1), width: CGFloat(command.rect.2),
        height: CGFloat(command.rect.3))
      return .image(bitmap(command), rect)
    case 2:
      let shapes = UnsafeBufferPointer(start: command.clips, count: command.clip_count)
      let clip = shapes.union { path($0, transformed: true).normalized(using: $0.rule & 1 == 1 ? .evenOdd : .winding) }
      return .push(opacity: CGFloat(command.opacity), clip: clip)
    default: return .pop
    }
  }
}

extension SvgDrawing {
  fileprivate static func bitmap(_ command: SnSvgCommand) -> CGImage? {
    image(command.pixels, width: command.pixel_width, height: command.pixel_height)
  }

  fileprivate static func image(_ pixels: UnsafePointer<UInt8>?, width: UInt32, height: UInt32) -> CGImage? {
    let width = Int(width)
    let height = Int(height)
    guard width > 0, height > 0, let pixels,
      let space = CGColorSpace(name: CGColorSpace.sRGB),
      let provider = CGDataProvider(data: Data(bytes: pixels, count: width * height * 4) as CFData)
    else { return nil }
    return CGImage(
      width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: space,
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: provider,
      decode: nil, shouldInterpolate: true, intent: .defaultIntent)
  }
}

extension SvgDrawing {
  static func clip(_ clip: SnClip) -> CGPath? {
    let paths = UnsafeBufferPointer(start: clip.paths, count: clip.count)
    var start = 0
    var out: CGPath?
    for count in UnsafeBufferPointer(start: clip.levels, count: clip.level_count) {
      let level = UnsafeBufferPointer(rebasing: paths[start..<min(start + count, paths.count)])
      start += count
      let union = level.union { path($0, transformed: true).normalized(using: $0.rule & 1 == 1 ? .evenOdd : .winding) }
      let covered = union ?? CGMutablePath()
      out = out.map { $0.intersection(covered) } ?? covered
    }
    return out
  }

  static func mask(_ mask: SnMask) -> (image: CGImage, rect: CGRect)? {
    guard mask.width > 0, let alpha = mask.alpha else { return nil }
    let (width, height) = (Int(mask.width), Int(mask.height))
    var pixels = Data(count: width * height * 4)
    pixels.withUnsafeMutableBytes { out in
      for index in 0..<width * height { out[index * 4 + 3] = alpha[index] }
    }
    guard
      let provider = CGDataProvider(data: pixels as CFData),
      let image = CGImage(
        width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
        provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    else { return nil }
    let rect = CGRect(
      x: CGFloat(mask.rect.0), y: CGFloat(mask.rect.1), width: CGFloat(mask.rect.2), height: CGFloat(mask.rect.3))
    return (image, rect)
  }
}

extension UnsafeBufferPointer<SnSvgPath> {
  fileprivate func union(_ convert: (SnSvgPath) -> CGPath) -> CGPath? {
    var union: CGPath?
    for shape in self {
      let path = convert(shape)
      union = union.map { $0.union(path) } ?? path
    }
    return union
  }
}

final class SvgLayer: CALayer {
  var drawing: SvgDrawing? {
    didSet { setNeedsDisplay() }
  }
  var pictures: Dictionary<Int, SvgPicture> = [:] {
    didSet { setNeedsDisplay() }
  }
  weak var text: TextEngine?
  var origin = CGPoint.zero

  override init() {
    super.init()
    needsDisplayOnBoundsChange = true
  }

  override init(layer: Any) {
    super.init(layer: layer)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func draw(in context: CGContext) {
    guard let drawing else { return }
    context.translateBy(x: -origin.x, y: -origin.y)
    drawing.draw(in: context, pictures: pictures, text: text)
  }
}

extension SvgDrawing {
  func draw(in context: CGContext, pictures: Dictionary<Int, SvgPicture> = [:], text: TextEngine? = nil) {
    var layers: Array<Bool> = []
    for (index, command) in commands.enumerated() {
      switch command {
      case .fill(let path, let transform, let paint, let evenOdd, let aliased):
        context.saveGState()
        if aliased, Self.clipAliased(context, path, transform, evenOdd: evenOdd) {
          context.concatenate(transform)
          context.addRect(path.boundingBoxOfPath.insetBy(dx: -1, dy: -1))
          Self.fill(context, paint, rule: .winding)
          context.restoreGState()
          continue
        }
        context.setShouldAntialias(!aliased)
        context.concatenate(transform)
        context.addPath(path)
        Self.fill(context, paint, rule: evenOdd ? .evenOdd : .winding)
        context.restoreGState()
      case .stroke(let path, let transform, let paint, let width, let cap, let join, let miter, let dashes, let phase, let aliased):
        context.saveGState()
        if aliased {
          let dashed = dashes.isEmpty ? path : path.copy(dashingWithPhase: phase, lengths: dashes)
          let outline = dashed.copy(strokingWithWidth: width, lineCap: cap, lineJoin: join, miterLimit: miter)
          if Self.clipAliased(context, outline, transform, evenOdd: false) {
            context.concatenate(transform)
            context.addRect(outline.boundingBoxOfPath.insetBy(dx: -1, dy: -1))
            Self.fill(context, paint, rule: .winding)
          }
          context.restoreGState()
          continue
        }
        context.concatenate(transform)
        context.addPath(path)
        context.setLineWidth(width)
        context.setLineCap(cap)
        context.setLineJoin(join)
        context.setMiterLimit(miter)
        if !dashes.isEmpty { context.setLineDash(phase: phase, lengths: dashes) }
        if case .color(let color) = paint {
          if let color {
            context.setStrokeColor(color)
            context.strokePath()
          }
        } else {
          context.replacePathWithStrokedPath()
          Self.fill(context, paint, rule: .winding)
        }
        context.restoreGState()
      case .push(let opacity, let clip):
        context.saveGState()
        if let clip {
          context.addPath(clip)
          context.clip()
        }
        let isLayer = opacity < 1
        if isLayer {
          context.setAlpha(opacity)
          context.beginTransparencyLayer(auxiliaryInfo: nil)
        }
        layers.append(isLayer)
      case .pop:
        if layers.popLast() == true { context.endTransparencyLayer() }
        context.restoreGState()
      case .image(let image, let rect):
        guard let image else { continue }
        context.saveGState()
        Self.drawImage(image, in: rect, context)
        context.restoreGState()
      case .text(let string, let style, let origin, let transform, let fill, let stroke, let width):
        guard let text else { continue }
        let line = text.line(string, style: style)
        context.saveGState()
        context.concatenate(transform)
        context.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
        for (paint, mode) in [(fill, CGTextDrawingMode.fill), (stroke, .stroke)] {
          if mode == .stroke && width <= 0 { continue }
          context.saveGState()
          context.textPosition = origin
          context.setLineWidth(width)
          switch paint {
          case .none: break
          case .color(let color):
            guard let color else { break }
            context.setFillColor(color)
            context.setStrokeColor(color)
            context.setTextDrawingMode(mode)
            CTLineDraw(line, context)
          case .gradient, .pattern:
            context.addPath(Self.outline(line, at: origin))
            if mode == .stroke { context.replacePathWithStrokedPath() }
            context.clip()
            Self.cover(context, paint)
          }
          context.restoreGState()
        }
        context.restoreGState()
      case .picture(_, let rect, let transform, let align, let slice, let pixelated):
        guard let picture = pictures[index], picture.image.width > 0, picture.image.height > 0,
          align != 0 || picture.image !== Images.broken
        else { continue }
        let image = picture.image
        context.saveGState()
        context.concatenate(transform)
        var target = rect
        if align != 0, !picture.isVector {
          let width = CGFloat(image.width)
          let height = CGFloat(image.height)
          let scale =
            slice ? max(rect.width / width, rect.height / height) : min(rect.width / width, rect.height / height)
          let size = CGSize(width: width * scale, height: height * scale)
          let column = CGFloat((Int(align) - 1) % 3)
          let row = CGFloat((Int(align) - 1) / 3)
          target = CGRect(
            x: rect.minX + (rect.width - size.width) * column / 2,
            y: rect.minY + (rect.height - size.height) * row / 2, width: size.width, height: size.height)
          if slice { context.clip(to: rect) }
        }
        Self.drawImage(image, in: target, context, quality: pixelated ? .none : .high)
        context.restoreGState()
      }
    }
  }

  func image(size: CGSize) -> UIImage? {
    guard !commands.isEmpty, size.width > 0, size.height > 0 else { return nil }
    let image = UIGraphicsImageRenderer(size: size).image { draw(in: $0.cgContext) }
    return image.withRenderingMode(.alwaysTemplate)
  }

  private static func drawImage(
    _ image: CGImage, in rect: CGRect, _ context: CGContext, quality: CGInterpolationQuality = .high
  ) {
    context.translateBy(x: rect.minX, y: rect.maxY)
    context.scaleBy(x: 1, y: -1)
    context.interpolationQuality = quality
    context.draw(image, in: CGRect(origin: .zero, size: rect.size))
  }

  private static func clipAliased(
    _ context: CGContext, _ path: CGPath, _ transform: CGAffineTransform, evenOdd: Bool
  ) -> Bool {
    let ctm = context.ctm
    var toDevice = transform.concatenating(ctm)
    guard let device = path.copy(using: &toDevice) else { return false }
    let bounds = device.boundingBoxOfPath.integral
    let width = Int(bounds.width)
    let height = Int(bounds.height)
    guard width > 0, height > 0, width * height <= 16_777_216,
      let mask = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
    else { return false }
    mask.translateBy(x: -bounds.minX, y: -bounds.minY)
    mask.addPath(device)
    mask.setFillColor(gray: 1, alpha: 1)
    mask.fillPath(using: evenOdd ? .evenOdd : .winding)
    guard let data = mask.data else { return false }
    let count = mask.bytesPerRow * height
    let bytes = data.bindMemory(to: UInt8.self, capacity: count)
    for index in 0..<count {
      bytes[index] = bytes[index] >= 128 ? 255 : 0
    }
    guard let image = mask.makeImage() else { return false }
    context.concatenate(ctm.inverted())
    context.clip(to: bounds, mask: image)
    context.concatenate(ctm)
    return true
  }

  private static func fill(_ context: CGContext, _ paint: SvgPaint, rule: CGPathFillRule) {
    switch paint {
    case .none: break
    case .color(let color):
      guard let color else { return }
      context.setFillColor(color)
      context.fillPath(using: rule)
    case .gradient, .pattern:
      context.clip(using: rule)
      cover(context, paint)
    }
  }

  private static func outline(_ line: CTLine, at origin: CGPoint) -> CGPath {
    let path = CGMutablePath()
    let placement = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: origin.x, ty: origin.y)
    for run in CTLineGetGlyphRuns(line) as? Array<CTRun> ?? [] {
      let count = CTRunGetGlyphCount(run)
      let attributes = CTRunGetAttributes(run) as NSDictionary
      guard count > 0, let font = attributes[kCTFontAttributeName as String].map({ $0 as! CTFont }) else { continue }
      var glyphs = Array(repeating: CGGlyph(0), count: count)
      var positions = Array(repeating: CGPoint.zero, count: count)
      CTRunGetGlyphs(run, CFRange(), &glyphs)
      CTRunGetPositions(run, CFRange(), &positions)
      let matrix = CTRunGetTextMatrix(run)
      for (glyph, position) in zip(glyphs, positions) {
        var transform = matrix
          .concatenating(CGAffineTransform(translationX: position.x, y: position.y))
          .concatenating(placement)
        if let shape = CTFontCreatePathForGlyph(font, glyph, &transform) { path.addPath(shape) }
      }
    }
    return path
  }

  private static func cover(_ context: CGContext, _ paint: SvgPaint) {
    switch paint {
    case .gradient(let gradient): shade(context, gradient)
    case .pattern(let tile, let transform):
      let height = CGFloat(tile.height)
      context.concatenate(transform)
      context.translateBy(x: 0, y: height)
      context.scaleBy(x: 1, y: -1)
      context.interpolationQuality = .high
      context.draw(tile, in: CGRect(x: 0, y: 0, width: CGFloat(tile.width), height: height), byTiling: true)
    default: break
    }
  }

  private static func shade(_ context: CGContext, _ gradient: SvgGradient) {
    guard let drawn = gradient.gradient else { return }
    context.concatenate(gradient.transform)
    let options: CGGradientDrawingOptions = [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    if let (spread, low, high) = gradient.spreading(over: context.boundingBoxOfClipPath) {
      let at = { (t: CGFloat) in
        CGPoint(
          x: gradient.start.x + (gradient.end.x - gradient.start.x) * t,
          y: gradient.start.y + (gradient.end.y - gradient.start.y) * t)
      }
      if gradient.radial {
        context.drawRadialGradient(
          spread, startCenter: gradient.start, startRadius: gradient.startRadius, endCenter: at(high),
          endRadius: gradient.startRadius + (gradient.radius - gradient.startRadius) * high, options: options)
      } else {
        context.drawLinearGradient(spread, start: at(low), end: at(high), options: options)
      }
    } else if gradient.radial {
      context.drawRadialGradient(
        drawn, startCenter: gradient.start, startRadius: gradient.startRadius, endCenter: gradient.end,
        endRadius: gradient.radius, options: options)
    } else {
      context.drawLinearGradient(drawn, start: gradient.start, end: gradient.end, options: options)
    }
  }
}

extension NodeView {
  func showSvg(
    _ node: Node, scale: CGFloat, text: TextEngine, load: () -> SvgDrawing,
    picture: (String, CGRect, CGAffineTransform, UInt8) -> SvgPicture?
  ) {
    guard node.visible, node.svg != 0 else {
      vector?.removeFromSuperlayer()
      vector = nil
      return
    }
    let drawn = vector ?? SvgLayer()
    if vector == nil {
      layer.insertSublayer(drawn, at: 0)
      vector = drawn
    }
    let content = CGRect(origin: .zero, size: bounds.size).inset(by: node.contentInset)
    drawn.contentsScale = scale
    drawn.masksToBounds = node.clips
    drawn.frame = content
    Self.round(drawn, radii: node.clips ? contentRadii : [])
    drawn.origin = content.origin
    drawn.text = text
    if drawn.drawing?.key != node.svg { drawn.drawing = load() }
    var found: Dictionary<Int, SvgPicture> = [:]
    for (index, command) in (drawn.drawing?.commands ?? []).enumerated() {
      guard case .picture(let href, let rect, let transform, let align, _, _) = command else { continue }
      if let image = picture(href, rect, transform, align) { found[index] = image }
    }
    if found.count != drawn.pictures.count
      || found.contains(where: { drawn.pictures[$0.key]?.image !== $0.value.image })
    {
      drawn.pictures = found
    }
  }
}
