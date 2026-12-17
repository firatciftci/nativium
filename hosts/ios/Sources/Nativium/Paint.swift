import Accelerate
import NativiumCore
import UIKit

struct Shadow: Equatable {
  var offset: CGSize
  var blur: CGFloat
  var spread: CGFloat
  var color: SnColor
  var inset: Bool

  init(_ shadow: SnShadow) {
    offset = CGSize(width: CGFloat(shadow.x), height: CGFloat(shadow.y))
    blur = CGFloat(shadow.blur)
    spread = CGFloat(shadow.spread)
    color = shadow.color
    inset = shadow.inset
  }

  var reach: CGFloat { max(abs(offset.width), abs(offset.height)) + spread + blur * 1.5 }
}

typealias SvgFilter = (_ index: Int, _ rect: CGRect, _ pixels: inout Pixels) -> Void

enum FilterStep {
  case blur(CGFloat)
  case matrix(Array<Float>)
  case drop(Shadow)
  case svg(CGFloat, (CGRect, inout Pixels) -> Void)

  var reach: CGFloat {
    switch self {
    case .blur(let sigma): sigma * 3
    case .matrix: 0
    case .drop(let shadow): max(abs(shadow.offset.width), abs(shadow.offset.height)) + shadow.blur * 1.5
    case .svg(let reach, _): reach
    }
  }

  static func steps(_ filters: UnsafeBufferPointer<SnFilter>, svg: SvgFilter? = nil) -> Array<FilterStep> {
    var index = 0
    return filters.compactMap { filter in
      switch filter.kind {
      case 0: return filter.amount > 0 ? .blur(CGFloat(filter.amount)) : nil
      case 9: return .drop(Shadow(filter.shadow))
      case 10:
        defer { index += 1 }
        guard let svg else { return nil }
        let at = index
        return .svg(CGFloat(filter.amount)) { rect, pixels in svg(at, rect, &pixels) }
      default: return .matrix(withUnsafeBytes(of: filter.matrix) { Array($0.bindMemory(to: Float.self)) })
      }
    }
  }
}

struct Background: Equatable {
  var kind: UInt8
  var raw: SnLayer
  var url: String
  var image: CGImage?
  var tile: CGRect
  var step: CGSize
  var clip: UInt8
  var blend: UInt8
  var pixelated: Bool
  var start: CGPoint
  var end: CGPoint
  var center: CGPoint
  var radius: CGSize
  var angle: CGFloat
  var colors: Array<SnColor>
  var locations: Array<CGFloat>

  init(_ layer: SnLayer) {
    kind = layer.kind
    raw = layer
    raw.stops = nil
    raw.stop_count = 0
    raw.url = SnStr(ptr: nil, len: 0)
    url = String(layer.url)
    tile = CGRect(
      x: CGFloat(layer.tile.0), y: CGFloat(layer.tile.1), width: CGFloat(layer.tile.2), height: CGFloat(layer.tile.3))
    step = CGSize(width: CGFloat(layer.step.0), height: CGFloat(layer.step.1))
    clip = layer.clip
    blend = layer.blend
    pixelated = layer.pixelated
    start = CGPoint(x: CGFloat(layer.start.0), y: CGFloat(layer.start.1))
    end = CGPoint(x: CGFloat(layer.end.0), y: CGFloat(layer.end.1))
    center = CGPoint(x: CGFloat(layer.center.0), y: CGFloat(layer.center.1))
    radius = CGSize(width: CGFloat(layer.radius.0), height: CGFloat(layer.radius.1))
    angle = CGFloat(layer.angle)
    let stops = UnsafeBufferPointer(start: layer.stops, count: layer.stop_count)
    colors = stops.map(\.color)
    locations = stops.map { CGFloat($0.offset) }
  }

  static func == (lhs: Background, rhs: Background) -> Bool {
    lhs.kind == rhs.kind && lhs.url == rhs.url && lhs.image === rhs.image && lhs.tile == rhs.tile
      && lhs.step == rhs.step && lhs.clip == rhs.clip && lhs.blend == rhs.blend && lhs.pixelated == rhs.pixelated
      && lhs.start == rhs.start && lhs.end == rhs.end
      && lhs.center == rhs.center && lhs.radius == rhs.radius && lhs.angle == rhs.angle && lhs.colors == rhs.colors
      && lhs.locations == rhs.locations
  }

  mutating func place(_ image: CGImage?) {
    self.image = image
    guard let image else { return }
    fit(Float(image.width), Float(image.height), Float(image.width) / Float(image.height))
  }

  mutating func place(_ vector: Vector) {
    fit(vector.width, vector.height, vector.ratio)
  }

  private mutating func fit(_ width: Float, _ height: Float, _ ratio: Float) {
    var out = Array(repeating: Float(0), count: 6)
    withUnsafePointer(to: raw) { sn_layer_tile($0, width, height, ratio, &out) }
    tile = CGRect(x: CGFloat(out[0]), y: CGFloat(out[1]), width: CGFloat(out[2]), height: CGFloat(out[3]))
    step = CGSize(width: CGFloat(out[4]), height: CGFloat(out[5]))
  }

  var gradient: CGGradient? {
    guard kind >= 2, !colors.isEmpty, let space = CGColorSpace(name: CGColorSpace.extendedSRGB) else { return nil }
    let cgColors = colors.map {
      CGColor(colorSpace: space, components: [CGFloat($0.r), CGFloat($0.g), CGFloat($0.b), CGFloat($0.a)])!
    }
    var at = locations
    return CGGradient(colorsSpace: space, colors: cgColors as CFArray, locations: &at)
  }
}

struct BorderImage: Equatable {
  var layer: Background
  var raw: SnBorderImage
  var area: CGRect
  var key: Array<Float>
  var image: CGImage?
  var natural: CGSize?

  init(_ image: SnBorderImage) {
    layer = Background(image.layer)
    raw = image
    raw.layer = layer.raw
    let (x, y, width, height) = image.area
    area = CGRect(x: CGFloat(x), y: CGFloat(y), width: CGFloat(width), height: CGFloat(height))
    let slice = image.slice
    let percent = image.percent
    let widths = image.widths
    key = [
      slice.0, slice.1, slice.2, slice.3, Float(percent.0), Float(percent.1), Float(percent.2), Float(percent.3),
      image.fill ? 1 : 0, widths.0, widths.1, widths.2, widths.3, Float(image.repeat.0), Float(image.repeat.1),
    ]
  }

