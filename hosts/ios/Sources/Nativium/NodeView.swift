import CoreText
import NativiumCore
import UIKit

enum ViewKind {
  case box, text, toggle, image, vector, scroller, field, area

  var isReusable: Bool {
    switch self {
    case .box, .text, .toggle, .image, .vector: true
    case .scroller, .field, .area: false
    }
  }
}

struct Node {
  var id: UInt32
  var parent: UInt32
  var index: Int
  var tag: String
  var disabled: Bool
  var frame: CGRect
  var visible: Bool
  var clips: Bool
  var clipContent: Bool
  var clipInset: UIEdgeInsets
  var clipRadii: Array<CGSize>
  var opacity: CGFloat
  var background: SnColor
  var borderWidths: Array<CGFloat>
  var borderColors: Array<SnColor>
  var borderInnerColors: Array<SnColor>
  var borderStyles: Array<UInt8>
  var radii: Array<CGSize>
  var shapes: Array<CGFloat>
  var padding: Array<CGFloat>
  var text: String
  var baseline: CGFloat
  var rtl: Bool
  var wordSpacing: CGFloat
  var orientation: UInt8
  var color: SnColor
  var textStyle: TextStyle
  var placeholderStyle: TextStyle
  var textAlign: UInt8
  var control: UInt8
  var checked: Bool
  var indeterminate: Bool
  var pressed: Bool
  var readonly: Bool
  var appearance: Bool
  var accent: SnColor
  var placeholderColor: SnColor
  var caretColor: SnColor
  var isDark: Bool
  var scroll: UInt8
  var contentSize: CGSize
  var scrollOrigin: CGPoint
  var image: String
  var imageRect: CGRect
  var pixelated: Bool
  var imageOrientation: UInt8
  var drawnRect: CGRect {
    imageOrientation >= 5
      ? CGRect(x: imageRect.minX, y: imageRect.minY, width: imageRect.height, height: imageRect.width) : imageRect
  }
  var svg: UInt64
  var transform: CATransform3D
  var paintOrder: Int
  var isStacking: Bool
  var layerParent: UInt32
  var chain: UInt32
  var proxies: Int
  var pieces: UInt64
  var clip: UInt64
  var mask: UInt64
  var pointerEvents: Bool
  var outlineWidth: CGFloat
  var outlineStyle: UInt8
  var outlineColor: SnColor
  var outlineShades: (dark: SnColor, light: SnColor)
  var outlineOffset: CGFloat
  var overscroll: (x: UInt8, y: UInt8)
  var resizer: UInt8
  var effects: UInt8
  var effectsKey: UInt64
  var blend: UInt8

  init(_ node: SnNode) {
    id = node.id
    parent = node.parent
    index = Int(node.index)
    tag = String(node.tag)
    disabled = node.disabled
    frame = CGRect(x: CGFloat(node.x), y: CGFloat(node.y), width: CGFloat(node.width), height: CGFloat(node.height))
    visible = node.visible
    clips = node.clips
    clipContent = node.clip_content
    let ci = node.clip_inset
    clipInset = UIEdgeInsets(top: CGFloat(ci.0), left: CGFloat(ci.3), bottom: CGFloat(ci.2), right: CGFloat(ci.1))
    let cr = node.clip_radii
    clipRadii = [(cr.0, cr.1), (cr.2, cr.3), (cr.4, cr.5), (cr.6, cr.7)].map {
      CGSize(width: CGFloat($0.0), height: CGFloat($0.1))
    }
    opacity = CGFloat(node.opacity)
    background = node.background
    let widths = node.border_width
    borderWidths = [widths.0, widths.1, widths.2, widths.3].map { CGFloat($0) }
    let colors = node.border_color
    borderColors = [colors.0, colors.1, colors.2, colors.3]
    let inner = node.border_inner_color
    borderInnerColors = [inner.0, inner.1, inner.2, inner.3]
    let styles = node.border_style
    borderStyles = [styles.0, styles.1, styles.2, styles.3]
    let r = node.border_radius
    radii = [(r.0, r.1), (r.2, r.3), (r.4, r.5), (r.6, r.7)].map { CGSize(width: CGFloat($0.0), height: CGFloat($0.1)) }
    let cs = node.corner_shape
    shapes = [cs.0, cs.1, cs.2, cs.3].map { CGFloat($0) }
    let padding = node.padding
    self.padding = [padding.0, padding.1, padding.2, padding.3].map { CGFloat($0) }
    text = String(node.text)
    baseline = CGFloat(node.baseline)
    rtl = node.rtl
    wordSpacing = CGFloat(node.word_spacing)
    orientation = node.text_orientation
    color = node.color
    textStyle = TextStyle(node.font)
    placeholderStyle = TextStyle(node.placeholder_font)
    textAlign = node.text_align
    control = node.control
    checked = node.checked
    indeterminate = node.indeterminate
    pressed = node.pressed
    readonly = node.readonly
    appearance = node.appearance
    accent = node.accent
    placeholderColor = node.placeholder_color
    caretColor = node.caret_color
    isDark = node.dark
    scroll = node.scroll
    contentSize = CGSize(width: CGFloat(node.content_width), height: CGFloat(node.content_height))
    scrollOrigin = CGPoint(x: CGFloat(node.scroll_origin.0), y: CGFloat(node.scroll_origin.1))
    image = String(node.image)
    let rect = node.image_rect
    imageRect = CGRect(x: CGFloat(rect.0), y: CGFloat(rect.1), width: CGFloat(rect.2), height: CGFloat(rect.3))
    pixelated = node.pixelated
    imageOrientation = node.image_orientation
    svg = node.svg
    let t = node.transform
    let p = node.perspective
    transform = CATransform3DIdentity
    transform.m11 = CGFloat(t.0)
    transform.m12 = CGFloat(t.1)
    transform.m14 = CGFloat(p.0)
    transform.m21 = CGFloat(t.2)
    transform.m22 = CGFloat(t.3)
    transform.m24 = CGFloat(p.1)
    transform.m41 = CGFloat(t.4)
    transform.m42 = CGFloat(t.5)
    transform.m44 = CGFloat(p.2)
    paintOrder = Int(node.paint_order)
    isStacking = node.stacking
    layerParent = node.layer_parent
    chain = node.chain
    proxies = Int(node.proxies)
    pieces = node.pieces
    clip = node.clip
    mask = node.mask
    pointerEvents = node.pointer_events
    outlineWidth = CGFloat(node.outline_width)
    outlineStyle = node.outline_style
    outlineColor = node.outline_color
    outlineShades = (node.outline_shades.0, node.outline_shades.1)
    outlineOffset = CGFloat(node.outline_offset)
    overscroll = (node.overscroll.0, node.overscroll.1)
    resizer = node.resizer
    effects = node.effects
    effectsKey = node.effects_key
    blend = node.blend
  }

  var paintedFrame: CGRect {
    guard !CATransform3DIsIdentity(transform) else { return frame }
    let t = transform
    var out = CGRect.null
    for (x, y) in [(0, 0), (frame.width, 0), (0, frame.height), (frame.width, frame.height)] {
      let w = x * t.m14 + y * t.m24 + t.m44
      guard w > 1e-6 else { return .infinite }
      let point = CGPoint(x: (x * t.m11 + y * t.m21 + t.m41) / w, y: (x * t.m12 + y * t.m22 + t.m42) / w)
      out = out.union(CGRect(origin: point, size: .zero))
    }
    return out.offsetBy(dx: frame.minX, dy: frame.minY)
  }

  static let textEffect: UInt8 = 32

  var hasBoxEffects: Bool { effects & ~Self.textEffect != 0 }

  var hasTextPaint: Bool { effects & Self.textEffect != 0 }

  var wantsClipper: Bool { clips && kind == .box }

  var isTextControl: Bool { control == 1 || control == 2 }

  var kind: ViewKind {
    if control == 1 { return .field }
    if control == 2 { return .area }
    if scroll != 0, id != 0 { return .scroller }
    if [3, 4, 7, 8].contains(control) { return .toggle }
    if !image.isEmpty { return .image }
    if svg != 0 { return .vector }
    return text.isEmpty ? .box : .text
  }

  var contentInset: UIEdgeInsets {
    UIEdgeInsets(
      top: padding[0] + borderWidths[0], left: padding[3] + borderWidths[3],
      bottom: padding[2] + borderWidths[2], right: padding[1] + borderWidths[1])
  }
}

struct Decoration: Equatable {
  var origin: CGPoint = .zero
  var size: CGSize
  var background: CGColor?
  var edges: Edges
  var radii: Array<CGSize>
  var shapes: Array<CGFloat> = roundShapes
  var padding: Array<CGFloat> = [0, 0, 0, 0]
  var backgrounds: Array<Background> = []
  var inset: Array<Shadow> = []
  var tableEdges: Array<TableEdge> = []
  var holes: Array<CGRect> = []
  var clips: Array<CGRect> = []
}

final class Scroller: UIScrollView {
  let nodeID: UInt32
  let content = UIView()

  init(nodeID: UInt32) {
    self.nodeID = nodeID
    super.init(frame: .zero)
    contentInsetAdjustmentBehavior = .never
    delaysContentTouches = false
    addSubview(content)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func touchesShouldCancel(in view: UIView) -> Bool {
    true
  }

  override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    guard recognizer === panGestureRecognizer,
      let page = sequence(first: superview, next: { $0?.superview }).lazy.compactMap({ $0 as? NativiumView }).first
    else { return super.gestureRecognizerShouldBegin(recognizer) }
    let translation = panGestureRecognizer.translation(in: page)
    let location = panGestureRecognizer.location(in: page)
    let start = CGPoint(x: location.x - translation.x, y: location.y - translation.y)
    return page.allowsPan(at: start, along: translation) && super.gestureRecognizerShouldBegin(recognizer)
  }

