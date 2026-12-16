import UIKit

final class CueOverlay: UIView {
  var cues: [MediaCue] = [] {
    didSet {
      guard cues != oldValue else { return }
      for label in labels { label.removeFromSuperview() }
      labels = cues.map { _ in UILabel() }
      for label in labels {
        label.numberOfLines = 0
        addSubview(label)
      }
      setNeedsLayout()
    }
  }

  private var labels: [UILabel] = []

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
      label.attributedText = Self.text(cue, size: fallback)
      label.textAlignment = Self.alignment(cue.textAlign)
      let width = bounds.width * cue.width / 100
      let height = ceil(label.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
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
      placed.append(frame)
    }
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

  private static func text(_ cue: MediaCue, size fallback: CGFloat) -> NSAttributedString {
    let text = NSMutableAttributedString()
    for run in cue.runs {
      let size = run.size > 0 ? CGFloat(run.size) : fallback
      var traits: UIFontDescriptor.SymbolicTraits = []
      if run.bold { traits.insert(.traitBold) }
      if run.italic { traits.insert(.traitItalic) }
      let base = UIFont.systemFont(ofSize: size)
      let font = base.fontDescriptor.withSymbolicTraits(traits).map { UIFont(descriptor: $0, size: size) } ?? base
      var attributes: [NSAttributedString.Key: Any] = [
        .font: font,
        .foregroundColor: color(run.color),
        .backgroundColor: color(run.background),
      ]
      if run.underline { attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue }
      if run.through { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
      text.append(NSAttributedString(string: run.text, attributes: attributes))
    }
    return text
  }
}
