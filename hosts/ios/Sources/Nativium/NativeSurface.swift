import UIKit

@MainActor
public final class NativeSurface: UIView {
  let surface: UInt32
  private unowned let owner: NativiumView
  private var isEmbedded: Bool
  private var isLaidOut = false
  private var laidWidth: CGFloat = -1
  private var contentHeight: CGFloat = 0
  public var onResize: (() -> Void)?
  public var onEscape: (() -> Bool)?
  private let touches = TouchRecognizer()
  private var pressed: UInt32?

  init(surface: UInt32, owner: NativiumView, isEmbedded: Bool) {
    self.surface = surface
    self.owner = owner
    self.isEmbedded = isEmbedded
    super.init(frame: .zero)
    isMultipleTouchEnabled = false
    clipsToBounds = false
    touches.onBegan = { [weak self] point in
      guard let self else { return }
      pressed = owner.press(at: point, surface: surface)
    }
    touches.onMoved = { [weak self] point in
      guard let self, let target = pressed else { return }
      owner.move(target, to: point)
    }
    touches.onEnded = { [weak self] point in
      guard let self, let target = pressed else { return }
      pressed = nil
      owner.release(target, at: point, surface: surface)
    }
    addGestureRecognizer(touches)
  }

  @available(*, unavailable)
  public required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  public var contentSize: CGSize {
    owner.size(surface) ?? .zero
  }

  public var canvasColor: UIColor? {
    owner.background(surface)
  }

  public func layOut(width: CGFloat, insets: UIEdgeInsets = .zero) {
    isEmbedded = false
    isLaidOut = true
    owner.setSurface(
      surface, width: width, insets: [Float(insets.top), Float(insets.right), Float(insets.bottom), Float(insets.left)])
    owner.attachSurface(surface)
    owner.scheduleRender()
  }

  public func detach() {
    isLaidOut = false
    owner.detachSurface(surface)
    owner.setSurface(surface, width: -1, insets: nil)
  }

  override public var intrinsicContentSize: CGSize {
    isEmbedded ? CGSize(width: UIView.noIntrinsicMetric, height: contentHeight) : super.intrinsicContentSize
  }

  override public func sizeThatFits(_ size: CGSize) -> CGSize {
    isEmbedded ? CGSize(width: size.width, height: contentHeight) : super.sizeThatFits(size)
  }

  override public func didMoveToWindow() {
    super.didMoveToWindow()
    guard isEmbedded else { return }
    if window == nil {
      owner.detachSurface(surface)
    } else {
      owner.attachSurface(surface)
      owner.scheduleRender()
    }
  }

  override public func layoutSubviews() {
    super.layoutSubviews()
    guard isEmbedded, abs(bounds.width - laidWidth) > 0.5 else { return }
    laidWidth = bounds.width
    owner.setSurface(surface, width: laidWidth, insets: nil)
    owner.scheduleRender()
  }

  func rendered() {
    if isLaidOut { owner.attachSurface(surface) }
    guard isEmbedded, let height = owner.size(surface)?.height, abs(height - contentHeight) > 0.5 else { return }
    contentHeight = height
    invalidateIntrinsicContentSize()
    superview?.setNeedsLayout()
    onResize?()
  }

  override public func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard self.point(inside: point, with: event) else { return nil }
    return owner.hitView(at: point, surface: surface) ?? self
  }

  override public var isAccessibilityElement: Bool {
    get { false }
    set {}
  }

  override public var accessibilityElements: Array<Any>? {
    get { owner.accessibility.list(surface) }
    set {}
  }

  override public func accessibilityPerformEscape() -> Bool {
    onEscape?() ?? false
  }
}