  private(set) var origin = CGPoint.zero

  var position: CGPoint {
    CGPoint(x: contentOffset.x - origin.x, y: contentOffset.y - origin.y)
  }

  func offset(for position: CGPoint) -> CGPoint {
    clamp(CGPoint(x: position.x + origin.x, y: position.y + origin.y))
  }

  var maxOffset: CGPoint {
    CGPoint(
      x: max(-adjustedContentInset.left, contentSize.width + adjustedContentInset.right - bounds.width),
      y: max(-adjustedContentInset.top, contentSize.height + adjustedContentInset.bottom - bounds.height))
  }

  func clamp(_ point: CGPoint) -> CGPoint {
    let limit = maxOffset
    return CGPoint(
      x: min(max(point.x, -adjustedContentInset.left), limit.x),
      y: min(max(point.y, -adjustedContentInset.top), limit.y))
  }

  func update(
    content size: CGSize, origin start: CGPoint = .zero, axes: UInt8, overscroll: (x: UInt8, y: UInt8) = (0, 0)
  ) {
    let horizontal = axes & 1 != 0
    let vertical = axes & 2 != 0
    let next = CGSize(
      width: horizontal ? max(size.width, bounds.width) : bounds.width,
      height: vertical ? max(size.height, bounds.height) : bounds.height)
    if contentSize != next { contentSize = next }
    content.frame = CGRect(origin: .zero, size: next)
    content.bounds.origin = CGPoint(x: -start.x, y: -start.y)
    if origin != start {
      let shift = CGPoint(x: start.x - origin.x, y: start.y - origin.y)
      origin = start
      contentOffset = CGPoint(x: contentOffset.x + shift.x, y: contentOffset.y + shift.y)
    }
    isScrollEnabled = axes != 0
    bouncesHorizontally = overscroll.x != 2
    bouncesVertically = overscroll.y != 2
    alwaysBounceVertical = vertical && overscroll.y != 2
    let shown = axes & 4 == 0
    showsHorizontalScrollIndicator = horizontal && shown
    showsVerticalScrollIndicator = vertical && shown
    if !isTracking, !isDecelerating {
      let clamped = clamp(contentOffset)
      if clamped != contentOffset { contentOffset = clamped }
    }
  }
}

final class ClipProxy: UIView {
  let content = UIView()
  var size = CGSize.zero
  var radii: Array<CGSize> = []

  init() {
    super.init(frame: .zero)
    clipsToBounds = true
    isUserInteractionEnabled = false
    content.isUserInteractionEnabled = false
    addSubview(content)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    nil
  }
}

final class NodeView: UIView {
  override class var layerClass: AnyClass { NodeLayer.self }

  private static let blendModes: Array<String?> = [
    nil, "multiplyBlendMode", "screenBlendMode", "overlayBlendMode", "darkenBlendMode", "lightenBlendMode",
    "colorDodgeBlendMode", "colorBurnBlendMode", "hardLightBlendMode", "softLightBlendMode", "differenceBlendMode",
    "exclusionBlendMode", "hueBlendMode", "saturationBlendMode", "colorBlendMode", "luminosityBlendMode",
    "linearDodgeBlendMode", "linearBurnBlendMode",
  ]
  private(set) static var filtered = 0
  private static var dirty: Array<NodeView> = []
  private static var isScheduled = false
  private static var backdropPass: CFRunLoopObserver?
  private static let menuArrowBox: CGFloat = 15
  static let backdrops = NSHashTable<NodeView>.weakObjects()
  static let textClips = NSHashTable<NodeView>.weakObjects()

  private(set) var textLayer: TextLayer?
  private var toggle: ToggleLayer?
  private var slider: SwitchLayer?
  private var menuArrow: CAShapeLayer?
  private var imageClip: CALayer?
  private var imageLayer: CALayer?
  private var shadowLayer: ShadowLayer?
  private var outlineLayer: OutlineLayer?
  private var resizerLayer: ResizerLayer?
  private var clipText: ClipTextLayer?
  private var borderImageLayer: BorderImageLayer?
  private var backdropLayer: CALayer?
  private var backdropImage: CALayer?
  private var filterLayer: CALayer?
  var pieces: Array<Piece> = []
  var clipPath: CGPath?
  var maskImage: (image: CGImage, rect: CGRect)?
  var pieceContext: UInt32 = 0
  private(set) var pieceLayers: Array<CALayer> = []
  private static let snapshotted = NSHashTable<NodeView>.weakObjects()
  private static var clock: PieceClock?
  private var filterImage: CALayer?
  private let blank = CALayer()
  private var face: NodeLayer?
  private(set) var control: (any TextControl)?
  private(set) var scroller: Scroller?
  private(set) var clipper: UIView?
  var clipOffset = CGPoint.zero {
    didSet { if let clipper, scroller == nil, clipper.bounds.origin != clipOffset { clipper.bounds.origin = clipOffset } }
  }
  private(set) var embedded: UIView?
  private var embeddedAccent: CGColor?
  private var contentBox = CGRect.zero
  private(set) var inset = UIEdgeInsets.zero
  private(set) var contentRadii = Array(repeating: CGSize.zero, count: 4)
  private(set) var paintOrder = 0
  private var filterSteps: Array<FilterStep> = []
  private var backdropSteps: Array<FilterStep> = []
  private var blendMode: String?
  private var displayScale: CGFloat = 1
  private var displayAlpha: CGFloat = 1
  private var borderRadii = Array(repeating: CGSize.zero, count: 4)
  private var clipperRadii = Array(repeating: CGSize.zero, count: 4)
  private var borderShapes = roundShapes
  private var isDirty = false
  var kind = ViewKind.box
  var imageKey: String?
  var vector: SvgLayer?

  var contentView: UIView { scroller?.content ?? clipper ?? self }

  init() {
    super.init(frame: .zero)
    isOpaque = false
    layer.anchorPoint = .zero
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    nil
  }

  override func didMoveToSuperview() {
    super.didMoveToSuperview()
    placeFilter()
  }

  func childFrame(_ frame: CGRect) -> CGRect {
    scroller == nil && clipper == nil ? frame : frame.offsetBy(dx: -inset.left, dy: -inset.top)
  }

  static func scaleText(of view: UIView, to fontSize: CGFloat) {
    let category = NativiumView.category(for: Float(fontSize / 16))
    if !view.traitOverrides.contains(UITraitPreferredContentSizeCategory.self)
      || view.traitOverrides.preferredContentSizeCategory != category
    {
      view.traitOverrides.preferredContentSizeCategory = category
    }
  }

  func embed(_ view: UIView?, accent: CGColor? = nil, isDark: Bool = false, fontSize: CGFloat = 16) {
    if embedded !== view {
      if embedded?.superview === self || embedded?.superview === clipper { embedded?.removeFromSuperview() }
      embedded = view
      embeddedAccent = nil
      view?.tintColor = nil
    }
    guard let view else { return }
    let style: UIUserInterfaceStyle = isDark ? .dark : .light
    if view.overrideUserInterfaceStyle != style { view.overrideUserInterfaceStyle = style }
    Self.scaleText(of: view, to: fontSize)
    if embeddedAccent != accent {
      embeddedAccent = accent
      view.tintColor = accent.map { UIColor(cgColor: $0) }
    }
    let host = clipper ?? self
    if view.superview !== host { host.insertSubview(view, at: 0) }
    let frame = host === self ? contentBox : contentBox.offsetBy(dx: -inset.left, dy: -inset.top)
    if view.frame != frame { view.frame = frame }
  }

  func prepareForReuse() {
    textLayer?.contents = nil
    textLayer?.key = nil
    imageLayer?.contents = nil
    imageKey = nil
    accessibilityLabel = nil
    blendMode = Self.blendModes[0]
    filterSteps = []
    applyFilter()
    backdropSteps = []
    backdropLayer?.removeFromSuperlayer()
    backdropLayer = nil
    backdropImage = nil
    Self.backdrops.remove(self)
    reface()
    clipText?.removeFromSuperlayer()
    clipText = nil
    Self.textClips.remove(self)
  }

  func showImage(_ image: CGImage?) {
    imageLayer?.contents = image
    Self.invalidate(from: self)
  }

  func reface() {
    guard let backdropLayer else {
      face?.removeFromSuperlayer()
      face = nil
      return
    }
    guard face == nil else { return }
    let drawn = NodeLayer()
    face = drawn
    layer.insertSublayer(drawn, above: backdropLayer)
  }

  func shape(_ proxy: ClipProxy) {
    guard let host = proxy.superview else { return }
    let clip = scroller ?? clipper ?? self
    var frame = clip.convert(clip.bounds, to: host)
    var radii = scroller == nil && clipper != nil ? clipperRadii : shrink(borderRadii, by: inset)
    if let rect = clipPath?.boundingBoxOfPath {
      let css = convert(rect, to: host)
      frame = clip === self ? css : frame.intersection(css)
      radii = radii.map { _ in .zero }
    }
    if proxy.frame != frame { proxy.frame = frame }
    let origin = host.convert(frame.origin, to: contentView)
    let shift = CGPoint(x: -origin.x, y: -origin.y)
    if proxy.content.frame.origin != shift { proxy.content.frame.origin = shift }
    let shaped =
      clipPath == nil
      ? shapedPath(
        CGRect(x: -inset.left, y: -inset.top, width: bounds.width, height: bounds.height), radii: borderRadii,
        shapes: borderShapes, insets: [inset.top, inset.right, inset.bottom, inset.left]) : nil
    guard proxy.size != frame.size || proxy.radii != radii || shaped != nil else { return }
    proxy.size = frame.size
    proxy.radii = radii
    proxy.layer.mask = Self.compose(shape: shaped ?? Self.rounded(frame.size, radii: radii))
  }

