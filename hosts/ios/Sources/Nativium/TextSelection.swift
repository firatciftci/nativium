import NativiumCore
import SwiftUI
import Translation
import UIKit

private let handleReach: CGFloat = 22

private func color(_ css: String?) -> SnColor? {
  guard let css else { return nil }
  let parts = css.split(whereSeparator: { !"0123456789.".contains($0) }).compactMap { Float($0) }
  guard parts.count >= 3 else { return nil }
  return SnColor(r: parts[0] / 255, g: parts[1] / 255, b: parts[2] / 255, a: parts.count > 3 ? parts[3] : 1)
}

private final class SelectionHandle: UIView {
  let isStart: Bool
  private let bar = UIView()
  private let knob = UIView()

  init(isStart: Bool) {
    self.isStart = isStart
    super.init(frame: .zero)
    isHidden = true
    bar.isUserInteractionEnabled = false
    knob.isUserInteractionEnabled = false
    knob.layer.cornerRadius = 5
    addSubview(bar)
    addSubview(knob)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  func place(x: CGFloat, y: CGFloat, height: CGFloat) {
    frame = CGRect(x: x - handleReach, y: y - handleReach, width: handleReach * 2, height: height + handleReach * 2)
    bar.frame = CGRect(x: handleReach - 1, y: handleReach, width: 2, height: height)
    knob.frame = CGRect(x: handleReach - 5, y: isStart ? handleReach - 10 : handleReach + height, width: 10, height: 10)
    bar.backgroundColor = tintColor
    knob.backgroundColor = tintColor
    isHidden = false
  }
}

final class SelectionHighlight: UIView {
  override static var layerClass: AnyClass { CAShapeLayer.self }
  private(set) var container: UInt32 = 0
  private(set) var scrollers: Array<UInt32> = []
  private(set) var isEmpty = true

  init() {
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: SelectionHighlight, _) in view.paint() }
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  func show(_ selection: SnSelection) {
    container = selection.container
    scrollers = [selection.scrollers.0, selection.scrollers.1]
    isEmpty = selection.count == 0
    let path = CGMutablePath()
    for rect in UnsafeBufferPointer(start: selection.rects, count: selection.count) {
      path.addRect(CGRect(x: CGFloat(rect.0), y: CGFloat(rect.1), width: CGFloat(rect.2), height: CGFloat(rect.3)))
    }
    (layer as? CAShapeLayer)?.path = path
  }

  func clear() {
    isEmpty = true
    isHidden = false
    removeFromSuperview()
  }

  override func tintColorDidChange() {
    super.tintColorDidChange()
    paint()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    paint()
  }

  private func paint() {
    (layer as? CAShapeLayer)?.fillColor =
      tintColor.resolvedColor(with: traitCollection).withAlphaComponent(0.2).cgColor
  }
}

private struct TranslationSheet: View {
  let text: String
  let done: () -> Void
  @State private var isShown = true

  var body: some View {
    Color.clear
      .translationPresentation(isPresented: $isShown, text: text)
      .onChange(of: isShown) { _, shown in if !shown { done() } }
  }
}