  static func == (lhs: BorderImage, rhs: BorderImage) -> Bool {
    lhs.layer == rhs.layer && lhs.area == rhs.area && lhs.key == rhs.key && lhs.image === rhs.image
      && lhs.natural == rhs.natural
  }

  var isReady: Bool { layer.kind >= 2 || image != nil }

  func pieces(_ size: CGSize) -> Array<Array<CGFloat>> {
    var out = Array(repeating: Float(0), count: 9 * 14)
    let count = withUnsafePointer(to: raw) { sn_border_image_pieces($0, Float(size.width), Float(size.height), &out) }
    return (0..<count).map { piece in out[piece * 14..<piece * 14 + 14].map { CGFloat($0) } }
  }
}

func drawBorderImage(_ context: CGContext, _ border: BorderImage, scale: CGFloat) {
  let size = border.area.size
  guard size.width > 0, size.height > 0 else { return }
  var source = border.image
  var natural = border.natural ?? size
  if border.layer.kind >= 2 {
    let format = UIGraphicsImageRendererFormat.preferred()
    format.scale = scale
    format.opaque = false
    let rect = CGRect(origin: .zero, size: size)
    source = UIGraphicsImageRenderer(size: size, format: format).image {
      drawBackground($0.cgContext, border.layer, clip: CGPath(rect: rect, transform: nil), area: rect)
    }.cgImage
    natural = size
  }
  guard let source, natural.width > 0, natural.height > 0 else { return }
  let ratio = CGSize(width: CGFloat(source.width) / natural.width, height: CGFloat(source.height) / natural.height)
  context.saveGState()
  UIGraphicsPushContext(context)
  defer {
    UIGraphicsPopContext()
    context.restoreGState()
  }
  if border.layer.pixelated {
    context.interpolationQuality = .none
  }
  context.translateBy(x: -border.area.minX, y: -border.area.minY)
  for piece in border.pieces(natural) {
    let crop = CGRect(
      x: piece[0] * ratio.width, y: piece[1] * ratio.height, width: piece[2] * ratio.width,
      height: piece[3] * ratio.height
    ).integral
    guard let part = source.cropping(to: crop) else { continue }
    let image = UIImage(cgImage: part)
    let dest = CGRect(x: piece[4], y: piece[5], width: piece[6], height: piece[7])
    func snapped(_ rect: CGRect) -> CGRect {
      let device = context.convertToDeviceSpace(rect)
      let left = device.minX.rounded()
      let top = device.minY.rounded()
      return context.convertToUserSpace(
        CGRect(x: left, y: top, width: device.maxX.rounded() - left, height: device.maxY.rounded() - top))
    }
    context.saveGState()
    context.clip(to: snapped(dest))
    var count = 0
    var y = piece[11]
    while y < dest.maxY, count < 4096 {
      var x = piece[10]
      while x < dest.maxX, count < 4096 {
        image.draw(in: snapped(CGRect(x: x, y: y, width: piece[8], height: piece[9])))
        count += 1
        x += piece[12]
      }
      y += piece[13]
    }
    context.restoreGState()
  }
}

final class BorderImageLayer: CALayer {
  var border: BorderImage? {
    didSet {
      if border != oldValue { setNeedsDisplay() }
    }
  }

  override func draw(in context: CGContext) {
    guard let border else { return }
    drawBorderImage(context, border, scale: contentsScale)
  }
}

struct TableEdge: Equatable {
  var kind: UInt8
  var rect: CGRect
  var start: CGPoint
  var end: CGPoint
  var width: CGFloat
  var intervals: Array<Float>
  var color: CGColor?

  init(_ edge: SnEdge) {
    kind = edge.kind
    let (a, b, c, d) = (CGFloat(edge.rect.0), CGFloat(edge.rect.1), CGFloat(edge.rect.2), CGFloat(edge.rect.3))
    rect = CGRect(x: a, y: b, width: c, height: d)
    start = CGPoint(x: a, y: b)
    end = CGPoint(x: c, y: d)
    width = CGFloat(edge.width)
    intervals = [edge.intervals.0, edge.intervals.1]
    color = edge.color.cgColor
  }
}

struct Effects {
  var key: UInt64
  var area: CGRect?
  var edges: Array<TableEdge>
  var holes: Array<CGRect>
  var clips: Array<CGRect>
  var shadows: Array<Shadow>
  var backgrounds: Array<Background>
  var borderImage: BorderImage?
  var filters: Array<FilterStep>
  var backdrop: Array<FilterStep>
  var opacity: CGFloat
  var dropShadow: Shadow?
  var text: TextPaint?

  static var none: Effects { Effects() }

  private init() {
    key = 0
    area = nil
    edges = []
    holes = []
    clips = []
    shadows = []
    backgrounds = []
    borderImage = nil
    filters = []
    backdrop = []
    opacity = 1
    dropShadow = nil
  }

  init(_ paint: SnPaint, key: UInt64, svg: SvgFilter? = nil) {
    self.key = key
    let (x, y, width, height) = paint.area
    area = width > 0 || height > 0 ? CGRect(x: CGFloat(x), y: CGFloat(y), width: CGFloat(width), height: CGFloat(height)) : nil
    edges = UnsafeBufferPointer(start: paint.edges, count: paint.edge_count).map(TableEdge.init)
    holes = UnsafeBufferPointer(start: paint.holes, count: paint.hole_count).map { hole in
      CGRect(x: CGFloat(hole.0), y: CGFloat(hole.1), width: CGFloat(hole.2), height: CGFloat(hole.3))
    }
    clips = UnsafeBufferPointer(start: paint.clips, count: paint.clip_count).map { clip in
      CGRect(x: CGFloat(clip.0), y: CGFloat(clip.1), width: CGFloat(clip.2), height: CGFloat(clip.3))
    }
    shadows = UnsafeBufferPointer(start: paint.shadows, count: paint.shadow_count).map(Shadow.init)
    backgrounds = UnsafeBufferPointer(start: paint.layers, count: paint.layer_count).map(Background.init)
    borderImage = paint.border_image.layer.kind == 0 ? nil : BorderImage(paint.border_image)
    let filters = UnsafeBufferPointer(start: paint.filters, count: paint.filter_count)
    backdrop = FilterStep.steps(UnsafeBufferPointer(start: paint.backdrop, count: paint.backdrop_count))
    let drops = filters.filter { $0.kind == 9 }
    if filters.allSatisfy({ $0.kind == 6 || $0.kind == 9 }), drops.count <= 1 {
      opacity = filters.filter { $0.kind == 6 }.map { min(1, CGFloat($0.amount)) }.reduce(1, *)
      dropShadow = drops.first.map { Shadow($0.shadow) }
      self.filters = []
    } else {
      opacity = 1
      dropShadow = nil
      self.filters = FilterStep.steps(filters, svg: svg)
    }
  }