  func update(
    _ node: Node, effects: Effects, frame: CGRect, scale: CGFloat, tint: (light: CGColor, dark: CGColor),
    text engine: TextEngine, field: FieldConfig?, value: String?, owner: TextControlOwner & UIScrollViewDelegate
  ) {
    bounds = CGRect(origin: .zero, size: frame.size)
    center = frame.origin
    transform3D = node.transform
    paintOrder = node.paintOrder
    displayScale = scale

    let size = frame.size
    contentBox = CGRect(origin: .zero, size: size).inset(by: node.contentInset)
    let widths = node.visible ? node.borderWidths : [0, 0, 0, 0]
    let borderColors = node.borderColors
    let innerColors = node.borderInnerColors
    let borderStyles = node.borderStyles
    let radii = node.radii
    borderRadii = radii
    borderShapes = node.shapes
    let background = node.visible ? node.background.cgColor : nil
    let border = node.visible ? effects.borderImage.flatMap { $0.isReady ? $0 : nil } : nil
    let colors = borderColors.map { node.visible && border == nil ? $0.cgColor : nil }
    let inner = innerColors.map { node.visible && border == nil ? $0.cgColor : nil }
    let backgrounds = node.visible ? effects.backgrounds : []
    let colorClipsText = backgrounds.last?.clip == 3
    let boxBackgrounds = backgrounds.filter { $0.clip < 3 }
    let textBackgrounds = backgrounds.filter { $0.clip == 3 }
    let insetShadows = node.visible ? effects.inset : []
    let area = effects.area ?? CGRect(origin: .zero, size: size)
    let tableEdges = node.visible ? effects.edges : []
    let edges = Edges(widths: widths, colors: colors, inner: inner, styles: borderStyles)

    backdropSteps = node.visible ? effects.backdrop : []
    if backdropSteps.isEmpty {
      backdropLayer?.removeFromSuperlayer()
      backdropLayer = nil
      backdropImage = nil
      Self.backdrops.remove(self)
    } else if backdropLayer == nil {
      let backdrop = CALayer()
      let image = CALayer()
      backdrop.addSublayer(image)
      layer.insertSublayer(backdrop, at: 0)
      backdropLayer = backdrop
      backdropImage = image
      Self.backdrops.add(self)
    }
    if (face != nil) != (backdropLayer != nil) { reface() }
    if let backdropLayer {
      backdropLayer.frame = CGRect(origin: .zero, size: size)
      Self.round(
        backdropLayer, radii: radii,
        shaped: shapedPath(CGRect(origin: .zero, size: size), radii: radii, shapes: node.shapes, insets: [0, 0, 0, 0]))
      backdropLayer.masksToBounds = true
    }

    let circular =
      radii.allSatisfy { $0 == radii[0] } && radii[0].width == radii[0].height && node.shapes == roundShapes
    let uniform =
      Set(widths).count == 1 && circular
      && (widths[0] == 0 || Set(borderColors.map(\.rgba)).count == 1 && borderStyles.allSatisfy { $0 == 0 })
      && backgrounds.isEmpty && insetShadows.isEmpty && effects.area == nil && tableEdges.isEmpty
      && effects.clips.isEmpty
    let target = face ?? (layer as! NodeLayer)
    if let face {
      (layer as! NodeLayer).decoration = nil
      layer.backgroundColor = nil
      layer.borderWidth = 0
      face.frame = bounds
      face.contentsScale = scale
    }

    if uniform {
      target.decoration = nil
      target.backgroundColor = background
      target.cornerRadius = radii[0].width
      let border = colors[0] == nil ? 0 : widths[0]
      target.borderWidth = border
      target.borderColor = border > 0 ? colors[0] : nil
    } else {
      target.backgroundColor = nil
      target.cornerRadius = 0
      target.borderWidth = 0
      target.contentsScale = scale
      target.decoration = Decoration(
        origin: area.origin, size: area.size, background: colorClipsText ? nil : background, edges: edges,
        radii: radii, shapes: node.shapes, padding: node.padding, backgrounds: boxBackgrounds, inset: insetShadows,
        tableEdges: tableEdges, holes: effects.holes, clips: effects.clips)
    }
    target.cornerCurve = .circular
    clipsToBounds = false

    if textBackgrounds.isEmpty, !colorClipsText || background == nil {
      clipText?.removeFromSuperlayer()
      clipText = nil
      Self.textClips.remove(self)
    } else {
      let clip = clipText ?? ClipTextLayer()
      if clipText == nil {
        clip.host = self
        clipText = clip
        Self.textClips.add(self)
      }
      if let anchor = face ?? backdropLayer {
        layer.insertSublayer(clip, above: anchor)
      } else if clip.superlayer !== layer {
        layer.insertSublayer(clip, at: 0)
      }
      clip.contentsScale = scale
      clip.frame = CGRect(origin: .zero, size: size)
      clip.decoration = Decoration(
        origin: area.origin, size: area.size, background: colorClipsText ? background : nil, edges: edges, radii: radii,
        shapes: node.shapes, padding: node.padding, backgrounds: textBackgrounds)
    }

    if let border {
      let drawn = borderImageLayer ?? BorderImageLayer()
      if borderImageLayer == nil { borderImageLayer = drawn }
      if let anchor = clipText ?? face ?? backdropLayer ?? shadowLayer {
        layer.insertSublayer(drawn, above: anchor)
      } else if drawn.superlayer !== layer {
        layer.insertSublayer(drawn, at: 0)
      }
      drawn.contentsScale = scale
      drawn.frame = border.area
      drawn.border = border
    } else {
      borderImageLayer?.removeFromSuperlayer()
      borderImageLayer = nil
    }

    let outer = node.visible ? effects.outer : []
    if outer.isEmpty {
      shadowLayer?.removeFromSuperlayer()
      shadowLayer = nil
    } else {
      let shadows = shadowLayer ?? ShadowLayer()
      if shadowLayer == nil {
        layer.insertSublayer(shadows, at: backdropLayer == nil ? 0 : 1)
        shadowLayer = shadows
      }
      shadows.contentsScale = scale
      shadows.show(outer, area: area, radii: radii, shapes: node.shapes)
    }

    if node.visible, let drop = effects.dropShadow, let color = drop.color.cgColor {
      layer.shadowColor = color
      layer.shadowOpacity = 1
      layer.shadowOffset = drop.offset
      layer.shadowRadius = drop.blur / 2
    } else if layer.shadowOpacity != 0 {
      layer.shadowOpacity = 0
    }

    if node.visible, node.outlineStyle != 0, node.outlineWidth > 0 || node.outlineStyle == 1, node.outlineColor.a > 0 {
      let outline = outlineLayer ?? OutlineLayer()
      if outlineLayer == nil {
        outline.zPosition = 1
        layer.addSublayer(outline)
        outlineLayer = outline
      }
      outline.contentsScale = scale
      outline.show(
        width: node.outlineWidth, style: node.outlineStyle, color: node.outlineColor, shades: node.outlineShades,
        offset: node.outlineOffset, size: size, radii: radii)
    } else {
      outlineLayer?.removeFromSuperlayer()
      outlineLayer = nil
    }

    if node.visible, node.resizer != 0 {
      let grip = resizerLayer ?? ResizerLayer()
      if resizerLayer == nil {
        grip.zPosition = 1
        layer.addSublayer(grip)
        resizerLayer = grip
      }
      let isLeft = node.resizer & 4 != 0
      let corner = ResizerLayer.side
      grip.contentsScale = scale
      grip.show(
        isLeft: isLeft,
        frame: CGRect(
          x: isLeft ? widths[3] : size.width - widths[1] - corner, y: size.height - widths[2] - corner, width: corner,
          height: corner))
    } else {
      resizerLayer?.removeFromSuperlayer()
      resizerLayer = nil
    }

    let borders = UIEdgeInsets(top: widths[0], left: widths[3], bottom: widths[2], right: widths[1])
    let innerRadii = shrink(radii, by: borders)
    if node.wantsClipper, kind == .box {
      let clip = clipper ?? UIView()
      if clipper == nil {
        clip.clipsToBounds = true
        clip.isUserInteractionEnabled = false
        addSubview(clip)
        clipper = clip
        clip.bounds.origin = clipOffset
      }
      inset = node.clipInset
      clipperRadii = node.clipRadii
      clip.frame = CGRect(origin: .zero, size: size).inset(by: inset)
      let border = CGRect(x: -inset.left, y: -inset.top, width: size.width, height: size.height)
      clip.layer.mask = Self.compose(
        shape: shapedPath(
          border, radii: radii, shapes: node.shapes, insets: [inset.top, inset.right, inset.bottom, inset.left])
          ?? Self.rounded(clip.bounds.size, radii: clipperRadii))
    } else if let clipper {
      clipper.removeFromSuperview()
      self.clipper = nil
      inset = .zero
    }

    if node.scroll != 0, node.id != 0, !node.isTextControl {
      let scroller = self.scroller ?? Scroller(nodeID: node.id)
      if self.scroller == nil {
        scroller.delegate = owner
        for edge in [
          scroller.topEdgeEffect, scroller.bottomEdgeEffect, scroller.leftEdgeEffect, scroller.rightEdgeEffect,
        ] {
          edge.isHidden = true
        }
        insertSubview(scroller, at: 0)
        self.scroller = scroller
      }
      let padding =
        node.clipContent
        ? UIEdgeInsets(top: node.padding[0], left: node.padding[3], bottom: node.padding[2], right: node.padding[1])
        : .zero
      inset = UIEdgeInsets(
        top: borders.top + padding.top, left: borders.left + padding.left,
        bottom: borders.bottom + padding.bottom, right: borders.right + padding.right)
      scroller.frame = CGRect(origin: .zero, size: size).inset(by: inset)
      scroller.layer.cornerRadius = innerRadii.map { min($0.width, $0.height) }.min() ?? 0
      scroller.isUserInteractionEnabled = node.pointerEvents
      let content = CGSize(
        width: node.contentSize.width - padding.left - padding.right,
        height: node.contentSize.height - padding.top - padding.bottom)
      scroller.update(
        content: content, origin: node.scrollOrigin, axes: node.scroll, overscroll: node.overscroll)
    } else if let scroller {
      scroller.contentOffset = .zero
      scroller.removeFromSuperview()
      self.scroller = nil
      if clipper == nil { inset = .zero }
    }

    if node.text.isEmpty || !node.visible {
      textLayer?.removeFromSuperlayer()
      textLayer = nil
    } else {
      let text = textLayer ?? TextLayer()
      text.contentsScale = scale
      if text.superlayer !== contentView.layer { contentView.layer.addSublayer(text) }
      textLayer = text
      let key = TextKey(
        text: node.text, style: node.textStyle, wordSpacing: node.wordSpacing, rtl: node.rtl, color: node.color.rgba,
        paint: effects.text == nil ? 0 : effects.key, baseline: node.baseline, size: size, scale: scale,
        fonts: engine.generation, orientation: node.orientation)
      if text.key != key {
        text.key = key
        text.show(node, engine: engine, color: node.color, paint: effects.text, in: CGRect(origin: .zero, size: size))
      }
    }

    if node.visible, node.isTextControl, let field, let value {
      let isArea = node.control == 2
      let control: any TextControl =
        if let existing = self.control, (existing is TextArea) == isArea {
          existing
        } else {
          isArea ? TextArea(nodeID: node.id) : TextField(nodeID: node.id)
        }
      if self.control !== control {
        self.control?.removeFromSuperview()
        control.owner = owner
        addSubview(control)
        self.control = control
      }
      control.frame = CGRect(origin: .zero, size: size).inset(by: node.contentInset)
      control.configure(field)
      control.show(value)
    } else if let control {
      control.removeFromSuperview()
      self.control = nil
    }

    contentRadii = shrink(radii, by: node.contentInset)
    if node.visible, !node.image.isEmpty {
      let clip = imageClip ?? CALayer()
      let drawn = imageLayer ?? CALayer()
      if imageClip == nil {
        clip.masksToBounds = true
        drawn.contentsGravity = .resize
        clip.addSublayer(drawn)
        layer.insertSublayer(clip, at: 0)
        imageClip = clip
        imageLayer = drawn
      }
      let content = CGRect(origin: .zero, size: size).inset(by: node.contentInset)
      clip.frame = content
      let ci = node.contentInset
      Self.round(
        clip, radii: contentRadii,
        shaped: shapedPath(
          CGRect(x: -content.minX, y: -content.minY, width: size.width, height: size.height), radii: radii,
          shapes: node.shapes, insets: [ci.top, ci.right, ci.bottom, ci.left]))
      let rect = node.imageRect.offsetBy(dx: -content.minX, dy: -content.minY)
      let undo = Self.undo(node.imageOrientation)
      drawn.setAffineTransform(.identity)
      if undo.isIdentity {
        drawn.frame = rect
      } else {
        let turned = node.imageOrientation >= 5
        drawn.bounds = CGRect(
          origin: .zero, size: turned ? CGSize(width: rect.height, height: rect.width) : rect.size)
        drawn.position = CGPoint(x: rect.midX, y: rect.midY)
        drawn.setAffineTransform(undo)
      }
      drawn.magnificationFilter = node.pixelated ? .nearest : .linear
    } else if let imageClip {
      imageClip.removeFromSuperlayer()
      self.imageClip = nil
      imageLayer = nil
      imageKey = nil
    }

    if node.visible, node.appearance, node.control == 3 || node.control == 4 {
      let toggle = self.toggle ?? ToggleLayer()
      if self.toggle == nil {
        toggle.needsDisplayOnBoundsChange = true
        layer.addSublayer(toggle)
        self.toggle = toggle
      }
      toggle.contentsScale = scale
      toggle.frame = CGRect(origin: .zero, size: size)
      toggle.look = ToggleLook(
        isRadio: node.control == 4, isChecked: node.checked, isMixed: node.control == 3 && node.indeterminate,
        isDisabled: node.disabled, isDark: node.isDark,
        accent: node.accent.cgColor ?? (node.isDark ? tint.dark : tint.light))
    } else {
      toggle?.removeFromSuperlayer()
      toggle = nil
    }

    if node.visible, node.appearance, node.control == 7 || node.control == 8 {
      let slider = self.slider ?? SwitchLayer()
      if self.slider == nil {
        layer.addSublayer(slider)
        self.slider = slider
      }
      slider.frame = CGRect(origin: .zero, size: size)
      slider.look = SwitchLook(
        size: size, isOn: node.checked, isDisabled: node.disabled, isDark: node.isDark, isMirrored: node.rtl,
        isVertical: node.control == 8, accent: node.accent)
    } else {
      slider?.removeFromSuperlayer()
      slider = nil
    }

    if node.visible, node.appearance, node.control == 5 || node.control == 6 {
      let arrow = menuArrow ?? CAShapeLayer()
      if menuArrow == nil {
        arrow.fillColor = nil
        arrow.lineCap = .butt
        arrow.lineJoin = .miter
        layer.addSublayer(arrow)
        menuArrow = arrow
      }
      let box = Self.menuArrowBox
      let scaled = (box * scale).rounded()
      let width = scale < scaled / box ? scaled : box * scale
      let arrowSize = Int(8 * width / box)
      let device = { (points: CGFloat) in Int(points * scale) }
      let left = node.rtl
        ? Int(CGFloat(device(node.borderWidths[3])) + (width - CGFloat(arrowSize)) / 2)
        : Int(CGFloat(device(size.width) - device(node.borderWidths[1])) - (width + CGFloat(arrowSize)) / 2)
      let height = arrowSize / 2
      let top = device(size.height) / 2 - height / 2
      let point = { (x: Int, y: Int) in CGPoint(x: CGFloat(x) / scale, y: CGFloat(y) / scale) }
      let path = CGMutablePath()
      path.move(to: point(left, top))
      path.addLine(to: point(left + arrowSize / 2, top + height))
      path.addLine(to: point(left + arrowSize, top))
      arrow.lineWidth = 2 / scale
      arrow.contentsScale = scale
      arrow.frame = CGRect(origin: .zero, size: size)
      arrow.path = path
      arrow.strokeColor = node.color.cgColor
    } else {
      menuArrow?.removeFromSuperlayer()
      menuArrow = nil
    }

    blendMode = Self.blendModes[Int(min(node.blend, 17))]
    displayAlpha = node.opacity * effects.opacity
    filterSteps = node.visible ? effects.filters : []
    applyFilter()
    applyMasks()
  }

