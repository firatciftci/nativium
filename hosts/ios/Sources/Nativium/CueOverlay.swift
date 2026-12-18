import UIKit

final class CueOverlay: UIView {
  var cues: [MediaCue] = [] {
    didSet {
      guard cues != oldValue else { return }
      for label in labels { label.removeFromSuperview() }
      labels = cues.map { _ in CueText() }
      for label in labels { addSubview(label) }
      setNeedsLayout()
    }
  }

  private var labels: [CueText] = []

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    backgroundColor = .clear
  }

  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    let fallback = min(bounds.width, bounds.height) * 0.05
    guard fallback > 0 else { return }
    var placed: [CGRect] = []
    for (cue, label) in zip(cues, labels) {
      let base = cue.runs.first.map { CGFloat($0.size) } ?? 0
      let lineHeight = UIFont.systemFont(ofSize: base > 0 ? base : fallback).lineHeight
      label.show(cue, size: fallback)
      let width = bounds.width * cue.width / 100
      let height = label.fit(width)
      var frame = CGRect(x: bounds.width * cue.left / 100, y: 0, width: width, height: height)
      if cue.snapToLines {
        let line = cue.line.rounded(.towardZero)
        frame.origin.y = line >= 0 ? line * lineHeight : bounds.height + (line + 1) * lineHeight - height
        let step = line >= 0 ? lineHeight : -lineHeight
        var moves = 0
        while placed.contains(where: { $0.intersects(frame) }), moves < 100 {
          frame.origin.y += step
          moves += 1
        }
      } else {
        let shift = cue.lineAlign == "center" ? height / 2 : cue.lineAlign == "end" ? height : 0
        frame.origin.y = bounds.height * cue.line / 100 - shift
      }
      label.frame = frame
      label.setNeedsDisplay()
      placed.append(frame)
    }
  }
}