  var outer: Array<Shadow> { shadows.filter { !$0.inset } }
  var inset: Array<Shadow> { shadows.filter(\.inset) }
}

struct TextPaint {
  struct Line {
    var kind: UInt8
    var overText: Bool
    var skip: UInt8
    var round: Bool
    var color: SnColor
    var rect: Array<CGFloat>
    var dash: Array<CGFloat>
    var phase: CGFloat
    var center: CGFloat
    var band: (top: CGFloat, bottom: CGFloat)
    var dilation: CGFloat
    var thickness: CGFloat

    init(_ line: SnTextLine) {
      kind = line.kind
      overText = line.over_text
      skip = line.skip
      round = line.round
      color = line.color
      rect = [line.rect.0, line.rect.1, line.rect.2, line.rect.3].map { CGFloat($0) }
      dash = [CGFloat(line.dash.0), CGFloat(line.dash.1)]
      phase = CGFloat(line.phase)
      center = CGFloat(line.center)
      band = (CGFloat(line.band.0), CGFloat(line.band.1))
      dilation = CGFloat(line.dilation)
      thickness = CGFloat(line.thickness)
    }

    var bounds: CGRect {
      guard kind == 1 else { return CGRect(x: rect[0], y: rect[1], width: rect[2], height: rect[3]) }
      let (start, end, width) = (min(rect[0], rect[2]), max(rect[0], rect[2]), rect[3])
      return CGRect(x: start - width, y: rect[1] - width, width: end - start + 2 * width, height: 2 * width)
    }
  }

  var lines: Array<Line>
  var shadows: Array<Shadow>
  var mark: String
  var markColor: SnColor
  var markSize: CGFloat
  var markY: CGFloat
  var gaps: Array<(Int, CGFloat)>
  var strokeWidth: CGFloat
  var strokeColor: SnColor
  var highlights: Array<(isText: Bool, rect: CGRect, color: SnColor)>

  init(_ paint: SnTextPaint) {
    lines = UnsafeBufferPointer(start: paint.lines, count: paint.line_count).map(Line.init)
    shadows = UnsafeBufferPointer(start: paint.shadows, count: paint.shadow_count).map(Shadow.init)
    mark = String(paint.mark)
    markColor = paint.mark_color
    markSize = CGFloat(paint.mark_size)
    markY = CGFloat(paint.mark_y)
    gaps = zip(
      UnsafeBufferPointer(start: paint.gaps, count: paint.gap_count),
      UnsafeBufferPointer(start: paint.gap_sizes, count: paint.gap_count)
    ).map { (Int($0), CGFloat($1)) }
    strokeWidth = CGFloat(paint.stroke_width)
    strokeColor = paint.stroke_color
    highlights = UnsafeBufferPointer(start: paint.highlights, count: paint.highlight_count).map {
      ($0.kind == 1, CGRect(x: CGFloat($0.x), y: CGFloat($0.y), width: CGFloat($0.width), height: CGFloat($0.height)), $0.color)
    }
  }

  var isNarrow: Bool {
    lines.allSatisfy(\.color.isNarrow) && (mark.isEmpty || markColor.isNarrow)
      && (strokeWidth == 0 || strokeColor.isNarrow) && highlights.allSatisfy(\.color.isNarrow)
  }

  func ink(around box: CGRect, baseline: CGFloat) -> CGRect {
    var ink = box.insetBy(dx: -strokeWidth / 2, dy: -strokeWidth / 2)
    for line in lines {
      ink = ink.union(line.bounds)
    }
    for span in highlights where !span.isText {
      ink = ink.union(span.rect)
    }
    if !mark.isEmpty {
      ink = ink.union(
        CGRect(
          x: box.minX - markSize / 2, y: baseline + markY - markSize * 1.5, width: box.width + markSize,
          height: markSize * 2))
    }
    var out = ink
    for shadow in shadows {
      let reach = shadow.blur * 1.5
      out = out.union(ink.offsetBy(dx: shadow.offset.width, dy: shadow.offset.height).insetBy(dx: -reach, dy: -reach))
    }
    return out
  }

  func reach(_ size: CGSize, baseline: CGFloat) -> CGFloat {
    let ink = ink(around: CGRect(origin: .zero, size: size), baseline: baseline)
    return max(0, -ink.minX, -ink.minY, ink.maxX - size.width, ink.maxY - size.height)
  }
}

@MainActor
enum Effecter {
  static let space = CGColorSpace(name: CGColorSpace.sRGB)!

  static func reach(_ steps: Array<FilterStep>) -> CGFloat {
    steps.map(\.reach).reduce(0, +)
  }

  static func apply(_ steps: Array<FilterStep>, to input: CGImage, scale: CGFloat, rect: CGRect = .null) -> CGImage? {
    guard var image = Pixels(input) else { return nil }
    for step in steps {
      switch step {
      case .svg(_, let filter):
        filter(rect, &image)
      case .blur(let sigma):
        image.blur(sigma * scale)
      case .matrix(let m):
        image.unpremultiply()
        image.multiply(
          (0..<4).flatMap { source in (0..<4).map { target in m[target * 5 + source] } },
          bias: (0..<4).map { m[$0 * 5 + 4] })
        image.premultiply()
      case .drop(let shadow):
        let color = shadow.color
        var cast = image.copy()
        cast.multiply(
          Array(repeating: 0, count: 12) + [color.r * color.a, color.g * color.a, color.b * color.a, color.a],
          bias: [0, 0, 0, 0])
        if shadow.blur > 0 { cast.blur(shadow.blur / 2 * scale) }
        image.composite(over: cast, offset: CGSize(width: shadow.offset.width * scale, height: shadow.offset.height * scale))
      }
    }
    return image.image()
  }

  static func snapshot(_ layer: CALayer, rect: CGRect, scale: CGFloat) -> CGImage? {
    guard rect.width > 0, rect.height > 0 else { return nil }
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    format.preferredRange = .standard
    return UIGraphicsImageRenderer(size: rect.size, format: format).image { context in
      context.cgContext.translateBy(x: -rect.minX, y: -rect.minY)
      layer.render(in: context.cgContext)
    }.cgImage
  }