  private func applyMasks() {
    let split = pieces.count > 1
    let live = Self.compose(shape: split ? pieces[0].path : nil, clip: clipPath, mask: maskImage)
    if let filterLayer {
      filterLayer.mask = live
      layer.mask = blank
    } else {
      layer.mask = live
    }
    guard split else {
      for piece in pieceLayers { piece.removeFromSuperlayer() }
      pieceLayers = []
      register()
      return
    }
    while pieceLayers.count < pieces.count - 1 {
      let host = CALayer()
      host.addSublayer(CALayer())
      pieceLayers.append(host)
    }
    while pieceLayers.count > pieces.count - 1 { pieceLayers.removeLast().removeFromSuperlayer() }
    for (host, piece) in zip(pieceLayers, pieces.dropFirst()) {
      host.mask = Self.compose(shape: piece.path, clip: clipPath, mask: maskImage)
    }
    placePieces()
    register()
    Self.invalidate(from: self)
  }

  static func compose(
    shape: CGPath?, clip: CGPath? = nil, mask: (image: CGImage, rect: CGRect)? = nil
  ) -> CALayer? {
    let path =
      switch (shape, clip) {
      case (let shape?, let clip?): shape.intersection(clip)
      case (let shape?, nil): shape
      case (nil, let clip?): clip
      case (nil, nil): nil as CGPath?
      }
    guard let mask else {
      guard let path else { return nil }
      let layer = CAShapeLayer()
      layer.path = path
      return layer
    }
    let layer = CALayer()
    layer.frame = mask.rect
    layer.contents = path.flatMap { masked(mask, by: $0) } ?? mask.image
    return layer
  }

  private static func masked(_ mask: (image: CGImage, rect: CGRect), by path: CGPath) -> CGImage? {
    let density = max(
      CGFloat(mask.image.width) / mask.rect.width, CGFloat(mask.image.height) / mask.rect.height)
    let (width, height) = (
      max(mask.image.width, Int((mask.rect.width * density).rounded(.up))),
      max(mask.image.height, Int((mask.rect.height * density).rounded(.up)))
    )
    guard
      let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return nil }
    let scale = CGSize(width: CGFloat(width) / mask.rect.width, height: CGFloat(height) / mask.rect.height)
    var placement = CGAffineTransform(
      a: scale.width, b: 0, c: 0, d: -scale.height, tx: -mask.rect.minX * scale.width,
      ty: CGFloat(height) + mask.rect.minY * scale.height)
    guard let placed = path.copy(using: &placement) else { return nil }
    context.addPath(placed)
    context.clip()
    context.draw(mask.image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()
  }

  private func register() {
    if filterLayer != nil || !pieceLayers.isEmpty { Self.snapshotted.add(self) } else { Self.snapshotted.remove(self) }
  }

  var shownLayer: CALayer { filterLayer ?? layer }

  var isSnapshotted: Bool { filterLayer != nil || !pieceLayers.isEmpty }

  var backdropArea: CGRect {
    let reach = Effecter.reach(backdropSteps).rounded(.up)
    return bounds.insetBy(dx: -reach, dy: -reach)
  }

  static var ticking: Array<NodeView> {
    clock == nil ? [] : snapshotted.allObjects.filter(\.isAnimating)
  }