final class TextSelectionOverlay: UIView, @preconcurrency UIEditMenuInteractionDelegate {
  var module: () -> EditorHost? = { nil }
  var presenter: () -> UIViewController? = { nil }
  var clip: CGRect? {
    didSet { if clip != oldValue { update(shown) } }
  }
  private var shown: SelectionView?
  private let ends = UIView()
  private let start = SelectionHandle(isStart: true)
  private let end = SelectionHandle(isStart: false)
  private lazy var menu = UIEditMenuInteraction(delegate: self)
  private var items: Array<String> = []
  private var text = ""
  private var area = CGRect.null
  private var isMenuShown = false
  private let caret = UIView()

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    caret.isUserInteractionEnabled = false
    caret.isHidden = true
    caret.layer.cornerRadius = 1
    addSubview(caret)
    addInteraction(menu)
    addSubview(ends)
    for handle in [start, end] {
      ends.addSubview(handle)
      handle.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(dragged(_:))))
    }
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    handle(at: point) != nil
  }

  func handle(at point: CGPoint) -> UIView? {
    guard clip?.contains(point) ?? true else { return nil }
    return [end, start].first { !$0.isHidden && $0.frame.contains(point) }
  }

  func update(_ state: SelectionView?) {
    shown = state
    ends.clipsToBounds = clip != nil
    ends.frame = clip ?? bounds
    ends.bounds.origin = ends.frame.origin
    area = .null
    for piece in state?.pieces ?? [] {
      area = area.union(CGRect(x: piece.x, y: piece.y, width: piece.width, height: piece.height))
    }
    if let clip { area = area.intersection(clip) }
    let handles = state?.handles ?? []
    for (view, values) in zip([start, end], handles + Array(repeating: [], count: 2)) {
      guard values.count == 3 else {
        view.isHidden = true
        continue
      }
      view.place(x: values[0], y: values[1], height: values[2])
    }
    if handles.isEmpty {
      start.isHidden = true
      end.isHidden = true
    }
    place(state?.caret)
    text = state?.text ?? ""
    let next = area.isEmpty ? [] : state?.menu ?? []
    let isChanged = next != items
    items = next
    if next.isEmpty {
      if isMenuShown { menu.dismissMenu() }
      isMenuShown = false
    } else if !isMenuShown || isChanged {
      menu.presentEditMenu(with: UIEditMenuConfiguration(identifier: nil, sourcePoint: CGPoint(x: area.midX, y: area.minY)))
      isMenuShown = true
    } else {
      menu.updateVisibleMenuPosition(animated: false)
    }
  }

  private func place(_ shown: SelectionCaret?) {
    guard let shown, shown.rect.count == 4 else {
      caret.layer.removeAnimation(forKey: "blink")
      caret.isHidden = true
      return
    }
    let frame = CGRect(x: shown.rect[0] - 1, y: shown.rect[1], width: 2, height: shown.rect[3])
    let tint = color(shown.color).flatMap { $0.cgColor.map(UIColor.init(cgColor:)) }
    caret.backgroundColor = tint ?? tintColor
    guard caret.isHidden || caret.frame != frame else { return }
    caret.frame = frame
    caret.isHidden = false
    let blink = CAKeyframeAnimation(keyPath: "opacity")
    blink.values = [1, 1, 0, 0, 1]
    blink.keyTimes = [0, 0.5, 0.6, 0.9, 1]
    blink.duration = 1
    blink.repeatCount = .infinity
    blink.beginTime = CACurrentMediaTime() + 0.5
    caret.layer.removeAnimation(forKey: "blink")
    caret.layer.add(blink, forKey: "blink")
  }

  @objc private func dragged(_ pan: UIPanGestureRecognizer) {
    guard let handle = pan.view as? SelectionHandle else { return }
    let point = pan.location(in: self)
    let phase: String
    switch pan.state {
    case .began: phase = "begin"
    case .changed: phase = "move"
    default: phase = "end"
    }
    let drag = HandleDrag(handle: handle.isStart ? "start" : "end", x: point.x, y: point.y, phase: phase)
    guard let editor = module() else { return }
    if phase == "move" { editor.nativeLatest { editor.emitDrag(drag) } } else { editor.emitDrag(drag) }
  }

  func editMenuInteraction(_ interaction: UIEditMenuInteraction, targetRectFor configuration: UIEditMenuConfiguration)
    -> CGRect
  {
    area.isNull ? .zero : area
  }

  func editMenuInteraction(
    _ interaction: UIEditMenuInteraction, menuFor configuration: UIEditMenuConfiguration,
    suggestedActions: Array<UIMenuElement>
  ) -> UIMenu? {
    let titles = [
      "copy": "Copy", "lookUp": "Look Up", "translate": "Translate", "share": "Share", "selectAll": "Select All",
    ]
    let kit = Bundle(for: UIView.self)
    let actions = items.compactMap { item -> UIAction? in
      guard let title = titles[item] else { return nil }
      return UIAction(title: kit.localizedString(forKey: title, value: title, table: nil)) { [weak self] _ in
        self?.perform(item)
      }
    }
    return UIMenu(children: actions)
  }

  func editMenuInteraction(
    _ interaction: UIEditMenuInteraction, willDismissMenuFor configuration: UIEditMenuConfiguration,
    animator: any UIEditMenuInteractionAnimating
  ) {
    guard isMenuShown else { return }
    isMenuShown = false
    module()?.emitDismiss()
  }

  private func perform(_ item: String) {
    switch item {
    case "lookUp": present(UIReferenceLibraryViewController(term: text))
    case "share":
      let controller = UIActivityViewController(activityItems: [text], applicationActivities: nil)
      controller.popoverPresentationController?.sourceView = self
      controller.popoverPresentationController?.sourceRect = area.isNull ? .zero : area
      present(controller)
    case "translate":
      var controller: UIViewController?
      let sheet = TranslationSheet(text: text) { controller?.dismiss(animated: false) }
      let hosting = UIHostingController(rootView: sheet)
      hosting.view.backgroundColor = .clear
      hosting.modalPresentationStyle = .overFullScreen
      controller = hosting
      present(hosting)
    default: module()?.emitAction(item)
    }
  }

  private func present(_ controller: UIViewController) {
    presenter()?.present(controller, animated: !UIAccessibility.isReduceMotionEnabled)
  }
}