  static func hierarchy(_ view: UIView, rect: CGRect, scale: CGFloat) -> CGImage? {
    guard rect.width > 0, rect.height > 0 else { return nil }
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    format.preferredRange = .standard
    return UIGraphicsImageRenderer(size: rect.size, format: format).image { _ in
      view.drawHierarchy(in: CGRect(origin: .zero, size: rect.size), afterScreenUpdates: true)
    }.cgImage
  }

  static func display(_ layer: CALayer) {
    layer.displayIfNeeded()
    for sublayer in layer.sublayers ?? [] where !sublayer.isHidden { display(sublayer) }
  }

  static func extent(of layer: CALayer, in root: CALayer) -> CGRect {
    var rect = root.convert(layer.bounds, from: layer)
    if layer.shadowOpacity > 0 {
      let reach = layer.shadowRadius * 3 + max(abs(layer.shadowOffset.width), abs(layer.shadowOffset.height))
      rect = rect.insetBy(dx: -reach, dy: -reach)
    }
    if layer !== root, layer.masksToBounds || layer.mask != nil { return rect }
    for sublayer in layer.sublayers ?? [] where !sublayer.isHidden {
      rect = rect.union(extent(of: sublayer, in: root))
    }
    return rect
  }
}

func drawShadow(_ context: CGContext, _ path: CGPath, color: SnColor, offset: CGSize, blur: CGFloat, evenOdd: Bool) {
  guard let cgColor = color.cgColor else { return }
  let box = path.boundingBoxOfPath
  let area = context.boundingBoxOfClipPath
  let shift = box.maxX - area.minX + blur * 4 + abs(offset.width) + 64
  let base = context.ctm
  let scale = (abs(base.a * base.d - base.b * base.c)).squareRoot()
  let mapped = CGSize(width: shift + offset.width, height: offset.height).applying(
    CGAffineTransform(a: base.a / scale, b: base.b / scale, c: base.c / scale, d: base.d / scale, tx: 0, ty: 0))
  context.saveGState()
  context.setShadow(offset: mapped, blur: blur, color: cgColor)
  context.translateBy(x: -shift, y: 0)
  context.addPath(path)
  context.setFillColor(gray: 0, alpha: 1)
  context.fillPath(using: evenOdd ? .evenOdd : .winding)
  context.restoreGState()
}

let roundShapes: Array<CGFloat> = [1, 1, 1, 1]

func shapedPath(_ box: CGRect, radii: Array<CGSize>, shapes: Array<CGFloat>, insets: Array<CGFloat>) -> CGPath? {
  guard shapes.contains(where: { $0 != 1 }) else { return nil }
  let rect = [box.minX, box.minY, box.width, box.height].map { Float($0) }
  let corners = radii.flatMap { [Float($0.width), Float($0.height)] }
  let curves = shapes.map { Float($0) }
  let edges = insets.map { Float($0) }
  let contour = sn_contour(rect, corners, curves, edges)
  let path = CGMutablePath()
  var at = 0
  func point() -> CGPoint {
    defer { at += 2 }
    return CGPoint(x: CGFloat(contour.points[at]), y: CGFloat(contour.points[at + 1]))
  }
  for index in 0..<contour.verb_count {
    switch contour.verbs[index] {
    case 0: path.move(to: point())
    case 1: path.addLine(to: point())
    case 3:
      let (first, second, end) = (point(), point(), point())
      path.addCurve(to: end, control1: first, control2: second)
    default: path.closeSubpath()
    }
  }
  return path
}

func grow(_ radii: Array<CGSize>, by amount: CGFloat) -> Array<CGSize> {
  radii.map {
    $0.width > 0 && $0.height > 0
      ? CGSize(width: max(0, $0.width + amount), height: max(0, $0.height + amount)) : .zero
  }
}

func shrink(_ radii: Array<CGSize>, top: CGFloat, right: CGFloat, bottom: CGFloat, left: CGFloat) -> Array<CGSize> {
  [
    CGSize(width: max(0, radii[0].width - left), height: max(0, radii[0].height - top)),
    CGSize(width: max(0, radii[1].width - right), height: max(0, radii[1].height - top)),
    CGSize(width: max(0, radii[2].width - right), height: max(0, radii[2].height - bottom)),
    CGSize(width: max(0, radii[3].width - left), height: max(0, radii[3].height - bottom)),
  ]
}

func shrink(_ radii: Array<CGSize>, by edges: UIEdgeInsets) -> Array<CGSize> {
  shrink(radii, top: edges.top, right: edges.right, bottom: edges.bottom, left: edges.left)
}

final class ShadowLayer: CALayer {
  nonisolated(unsafe) private static let patches = NSCache<NSString, CGImage>()

  func show(_ shadows: Array<Shadow>, area: CGRect, radii: Array<CGSize>, shapes: Array<CGFloat> = roundShapes) {
    let reach = ceil((shadows.map(\.reach).max() ?? 0) * contentsScale - 0.001) / contentsScale
    frame = area.insetBy(dx: -reach, dy: -reach)
    let runs = Self.runs(shadows, full: contentsScale)
    if runs.allSatisfy({ $0.scale >= contentsScale }) {
      sublayers = nil
      mask = nil
      shouldRasterize = false
      Self.place(self, shadows, size: area.size, radii: radii, shapes: shapes, reach: reach, isClipped: true)
      return
    }
    contents = nil
    var layers = sublayers ?? []
    while layers.count < runs.count {
      let layer = CALayer()
      addSublayer(layer)
      layers.append(layer)
    }
    while layers.count > runs.count { layers.removeLast().removeFromSuperlayer() }
    for (layer, run) in zip(layers, runs) {
      layer.contentsScale = run.scale
      Self.place(layer, run.shadows, size: area.size, radii: radii, shapes: shapes, reach: reach, isClipped: false)
    }
    let cutout = mask as? CAShapeLayer ?? CAShapeLayer()
    let outline = CGMutablePath()
    outline.addRect(bounds.insetBy(dx: -bounds.width, dy: -bounds.height))
    let box = CGRect(origin: CGPoint(x: reach, y: reach), size: area.size)
    outline.addPath(
      shapedPath(box, radii: radii, shapes: shapes, insets: [0, 0, 0, 0]) ?? roundedPath(box, radii: radii))
    cutout.frame = bounds
    cutout.fillRule = .evenOdd
    cutout.path = outline
    mask = cutout
    rasterizationScale = contentsScale
    shouldRasterize = true
  }