  func clearPieces() {
    pieces = []
    clipPath = nil
    maskImage = nil
    applyMasks()
  }

  func placePieces() {
    let shown = shownLayer
    for host in pieceLayers {
      host.bounds = layer.bounds
      host.anchorPoint = layer.anchorPoint
      host.position = layer.position
      host.transform = layer.transform
      host.opacity = shown.opacity
      host.compositingFilter = shown.compositingFilter
    }
  }

  private func snapshotPieces() {
    guard !pieceLayers.isEmpty else { return }
    let rect: CGRect
    let shot: Any?
    if let filterImage, !filterSteps.isEmpty {
      rect = filterImage.frame
      shot = filterImage.contents
    } else {
      (rect, shot, _) = capture(reach: 0)
    }
    for host in pieceLayers {
      guard let image = host.sublayers?.first else { continue }
      image.frame = rect.isNull ? .zero : rect
      image.contents = shot
    }
  }

  private func capture(reach: CGFloat) -> (CGRect, CGImage?, CGFloat) {
    let (mask, opacity) = (layer.mask, layer.opacity)
    layer.mask = nil
    layer.opacity = 1
    Effecter.display(layer)
    var moved: Array<(CALayer, String, Any?)> = []
    var stack = layer.sublayers ?? []
    while let current = stack.popLast() {
      stack.append(contentsOf: current.sublayers ?? [])
      guard let keys = current.animationKeys(), let presented = current.presentation() else { continue }
      for key in keys {
        guard let path = (current.animation(forKey: key) as? CAPropertyAnimation)?.keyPath else { continue }
        moved.append((current, path, current.value(forKeyPath: path)))
        current.setValue(presented.value(forKeyPath: path), forKeyPath: path)
      }
    }
    let rect = Effecter.extent(of: layer, in: layer).insetBy(dx: -reach, dy: -reach).integral
      .intersection(bounds.insetBy(dx: -2048, dy: -2048))
    let scale = min(displayScale, (16_000_000 / max(1, rect.width * rect.height)).squareRoot())
    let shot = rect.isNull ? nil : Effecter.snapshot(layer, rect: rect, scale: scale)
    for (current, path, value) in moved.reversed() { current.setValue(value, forKeyPath: path) }
    layer.mask = mask
    layer.opacity = opacity
    return (rect, shot, scale)
  }

  private var isAnimating: Bool {
    var stack = [layer]
    while let current = stack.popLast() {
      let now = current.convertTime(CACurrentMediaTime(), from: nil)
      for key in current.animationKeys() ?? [] {
        guard let animation = current.animation(forKey: key) else { continue }
        let span = animation.repeatDuration > 0
          ? animation.repeatDuration
          : animation.duration * Double(max(animation.repeatCount, 1)) * (animation.autoreverses ? 2 : 1)
        if now < animation.beginTime + span { return true }
      }
      stack.append(contentsOf: current.sublayers ?? [])
    }
    return false
  }

  static func watchAnimations() {
    guard clock == nil, snapshotted.allObjects.contains(where: \.isAnimating) else { return }
    clock = PieceClock()
  }

  fileprivate static func tickSnapshots() -> Bool {
    var isRunning = false
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for view in snapshotted.allObjects where view.isAnimating {
      isRunning = true
      view.snapshot()
      if view.filterLayer == nil {
        for host in view.pieceLayers { host.opacity = (view.layer.presentation() ?? view.layer).opacity }
      }
    }
    CATransaction.commit()
    if !isRunning {
      clock = nil
      for view in snapshotted.allObjects { invalidate(from: view) }
    }
    return isRunning
  }

  private func applyFilter() {
    alpha = displayAlpha
    guard !filterSteps.isEmpty else {
      if let filterLayer {
        filterLayer.removeFromSuperlayer()
        self.filterLayer = nil
        filterImage = nil
        Self.filtered -= 1
        register()
      }
      layer.compositingFilter = blendMode
      return
    }
    if filterLayer == nil {
      let host = CALayer()
      let image = CALayer()
      host.anchorPoint = .zero
      host.addSublayer(image)
      filterLayer = host
      filterImage = image
      Self.filtered += 1
    }
    layer.compositingFilter = nil
    placeFilter()
    register()
    Self.invalidate(from: self)
  }

  func placeFilter() {
    guard let filterLayer else { return }
    guard let host = layer.superlayer else {
      filterLayer.removeFromSuperlayer()
      return
    }
    let sublayers = host.sublayers ?? []
    if filterLayer.superlayer !== host || sublayers.firstIndex(of: filterLayer) != sublayers.firstIndex(of: layer).map({ $0 + 1 }) {
      host.insertSublayer(filterLayer, above: layer)
    }
    filterLayer.bounds = layer.bounds
    filterLayer.position = layer.position
    filterLayer.transform = layer.transform
    filterLayer.zPosition = layer.zPosition
    filterLayer.opacity = Float(displayAlpha)
    filterLayer.compositingFilter = blendMode
  }

  private func snapshot() {
    isDirty = false
    defer { snapshotPieces() }
    guard let filterImage, !filterSteps.isEmpty else { return }
    let (rect, shot, scale) = capture(reach: Effecter.reach(filterSteps).rounded(.up))
    filterImage.frame = rect.isNull ? .zero : rect
    filterImage.contents = shot.flatMap { Effecter.apply(filterSteps, to: $0, scale: scale, rect: rect) }
  }

  func refreshBackdrop() {
    guard let backdropImage, !backdropSteps.isEmpty, let root = window?.layer else { return }
    let reach = Effecter.reach(backdropSteps).rounded(.up)
    let local = bounds.insetBy(dx: -reach, dy: -reach)
    let rect = root.convert(local, from: layer)
    var hidden: Array<CALayer> = [layer]
    layer.isHidden = true
    var current: CALayer = layer
    while current !== root, let parent = current.superlayer {
      let siblings = parent.sublayers ?? []
      if let index = siblings.firstIndex(of: current) {
        for sibling in siblings[(index + 1)...] where !sibling.isHidden {
          sibling.isHidden = true
          hidden.append(sibling)
        }
      }
      current = parent
    }
    let shot = Effecter.snapshot(root, rect: rect, scale: displayScale)
    for each in hidden { each.isHidden = false }
    backdropImage.frame = local
    backdropImage.contents = shot.flatMap { Effecter.apply(backdropSteps, to: $0, scale: displayScale) }
  }

  func refreshClipText() {
    clipText?.setNeedsDisplay()
  }

  static func invalidate(from view: UIView) {
    guard snapshotted.count > 0 else { return }
    var cursor: UIView? = view
    while let current = cursor {
      if let node = current as? NodeView, node.filterLayer != nil || !node.pieceLayers.isEmpty, !node.isDirty {
        node.isDirty = true
        dirty.append(node)
      }
      cursor = current.superview
    }
    guard !dirty.isEmpty, !isScheduled else { return }
    isScheduled = true
    DispatchQueue.main.async {
      MainActor.assumeIsolated { flush() }
    }
  }

  static func flush() {
    isScheduled = false
    if !dirty.isEmpty {
      let views = dirty.map { ($0, $0.depth) }.sorted { $0.1 > $1.1 }.map(\.0)
      dirty = []
      for view in views { view.snapshot() }
    }
    for view in textClips.allObjects { view.refreshClipText() }
    scheduleBackdrops()
    watchAnimations()
  }

  private static func scheduleBackdrops() {
    guard backdrops.count > 0, backdropPass == nil else { return }
    let pass = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue | CFRunLoopActivity.exit.rawValue, false, 1_999_000) { _, _ in
      MainActor.assumeIsolated {
        backdropPass = nil
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for view in backdrops.allObjects { view.refreshBackdrop() }
        CATransaction.commit()
      }
    }
    CFRunLoopAddObserver(CFRunLoopGetMain(), pass, .commonModes)
    backdropPass = pass
  }

  private var depth: Int {
    var count = 0
    var cursor = superview
    while let current = cursor {
      count += 1
      cursor = current.superview
    }
    return count
  }

  static func undo(_ orientation: UInt8) -> CGAffineTransform {
    switch orientation {
    case 2: CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0)
    case 3: CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: 0, ty: 0)
    case 4: CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: 0)
    case 5: CGAffineTransform(a: 0, b: 1, c: 1, d: 0, tx: 0, ty: 0)
    case 6: CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: 0)
    case 7: CGAffineTransform(a: 0, b: -1, c: -1, d: 0, tx: 0, ty: 0)
    case 8: CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 0, ty: 0)
    default: .identity
    }
  }

  static func round(_ layer: CALayer, radii: Array<CGSize>, shaped: CGPath? = nil) {
    guard shaped != nil || radii.contains(where: { $0 != .zero }) else {
      layer.mask = nil
      return
    }
    let mask = layer.mask as? CAShapeLayer ?? CAShapeLayer()
    mask.path = shaped ?? roundedPath(CGRect(origin: .zero, size: layer.bounds.size), radii: radii)
    layer.mask = mask
  }

  private static func rounded(_ size: CGSize, radii: Array<CGSize>) -> CGPath? {
    guard radii.contains(where: { $0 != .zero }) else { return nil }
    return roundedPath(CGRect(origin: .zero, size: size), radii: radii)
  }
}

final class NodeLayer: CALayer {
  var decoration: Decoration? {
    didSet {
      guard decoration != oldValue else { return }
      if decoration == nil {
        contents = nil
      } else {
        setNeedsDisplay()
      }
    }
  }

  override var contentsScale: CGFloat {
    didSet {
      if contentsScale != oldValue, decoration != nil { setNeedsDisplay() }
    }
  }

  override func display() {
    guard let decoration, let strip = gradientStrip(decoration, bounds: bounds.size, scale: contentsScale) else {
      return super.display()
    }
    contents = strip
  }

