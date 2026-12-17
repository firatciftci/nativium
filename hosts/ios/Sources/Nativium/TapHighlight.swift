import NativiumCore
import UIKit

struct TapHighlight {
  let color: UIColor
  let alpha: Float
  let rects: Array<CGRect>
  let radii: Array<CGSize>
  let stroke: CGFloat

  init?(_ raw: SnTapHighlight) {
    guard raw.rect_count > 0, let pointer = raw.rects else { return nil }
    let color = withUnsafeBytes(of: raw.color) { Array($0.bindMemory(to: Float.self)) }
    let radii = withUnsafeBytes(of: raw.radii) { Array($0.bindMemory(to: Float.self)) }
    self.color = UIColor(red: CGFloat(color[0]), green: CGFloat(color[1]), blue: CGFloat(color[2]), alpha: 1)
    alpha = color[3]
    rects = (0..<raw.rect_count).map { index in
      let base = pointer + index * 4
      return CGRect(x: CGFloat(base[0]), y: CGFloat(base[1]), width: CGFloat(base[2]), height: CGFloat(base[3]))
    }
    self.radii = (0..<4).map { CGSize(width: CGFloat(radii[$0 * 2]), height: CGFloat(radii[$0 * 2 + 1])) }
    stroke = CGFloat(raw.stroke)
  }
}

final class TapHighlightView: UIView {
  private let shape = CAShapeLayer()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    layer.addSublayer(shape)
    shape.lineJoin = .round
    shape.fillRule = .nonZero
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  func flash(_ highlight: TapHighlight) {
    let path = CGMutablePath()
    for rect in highlight.rects { path.addPath(roundedPath(rect, radii: highlight.radii)) }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    shape.path = path
    shape.fillColor = highlight.color.cgColor
    shape.strokeColor = highlight.stroke > 0 ? highlight.color.cgColor : nil
    shape.lineWidth = highlight.stroke
    shape.opacity = highlight.alpha
    layer.removeAllAnimations()
    layer.opacity = 0
    CATransaction.commit()
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 1
    fade.toValue = 0
    fade.duration = 0.1
    fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    layer.add(fade, forKey: "fade")
  }
}