  private static func runs(_ shadows: Array<Shadow>, full: CGFloat) -> Array<(scale: CGFloat, shadows: Array<Shadow>)> {
    var out: Array<(scale: CGFloat, shadows: Array<Shadow>)> = []
    for shadow in shadows.reversed() {
      let scale = shadow.blur <= 0 ? full : min(full, 8 / shadow.blur)
      if let last = out.last, last.scale == scale {
        out[out.count - 1].shadows.append(shadow)
      } else {
        out.append((scale, [shadow]))
      }
    }
    return out.map { ($0.scale, $0.shadows.reversed()) }
  }

  private static func place(
    _ layer: CALayer, _ shadows: Array<Shadow>, size area: CGSize, radii: Array<CGSize>, shapes: Array<CGFloat>,
    reach: CGFloat, isClipped: Bool
  ) {
    let scale = layer.contentsScale
    let corner = radii.map { max($0.width, $0.height) }.max() ?? 0
    let blur = shadows.map(\.blur).max() ?? 0
    let edge = ceil(corner + reach + blur / 2) + 1
    let middle = max(2, ceil(4 / scale))
    let stretchesX = area.width > edge * 2 + middle + 2
    let stretchesY = area.height > edge * 2 + middle + 2
    let size = CGSize(
      width: stretchesX ? edge * 2 + middle : area.width, height: stretchesY ? edge * 2 + middle : area.height)
    let box = CGRect(origin: CGPoint(x: reach, y: reach), size: size)
    let natural = CGSize(width: size.width + reach * 2, height: size.height + reach * 2)
    let bounds = CGRect(
      x: 0, y: 0, width: ceil(natural.width * scale) / scale, height: ceil(natural.height * scale) / scale)
    if let parent = layer.superlayer as? ShadowLayer {
      layer.frame = CGRect(
        x: 0, y: 0, width: parent.bounds.width + bounds.width - natural.width,
        height: parent.bounds.height + bounds.height - natural.height)
    }
    layer.contents = patch(
      shadows, radii: radii, shapes: shapes, box: box, bounds: bounds, scale: scale, isClipped: isClipped)
    layer.contentsCenter = CGRect(
      x: stretchesX ? (reach + edge) / bounds.width : 0, y: stretchesY ? (reach + edge) / bounds.height : 0,
      width: stretchesX ? middle / bounds.width : 1, height: stretchesY ? middle / bounds.height : 1)
  }

  private static func patch(
    _ shadows: Array<Shadow>, radii: Array<CGSize>, shapes: Array<CGFloat>, box: CGRect, bounds: CGRect,
    scale: CGFloat, isClipped: Bool
  ) -> CGImage? {
    let key = "\(shadows) \(radii) \(shapes) \(box) \(bounds.size) \(scale) \(isClipped)" as NSString
    if let image = patches.object(forKey: key) { return image }
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    format.preferredRange = .standard
    let image = UIGraphicsImageRenderer(size: bounds.size, format: format).image { renderer in
      paint(renderer.cgContext, shadows, radii: radii, shapes: shapes, box: box, bounds: bounds, isClipped: isClipped)
    }.cgImage
    if let image { patches.setObject(image, forKey: key) }
    return image
  }

  private static func paint(
    _ context: CGContext, _ shadows: Array<Shadow>, radii: Array<CGSize>, shapes: Array<CGFloat>, box: CGRect,
    bounds: CGRect, isClipped: Bool
  ) {
    if isClipped {
      context.addRect(bounds)
      context.addPath(shapedPath(box, radii: radii, shapes: shapes, insets: [0, 0, 0, 0]) ?? roundedPath(box, radii: radii))
      context.clip(using: .evenOdd)
    }
    for shadow in shadows.reversed() {
      let moved = box.offsetBy(dx: shadow.offset.width, dy: shadow.offset.height)
      let spread = -shadow.spread
      let shape =
        shapedPath(moved, radii: radii, shapes: shapes, insets: [spread, spread, spread, spread])
        ?? roundedPath(moved.insetBy(dx: spread, dy: spread), radii: grow(radii, by: shadow.spread))
      if shadow.blur <= 0 {
        guard let color = shadow.color.cgColor else { continue }
        context.addPath(shape)
        context.setFillColor(color)
        context.fillPath()
      } else {
        drawShadow(context, shape, color: shadow.color, offset: .zero, blur: shadow.blur, evenOdd: false)
      }
    }
  }
}

func drawInsetShadows(
  _ context: CGContext, _ shadows: Array<Shadow>, padding box: CGRect, radii: Array<CGSize>,
  contour: (box: CGRect, radii: Array<CGSize>, shapes: Array<CGFloat>, insets: Array<CGFloat>)? = nil
) {
  guard !shadows.isEmpty else { return }
  context.saveGState()
  context.addPath(
    contour.flatMap { shapedPath($0.box, radii: $0.radii, shapes: $0.shapes, insets: $0.insets) }
      ?? roundedPath(box, radii: radii))
  context.clip()
  for shadow in shadows.reversed() {
    let hole = box.insetBy(dx: shadow.spread, dy: shadow.spread).offsetBy(dx: shadow.offset.width, dy: shadow.offset.height)
    let holeRadii = grow(radii, by: -shadow.spread)
    let path = CGMutablePath()
    path.addRect(box.insetBy(dx: -shadow.reach - 8, dy: -shadow.reach - 8))
    if hole.width > 0, hole.height > 0 {
      let shaped = contour.flatMap {
        shapedPath(
          $0.box.offsetBy(dx: shadow.offset.width, dy: shadow.offset.height), radii: $0.radii, shapes: $0.shapes,
          insets: $0.insets.map { $0 + shadow.spread })
      }
      path.addPath(shaped ?? roundedPath(hole, radii: holeRadii))
    }
    if shadow.blur <= 0 {
      guard let color = shadow.color.cgColor else { continue }
      context.addPath(path)
      context.setFillColor(color)
      context.fillPath(using: .evenOdd)
    } else {
      drawShadow(context, path, color: shadow.color, offset: .zero, blur: shadow.blur, evenOdd: true)
    }
  }
  context.restoreGState()
}

func tileOrigins(_ start: CGFloat, _ step: CGFloat, _ low: CGFloat, _ high: CGFloat) -> Array<CGFloat> {
  guard step > 0 else { return [start] }
  var at = start - ((start - low) / step).rounded(.up) * step
  var out: Array<CGFloat> = []
  while at < high, out.count < 1024 {
    out.append(at)
    at += step
  }
  return out
}