private final class CueText: UIView {
  private var text = NSAttributedString()
  private var shadows: [(NSRange, [MediaCueShadow])] = []
  private var outlines: [MediaCueOutline] = []

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    backgroundColor = .clear
    contentMode = .redraw
  }

  required init?(coder: NSCoder) { nil }

  func show(_ cue: MediaCue, size fallback: CGFloat) {
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = Self.alignment(cue.textAlign)
    let built = NSMutableAttributedString()
    shadows = []
    let engine = textEngine
    for run in cue.runs {
      let size = run.size > 0 ? CGFloat(run.size) : fallback
      var attributes: [NSAttributedString.Key: Any] = [
        .font: Self.font(run, size: size, engine: engine),
        .foregroundColor: Self.color(run.color),
        .backgroundColor: Self.color(run.background),
        .paragraphStyle: paragraph,
      ]
      if run.underline { attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue }
      if run.through { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
      let start = (built.string as NSString).length
      built.append(NSAttributedString(string: run.text, attributes: attributes))
      if !run.shadows.isEmpty {
        shadows.append((NSRange(location: start, length: (run.text as NSString).length), run.shadows))
      }
    }
    text = built
    outlines = cue.outlines
  }

  func fit(_ width: CGFloat) -> CGFloat {
    let (layout, container, storage) = Self.layout(text, width: width)
    return withExtendedLifetime(storage) { ceil(layout.usedRect(for: container).height) }
  }

  override func draw(_ rect: CGRect) {
    let full = NSRange(location: 0, length: text.length)
    let (layout, container, storage) = Self.layout(text, width: bounds.width)
    let glyphs = layout.glyphRange(for: container)
    layout.drawBackground(forGlyphRange: glyphs, at: .zero)
    let depth = shadows.map { $0.1.count }.max() ?? 0
    for index in (0..<depth).reversed() {
      for (range, list) in shadows where index < list.count {
        let shadow = list[index]
        let copy = NSMutableAttributedString(attributedString: text)
        copy.removeAttribute(.backgroundColor, range: full)
        copy.addAttribute(.foregroundColor, value: UIColor.clear, range: full)
        copy.addAttribute(.foregroundColor, value: Self.color(shadow.color), range: range)
        cast(copy, shadow: shadow)
      }
    }
    let plain = NSMutableAttributedString(attributedString: text)
    plain.removeAttribute(.backgroundColor, range: full)
    let (front, frontContainer, frontStorage) = Self.layout(plain, width: bounds.width)
    withExtendedLifetime(frontStorage) { front.drawGlyphs(forGlyphRange: front.glyphRange(for: frontContainer), at: .zero) }
    guard let context = UIGraphicsGetCurrentContext() else { return }
    for outline in outlines {
      let range = layout.glyphRange(
        forCharacterRange: NSRange(location: Int(outline.start), length: Int(outline.end - outline.start)),
        actualCharacterRange: nil)
      var rects: [CGRect] = []
      layout.enumerateEnclosingRects(
        forGlyphRange: range, withinSelectedGlyphRange: NSRange(location: NSNotFound, length: 0), in: container
      ) { rect, _ in rects.append(rect) }
      for rect in rects { Self.stroke(context, rect, outline) }
    }
    withExtendedLifetime(storage) {}
  }

  private func cast(_ string: NSAttributedString, shadow: MediaCueShadow) {
    let blur = CGFloat(shadow.blur)
    let pad = ceil(blur * 1.5)
    let scale = max(traitCollection.displayScale, 1)
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    let size = CGSize(width: bounds.width + pad * 2, height: bounds.height + pad * 2)
    let drawn = UIGraphicsImageRenderer(size: size, format: format).image { _ in
      let (layout, container, storage) = Self.layout(string, width: bounds.width)
      withExtendedLifetime(storage) {
        layout.drawGlyphs(forGlyphRange: layout.glyphRange(for: container), at: CGPoint(x: pad, y: pad))
      }
    }
    guard var image = drawn.cgImage else { return }
    let sigma = blur / 2 * scale
    if sigma >= 0.5, var pixels = Pixels(image) {
      pixels.blur(sigma)
      if let blurred = pixels.image() { image = blurred }
    }
    UIImage(cgImage: image, scale: scale, orientation: .up).draw(
      in: CGRect(x: CGFloat(shadow.x) - pad, y: CGFloat(shadow.y) - pad, width: size.width, height: size.height))
  }

  private static func layout(_ string: NSAttributedString, width: CGFloat) -> (NSLayoutManager, NSTextContainer, NSTextStorage) {
    let storage = NSTextStorage(attributedString: string)
    let layout = NSLayoutManager()
    let container = NSTextContainer(size: CGSize(width: width, height: .greatestFiniteMagnitude))
    container.lineFragmentPadding = 0
    layout.addTextContainer(container)
    storage.addLayoutManager(layout)
    layout.ensureLayout(for: container)
    return (layout, container, storage)
  }

  private static func stroke(_ context: CGContext, _ rect: CGRect, _ outline: MediaCueOutline) {
    let width = CGFloat(outline.width)
    let color = Self.color(outline.color).cgColor
    context.saveGState()
    context.setStrokeColor(color)
    switch outline.style {
    case "double":
      let third = width / 3
      context.setLineWidth(third)
      context.stroke(rect.insetBy(dx: -(CGFloat(outline.offset) + third / 2), dy: -(CGFloat(outline.offset) + third / 2)))
      context.stroke(
        rect.insetBy(dx: -(CGFloat(outline.offset) + width - third / 2), dy: -(CGFloat(outline.offset) + width - third / 2)))
    default:
      context.setLineWidth(width)
      if outline.style == "dashed" { context.setLineDash(phase: 0, lengths: [width * 3, width * 3]) }
      if outline.style == "dotted" {
        context.setLineCap(.round)
        context.setLineDash(phase: 0, lengths: [0, width * 2])
      }
      let grow = CGFloat(outline.offset) + width / 2
      context.stroke(rect.insetBy(dx: -grow, dy: -grow))
    }
    context.restoreGState()
  }

  private var textEngine: TextEngine? {
    var view = superview
    while let next = view {
      if let root = next as? NativiumView { return root.drawText }
      view = next.superview
    }
    return nil
  }

  private static func font(_ run: MediaCueRun, size: CGFloat, engine: TextEngine?) -> UIFont {
    if let engine {
      return engine.font(for: TextStyle(family: run.family, size: size, weight: run.bold ? 700 : 400, italic: run.italic)) as UIFont
    }
    var traits: UIFontDescriptor.SymbolicTraits = []
    if run.bold { traits.insert(.traitBold) }
    if run.italic { traits.insert(.traitItalic) }
    let base = UIFont.systemFont(ofSize: size)
    return base.fontDescriptor.withSymbolicTraits(traits).map { UIFont(descriptor: $0, size: size) } ?? base
  }

  private static func alignment(_ value: String) -> NSTextAlignment {
    switch value {
    case "start", "left": .left
    case "end", "right": .right
    default: .center
    }
  }

  private static func color(_ channels: [Double]) -> UIColor {
    let channel = { (index: Int) in CGFloat(index < channels.count ? channels[index] : 0) }
    return UIColor(red: channel(0), green: channel(1), blue: channel(2), alpha: channel(3))
  }
}