  override func draw(in context: CGContext) {
    guard let decoration else { return }
    drawDecoration(context, decoration)
  }
}

func gradientStrip(_ decoration: Decoration, bounds: CGSize, scale: CGFloat) -> CGImage? {
  let size = decoration.size
  guard decoration.origin == .zero, size == bounds, size.width > 0, size.height > 0, scale > 0,
    decoration.edges.widths.allSatisfy({ $0 == 0 }), decoration.radii.allSatisfy({ $0 == .zero }),
    decoration.inset.isEmpty, decoration.tableEdges.isEmpty, decoration.holes.isEmpty, decoration.clips.isEmpty,
    !decoration.backgrounds.isEmpty,
    decoration.backgrounds.allSatisfy({
      $0.kind == 2 && $0.image == nil && $0.url.isEmpty && ($0.clip < 2 || decoration.padding.allSatisfy { $0 == 0 })
    })
  else { return nil }
  let vertical = decoration.backgrounds.allSatisfy {
    $0.start.x == $0.end.x && $0.tile.minX <= 0 && $0.tile.maxX >= size.width
  }
  guard
    vertical
      || decoration.backgrounds.allSatisfy({
        $0.start.y == $0.end.y && $0.tile.minY <= 0 && $0.tile.maxY >= size.height
      })
  else { return nil }
  let format = UIGraphicsImageRendererFormat.preferred()
  format.scale = scale
  format.opaque = false
  let pixel = 1 / scale
  let strip = vertical ? CGSize(width: pixel, height: size.height) : CGSize(width: size.width, height: pixel)
  return UIGraphicsImageRenderer(size: strip, format: format).image { drawDecoration($0.cgContext, decoration) }.cgImage
}

func drawDecoration(_ context: CGContext, _ decoration: Decoration) {
  context.saveGState()
  context.translateBy(x: decoration.origin.x, y: decoration.origin.y)
  drawBox(context, decoration)
  context.restoreGState()
  drawTableEdges(
    context, decoration.tableEdges,
    bounds: CGRect(origin: decoration.origin, size: decoration.size), holes: decoration.holes)
}

private func drawBox(_ context: CGContext, _ decoration: Decoration) {
  let rect = CGRect(origin: .zero, size: decoration.size)
  let w = decoration.edges.widths
  let (inner, innerRadii) = insetBox(rect, decoration.radii, w)
  let p = decoration.padding
  let insets = [[0, 0, 0, 0], w, (0..<4).map { w[$0] + p[$0] }]
  let boxes = insets.map { insetBox(rect, decoration.radii, $0) }
  func clip(_ kind: UInt8) -> (CGRect, CGPath) {
    let index = kind >= 3 ? 0 : Int(kind)
    let (frame, radii) = boxes[index]
    let shaped = shapedPath(rect, radii: decoration.radii, shapes: decoration.shapes, insets: insets[index])
    return (frame, shaped ?? roundedPath(frame, radii: radii))
  }
  context.saveGState()
  if !decoration.clips.isEmpty {
    context.clip(to: decoration.clips)
  }
  if let background = decoration.background {
    context.addPath(clip(decoration.backgrounds.last?.clip ?? 0).1)
    context.setFillColor(background)
    context.fillPath()
  }
  for layer in decoration.backgrounds.reversed() {
    let (area, path) = clip(layer.clip)
    drawBackground(context, layer, clip: path, area: area)
  }
  drawInsetShadows(
    context, decoration.inset, padding: inner, radii: innerRadii,
    contour: (rect, decoration.radii, decoration.shapes, w))
  context.restoreGState()
  context.saveGState()
  if !decoration.holes.isEmpty {
    context.addRect(rect.insetBy(dx: -100, dy: -100))
    for hole in decoration.holes {
      context.addRect(hole.offsetBy(dx: -decoration.origin.x, dy: -decoration.origin.y))
    }
    context.clip(using: .evenOdd)
  }
  drawBorders(context, rect, radii: decoration.radii, shapes: decoration.shapes, decoration.edges)
  context.restoreGState()
}

final class ClipTextLayer: CALayer {
  weak var host: NodeView?
  var decoration: Decoration? {
    didSet { setNeedsDisplay() }
  }

  override func draw(in context: CGContext) {
    guard let host, var decoration, let mask = textMask(host) else { return }
    let height = bounds.height
    context.translateBy(x: 0, y: height)
    context.scaleBy(x: 1, y: -1)
    context.clip(to: bounds, mask: mask)
    context.scaleBy(x: 1, y: -1)
    context.translateBy(x: 0, y: -height)
    decoration.edges.widths = [0, 0, 0, 0]
    decoration.inset = []
    decoration.tableEdges = []
    drawDecoration(context, decoration)
  }

  private func textMask(_ host: NodeView) -> CGImage? {
    let scale = contentsScale
    let width = Int((bounds.width * scale).rounded(.up))
    let height = Int((bounds.height * scale).rounded(.up))
    guard width > 0, height > 0,
      let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
    else { return nil }
    context.translateBy(x: 0, y: CGFloat(height))
    context.scaleBy(x: scale, y: -scale)
    let white = CGColor(gray: 1, alpha: 1)
    nonisolated(unsafe) let canvas = context
    @MainActor func visit(_ view: UIView) {
      for child in view.subviews {
        if let node = child as? NodeView, let text = node.textLayer {
          let origin = host.layer.convert(CGPoint.zero, from: text)
          canvas.saveGState()
          canvas.translateBy(x: origin.x, y: origin.y)
          text.drawText(in: canvas, color: white)
          canvas.restoreGState()
        }
        visit(child)
      }
    }
    MainActor.assumeIsolated { visit(host) }
    return context.makeImage()
  }
}

struct TextKey: Equatable {
  var text: String
  var style: TextStyle
  var wordSpacing: CGFloat
  var rtl: Bool
  var color: Array<Float>
  var paint: UInt64
  var baseline: CGFloat
  var size: CGSize
  var scale: CGFloat
  var fonts: Int
  var orientation: UInt8
}

final class TextLayer: CALayer {
  private static let narrowSpace: CGColorSpace? = CGColorSpaceCreateDeviceRGB()
  private static let wideSpace = CGColorSpace(name: CGColorSpace.displayP3)
  var key: TextKey?
  private var line: CTLine?
  private var characters: NSString = ""
  private var color: CGColor?
  private var paint: TextPaint?
  private var mark: CTLine?
  private var baseline: CGFloat = 0
  private var start: CGFloat = 0
  private var letterSpacing: CGFloat = 0
  private var turned = false
  private var origin: CGPoint = .zero
  private var inks: Dictionary<Array<CGFloat>, Array<(CGFloat, CGFloat)>> = [:]
  private var clusters: Array<(line: CTLine, upright: Bool, advance: CGFloat, cell: CGFloat)> = []
  private var compression: CGFloat = 1
  private var height: CGFloat = 0

  @MainActor
  func show(_ node: Node, engine: TextEngine, color: SnColor, paint: TextPaint?, in content: CGRect) {
    let string = engine.attributed(
      node.text, style: node.textStyle, wordSpacing: node.wordSpacing, rtl: node.rtl, gaps: paint?.gaps ?? [])
    let line = CTLineCreateWithAttributedString(string)
    self.line = line
    characters = string.string as NSString
    self.color = color.cgColor
    self.paint = paint
    inks = [:]
    if let paint, !paint.mark.isEmpty {
      var style = node.textStyle
      style.size = paint.markSize
      style.letterSpacing = 0
      mark = engine.line(paint.mark, style: style)
    } else {
      mark = nil
    }
    baseline = node.baseline
    let lead = paint?.gaps.first { $0.0 == 0 }?.1 ?? 0
    start = node.rtl ? CTLineGetTrailingWhitespaceWidth(line) : lead
    letterSpacing = node.textStyle.letterSpacing
    turned = (1...4).contains(node.orientation)
    let logical = turned ? CGSize(width: content.height, height: content.width) : content.size
    height = logical.height
    clusters = []
    if node.orientation == 3 || node.orientation == 4 {
      let font = engine.font(for: node.textStyle)
      let fallback = CTFontGetAscent(font) + CTFontGetDescent(font)
      let whole = node.text as NSString
      whole.enumerateSubstrings(in: NSRange(location: 0, length: whole.length), options: .byComposedCharacterSequences) {
        cluster, _, _, _ in
        guard let cluster else { return }
        let piece = engine.line(cluster, style: node.textStyle)
        let upright = node.orientation == 3 || cluster.unicodeScalars.first.map { sn_char_upright($0.value) } == true
        let vertical = engine.verticalAdvance(cluster, style: node.textStyle)
        self.clusters.append(
          (piece, upright, CTLineGetTypographicBounds(piece, nil, nil, nil), vertical > 0 ? vertical : fallback))
      }
    }
    var (ascent, descent) = (CGFloat(0), CGFloat(0))
    let natural = CTLineGetTypographicBounds(line, &ascent, &descent, nil)
    compression = node.orientation == 5 && natural > content.width ? content.width / natural : 1
    let scale = contentsScale
    let overhang = (node.textStyle.size / 2).rounded(.up)
    let grow = { (amount: CGFloat) in (max(0, amount) * scale).rounded(.up) / scale }
    var box = CGRect(origin: .zero, size: logical).insetBy(dx: -overhang / 2, dy: -overhang)
    let (up, down) = (grow(box.minY - (baseline - ascent - overhang)), grow(baseline + descent + overhang - box.maxY))
    box = CGRect(x: box.minX, y: box.minY - up, width: box.width, height: box.height + up + down)
    if let paint {
      let ink = paint.ink(around: box, baseline: baseline)
      let (left, top) = (grow(box.minX - ink.minX), grow(box.minY - ink.minY))
      box = CGRect(
        x: box.minX - left, y: box.minY - top, width: box.width + left + grow(ink.maxX - box.maxX),
        height: box.height + top + grow(ink.maxY - box.maxY))
    }
    origin = CGPoint(x: -box.minX, y: -box.minY)
    let size = CGSize(width: (box.width * scale).rounded(.up) / scale, height: (box.height * scale).rounded(.up) / scale)
    setAffineTransform(.identity)
    if turned {
      bounds = CGRect(origin: .zero, size: size)
      let clockwise = node.orientation != 2
      let placed =
        clockwise
        ? CGRect(x: content.width - box.minY - size.height, y: box.minX, width: size.height, height: size.width)
        : CGRect(x: box.minY, y: content.height - box.minX - size.width, width: size.height, height: size.width)
      position = CGPoint(x: content.minX + placed.midX, y: content.minY + placed.midY)
      setAffineTransform(CGAffineTransform(rotationAngle: clockwise ? .pi / 2 : -.pi / 2))
    } else {
      frame = CGRect(origin: CGPoint(x: content.minX + box.minX, y: content.minY + box.minY), size: size)
    }
    contents = rasterized(in: color.isNarrow && paint?.isNarrow != false ? Self.narrowSpace : Self.wideSpace)
  }