private let backgroundBlends: Array<CGBlendMode> = [
  .normal, .multiply, .screen, .overlay, .darken, .lighten, .colorDodge, .colorBurn, .hardLight, .softLight,
  .difference, .exclusion, .hue, .saturation, .color, .luminosity,
]

func drawBackground(_ context: CGContext, _ background: Background, clip: CGPath, area: CGRect) {
  let tile = background.tile
  guard tile.width > 0, tile.height > 0 else { return }
  let gradient = background.gradient
  let image = background.image.map { UIImage(cgImage: $0) }
  guard gradient != nil || image != nil else { return }
  let xs = tileOrigins(tile.minX, background.step.width, area.minX, area.maxX)
  let ys = tileOrigins(tile.minY, background.step.height, area.minY, area.maxY)
  context.saveGState()
  context.addPath(clip)
  context.clip()
  let blend = backgroundBlends[Int(min(background.blend, 15))]
  context.setBlendMode(blend)
  if background.pixelated {
    context.interpolationQuality = .none
  }
  UIGraphicsPushContext(context)
  defer {
    UIGraphicsPopContext()
    context.restoreGState()
  }
  if let cgImage = background.image, background.step == tile.size, !background.pixelated, let x = xs.first,
    let y = ys.first
  {
    context.translateBy(x: 0, y: 2 * y + tile.height)
    context.scaleBy(x: 1, y: -1)
    context.draw(cgImage, in: CGRect(origin: CGPoint(x: x, y: y), size: tile.size), byTiling: true)
    return
  }
  let options: CGGradientDrawingOptions = [.drawsBeforeStartLocation, .drawsAfterEndLocation]
  for y in ys {
    for x in xs {
      let rect = CGRect(x: x, y: y, width: tile.width, height: tile.height)
      guard rect.intersects(area) else { continue }
      if let image {
        let device = context.convertToDeviceSpace(rect)
        let left = device.minX.rounded()
        let top = device.minY.rounded()
        image.draw(
          in: context.convertToUserSpace(
            CGRect(x: left, y: top, width: device.maxX.rounded() - left, height: device.maxY.rounded() - top)),
          blendMode: blend, alpha: 1)
        continue
      }
      guard let gradient else { continue }
      context.saveGState()
      context.clip(to: rect)
      context.translateBy(x: x, y: y)
      switch background.kind {
      case 2:
        context.drawLinearGradient(gradient, start: background.start, end: background.end, options: options)
      case 3:
        let radius = background.radius
        context.translateBy(x: background.center.x, y: background.center.y)
        context.scaleBy(x: 1, y: radius.width > 0 ? radius.height / radius.width : 1)
        context.drawRadialGradient(
          gradient, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: radius.width, options: options)
      default:
        CGContextDrawConicGradient(context, gradient, background.center, (background.angle - 90) * .pi / 180)
      }
      context.restoreGState()
    }
  }
}

struct Edges: Equatable {
  var widths: Array<CGFloat>
  var colors: Array<CGColor?>
  var inner: Array<CGColor?>
  var styles: Array<UInt8>
}

func insetBox(_ rect: CGRect, _ radii: Array<CGSize>, _ edges: Array<CGFloat>) -> (CGRect, Array<CGSize>) {
  let frame = CGRect(
    x: rect.minX + edges[3], y: rect.minY + edges[0], width: max(0, rect.width - edges[1] - edges[3]),
    height: max(0, rect.height - edges[0] - edges[2]))
  return (frame, shrink(radii, top: edges[0], right: edges[1], bottom: edges[2], left: edges[3]))
}

private func dash(_ context: CGContext, _ kind: UInt8, _ intervals: Array<Float>) {
  guard kind != 0 else { return }
  context.setLineCap(kind == 2 ? .round : .butt)
  context.setLineDash(phase: 0, lengths: intervals.map { CGFloat($0) })
}

private func argb(_ color: CGColor?) -> UInt32 {
  guard let rgb = color?.converted(to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil),
    let parts = rgb.components, parts.count >= 4
  else { return 0 }
  let byte = { (value: CGFloat) in UInt32((min(max(value, 0), 1) * 255).rounded()) }
  return byte(parts[3]) << 24 | byte(parts[0]) << 16 | byte(parts[1]) << 8 | byte(parts[2])
}

private func dashedSideClips(_ side: Int, _ edges: Edges) -> Bool {
  let widths = edges.widths.map { Float($0) }
  let colors = edges.colors.map(argb)
  return sn_dashed_side_clips(UInt8(side), widths, edges.styles, colors)
}

private func mitered(_ side: Int, _ edges: Edges) -> Bool {
  [(side + 1) % 4, (side + 3) % 4].contains { other in
    edges.widths[other] > 0 && (argb(edges.colors[other]) != argb(edges.colors[side]) || edges.styles[other] != edges.styles[side])
  }
}

func drawTableEdges(_ context: CGContext, _ edges: Array<TableEdge>, bounds: CGRect, holes: Array<CGRect>) {
  guard !edges.isEmpty else { return }
  context.saveGState()
  defer { context.restoreGState() }
  if !holes.isEmpty {
    context.addRect(holes.reduce(bounds) { $0.union($1) }.insetBy(dx: -100, dy: -100))
    for hole in holes { context.addRect(hole) }
    context.clip(using: .evenOdd)
  }
  for edge in edges {
    guard let color = edge.color else { continue }
    if edge.kind == 0 {
      context.setFillColor(color)
      context.fill(edge.rect)
      continue
    }
    context.saveGState()
    context.setStrokeColor(color)
    context.setLineWidth(edge.width)
    dash(context, edge.kind, edge.intervals)
    context.addLines(between: [edge.start, edge.end])
    context.strokePath()
    context.restoreGState()
  }
}

func drawBorders(
  _ context: CGContext, _ rect: CGRect, radii: Array<CGSize>, shapes: Array<CGFloat> = roundShapes, _ edges: Edges
) {
  let w = edges.widths
  let device = context.userSpaceToDeviceSpaceTransform
  let scale = max(1, hypot(device.a, device.b))
  guard w.contains(where: { $0 > 0 }) else { return }
  func ring(_ insets: Array<CGFloat>) -> CGPath {
    if let path = shapedPath(rect, radii: radii, shapes: shapes, insets: insets) { return path }
    let (frame, frameRadii) = insetBox(rect, radii, insets)
    return roundedPath(frame, radii: frameRadii)
  }
  let outer = ring([0, 0, 0, 0])
  let inner = ring(w)
  context.saveGState()
  defer { context.restoreGState() }
  context.addPath(outer)
  context.addPath(inner)
  let sides = (0..<4).filter { w[$0] > 0 }
  if let first = edges.colors[sides[0]],
    sides.allSatisfy({ edges.styles[$0] == 0 && edges.colors[$0].map { $0 == first } ?? false })
  {
    context.setFillColor(first)
    context.fillPath(using: .evenOdd)
    return
  }
  context.clip(using: .evenOdd)
  let reach = min(
    w[0] + w[2] > 0 ? rect.height / (w[0] + w[2]) : .infinity, w[1] + w[3] > 0 ? rect.width / (w[1] + w[3]) : .infinity)
  let corners = [
    (CGPoint(x: rect.minX, y: rect.minY), CGPoint(x: rect.minX + w[3] * reach, y: rect.minY + w[0] * reach)),
    (CGPoint(x: rect.maxX, y: rect.minY), CGPoint(x: rect.maxX - w[1] * reach, y: rect.minY + w[0] * reach)),
    (CGPoint(x: rect.maxX, y: rect.maxY), CGPoint(x: rect.maxX - w[1] * reach, y: rect.maxY - w[2] * reach)),
    (CGPoint(x: rect.minX, y: rect.maxY), CGPoint(x: rect.minX + w[3] * reach, y: rect.maxY - w[2] * reach)),
  ]
  for side in 0..<4 {
    guard w[side] > 0, let color = edges.colors[side] else { continue }
    let (a, innerA) = corners[side]
    let (b, innerB) = corners[(side + 1) % 4]
    let width = w[side]
    let dashed = edges.styles[side] == 1 || edges.styles[side] == 2
    let curved = radii.contains { $0.width > 0 && $0.height > 0 }
    context.saveGState()
    if !dashed || curved || dashedSideClips(side, edges) {
      context.addLines(between: [a, b, innerB, innerA])
      context.closePath()
      if dashed && curved && !mitered(side, edges) {
        context.setShouldAntialias(false)
      }
      context.clip()
      context.setShouldAntialias(true)
    }
    switch edges.styles[side] {
    case 1, 2:
      let dotted = edges.styles[side] == 2
      context.setStrokeColor(color)
      if curved {
        let halves = w.map { ($0 * scale / 2).rounded(.down) / scale }
        let dashes: SnRoundedDashes
        if shapes.contains(where: { $0 != 1 }) {
          let frame = [rect.minX, rect.minY, rect.width, rect.height].map { Float($0) }
          let corners = radii.flatMap { [Float($0.width), Float($0.height)] }
          dashes = sn_contoured_dashes(
            dotted, Float(width), frame, corners, shapes.map { Float($0) }, halves.map { Float($0) }, Float(scale))
        } else {
          let (middle, middleRadii) = insetBox(rect, radii, halves)
          let frame = [middle.minX, middle.minY, middle.width, middle.height].map { Float($0) }
          let corners = middleRadii.flatMap { [Float($0.width), Float($0.height)] }
          dashes = sn_rounded_dashes(dotted, Float(width), frame, corners, Float(scale))
        }
        let data = dashes.len > 0 ? Array(UnsafeBufferPointer(start: dashes.data, count: dashes.len)) : []
        let widest = max(width, w[(side + 1) % 4], w[(side + 3) % 4])
        if dashes.kind == 0 {
          context.addPath(ring(halves))
        }
        var index = 0
        while index < data.count {
          let count = Int(data[index])
          let points = (0..<count).map { CGPoint(x: CGFloat(data[index + 1 + $0 * 2]), y: CGFloat(data[index + 2 + $0 * 2])) }
          index += 1 + count * 2
          if dashes.kind == 2, let center = points.first {
            context.addEllipse(in: CGRect(x: center.x - width / 2, y: center.y - width / 2, width: width, height: width))
          } else {
            context.addLines(between: points)
          }
        }
        if dashes.kind == 2 {
          context.setFillColor(color)
          context.fillPath()
        } else {
          context.setLineWidth(widest * 2.2)
          context.strokePath()
        }
      } else {
        let strip = [
          [rect.minX, rect.minY, rect.maxX, rect.minY + w[0]],
          [rect.maxX - w[1], rect.minY, rect.maxX, rect.maxY],
          [rect.minX, rect.maxY - w[2], rect.maxX, rect.maxY],
          [rect.minX, rect.minY, rect.minX + w[3], rect.maxY],
        ][side].map { Float($0) }
        var line = SnBorderLine()
        if sn_border_line(dotted, strip, side % 2 == 0, Float(scale), &line) {
          context.setFillColor(color)
          let dots = [line.dots.0, line.dots.1].prefix(Int(line.dot_count))
          for dot in dots {
            context.fill(CGRect(x: CGFloat(dot.0), y: CGFloat(dot.1), width: CGFloat(dot.2), height: CGFloat(dot.3)))
          }
          context.addLines(between: [
            CGPoint(x: CGFloat(line.from.0), y: CGFloat(line.from.1)), CGPoint(x: CGFloat(line.to.0), y: CGFloat(line.to.1)),
          ])
          context.setLineWidth(CGFloat(line.width))
          dash(context, line.kind, [line.intervals.0, line.intervals.1])
          context.strokePath()
        }
      }
    case 3:
      context.addPath(outer)
      context.addPath(ring(w.map { ($0 * scale / 3).rounded() / scale }))
      context.addPath(ring(w.map { ($0 * scale * 2 / 3).rounded() / scale }))
      context.addPath(inner)
      context.setFillColor(color)
      context.fillPath(using: .evenOdd)
    case 4:
      context.setFillColor(color)
      context.fill(rect)
      if let innerColor = edges.inner[side] {
        context.addPath(ring(w.map { ($0 * scale / 2).rounded(.up) / scale }))
        context.setFillColor(innerColor)
        context.fillPath()
      }
    default:
      context.setFillColor(color)
      context.fill(rect)
    }
    context.restoreGState()
  }
}

final class OutlineLayer: CALayer {
  private var ring: CGRect = .zero
  private var radii = Array(repeating: CGSize.zero, count: 4)
  private var width: CGFloat = 0
  private var edges: Edges?
  private var auto = false
  private var color: CGColor?

  override init() {
    super.init()
  }