  @MainActor
  private func rasterized(in space: CGColorSpace?) -> CGImage? {
    let scale = contentsScale
    let width = Int((bounds.width * scale).rounded(.up))
    let height = Int((bounds.height * scale).rounded(.up))
    guard width > 0, height > 0, let space,
      let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    else { return nil }
    for shadow in (paint?.shadows ?? []).reversed() {
      guard let cast = cast(shadow, width: width, height: height) else { continue }
      context.draw(cast, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    context.translateBy(x: 0, y: CGFloat(height))
    context.scaleBy(x: scale, y: -scale)
    drawText(in: context, color: nil)
    return context.makeImage()
  }

  @MainActor
  private func cast(_ shadow: Shadow, width: Int, height: Int) -> CGImage? {
    guard let color = shadow.color.cgColor,
      let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: Effecter.space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return nil }
    let scale = contentsScale
    context.translateBy(x: 0, y: CGFloat(height))
    context.scaleBy(x: scale, y: -scale)
    context.translateBy(x: origin.x + shadow.offset.width, y: origin.y + shadow.offset.height)
    drawContent(context, glyphs: color, tint: color)
    guard let image = context.makeImage() else { return nil }
    let sigma = shadow.blur / 2 * scale
    guard sigma >= 0.5, var pixels = Pixels(image) else { return image }
    pixels.blur(sigma)
    return pixels.image()
  }

  func drawText(in context: CGContext, color override: CGColor?) {
    guard let color = override ?? color else { return }
    context.saveGState()
    context.translateBy(x: origin.x, y: origin.y)
    drawContent(context, glyphs: color, tint: override)
    context.restoreGState()
  }

  private func drawContent(_ context: CGContext, glyphs color: CGColor, tint: CGColor?) {
    guard let line else { return }
    let lines = paint?.lines ?? []
    let highlights = tint == nil ? paint?.highlights ?? [] : []
    for span in highlights where !span.isText {
      guard let fill = span.color.cgColor else { continue }
      context.setFillColor(fill)
      context.fill(turned ? CGRect(x: span.rect.minX, y: 0, width: span.rect.width, height: height) : span.rect)
    }
    for decoration in lines where !decoration.overText {
      draw(decoration, in: context, tint: tint)
    }
    let texts = highlights.filter(\.isText)
    let reach = CGFloat(1e5)
    let band = { (x: CGFloat, width: CGFloat) in CGRect(x: x, y: -reach, width: width, height: 2 * reach) }
    context.saveGState()
    if !texts.isEmpty {
      var outside = Array<CGRect>()
      var left = -reach
      for span in texts.sorted(by: { $0.rect.minX < $1.rect.minX }) {
        outside.append(band(left, max(0, span.rect.minX - left)))
        left = max(left, span.rect.maxX)
      }
      outside.append(band(left, reach - left))
      context.clip(to: outside)
    }
    drawGlyphRun(line, in: context, color: color, tint: tint)
    context.restoreGState()
    for span in texts {
      guard let fill = span.color.cgColor else { continue }
      context.saveGState()
      context.clip(to: band(span.rect.minX, span.rect.width))
      drawGlyphRun(line, in: context, color: fill, tint: tint)
      context.restoreGState()
    }
    for decoration in lines where decoration.overText {
      draw(decoration, in: context, tint: tint)
    }
    drawMarks(in: context, tint: tint)
  }

  private func drawGlyphRun(_ line: CTLine, in context: CGContext, color: CGColor, tint: CGColor?) {
    context.saveGState()
    context.textMatrix = .identity
    context.setFillColor(color)
    context.setStrokeColor(color)
    context.scaleBy(x: compression, y: 1)
    context.translateBy(x: start, y: baseline)
    context.scaleBy(x: 1, y: -1)
    drawGlyphs(line, in: context)
    if let paint, paint.strokeWidth > 0, let stroke = tint ?? paint.strokeColor.cgColor {
      context.setTextDrawingMode(.stroke)
      context.setLineWidth(paint.strokeWidth)
      context.setLineJoin(.miter)
      context.setStrokeColor(stroke)
      drawGlyphs(line, in: context)
    }
    context.restoreGState()
  }

  private func drawGlyphs(_ line: CTLine, in context: CGContext) {
    guard !clusters.isEmpty else {
      context.textPosition = .zero
      CTLineDraw(line, context)
      return
    }
    var pen: CGFloat = 0
    for cluster in clusters {
      context.saveGState()
      if cluster.upright {
        let descent = cluster.cell - baseline
        context.translateBy(x: pen, y: -descent)
        context.rotate(by: .pi / 2)
        context.textPosition = CGPoint(x: (cluster.cell - cluster.advance + letterSpacing) / 2, y: -baseline)
        CTLineDraw(cluster.line, context)
        pen += cluster.cell + letterSpacing
      } else {
        context.textPosition = CGPoint(x: pen, y: 0)
        CTLineDraw(cluster.line, context)
        pen += cluster.advance
      }
      context.restoreGState()
    }
  }

  private func draw(_ decoration: TextPaint.Line, in context: CGContext, tint: CGColor?) {
    guard let color = tint ?? decoration.color.cgColor else { return }
    let rect = decoration.rect
    context.saveGState()
    defer { context.restoreGState() }
    if decoration.kind == 2 { context.clip(to: CGRect(x: rect[0], y: rect[1], width: rect[2], height: rect[3])) }
    if decoration.skip != 0 { skipInk(decoration, in: context) }
    switch decoration.kind {
    case 1:
      context.setStrokeColor(color)
      context.setLineWidth(rect[3])
      context.setLineCap(decoration.round ? .round : .butt)
      if decoration.dash[0] + decoration.dash[1] > 0 { context.setLineDash(phase: 0, lengths: decoration.dash) }
      context.move(to: CGPoint(x: rect[0], y: rect[1]))
      context.addLine(to: CGPoint(x: rect[2], y: rect[1]))
      context.strokePath()
    case 2:
      let (wavelength, distance, center) = (decoration.dash[0], decoration.dash[1], decoration.center)
      guard wavelength > 0 else { return }
      var x = rect[0] + decoration.phase
      context.move(to: CGPoint(x: x, y: center))
      while x < rect[0] + rect[2] + wavelength {
        context.addCurve(
          to: CGPoint(x: x + wavelength, y: center), control1: CGPoint(x: x + wavelength / 2, y: center + distance),
          control2: CGPoint(x: x + wavelength / 2, y: center - distance))
        x += wavelength
      }
      context.setStrokeColor(color)
      context.setLineWidth(decoration.thickness)
      context.strokePath()
    default:
      context.setFillColor(color)
      context.fill(CGRect(x: rect[0], y: rect[1], width: rect[2], height: rect[3]))
    }
  }

  private func skipInk(_ decoration: TextPaint.Line, in context: CGContext) {
    let key = [decoration.band.top, decoration.band.bottom, decoration.skip == 2 ? 1 : 0]
    let found = inks[key] ?? intercepts(decoration.band, all: decoration.skip == 2)
    inks[key] = found
    guard !found.isEmpty else { return }
    let snap = { (x: CGFloat, rule: FloatingPointRoundingRule) -> CGFloat in
      let device = context.convertToDeviceSpace(CGPoint(x: x, y: 0))
      return context.convertToUserSpace(CGPoint(x: device.x.rounded(rule), y: device.y)).x
    }
    var holes: Array<(CGFloat, CGFloat)> = []
    for (low, high) in found.sorted(by: { $0.0 < $1.0 }) {
      let (a, b) = (snap(low - decoration.dilation, .down), snap(high + decoration.dilation, .up))
      let hole = (min(a, b), max(a, b))
      if let last = holes.last, hole.0 <= last.1 {
        holes[holes.count - 1].1 = max(last.1, hole.1)
      } else {
        holes.append(hole)
      }
    }
    let area = context.boundingBoxOfClipPath
    let (top, bottom) = (decoration.band.top - 1, decoration.band.bottom + 1)
    var keep = [
      CGRect(x: area.minX, y: area.minY, width: area.width, height: top - area.minY),
      CGRect(x: area.minX, y: bottom, width: area.width, height: area.maxY - bottom),
    ]
    var x = area.minX
    for (low, high) in holes {
      keep.append(CGRect(x: x, y: top, width: low - x, height: bottom - top))
      x = max(x, high)
    }
    keep.append(CGRect(x: x, y: top, width: area.maxX - x, height: bottom - top))
    context.clip(to: keep.filter { $0.width > 0 && $0.height > 0 })
  }

  private func intercepts(_ band: (top: CGFloat, bottom: CGFloat), all: Bool) -> Array<(CGFloat, CGFloat)> {
    guard let line, band.bottom > band.top else { return [] }
    var out: Array<(CGFloat, CGFloat)> = []
    for run in CTLineGetGlyphRuns(line) as? Array<CTRun> ?? [] {
      let attributes = CTRunGetAttributes(run) as NSDictionary
      guard let font = attributes[kCTFontAttributeName as String].map({ $0 as! CTFont }) else { continue }
      let count = CTRunGetGlyphCount(run)
      var glyphs = Array(repeating: CGGlyph(0), count: count)
      var positions = Array(repeating: CGPoint.zero, count: count)
      var indices = Array(repeating: CFIndex(0), count: count)
      CTRunGetGlyphs(run, CFRange(location: 0, length: count), &glyphs)
      CTRunGetPositions(run, CFRange(location: 0, length: count), &positions)
      CTRunGetStringIndices(run, CFRange(location: 0, length: count), &indices)
      for index in 0..<count {
        if !all, scalar(at: indices[index])?.properties.isIdeographic == true { continue }
        var transform = CGAffineTransform(
          a: 1, b: 0, c: 0, d: -1, tx: start + positions[index].x, ty: baseline - positions[index].y)
        guard let path = CTFontCreatePathForGlyph(font, glyphs[index], &transform) else { continue }
        let bounds = path.boundingBoxOfPath
        guard !bounds.isNull, bounds.maxY > band.top, bounds.minY < band.bottom else { continue }
        let strip = CGPath(
          rect: CGRect(x: bounds.minX - 1, y: band.top, width: bounds.width + 2, height: band.bottom - band.top),
          transform: nil)
        for piece in path.intersection(strip).componentsSeparated() {
          let box = piece.boundingBoxOfPath
          if !box.isNull, box.width > 0 { out.append((box.minX, box.maxX)) }
        }
      }
    }
    return out
  }

  private func drawMarks(in context: CGContext, tint: CGColor?) {
    guard let line, let mark, let paint, let color = tint ?? paint.markColor.cgColor else { return }
    let width = CTLineGetTypographicBounds(mark, nil, nil, nil)
    let y = baseline + paint.markY
    context.saveGState()
    context.textMatrix = .identity
    context.setFillColor(color)
    for center in markCenters(line) {
      context.saveGState()
      context.translateBy(x: center - width / 2, y: y)
      context.scaleBy(x: 1, y: -1)
      context.textPosition = .zero
      CTLineDraw(mark, context)
      context.restoreGState()
    }
    context.restoreGState()
  }

  private func markCenters(_ line: CTLine) -> Array<CGFloat> {
    var centers: Array<CGFloat> = []
    var seen: Set<CFIndex> = []
    for run in CTLineGetGlyphRuns(line) as? Array<CTRun> ?? [] {
      let count = CTRunGetGlyphCount(run)
      var positions = Array(repeating: CGPoint.zero, count: count)
      var advances = Array(repeating: CGSize.zero, count: count)
      var indices = Array(repeating: CFIndex(0), count: count)
      CTRunGetPositions(run, CFRange(location: 0, length: count), &positions)
      CTRunGetAdvances(run, CFRange(location: 0, length: count), &advances)
      CTRunGetStringIndices(run, CFRange(location: 0, length: count), &indices)
      for index in 0..<count where seen.insert(indices[index]).inserted {
        guard let scalar = scalar(at: indices[index]), Self.takesMark(scalar) else { continue }
        centers.append(start + positions[index].x + (advances[index].width - letterSpacing) / 2)
      }
    }
    return centers
  }

  private func scalar(at index: CFIndex) -> Unicode.Scalar? {
    guard index >= 0, index < characters.length else { return nil }
    let unit = characters.character(at: index)
    if UTF16.isLeadSurrogate(unit), index + 1 < characters.length {
      let trail = characters.character(at: index + 1)
      guard UTF16.isTrailSurrogate(trail) else { return nil }
      return Unicode.Scalar(0x10000 + (UInt32(unit) - 0xD800) << 10 + (UInt32(trail) - 0xDC00))
    }
    return Unicode.Scalar(unit)
  }

  private static let punctuation: Array<ClosedRange<UInt32>> = [
    0x21...0x2F, 0x3A...0x40, 0x5B...0x60, 0x7B...0x7E, 0x2000...0x206F, 0x3000...0x303F, 0xFF01...0xFF0F,
  ]

  private static func takesMark(_ scalar: Unicode.Scalar) -> Bool {
    !scalar.properties.isWhitespace && scalar.properties.generalCategory != .control
      && !punctuation.contains { $0.contains(scalar.value) }
  }
}

func roundedPath(_ rect: CGRect, radii: Array<CGSize>) -> CGPath {
  let path = CGMutablePath()
  let k: CGFloat = 0.552_284_75
  let (tl, tr, br, bl) = (radii[0], radii[1], radii[2], radii[3])
  path.move(to: CGPoint(x: rect.minX + tl.width, y: rect.minY))
  path.addLine(to: CGPoint(x: rect.maxX - tr.width, y: rect.minY))
  path.addCurve(
    to: CGPoint(x: rect.maxX, y: rect.minY + tr.height),
    control1: CGPoint(x: rect.maxX - tr.width * (1 - k), y: rect.minY),
    control2: CGPoint(x: rect.maxX, y: rect.minY + tr.height * (1 - k)))
  path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - br.height))
  path.addCurve(
    to: CGPoint(x: rect.maxX - br.width, y: rect.maxY),
    control1: CGPoint(x: rect.maxX, y: rect.maxY - br.height * (1 - k)),
    control2: CGPoint(x: rect.maxX - br.width * (1 - k), y: rect.maxY))
  path.addLine(to: CGPoint(x: rect.minX + bl.width, y: rect.maxY))
  path.addCurve(
    to: CGPoint(x: rect.minX, y: rect.maxY - bl.height),
    control1: CGPoint(x: rect.minX + bl.width * (1 - k), y: rect.maxY),
    control2: CGPoint(x: rect.minX, y: rect.maxY - bl.height * (1 - k)))
  path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + tl.height))
  path.addCurve(
    to: CGPoint(x: rect.minX + tl.width, y: rect.minY),
    control1: CGPoint(x: rect.minX, y: rect.minY + tl.height * (1 - k)),
    control2: CGPoint(x: rect.minX + tl.width * (1 - k), y: rect.minY))
  path.closeSubpath()
  return path
}