  override init(layer: Any) {
    super.init(layer: layer)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  func show(
    width: CGFloat, style: UInt8, color: SnColor, shades: (dark: SnColor, light: SnColor), offset: CGFloat,
    size: CGSize, radii: Array<CGSize>
  ) {
    auto = style == 1
    let ring = auto ? max(2, width) : width
    let outer = CGRect(origin: .zero, size: size).insetBy(dx: -offset - ring, dy: -offset - ring)
    frame = outer
    self.ring = CGRect(origin: .zero, size: outer.size)
    self.radii = grow(radii, by: offset + ring)
    self.width = ring
    self.color = color.cgColor
    let dark = shades.dark.cgColor
    let light = shades.light.cgColor
    let solid = Array(repeating: color.cgColor, count: 4)
    let topLeft = { (first: CGColor?, second: CGColor?) in [first, second, second, first] }
    let (colors, inner, code): (Array<CGColor?>, Array<CGColor?>, UInt8) =
      switch style {
      case 3: (solid, solid, 1)
      case 4: (solid, solid, 2)
      case 5: (solid, solid, 3)
      case 6: (topLeft(dark, light), topLeft(light, dark), 4)
      case 7: (topLeft(light, dark), topLeft(dark, light), 4)
      case 8: (topLeft(dark, light), topLeft(dark, light), 0)
      case 9: (topLeft(light, dark), topLeft(light, dark), 0)
      default: (solid, solid, 0)
      }
    edges = Edges(widths: Array(repeating: ring, count: 4), colors: colors, inner: inner, styles: Array(repeating: code, count: 4))
    setNeedsDisplay()
  }

  override func draw(in context: CGContext) {
    guard let edges else { return }
    drawBorders(context, ring, radii: radii, edges)
    guard auto else { return }
    let (inside, insideRadii) = insetBox(ring, radii, Array(repeating: width, count: 4))
    let (hole, holeRadii) = insetBox(inside, insideRadii, [1, 1, 1, 1])
    context.addPath(roundedPath(inside, radii: insideRadii))
    context.addPath(roundedPath(hole, radii: holeRadii))
    context.setFillColor(UIColor.white.cgColor)
    context.fillPath(using: .evenOdd)
  }
}

@MainActor
struct Pixels {
  private var buffer: vImage_Buffer
  private var data: Data

  init?(_ image: CGImage) {
    let width = image.width
    let height = image.height
    guard width > 0, height > 0 else { return nil }
    let rowBytes = width * 4
    data = Data(count: rowBytes * height)
    buffer = vImage_Buffer(data: nil, height: vImagePixelCount(height), width: vImagePixelCount(width), rowBytes: rowBytes)
    let drawn = data.withUnsafeMutableBytes { bytes -> Bool in
      guard
        let context = CGContext(
          data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: rowBytes,
          space: Effecter.space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      else { return false }
      context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
      return true
    }
    guard drawn else { return nil }
  }

  private init(buffer: vImage_Buffer, data: Data) {
    self.buffer = buffer
    self.data = data
  }

  func copy() -> Pixels {
    Pixels(buffer: buffer, data: Data(data))
  }

  private mutating func edit(_ body: (inout vImage_Buffer) -> Void) {
    data.withUnsafeMutableBytes { bytes in
      buffer.data = bytes.baseAddress
      body(&buffer)
      buffer.data = nil
    }
  }

  mutating func withBytes(_ body: (UnsafeMutablePointer<UInt8>, UInt32, UInt32) -> Void) {
    let (width, height) = (UInt32(buffer.width), UInt32(buffer.height))
    data.withUnsafeMutableBytes { bytes in
      guard let base = bytes.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
      body(base, width, height)
    }
  }

  mutating func premultiply() {
    edit { vImagePremultiplyData_RGBA8888(&$0, &$0, vImage_Flags(kvImageNoFlags)) }
  }

  mutating func unpremultiply() {
    edit { vImageUnpremultiplyData_RGBA8888(&$0, &$0, vImage_Flags(kvImageNoFlags)) }
  }

  mutating func multiply(_ matrix: Array<Float>, bias: Array<Float>) {
    let divisor: Int32 = 256
    let weights = matrix.map { Int16(max(-32768, min(32767, ($0 * Float(divisor)).rounded()))) }
    let offsets = bias.map { Int32(($0 * 255 * Float(divisor)).rounded()) }
    edit { buffer in
      _ = weights.withUnsafeBufferPointer { weights in
        offsets.withUnsafeBufferPointer { offsets in
          vImageMatrixMultiply_ARGB8888(
            &buffer, &buffer, weights.baseAddress!, divisor, nil, offsets.baseAddress, vImage_Flags(kvImageNoFlags))
        }
      }
    }
  }

  mutating func blur(_ sigma: CGFloat) {
    guard sigma >= 0.5 else { return }
    let ideal = (12 * sigma * sigma / 3 + 1).squareRoot()
    var low = Int(ideal.rounded(.down))
    if low % 2 == 0 { low -= 1 }
    let split = Int(((12 * sigma * sigma - CGFloat(3 * low * low + 12 * low + 9)) / CGFloat(-4 * low - 4)).rounded())
    let count = data.count
    var scratch = Data(count: count)
    var background: Array<UInt8> = [0, 0, 0, 0]
    for pass in 0..<3 {
      let size = UInt32(pass < split ? low : low + 2)
      guard size > 1 else { continue }
      edit { buffer in
        scratch.withUnsafeMutableBytes { bytes in
          var target = buffer
          target.data = bytes.baseAddress
          vImageBoxConvolve_ARGB8888(
            &buffer, &target, nil, 0, 0, size, size, &background, vImage_Flags(kvImageBackgroundColorFill))
          memcpy(buffer.data, target.data, count)
        }
      }
    }
  }

  mutating func composite(over below: Pixels, offset: CGSize) {
    guard let top = image(), let shadow = below.image() else { return }
    let width = Int(buffer.width)
    let height = Int(buffer.height)
    let rowBytes = buffer.rowBytes
    data.withUnsafeMutableBytes { bytes in
      memset(bytes.baseAddress, 0, bytes.count)
      guard
        let context = CGContext(
          data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: rowBytes,
          space: Effecter.space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      else { return }
      let frame = CGRect(x: 0, y: 0, width: width, height: height)
      context.draw(shadow, in: frame.offsetBy(dx: offset.width, dy: -offset.height))
      context.draw(top, in: frame)
    }
  }

  func image() -> CGImage? {
    guard let provider = CGDataProvider(data: data as CFData) else { return nil }
    return CGImage(
      width: Int(buffer.width), height: Int(buffer.height), bitsPerComponent: 8, bitsPerPixel: 32,
      bytesPerRow: buffer.rowBytes, space: Effecter.space,
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: provider,
      decode: nil, shouldInterpolate: true, intent: .defaultIntent)
  }
}