extension SnColor: @retroactive Equatable {
  public static func == (lhs: SnColor, rhs: SnColor) -> Bool {
    lhs.r == rhs.r && lhs.g == rhs.g && lhs.b == rhs.b && lhs.a == rhs.a
  }

  var rgba: Array<Float> { [r, g, b, a] }

  var luminance: Float {
    let linear = { (channel: Float) -> Float in
      channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
  }

  var isNarrow: Bool { [r, g, b].allSatisfy { (0...1).contains($0) } }

  var cgColor: CGColor? {
    guard a > 0, let space = CGColorSpace(name: CGColorSpace.extendedSRGB) else { return nil }
    return CGColor(colorSpace: space, components: [CGFloat(r), CGFloat(g), CGFloat(b), CGFloat(a)])
  }
}

struct Piece {
  let order: Float
  let path: CGPath?
}

extension Piece {
  static func list(_ floats: SnFloats) -> (UInt32, Array<Piece>) {
    guard floats.len > 0, let base = floats.ptr else { return (0, []) }
    let values = UnsafeBufferPointer(start: base, count: floats.len)
    var pieces: Array<Piece> = []
    var at = 1
    while at < values.count {
      let count = Int(values[at + 1])
      let start = at + 2
      var path: CGPath?
      if count > 0 {
        let polygon = CGMutablePath()
        polygon.addLines(between: (0..<count).map {
          CGPoint(x: CGFloat(values[start + $0 * 2]), y: CGFloat(values[start + $0 * 2 + 1]))
        })
        polygon.closeSubpath()
        path = polygon
      }
      pieces.append(Piece(order: values[at], path: path))
      at = start + count * 2
    }
    return (values[0].bitPattern, pieces.sorted { $0.order < $1.order })
  }
}

@MainActor
private final class PieceClock: NSObject {
  private var link: CADisplayLink?

  override init() {
    super.init()
    let link = CADisplayLink(target: self, selector: #selector(tick))
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  @objc private func tick() {
    guard !NodeView.tickSnapshots() else { return }
    link?.invalidate()
    link = nil
  }
}

final class ResizerLayer: CALayer {
  static let side: CGFloat = 15
  private var isLeft = false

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

  func show(isLeft: Bool, frame: CGRect) {
    if self.frame != frame { self.frame = frame }
    guard isLeft != self.isLeft else { return }
    self.isLeft = isLeft
    setNeedsDisplay()
  }

  override func draw(in context: CGContext) {
    let scale = contentsScale
    let side = (Self.side * scale).rounded()
    let spacing = max(1, min((2 * scale).rounded(), (side / 4).rounded(.down)))
    let large = max(1, min((7 * scale).rounded(), side - spacing))
    let small = max(1, (large / 2).rounded(.down))
    let stroke = scale.rounded(.up)
    let edge = side - spacing
    let anchor = isLeft ? spacing : edge
    let direction: CGFloat = isLeft ? 1 : -1
    context.scaleBy(x: 1 / scale, y: 1 / scale)
    context.setShouldAntialias(false)
    context.setLineWidth(stroke)
    for (shift, white) in [(CGFloat(0), CGFloat(0)), (stroke, CGFloat(1))] {
      context.setStrokeColor(CGColor(gray: white, alpha: 0.6))
      for length in [large, small] {
        context.move(to: CGPoint(x: anchor, y: edge - length + shift))
        context.addLine(to: CGPoint(x: anchor + direction * (length - shift), y: edge))
      }
      context.strokePath()
    }
  }
}
